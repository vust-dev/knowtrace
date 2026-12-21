use super::*;
use spaces::{label, set_member};
const ROLES: &str = "SELECT r.*,
     (SELECT json_group_array(user_id)
    FROM role_users
    WHERE role_id=r.id) user_ids,
     (SELECT json_group_object(workspace_id,level)
    FROM role_grants
    WHERE role_id=r.id) grants
    FROM roles r";

async fn checked_role(c: &mut Ctx, id: &str, version: &V) -> Result<V> {
    let role = one!(c, &format!("{ROLES} WHERE r.id=?"), id);
    check(role["version"] == *version, 409, "角色已变更，请刷新后重试")?;
    for w in role["grants"].as_object().unwrap().keys() {
        c.access(w, "owner").await?;
    }
    Ok(role)
}

async fn assign_roles(c: &mut Ctx, user: &V, changes: &V, selected: &[V]) -> Result<()> {
    let u = user.s("id");
    if let Some(map) = changes.as_object() {
        for (rid, version) in map {
            let role = checked_role(c, rid, version).await?;
            let add = selected.iter().any(|v| v == rid);
            if role.has("user_ids", u) == add {
                continue;
            }
            if add {
                c.insert("role_users", json!({"user_id": u,"role_id": rid}))
                    .await?;
            } else {
                exec!(
                    c,
                    "DELETE FROM role_users WHERE role_id=? AND user_id=?",
                    rid,
                    u
                );
            }
            exec!(c, "UPDATE roles SET version=version+1 WHERE id=?", rid);
            c.audit(
                if add { "role_joined" } else { "role_left" },
                &format!("{} / {}", user.s("username"), role.s("name")),
                &format!("{u}/{rid}"),
            )
            .await?;
        }
    }
    shares::invalidate(c).await
}

async fn summary(c: &mut Ctx, r: &V) -> Result<String> {
    let mut users = vec![];
    let mut workspaces = vec![];
    for u in r.list("user_ids") {
        users.push(
            c.account(u.as_str().unwrap())
                .await?
                .s("username")
                .to_owned(),
        );
    }
    for (w, role) in r["grants"].as_object().unwrap() {
        let row = one!(c, "SELECT name FROM workspaces WHERE id=?", w);
        workspaces.push(format!(
            "{}（{}）",
            row.s("name"),
            label(role.as_str().unwrap())
        ));
    }
    Ok(format!(
        "{} · 用户：{} · 空间：{}",
        r.s("name"),
        users.join("、"),
        workspaces.join("、")
    ))
}

async fn roles(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let b = &i.body;
    if i.op == Op::Roles {
        return Ok(V::Array(rows!(c, &format!("{ROLES} ORDER BY r.name"))));
    }
    let name = b.s("name");
    let mut before = String::new();
    let create = i.op == Op::CreateRole;
    let rid = if create {
        c.insert("roles", json!({"version": 1,"name": name}))
            .await?
            .s("id")
            .to_owned()
    } else {
        let delete = i.op == Op::DeleteRole;
        let role = checked_role(
            c,
            id,
            if delete {
                &i.params["version"]
            } else {
                &b["version"]
            },
        )
        .await?;
        before = summary(c, &role).await?;
        if delete {
            c.audit("role_deleted", &before, id).await?;
            exec!(c, "DELETE FROM roles WHERE id=?", id);
            shares::invalidate(c).await?;
            return Ok(ok());
        }
        before += " → ";
        exec!(
            c,
            "UPDATE roles SET name=?,version=version+1 WHERE id=?",
            name,
            id
        );
        exec!(c, "DELETE FROM role_grants WHERE role_id=?", id);
        exec!(c, "DELETE FROM role_users WHERE role_id=?", id);
        id.to_owned()
    };
    if let Some(map) = b["grants"].as_object() {
        for (w, level) in map {
            c.access(w, "owner").await?;
            c.insert(
                "role_grants",
                json!({"workspace_id": w,"role_id": rid,"level": level}),
            )
            .await?;
        }
    }
    for u in b.list("user_ids") {
        let user = c.account(u.as_str().unwrap()).await?;
        check(
            user["is_admin"] != true,
            400,
            "系统管理员请使用空间直接授权",
        )?;
        exec!(
            c,
            "INSERT OR IGNORE INTO role_users(id,created_at,user_id,role_id) VALUES(?,?,?,?)",
            uid(),
            now(),
            u.as_str(),
            &rid
        );
    }
    let role = one!(c, &format!("{ROLES} WHERE r.id=?"), &rid);
    before += &summary(c, &role).await?;
    c.audit(
        if create {
            "role_created"
        } else {
            "role_updated"
        },
        &before,
        &rid,
    )
    .await?;
    shares::invalidate(c).await?;
    Ok(role)
}

async fn blockers(c: &mut Ctx, id: &str) -> Result<Vec<V>> {
    Ok(rows!(
        c,
        "SELECT w.id, w.name FROM members m
         JOIN workspaces w ON w.id=m.workspace_id
         WHERE m.user_id=? AND m.role='owner' AND NOT EXISTS (
             SELECT 1 FROM members other
             JOIN users u ON u.id=other.user_id
             WHERE other.workspace_id=m.workspace_id AND other.user_id!=m.user_id
             AND other.role='owner' AND u.is_active AND u.deleted_at IS NULL
         )
         ORDER BY w.name, w.id",
        id
    ))
}

async fn delete_plan(c: &mut Ctx, u: &V, blocked: &[V]) -> Result<(V, Vec<V>)> {
    let id = u.s("id");
    let roles = rows!(
        c,
        "SELECT role_id FROM role_users WHERE user_id=? ORDER BY role_id",
        id
    );
    let members = rows!(
        c,
        "SELECT workspace_id,role FROM members WHERE user_id=? ORDER BY workspace_id",
        id
    );
    let drafts = rows!(
        c,
        "SELECT id,updated_at FROM drafts WHERE created_by=? ORDER BY id",
        id
    );
    let mut files = vec![];
    for file in rows!(
        c,
        "SELECT id,original_filename FROM attachments WHERE created_by=? AND draft_id IS NOT NULL ORDER BY id",
        id
    ) {
        if !files::referenced(c, file.s("id"), None, Some(id)).await? {
            files.push(file);
        }
    }
    let token = digest(json!([id, u["is_active"], roles, members, drafts, files]).to_string());
    let docs = count!(
        c,
        "SELECT count(*) FROM document_revisions WHERE revision_number=1 AND created_by=?",
        id
    );
    let revisions = count!(
        c,
        "SELECT count(*) FROM document_revisions WHERE created_by=?",
        id
    );
    let attachments = count!(
        c,
        "SELECT count(*) FROM attachments WHERE draft_id IS NULL AND created_by=?",
        id
    );
    let memos = count!(c, "SELECT count(*) FROM memos WHERE created_by=?", id);
    Ok((
        json!({
            "token": token,
            "blocked_spaces": blocked,
            "roles": roles.len(),
            "memberships": members.len(),
            "drafts": drafts.len(),
            "draft_files": files.len(),
            "documents": docs,
            "revisions": revisions,
            "attachments": attachments,
            "memos": memos
        }),
        files,
    ))
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let b = &i.body;
    if matches!(i.op, Op::SpaceRoles | Op::RevokeSpaceRole) {
        c.access(id, "owner").await?;
        if i.op == Op::SpaceRoles {
            return Ok(V::Array(rows!(
                c,
                "SELECT r.id,r.name,r.version,g.level
                    FROM roles r
                    JOIN role_grants g ON g.role_id=r.id
                    WHERE g.workspace_id=?
                    ORDER BY r.name",
                id
            )));
        }
        let rid = i.params.s("role_id");
        let row = optional!(
            c,
            "SELECT w.name workspace,r.name
            FROM role_grants g
            JOIN roles r ON r.id=g.role_id
            JOIN workspaces w ON w.id=g.workspace_id
            WHERE g.workspace_id=?
            AND g.role_id=?
            AND r.version=?",
            id,
            rid,
            i.params["version"].as_i64()
        )
        .ok_or_else(|| error(409, "授权已变更，请刷新后重试"))?;
        exec!(
            c,
            "DELETE FROM role_grants WHERE workspace_id=? AND role_id=?",
            id,
            rid
        );
        exec!(c, "UPDATE roles SET version=version+1 WHERE id=?", rid);
        c.audit(
            "space_role_removed",
            &format!("{} / {}", row.s("workspace"), row.s("name")),
            &format!("{id}/{rid}"),
        )
        .await?;
        shares::invalidate(c).await?;
        return Ok(ok());
    }
    c.admin()?;
    if matches!(
        i.op,
        Op::Roles | Op::CreateRole | Op::UpdateRole | Op::DeleteRole
    ) {
        return roles(c, i).await;
    }
    if i.op == Op::Users {
        let mut users = rows!(
            c,
            "SELECT id,username,created_at,deleted_at,is_active,is_admin,avatar
                FROM users_with_avatar
                WHERE deleted_at IS NULL
                ORDER BY created_at"
        );
        for u in &mut users {
            let target = u.s("id").to_owned();
            let mut direct = json!({});
            let mut grants = json!({});
            for row in rows!(
                c,
                "SELECT e.workspace_id,e.role,m.role direct_role
                    FROM effective_members e
                    JOIN effective_members a ON a.workspace_id=e.workspace_id
                    LEFT JOIN members m ON m.workspace_id=e.workspace_id
                    AND m.user_id=e.user_id
                    WHERE a.user_id=?
                    AND a.role='owner'
                    AND e.user_id=?",
                c.me.s("id"),
                &target
            ) {
                grants[row.s("workspace_id")] = row["role"].clone();
                if !row["direct_role"].is_null() {
                    direct[row.s("workspace_id")] = row["direct_role"].clone();
                }
            }
            u["direct_grants"] = direct;
            u["grants"] = grants;
            u["handover_spaces"] = V::Array(if u["is_admin"] == true {
                vec![]
            } else {
                blockers(c, &target).await?
            });
        }
        return Ok(V::Array(users));
    }
    if i.op == Op::CreateUser {
        let username = b.s("username");
        let password = security::new_password(c, username, b.s("password")).await?;
        let user = c
            .insert(
                "users",
                json!({
                    "username": username,
                    "password_hash": password,
                    "is_admin": false,
                    "is_active": true,
                    "deleted_at": null
                }),
            )
            .await?
            .without(&["password_hash"]);
        c.audit("user_created", username, user.s("id")).await?;
        if let Some(map) = b["role_versions"].as_object() {
            let selected = map.keys().map(|k| json!(k)).collect::<Vec<_>>();
            assign_roles(c, &user, &b["role_versions"], &selected).await?;
        }
        return Ok(user);
    }
    let mut u = c.account(id).await?.without(&["password_hash"]);
    check(u["is_admin"] != true, 403, "不能修改管理员授权或状态")?;
    let username = u.s("username").to_owned();
    if i.op == Op::AssignRoles {
        assign_roles(c, &u, &b["changes"], b.list("selected")).await?;
        return Ok(ok());
    }
    let blocked = blockers(c, id).await?;
    if i.op == Op::TransferOwnership {
        let successors = &b["successors"];
        check(
            blocked.len() == successors.as_object().unwrap().len()
                && blocked.iter().all(|w| successors.get(w.s("id")).is_some()),
            409,
            "待交接空间已变化，请刷新后重新确认",
        )?;
        for w in blocked {
            let wid = w.s("id");
            let next = successors.s(wid);
            let owner = c.account(next).await?;
            check(
                next != id && owner["is_active"] == true,
                400,
                "请指定另一位在用用户接手",
            )?;
            set_member(c, wid, next, "owner").await?;
            set_member(c, wid, id, "remove").await?;
            c.audit(
                "workspace_transferred",
                &format!("{} · {username} → {}", w.s("name"), owner.s("username")),
                &format!("{wid}/{id}/{next}"),
            )
            .await?;
        }
        shares::invalidate(c).await?;
        return Ok(ok());
    }
    if i.op == Op::DeletionPreview {
        return Ok(delete_plan(c, &u, &blocked).await?.0);
    }
    anyhow::ensure!(
        matches!(i.op, Op::UpdateUser | Op::DeleteUser),
        "unexpected account operation"
    );
    let active = i.op == Op::UpdateUser && b["is_active"] == true;
    if !active {
        let names = blocked
            .iter()
            .map(|w| w.s("name"))
            .collect::<Vec<_>>()
            .join("、");
        check(
            blocked.is_empty(),
            409,
            &format!("请先为工作空间「{names}」指定接手人"),
        )?;
        auth::revoke(c, id, None).await?;
    }
    exec!(c, "DELETE FROM sessions WHERE user_id=?", id);
    if i.op == Op::UpdateUser {
        exec!(c, "UPDATE users SET is_active=? WHERE id=?", active, id);
        u["is_active"] = json!(active);
        c.audit(if active { "enabled" } else { "disabled" }, &username, id)
            .await?;
        shares::invalidate(c).await?;
        return Ok(u);
    }
    check(b["username"] == username, 400, "请输入完整用户名确认删除")?;
    let (plan, files) = delete_plan(c, &u, &blocked).await?;
    check(
        plan["token"] == b["token"],
        409,
        "账号授权或草稿已变化，请重新确认删除范围",
    )?;
    exec!(
        c,
        "UPDATE roles SET version=version+1 WHERE id IN (SELECT role_id FROM role_users WHERE user_id=?)",
        id
    );
    exec!(c, "DELETE FROM role_users WHERE user_id=?", id);
    exec!(c, "DELETE FROM members WHERE user_id=?", id);
    exec!(c, "DELETE FROM drafts WHERE created_by=?", id);
    exec!(c, "DELETE FROM appearance_preferences WHERE user_id=?", id);
    exec!(c, "DELETE FROM user_default_workspaces WHERE user_id=?", id);
    exec!(
        c,
        "DELETE FROM workspace_default_projects WHERE user_id=?",
        id
    );
    exec!(c, "DELETE FROM user_avatars WHERE user_id=?", id);
    for file in files {
        files::remove(c, &file, false).await?;
    }
    exec!(
        c,
        "UPDATE users SET is_active=0,password_hash='',deleted_at=? WHERE id=?",
        now(),
        id
    );
    c.audit(
        "user_deleted",
        &format!(
            "{username} · 移除 {} 个角色关联、{} 项直接授权，清理 {} 篇草稿、{} 个草稿附件",
            plan["roles"], plan["memberships"], plan["drafts"], plan["draft_files"]
        ),
        id,
    )
    .await?;
    shares::invalidate(c).await?;
    Ok(ok())
}
