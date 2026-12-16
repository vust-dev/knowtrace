use super::*;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};

pub async fn hash(password: &str) -> Result<String> {
    let password = password.to_owned();
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut rand::rngs::OsRng);
        let params = argon2::Params::new(65536, 3, 4, None).unwrap();
        Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
            .hash_password(password.as_bytes(), &salt)
            .map(|h| h.to_string())
            .map_err(|_| anyhow::anyhow!("password hashing failed"))
    })
    .await?
}

pub fn safe_hash(s: &str) -> bool {
    PasswordHash::new(s).is_ok_and(|ph| {
        argon2::Params::try_from(&ph)
            .is_ok_and(|p| p.m_cost() <= 262144 && p.t_cost() <= 20 && p.p_cost() <= 16)
    })
}

pub async fn verify(password: &str, encoded: &str) -> Result<bool> {
    let password = password.to_owned();
    let encoded = encoded.to_owned();
    Ok(tokio::task::spawn_blocking(move || {
        safe_hash(&encoded)
            && PasswordHash::new(&encoded).is_ok_and(|ph| {
                Argon2::default()
                    .verify_password(password.as_bytes(), &ph)
                    .is_ok()
            })
    })
    .await?)
}

pub async fn attempts(c: &mut Ctx, i: &Input, action: &str) -> Result<()> {
    let since = stamp(Utc::now() - TimeDelta::minutes(5));
    check(
        count!(
            c,
            "SELECT count(*) FROM audit_logs WHERE action=? AND target=? AND created_at>?",
            action,
            &i.ip,
            since
        ) < 10,
        429,
        "尝试次数过多，请稍后重试",
    )
}

impl Ctx {
    pub fn allowed(&self, p: &str) -> bool {
        self.token.is_null() || self.token.has("project_ids", p)
    }
    pub fn require(&self, scope: &str) -> Result<()> {
        check(
            self.token.is_null() || self.token.has("scopes", scope),
            403,
            &format!("令牌缺少权限 {scope}"),
        )
    }
    pub fn admin(&self) -> Result<()> {
        check(self.me["is_admin"] == true, 403, "仅管理员可操作")
    }
}

pub async fn authenticate(c: &mut Ctx, i: &Input, record_use: bool) -> Result<()> {
    if matches!(
        i.op,
        Op::Login
            | Op::Setup
            | Op::AuthStatus
            | Op::Logout
            | Op::SharedFile
            | Op::ReadShare
            | Op::RestoreInstance
    ) {
        return Ok(());
    }
    if i.headers.contains_key("authorization") {
        let scope = match i.op {
            Op::Documents
            | Op::Tags
            | Op::ReadDocument
            | Op::History
            | Op::Snapshot
            | Op::Backlinks
            | Op::Notes
            | Op::Search
            | Op::Folders
            | Op::Files
            | Op::TokenIdentity => "read",
            Op::CreateDocument => "doc:create",
            Op::UpdateDocument => "doc:update",
            Op::TrashDocument => "doc:delete",
            Op::CreateFolder | Op::EditFolder | Op::RemoveFolder => "folder:manage",
            Op::NewNote | Op::EditNote | Op::Convert => "memo:manage",
            Op::Upload => "attachment:upload",
            Op::CreateSpace => "workspace:create",
            Op::CreateProject => "project:create",
            _ => return Err(error(403, "此操作需要网页登录")),
        };
        let (_, key) = i
            .header("authorization")
            .split_once(' ')
            .filter(|(k, _)| k.eq_ignore_ascii_case("Bearer"))
            .ok_or_else(|| error(401, "请提供访问令牌"))?;
        let mut token = optional!(
            c,
            "SELECT *
            FROM access_tokens
            WHERE token_hash=?
            AND revoked_at IS NULL
            AND (expires_at IS NULL OR expires_at>?)",
            digest(key),
            now()
        )
        .ok_or_else(|| error(401, "访问令牌无效或已过期"))?;
        c.me = optional!(
            c,
            "SELECT * FROM users WHERE id=? AND is_active AND deleted_at IS NULL",
            token.s("user_id")
        )
        .ok_or_else(|| error(401, "账号不可用"))?;
        if i.headers.contains_key("x-knowtrace-project") {
            let p = i.header("x-knowtrace-project");
            check(token.has("project_ids", p), 404, "项目不可用")?;
            token["project_ids"] = json!([p]);
        }
        c.token = token;
        c.require(scope)?;
        check(
            i.params["trash"] != true
                && i.params["draft"] != true
                && i.params["draft_id"].is_null(),
            403,
            "令牌不能访问草稿和回收站",
        )?;
        if record_use {
            exec!(
                c,
                "UPDATE access_tokens SET last_used_at=? WHERE id=?",
                now(),
                c.token.s("id")
            );
        }
    } else {
        check(i.op != Op::TokenIdentity, 401, "请提供访问令牌")?;
        c.me = optional!(
            c,
            "SELECT u.*
            FROM sessions s
            JOIN users_with_avatar u ON s.user_id=u.id
            WHERE s.id=?
            AND s.expires>?
            AND u.is_active
            AND u.deleted_at IS NULL",
            digest(i.cookie()),
            Utc::now().timestamp_millis() as f64 / 1000.
        )
        .ok_or_else(|| error(401, "请先登录"))?;
    }
    Ok(())
}

pub async fn revoke(c: &mut Ctx, user: &str, id: Option<&str>) -> Result<()> {
    for row in rows!(
        c,
        "UPDATE access_tokens SET revoked_at=?
            WHERE user_id=?
            AND revoked_at IS NULL
            AND (?3 IS NULL OR id=?3) RETURNING id,name",
        now(),
        user,
        id
    ) {
        c.audit(
            "token_revoked",
            &format!("{} ({})", row.s("name"), row.s("id")),
            row.s("id"),
        )
        .await?;
    }
    Ok(())
}

async fn tokens(c: &mut Ctx, i: &Input) -> Result<V> {
    let user = c.me.s("id").to_owned();
    if i.op == Op::RevokeToken {
        revoke(c, &user, Some(&i.id)).await?;
        return Ok(ok());
    }
    let mut spaces = rows!(
        c,
        "SELECT w.id,w.name
            FROM workspaces w
            JOIN effective_members m ON m.workspace_id=w.id
            WHERE m.user_id=?
            AND m.role='owner'
            ORDER BY w.name",
        &user
    );
    let mut projects = rows!(
        c,
        "SELECT p.id,p.name,p.workspace_id,w.name workspace_name,m.role
            FROM projects p
            JOIN workspaces w ON w.id=p.workspace_id
            JOIN effective_members m ON m.workspace_id=w.id
            WHERE m.user_id=?
            AND p.deleted_at IS NULL
            ORDER BY w.name,p.name",
        &user
    );
    if i.op == Op::TokenIdentity {
        spaces.retain(|v| c.token.has("workspace_ids", v.s("id")));
        projects.retain(|v| c.allowed(v.s("id")));
        return Ok(json!({
            "username": c.me["username"],
            "workspaces": spaces,
            "projects": projects,
            "scopes": c.token["scopes"],
            "expires_at": c.token["expires_at"]
        }));
    }
    if i.op == Op::ListTokens {
        let tokens = rows!(
            c,
            "SELECT id,user_id,name,workspace_ids,project_ids,scopes,expires_at,created_at,last_used_at,revoked_at
                FROM access_tokens
                WHERE user_id=?
                ORDER BY created_at DESC",
            &user
        );
        return Ok(json!({"workspaces": spaces,"projects": projects,"tokens": tokens}));
    }
    let b = &i.body;
    let w = b.list("workspace_ids");
    let p = b.list("project_ids");
    let mut scopes = vec![json!("read")];
    for scope in b.list("scopes") {
        if !scopes.contains(scope) {
            scopes.push(scope.clone());
        }
    }
    let create = b.has("scopes", "workspace:create");
    let project = b.has("scopes", "project:create");
    valid(
        (!w.is_empty() || !p.is_empty() || create)
            && (w.is_empty() || project)
            && (!project || create || !w.is_empty()),
    )?;
    check(
        w.iter().all(|k| spaces.iter().any(|s| s["id"] == *k))
            && p.iter().all(|k| projects.iter().any(|s| s["id"] == *k)),
        403,
        "不能授权未拥有的空间或不可访问的项目",
    )?;
    let expiry = match b.get("expires_at") {
        None => Some(stamp(Utc::now() + TimeDelta::days(90))),
        Some(V::Null) => None,
        _ => {
            let t = b
                .s("expires_at")
                .parse::<DateTime<Utc>>()
                .map_err(|_| error(422, "日期格式无效"))?;
            check(t > Utc::now(), 422, "到期时间必须晚于当前时间")?;
            Some(stamp(t))
        }
    };
    let key = format!("kt_{}", secret());
    let mut row = c
        .insert(
            "access_tokens",
            json!({
                "user_id": user,
                "name": b["name"],
                "workspace_ids": w,
                "project_ids": p,
                "scopes": scopes,
                "expires_at": expiry,
                "token_hash": digest(&key),
                "revoked_at": null,
                "last_used_at": null
            }),
        )
        .await?
        .without(&["token_hash"]);
    c.audit(
        "token_created",
        &format!("{} ({})", row.s("name"), row.s("id")),
        row.s("id"),
    )
    .await?;
    row["token"] = json!(key);
    Ok(row)
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let b = &i.body;
    match i.op {
        Op::AuthStatus => {
            let mut result = json!({
                "initialized": count!(c,"SELECT count(*) FROM users")>0,
                "server_time": now(),
                "festivals_enabled": system::limits(c).await?["festivals_enabled"]
            });
            if let Some((id, created)) = i.header("x-knowtrace-previous-account").split_once('/')
                && count!(
                    c,
                    "SELECT count(*) FROM users WHERE id=? AND created_at=? AND deleted_at IS NOT NULL",
                    id,
                    created
                ) > 0
            {
                result["deleted_account"] = json!(id)
            }
            return Ok(result);
        }
        Op::Profile => {
            let mut profile = c.me.clone().without(&["password_hash"]);
            profile["appearance"] = optional!(
                c,
                "SELECT body FROM appearance_preferences WHERE user_id=?",
                c.me.s("id")
            )
            .map(|row| row["body"].clone())
            .unwrap_or_else(|| json!({"enabled":true,"motion":true,"dismissed":null}));
            return Ok(profile);
        }
        Op::SetAppearance => {
            exec!(
                c,
                "INSERT INTO appearance_preferences(id,user_id,created_at,body) VALUES(?,?,?,?)
                 ON CONFLICT(user_id) DO UPDATE SET body=excluded.body",
                uid(),
                c.me.s("id"),
                now(),
                b.to_string()
            );
            return Ok(b.clone());
        }
        Op::Setup | Op::Login => {
            let user = b.s("username");
            if i.op == Op::Setup {
                check(
                    count!(c, "SELECT count(*) FROM users") == 0,
                    403,
                    "系统已初始化",
                )?;
                let password = security::new_password(c, user, b.s("password")).await?;
                c.me = c
                    .insert(
                        "users",
                        json!({
                            "username": user,
                            "password_hash": password,
                            "is_admin": true,
                            "is_active": true,
                            "deleted_at": null
                        }),
                    )
                    .await?;
            } else {
                c.me = security::login(c, i).await?;
            }
            let token = secret();
            let age = system::limits(c).await?["session_expire_hours"]
                .as_i64()
                .unwrap()
                * 3600;
            let time = Utc::now().timestamp_millis() as f64 / 1000.;
            exec!(c, "DELETE FROM sessions WHERE expires<=?", time);
            exec!(
                c,
                "INSERT INTO sessions(id,user_id,created_at,expires) VALUES(?,?,?,?)",
                digest(&token),
                c.me.s("id"),
                now(),
                time + age as f64
            );
            let secure = if c.cfg.secure_cookie { "; Secure" } else { "" };
            c.headers.insert(
                "set-cookie",
                format!(
                    "session={token}; Path=/; Max-Age={age}; HttpOnly; SameSite=Strict{secure}"
                )
                .parse()?,
            );
            let id = c.me.s("id").to_owned();
            c.audit("login", user, &id).await?;
            contributions::grant_actor(c).await?;
            return Ok(c.me.clone().without(&["password_hash"]));
        }
        Op::ChangePassword => {
            check(
                verify(b.s("old_password"), c.me.s("password_hash")).await?,
                403,
                "原密码错误",
            )?;
            let id = c.me.s("id").to_owned();
            let user = c.me.s("username").to_owned();
            exec!(
                c,
                "UPDATE users SET password_hash=? WHERE id=?",
                security::new_password(c, &user, b.s("password")).await?,
                &id
            );
            exec!(c, "DELETE FROM sessions WHERE user_id=?", &id);
            c.audit("password_changed", &user, &id).await?;
        }
        Op::Logout => {
            exec!(c, "DELETE FROM sessions WHERE id=?", digest(i.cookie()));
        }
        _ => return tokens(c, i).await,
    }
    c.headers.insert(
        "set-cookie",
        "session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict".parse()?,
    );
    Ok(ok())
}
