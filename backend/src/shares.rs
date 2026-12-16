use super::*;
use hmac::{Hmac, Mac};
use std::io::Write;
use subtle::ConstantTimeEq;
const VALID: &str = include_str!("valid_share.sql");

pub async fn invalidate(c: &mut Ctx) -> Result<()> {
    exec!(
        c,
        &format!(
            "UPDATE document_shares SET revoked_at=?1
                WHERE revoked_at IS NULL
                AND expires_at>?1
                AND id NOT IN ({VALID})"
        ),
        now()
    );
    Ok(())
}

fn signed(cfg: &Config, s: &V, issue: bool) -> Result<String> {
    let path = cfg.data.join("share.key");
    if !path.exists() {
        check(issue, 404, "分享链接无效")?;
        let mut opts = std::fs::OpenOptions::new();
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        opts.create_new(true)
            .write(true)
            .open(&path)?
            .write_all(&rand::random::<[u8; 32]>())?;
    }
    let key = std::fs::read(path)?;
    check(key.len() == 32, 500, "分享签名密钥无效")?;
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).unwrap();
    let id = s.s("id");
    mac.update(format!("{id}:{}", s.s("token_hash")).as_bytes());
    Ok(format!("{id}.{:x}", mac.finalize().into_bytes()))
}

async fn public(c: &mut Ctx, i: &Input) -> Result<V> {
    let visit = i.op == Op::ReadShare;
    let token = if visit {
        i.body.s("token")
    } else {
        i.header("x-share-token")
    };
    let pair = token.split_once('.');
    let msg = "分享链接无效、已过期或已撤销";
    let s = optional!(
        c,
        &format!(
            "SELECT *
        FROM document_shares
        WHERE revoked_at IS NULL
        AND expires_at>?
        AND (id=? OR token_hash=?)
        AND id IN ({VALID})"
        ),
        now(),
        pair.map(|p| p.0),
        pair.is_none().then(|| digest(token))
    )
    .ok_or_else(|| error(404, msg))?;
    if pair.is_some() {
        check(
            signed(&c.cfg, &s, false)?
                .as_bytes()
                .ct_eq(token.as_bytes())
                .into(),
            404,
            msg,
        )?;
    }
    let r = one!(
        c,
        "SELECT r.*,d.project_id FROM document_revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=?",
        s.s("revision_id")
    );
    let proof = digest(format!("file:{token}:{}", s.s("password_hash")));
    if visit {
        if let Some(hash) = s["password_hash"].as_str() {
            let pwd = i.body.s("password");
            if pwd.is_empty() {
                return Ok(json!({"locked": true}));
            }
            auth::attempts(c, i, "share_failed").await?;
            if !auth::verify(pwd, hash).await? {
                // Keep the source hash in target for the existing attempt counter.
                let mut snapshot = one!(
                    c,
                    "SELECT w.name AS workspace, p.name AS project
                     FROM projects p JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=?",
                    r.s("project_id")
                );
                snapshot["title"] = r["title"].clone();
                snapshot["revision_number"] = r["revision_number"].clone();
                c.audit_with_context("share_failed", &i.ip, s.s("id"), Some(snapshot))
                    .await?;
                c.commit_failure = true;
                return Err(error(403, "访问密码错误"));
            }
        }
        exec!(
            c,
            "UPDATE document_shares SET views=views+1 WHERE id=?",
            s.s("id")
        );
        return Ok(json!({
            "title": r["title"],
            "content": r["content"],
            "revision_number": r["revision_number"],
            "created_at": r["created_at"],
            "downloads": s["downloads"],
            "expires_at": s["expires_at"],
            "proof": proof
        }));
    }
    check(
        proof
            .as_bytes()
            .ct_eq(i.header("x-share-proof").as_bytes())
            .into(),
        403,
        "访问凭证无效",
    )?;
    let a = one!(
        c,
        "SELECT * FROM attachments WHERE project_id=? AND id=? AND draft_id IS NULL",
        r.s("project_id"),
        &i.id
    );
    let target = format!("/api/v1/attachments/{}/content", i.id);
    check(
        knowledge::destinations(r.s("content")).any(|(image, url)| {
            url == target
                && if image {
                    a.s("content_type").starts_with("image/")
                } else {
                    s["downloads"] == true
                }
        }),
        404,
        "附件不可用",
    )?;
    files::response(c, &a).await
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let b = &i.body;
    match i.op {
        Op::SharedFile | Op::ReadShare => public(c, i).await,
        Op::ToggleSharing => {
            c.access(id, "owner").await?;
            let enabled = b["enabled"] == true;
            let w = one!(
                c,
                "UPDATE workspaces SET sharing_enabled=? WHERE id=? RETURNING name",
                enabled,
                id
            );
            if !enabled {
                invalidate(c).await?;
            }
            c.audit(
                if enabled {
                    "sharing_enabled"
                } else {
                    "sharing_disabled"
                },
                w.s("name"),
                id,
            )
            .await?;
            Ok(json!({"enabled": enabled}))
        }
        Op::CreateShare => {
            let d = c.doc(id, "editor").await?;
            check(
                d["status"] != "draft"
                    && count!(
                        c,
                        "SELECT sharing_enabled FROM workspaces w JOIN projects p ON p.workspace_id=w.id WHERE p.id=?",
                        d.s("project_id")
                    ) != 0,
                403,
                "空间未开启分享或文章为草稿",
            )?;
            check(
                d["current_revision_id"] == b["revision_id"],
                409,
                "文章已更新，请刷新后确认分享版本",
            )?;
            let hours = b["hours"].as_i64().context("hours")?;
            check(
                hours
                    <= system::limits(c).await?["max_share_days"]
                        .as_i64()
                        .context("days")?
                        * 24,
                400,
                "超过分享时长上限",
            )?;
            let r = c.revision(id, b.s("revision_id")).await?;
            let password = if let Some(p) = b["password"].as_str() {
                Some(auth::hash(p).await?)
            } else {
                None
            };
            let s = c
                .insert(
                    "document_shares",
                    json!({
                        "revision_id": r["id"],
                        "created_by": c.me["id"],
                        "token_hash": digest(secret()),
                        "password_hash": password,
                        "expires_at": stamp(Utc::now()+TimeDelta::hours(hours)),
                        "downloads": b["downloads"]==true,
                        "views": 0
                    }),
                )
                .await?;
            c.audit(
                "share_created",
                &format!("{} R{} · {hours} 小时", r.s("title"), r["revision_number"]),
                s.s("id"),
            )
            .await?;
            Ok(
                json!({"id": s["id"],"token": signed(&c.cfg,&s,true)?,"expires_at": s["expires_at"]}),
            )
        }
        Op::ListShares => {
            let owner = c.access(id, "editor").await? == "owner";
            Ok(V::Array(rows!(
                c,
                "SELECT s.id,s.created_by,s.created_at,s.expires_at,s.revoked_at,s.downloads,s.views,s.revision_id,s.password_hash IS NOT NULL protected,r.title,r.revision_number,p.name project,u.username||CASE WHEN u.deleted_at IS NULL THEN '' ELSE '（已删除）' END creator
                    FROM document_shares s
                    JOIN document_revisions r ON r.id=s.revision_id
                    JOIN documents d ON d.id=r.document_id
                    JOIN projects p ON p.id=d.project_id
                    JOIN users u ON u.id=s.created_by
                    WHERE p.workspace_id=?1
                    AND (?2 OR s.created_by=?3)
                    AND (?4='' OR r.document_id=?4)
                    AND (s.revoked_at IS NOT NULL OR s.expires_at<=?5)=?6
                    ORDER BY s.created_at DESC",
                id,
                owner,
                c.me.s("id"),
                i.params.s("document_id"),
                now(),
                i.params["inactive"] == true
            )))
        }
        _ => {
            let mut s = one!(
                c,
                "SELECT s.*,r.title,r.revision_number,p.workspace_id
                    FROM document_shares s
                    JOIN document_revisions r ON r.id=s.revision_id
                    JOIN documents d ON d.id=r.document_id
                    JOIN projects p ON p.id=d.project_id
                    WHERE s.id=?",
                id
            );
            c.access(
                s.s("workspace_id"),
                if s["created_by"] == c.me["id"] {
                    "editor"
                } else {
                    "owner"
                },
            )
            .await?;
            let active = s["revoked_at"].is_null() && s.s("expires_at") > now().as_str();
            let label = format!("{} R{}", s.s("title"), s["revision_number"]);
            if i.op == Op::RevokeShare {
                if active {
                    exec!(
                        c,
                        "UPDATE document_shares SET revoked_at=? WHERE id=?",
                        now(),
                        id
                    );
                    c.audit("share_revoked", &label, id).await?;
                }
                return Ok(ok());
            }
            check(
                active && count!(c, &format!("SELECT EXISTS({VALID} AND s.id=?)"), id) > 0,
                409,
                "分享已失效",
            )?;
            if i.op == Op::RotateShare {
                s["token_hash"] = json!(digest(secret()));
                exec!(
                    c,
                    "UPDATE document_shares SET token_hash=? WHERE id=?",
                    s.s("token_hash"),
                    id
                );
                c.audit("share_rotated", &label, id).await?;
            }
            Ok(json!({"token": signed(&c.cfg,&s,true)?,"expires_at": s["expires_at"]}))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn share_signature_persists_until_rotation() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let cfg = Config {
            data: dir.path().into(),
            ..Config::default()
        };
        let mut share = json!({"id": uid(),"token_hash": digest(secret())});
        assert!(signed(&cfg, &share, false).is_err());
        let token = signed(&cfg, &share, true)?;
        assert_eq!(token, signed(&cfg, &share, false)?);
        share["token_hash"] = json!(digest(secret()));
        assert_ne!(token, signed(&cfg, &share, false)?);
        Ok(())
    }
}
