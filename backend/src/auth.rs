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
            Op::RoomImages
            | Op::ReadRoomImage
            | Op::SaveRoomImage
            | Op::Rooms
            | Op::JoinRoom
            | Op::LeaveRoom
            | Op::RoomMembers
            | Op::RoomMessages
            | Op::RoomEvents
            | Op::ReadRoomThrough => "room:read",
            Op::UploadRoomImage | Op::SendRoomMessage | Op::PublishRoomKnowledge => "room:send",
            Op::CreateRoom | Op::ArchiveRoom | Op::UnarchiveRoom => "room:manage",
            Op::AddContext | Op::EditContext | Op::RemoveContext | Op::ContextHistory => {
                "context:manage"
            }
            Op::SharedDocument
            | Op::ReadContext
            | Op::ContextChanges
            | Op::Documents
            | Op::Tags
            | Op::ReadDocument
            | Op::Activity
            | Op::History
            | Op::Snapshot
            | Op::Backlinks
            | Op::Notes
            | Op::Search
            | Op::Folders
            | Op::Files
            | Op::TokenIdentity => "read",
            Op::Annotations | Op::Annotation | Op::DocumentAnnotations => "annotation:read",
            Op::CreateAnnotation | Op::EditAnnotation | Op::DeleteAnnotation => "annotation:manage",
            Op::CreateDocument => "doc:create",
            Op::MoveDocument | Op::UpdateDocument => "doc:update",
            Op::TrashDocument => "doc:delete",
            Op::MoveFolder | Op::CreateFolder | Op::EditFolder | Op::RemoveFolder => {
                "folder:manage"
            }
            Op::DeleteNote => "memo:delete",
            Op::NewNote | Op::EditNote | Op::Convert => "memo:manage",
            Op::DocumentImages | Op::ReadDocumentImage => "doc:image",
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
        // 只在本次请求中展开授权，不能把动态范围写回指定项目清单。
        let effective = one!(
            c,
            "SELECT json_group_array(p.id) AS project_ids
            FROM projects p JOIN effective_members m ON m.workspace_id=p.workspace_id
            WHERE m.user_id=? AND p.deleted_at IS NULL AND
            (p.id IN (SELECT value FROM json_each(?)) OR
             p.workspace_id IN (SELECT value FROM json_each(?)))",
            token.s("user_id"),
            token["project_ids"].to_string(),
            token["access_workspace_ids"].to_string()
        );
        token["project_ids"] = effective["project_ids"].clone();
        if i.headers.contains_key("x-knowtrace-project") {
            let p = i.header("x-knowtrace-project");
            check(token.has("project_ids", p), 404, "项目不可用")?;
            // 防止身份查询后、实际读写前项目被转移到另一授权空间。
            if i.headers.contains_key("x-knowtrace-workspace") {
                let workspace = i.header("x-knowtrace-workspace");
                check(
                    count!(
                        c,
                        "SELECT count(*) FROM projects WHERE id=? AND workspace_id=?",
                        p,
                        workspace
                    ) == 1,
                    409,
                    "项目所属空间已变更，请重新确认仓库绑定",
                )?;
            }
            // 只有以绑定项目为消费方的只读范围解析可以保留其他已授权来源。
            let scoped = match i.op {
                Op::Search => i.params["project_id"] == p && i.params["scope"].is_string(),
                Op::ReadContext | Op::ContextChanges | Op::SharedDocument => i.id == p,
                _ => false,
            };
            if !scoped {
                token["project_ids"] = json!([p]);
            }
        }
        c.token = token;
        c.require(scope)?;
        if scope == "doc:image" {
            c.require("read")?;
        }
        if scope.starts_with("room:") {
            c.require("room:read")?;
        }
        if scope.starts_with("annotation:") {
            c.require("read")?;
            c.require("annotation:read")?;
        }
        check(
            i.params["trash"] != true
                && i.params["draft"] != true
                && i.params["draft_id"].is_null()
                && i.params["draft_version"].is_null(),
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
        let label = format!("{} ({})", row.s("name"), row.s("id"));
        if id.is_some() {
            c.audit("token_revoked", &label, row.s("id")).await?;
        } else {
            c.audit_only("token_revoked", &label, row.s("id")).await?;
        }
    }
    Ok(())
}

/// 只提取名称和授权差异，审计记录不包含凭证或密钥摘要。
fn grant_difference(source: &V, other: &V) -> Vec<String> {
    let mut changes = Vec::new();
    if source["name"] != other["name"] {
        changes.push(format!("名称 · {}", source.s("name")));
    }
    for (key, label) in [
        ("project_ids", "项目"),
        ("workspace_ids", "可建项目"),
        ("access_workspace_ids", "动态空间"),
        ("scopes", "操作"),
    ] {
        for value in source.list(key).iter().filter_map(V::as_str) {
            if !other.has(key, value) {
                changes.push(format!("{label} · {value}"));
            }
        }
    }
    changes
}

/// 编辑当前用户的有效令牌。用授权版本防止覆盖其他窗口或自动追加的授权。
async fn update_token(c: &mut Ctx, i: &Input, scopes: &[V]) -> Result<V> {
    let user = c.me.s("id").to_owned();
    let b = &i.body;
    let before = optional!(
        c,
        "SELECT name,project_ids,workspace_ids,access_workspace_ids,scopes FROM access_tokens
         WHERE id=? AND user_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)",
        &i.id,
        &user,
        now()
    )
    .ok_or_else(|| error(404, "令牌不存在或已失效"))?;
    let after = optional!(
        c,
        "UPDATE access_tokens SET name=?,project_ids=?,workspace_ids=?,access_workspace_ids=?,
             scopes=?,version=version+1
         WHERE id=? AND user_id=? AND version=? AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at>?)
         RETURNING id,name,version,project_ids,workspace_ids,access_workspace_ids,scopes,expires_at",
        b.s("name"),
        b["project_ids"].to_string(),
        b["workspace_ids"].to_string(),
        b["access_workspace_ids"].to_string(),
        json!(scopes).to_string(),
        &i.id,
        &user,
        b["version"].as_i64(),
        now()
    ).ok_or_else(|| error(409, "授权已变更或令牌已失效，请重新打开编辑窗口核对"))?;
    let context = json!({
        "added": grant_difference(&after, &before),
        "removed": grant_difference(&before, &after)
    });
    if context.list("added").is_empty() && context.list("removed").is_empty() {
        return Ok(after);
    }
    c.audit_with_context(
        "token_updated",
        &format!("{} ({})", after.s("name"), i.id),
        &i.id,
        Some(context),
    )
    .await?;
    Ok(after)
}

async fn tokens(c: &mut Ctx, i: &Input) -> Result<V> {
    let user = c.me.s("id").to_owned();
    if i.op == Op::RevokeToken {
        revoke(c, &user, Some(&i.id)).await?;
        return Ok(ok());
    }
    let directory = i.op == Op::ListTokens;
    let access_spaces = rows!(
        c,
        "SELECT w.id,w.name,m.role,CASE WHEN ? THEN w.description END description FROM workspaces w
        JOIN effective_members m ON m.workspace_id=w.id WHERE m.user_id=? ORDER BY w.name",
        directory,
        &user
    );
    let mut spaces: Vec<_> = access_spaces
        .iter()
        .filter(|space| space["role"] == "owner")
        .map(|space| json!({"id":space["id"],"name":space["name"]}))
        .collect();
    // 身份查询默认省略描述。只有可读项目才能附带所属空间描述。
    let all = directory || i.params["include_descriptions"] == true;
    let target = i.params.s("description_project");
    let mut projects = rows!(
        c,
        "SELECT p.id,p.name,p.workspace_id,w.name workspace_name,m.role,
            CASE WHEN ?1 OR p.id=?2 OR p.name=?2 THEN p.description END description,
            CASE WHEN ?1 OR p.id=?2 OR p.name=?2 THEN w.description END workspace_description
            FROM projects p
            JOIN workspaces w ON w.id=p.workspace_id
            JOIN effective_members m ON m.workspace_id=w.id
            WHERE m.user_id=?3
            AND p.deleted_at IS NULL
            AND (?4 IS NULL OR p.id IN (SELECT value FROM json_each(?4)))
            ORDER BY w.name,p.name",
        all,
        target,
        &user,
        c.token
            .is_object()
            .then(|| c.token["project_ids"].to_string())
    );
    if i.op == Op::TokenIdentity {
        spaces.retain(|v| c.token.has("workspace_ids", v.s("id")));
        for project in &mut projects {
            if let Some(fields) = project.as_object_mut() {
                fields.retain(|_, v| !v.is_null());
            }
        }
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
            "SELECT id,user_id,name,workspace_ids,access_workspace_ids,version,project_ids,scopes,expires_at,created_at,last_used_at,revoked_at
                FROM access_tokens
                WHERE user_id=?
                ORDER BY created_at DESC",
            &user
        );
        return Ok(
            json!({"workspaces": spaces,"access_workspaces":access_spaces,"projects": projects,"tokens": tokens}),
        );
    }
    let b = &i.body;
    let dynamic = b.list("access_workspace_ids");
    let w = b.list("workspace_ids");
    let p = b.list("project_ids");
    let mut scopes = vec![json!("read")];
    for scope in b.list("scopes") {
        if !scopes.contains(scope) {
            scopes.push(scope.clone());
        }
    }
    check(
        !b.has("scopes", "annotation:manage") || b.has("scopes", "annotation:read"),
        422,
        "管理个人批注需要同时授权读取个人批注",
    )?;
    check(
        !(b.has("scopes", "room:manage") || b.has("scopes", "room:send"))
            || b.has("scopes", "room:read"),
        422,
        "发言和管理协作室需要同时授权查看协作室",
    )?;
    let create = b.has("scopes", "workspace:create");
    let project = b.has("scopes", "project:create");
    valid(
        (!dynamic.is_empty() || !w.is_empty() || !p.is_empty() || create)
            && (w.is_empty() || project)
            && (!project || create || !w.is_empty()),
    )?;
    check(
        dynamic
            .iter()
            .all(|k| access_spaces.iter().any(|s| s["id"] == *k))
            && w.iter().all(|k| spaces.iter().any(|s| s["id"] == *k))
            && p.iter().all(|k| projects.iter().any(|s| s["id"] == *k)),
        403,
        "所选授权范围超出当前账号权限",
    )?;
    if i.op == Op::UpdateToken {
        return update_token(c, i, &scopes).await;
    }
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
                "access_workspace_ids": dynamic,
                "version": 1,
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
            let limits = system::limits(c).await?;
            let mut result = json!({
                "initialized": count!(c,"SELECT count(*) FROM users")>0,
                "server_time": now(),
                "festivals_enabled": limits["festivals_enabled"],
                "share_branding_enabled": limits["share_branding_enabled"]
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
            if system::limits(c).await?["badges_enabled"] == true {
                profile["avatar_frame"] = contributions::avatar_frame(c, profile.s("id")).await?;
            }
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
