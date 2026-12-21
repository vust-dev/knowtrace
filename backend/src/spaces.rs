use super::*;

pub fn label(role: &str) -> &'static str {
    match role {
        "owner" => "所有者",
        "editor" => "编辑者",
        "viewer" => "只读",
        _ => "无直接授权",
    }
}

pub async fn set_member(c: &mut Ctx, w: &str, u: &str, role: &str) -> Result<()> {
    if role == "owner" {
        names::add_owner(c, w, u).await?;
    }
    if role == "remove" {
        exec!(
            c,
            "DELETE FROM members WHERE user_id=? AND workspace_id=?",
            u,
            w
        );
    } else {
        exec!(
            c,
            "INSERT INTO members(id,created_at,user_id,workspace_id,role) VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=excluded.role",
            uid(),
            now(),
            u,
            w,
            role
        );
    }
    Ok(())
}

/// 旧客户端仅提交名称时保留描述，审计只记录变更类型，不复制描述正文。
async fn edit_details(c: &mut Ctx, i: &Input, current: V) -> Result<V> {
    let (kind, sql) = match i.op {
        Op::RenameSpace => (
            "workspace",
            "UPDATE workspaces SET name=?,description=? WHERE id=? RETURNING *",
        ),
        Op::RenameProject => (
            "project",
            "UPDATE projects SET name=?,description=? WHERE id=? RETURNING *",
        ),
        _ => unreachable!(),
    };
    let old = current.s("name");
    let name = i.body.s("name");
    let description = i.body["description"]
        .as_str()
        .unwrap_or(current.s("description"));
    let changed = description != current.s("description");
    if old == name && !changed {
        return Ok(current);
    }
    if old != name {
        // 名称比较值未变时不扩大旧冲突，允许调整显示大小写。
        if !names::compare(old, name).is_eq() {
            match i.op {
                Op::RenameSpace => names::rename_space(c, &i.id, name).await?,
                Op::RenameProject => names::project(c, i, current.s("workspace_id"), name).await?,
                _ => unreachable!(),
            }
        }
        c.audit(
            &format!("{kind}_renamed"),
            &format!("{old} → {name}"),
            &i.id,
        )
        .await?;
    }
    if changed {
        c.audit(&format!("{kind}_description_updated"), name, &i.id)
            .await?;
    }
    Ok(one!(c, sql, name, description, &i.id))
}

/// 切换默认空间只更新本人偏好，不改动各空间内已经选好的项目。
async fn set_default_workspace(c: &mut Ctx, i: &Input) -> Result<V> {
    c.access(&i.id, "viewer").await?;
    if i.body["enabled"] == true {
        exec!(
            c,
            "INSERT INTO user_default_workspaces(id,created_at,user_id,workspace_id)
             VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET workspace_id=excluded.workspace_id",
            uid(),
            now(),
            c.me.s("id"),
            &i.id
        );
    } else {
        exec!(
            c,
            "DELETE FROM user_default_workspaces WHERE user_id=? AND workspace_id=?",
            c.me.s("id"),
            &i.id
        );
    }
    Ok(ok())
}

/// 默认显示属于当前登录成员。关闭旧页面上的开关时，只撤销该行，避免清掉另一端的新选择。
async fn set_default_project(c: &mut Ctx, i: &Input) -> Result<V> {
    let workspace = &i.id;
    let project = i.body.s("project_id");
    c.access(workspace, "viewer").await?;
    check(
        count!(
            c,
            "SELECT EXISTS(SELECT 1 FROM projects WHERE workspace_id=? AND id=? AND deleted_at IS NULL)",
            workspace,
            project
        ) == 1,
        404,
        "项目已不可用，请刷新项目列表",
    )?;
    if i.body["enabled"] == true {
        exec!(
            c,
            "INSERT INTO workspace_default_projects(id, created_at, user_id, workspace_id, project_id)
             VALUES(?,?,?,?,?) ON CONFLICT(user_id, workspace_id) DO UPDATE SET project_id=excluded.project_id",
            uid(), now(), c.me.s("id"), workspace, project
        );
    } else {
        exec!(
            c,
            "DELETE FROM workspace_default_projects WHERE user_id=? AND workspace_id=? AND project_id=?",
            c.me.s("id"),
            workspace,
            project
        );
    }
    Ok(ok())
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let user = c.me.s("id").to_owned();
    let b = &i.body;
    let name = b.s("name");
    let description = b.s("description");
    if c.token.is_object() && matches!(i.op, Op::CreateSpace | Op::CreateProject) {
        check(b.get("description").is_none(), 403, "访问令牌不能设置描述")?;
    }
    match i.op {
        Op::Spaces => Ok(V::Array(rows!(
            c,
            "SELECT w.*,m.role,w.id IS d.workspace_id AS is_default
                FROM workspaces w
                JOIN effective_members m ON w.id=m.workspace_id
                LEFT JOIN user_default_workspaces d ON d.user_id=m.user_id
                WHERE m.user_id=?
                ORDER BY w.created_at",
            &user
        ))),
        Op::SetDefaultWorkspace => set_default_workspace(c, i).await,
        Op::CreateSpace => {
            let w = c
                .insert(
                    "workspaces",
                    json!({"name": name,"sharing_enabled": false,"description": description}),
                )
                .await?;
            set_member(c, w.s("id"), &user, "owner").await?;
            if c.token.has("scopes", "project:create") {
                exec!(
                    c,
                    "UPDATE access_tokens SET version=version+1, workspace_ids=json_insert(workspace_ids,'$[#]',?) WHERE id=?",
                    w.s("id"),
                    c.token.s("id")
                );
            }
            c.audit("workspace_created", name, w.s("id")).await?;
            Ok(w)
        }
        Op::RenameSpace | Op::Members | Op::Assign => {
            c.access(id, "owner").await?;
            let w = one!(c, "SELECT * FROM workspaces WHERE id=?", id);
            let old = w.s("name");
            if i.op == Op::RenameSpace {
                return edit_details(c, i, w).await;
            }
            if i.op == Op::Members {
                return Ok(V::Array(rows!(
                    c,
                    "SELECT m.id,m.created_at,e.workspace_id,e.user_id,u.username,u.avatar,u.is_active,
                            e.role,m.role direct_role,
                            (SELECT json_group_array(json_object('name',r.name,'level',g.level) ORDER BY r.name)
                             FROM role_grants g
                             JOIN roles r ON r.id=g.role_id
                             JOIN role_users ru ON ru.role_id=r.id
                             WHERE g.workspace_id=e.workspace_id AND ru.user_id=e.user_id) sources
                     FROM effective_members e
                     JOIN users_with_avatar u ON u.id=e.user_id
                     LEFT JOIN members m ON m.workspace_id=e.workspace_id AND m.user_id=e.user_id
                     WHERE e.workspace_id=? ORDER BY u.username",
                    id
                )));
            }
            let username = b.s("username");
            let role = b.s("role");
            let target = optional!(
                c,
                "SELECT u.id,m.role
                FROM users u
                LEFT JOIN members m ON m.user_id=u.id
                AND m.workspace_id=?
                WHERE u.username=?
                AND u.deleted_at IS NULL
                AND u.id!=?",
                id,
                username,
                &user
            )
            .ok_or_else(|| error(400, "用户不存在或不能修改自己的权限"))?;
            let u = target.s("id");
            if target["role"] == "owner" && role != "owner" {
                check(
                    count!(
                        c,
                        "SELECT count(*)
                            FROM members m
                            JOIN users u ON u.id=m.user_id
                            WHERE m.workspace_id=?
                            AND m.user_id!=?
                            AND m.role='owner'
                            AND u.is_active",
                        id,
                        u
                    ) > 0,
                    409,
                    "请保留至少一位直接授权的在用空间所有者",
                )?;
            }
            if target["role"] == role || (target["role"].is_null() && role == "remove") {
                return Ok(ok());
            }
            set_member(c, id, u, role).await?;
            c.audit(
                &format!("member_{role}"),
                &format!(
                    "{old} / {username} · {} → {}",
                    label(target.s("role")),
                    label(role)
                ),
                &format!("{id}/{u}"),
            )
            .await?;
            shares::invalidate(c).await?;
            Ok(ok())
        }
        Op::TransferProject => transfer_project(c, i).await,
        Op::ProjectPurgePreview | Op::PurgeProject => purge_project(c, i).await,
        Op::PurgeWorkspace => purge_workspace(c, id, b.s("confirm_name")).await,
        Op::SetDefaultProject => set_default_project(c, i).await,
        Op::Projects => {
            let trash = i.params["trash"] == true;
            c.access(id, if trash { "owner" } else { "viewer" }).await?;
            Ok(V::Array(rows!(
                c,
                "SELECT p.*, p.id IS d.project_id AS is_default
                 FROM projects p LEFT JOIN workspace_default_projects d
                 ON d.workspace_id=p.workspace_id AND d.user_id=?
                 WHERE p.workspace_id=? AND (p.deleted_at IS NOT NULL)=? ORDER BY p.created_at",
                user,
                id,
                trash
            )))
        }
        Op::CreateProject => {
            check(
                c.token.is_null() || c.token.has("workspace_ids", id),
                404,
                "空间不可用",
            )?;
            c.access(id, "owner").await?;
            names::project(c, i, id, name).await?;
            let p = c
                .insert(
                    "projects",
                    json!({"workspace_id": id,"name": name,"deleted_at": null,"description": description}),
                )
                .await?;
            if c.token.is_object() {
                exec!(
                    c,
                    "UPDATE access_tokens SET version=version+1, project_ids=json_insert(project_ids,'$[#]',?) WHERE id=?",
                    p.s("id"),
                    c.token.s("id")
                );
            }
            c.audit("project_created", name, p.s("id")).await?;
            Ok(p)
        }
        Op::RenameProject | Op::RemoveProject | Op::RecoverProject => {
            let p = c.project(id, "owner", i.op == Op::RecoverProject).await?;
            let old = p.s("name");
            if i.op == Op::RenameProject {
                return edit_details(c, i, p).await;
            }
            let deleted = i.op == Op::RemoveProject;
            if !deleted && !p["deleted_at"].is_null() {
                names::project(c, i, p.s("workspace_id"), old).await?;
            }
            let row = one!(
                c,
                "UPDATE projects SET deleted_at=? WHERE id=? RETURNING *",
                deleted.then(now),
                id
            );
            if deleted {
                shares::invalidate(c).await?;
            }
            c.audit(
                if deleted {
                    "project_deleted"
                } else {
                    "project_recovered"
                },
                old,
                id,
            )
            .await?;
            Ok(row)
        }
        Op::Locate => {
            let row = if i.params["kind"] == "document" {
                one!(
                    c,
                    "SELECT project_id FROM documents WHERE id=? AND deleted_at IS NULL",
                    id
                )
            } else if i.params["kind"] == "room" {
                one!(c, "SELECT project_id FROM rooms WHERE id=?", id)
            } else {
                one!(c, "SELECT project_id FROM knowledge_folders WHERE id=?", id)
            };
            let p = c.project(row.s("project_id"), "viewer", false).await?;
            Ok(json!({"pid": p["id"],"wid": p["workspace_id"]}))
        }
        Op::Folders => {
            c.project(id, "viewer", false).await?;
            Ok(V::Array(rows!(
                c,
                "SELECT * FROM knowledge_folders WHERE project_id=? ORDER BY sort_order,name,id",
                id
            )))
        }
        Op::RemoveFolder => {
            let f = c.resource("knowledge_folders", id, "editor").await?;
            check(
                count!(
                    c,
                    "SELECT EXISTS(SELECT 1
                        FROM knowledge_folders
                        WHERE parent_id=?1
                        UNION ALL SELECT 1
                        FROM documents
                        WHERE folder_id=?1)",
                    id
                ) == 0,
                409,
                "请先移走目录中的文档（含回收站）和子目录",
            )?;
            exec!(c, "DELETE FROM knowledge_folders WHERE id=?", id);
            c.audit("folder_deleted", f.s("name"), id).await?;
            Ok(ok())
        }
        Op::CreateFolder | Op::EditFolder => {
            let create = i.op == Op::CreateFolder;
            let p = if create {
                c.project(id, "editor", false).await?;
                id.to_owned()
            } else {
                c.resource("knowledge_folders", id, "editor")
                    .await?
                    .s("project_id")
                    .to_owned()
            };
            let mut visited = HashSet::new();
            let mut parent = b["parent_id"].as_str().map(String::from);
            while let Some(k) = parent {
                check(
                    k != id && visited.insert(k.clone()),
                    400,
                    "不能形成目录循环",
                )?;
                let f = one!(
                    c,
                    "SELECT parent_id,project_id FROM knowledge_folders WHERE id=?",
                    k
                );
                check(f["project_id"] == p, 400, "不能跨项目移动")?;
                parent = f["parent_id"].as_str().map(String::from);
            }
            let old = if create {
                V::Null
            } else {
                one!(c, "SELECT * FROM knowledge_folders WHERE id=?", id)
            };
            if create
                || old["parent_id"] != b["parent_id"]
                || !names::compare(old.s("name"), name).is_eq()
            {
                names::folder(
                    c,
                    &p,
                    b["parent_id"].as_str(),
                    name,
                    (!create).then_some(id),
                )
                .await?;
            }
            let sort = if let Some(sort) = b["sort_order"].as_i64() {
                sort
            } else if !create && old["parent_id"] == b["parent_id"] {
                old["sort_order"].as_i64().context("目录排序无效")?
            } else {
                sqlx::query_scalar::<_,i64>("SELECT COALESCE(MAX(sort_order),0)+1 FROM knowledge_folders WHERE project_id=? AND parent_id IS ?")
                .bind(&p).bind(b["parent_id"].as_str()).fetch_one(&mut *c.tx).await?
            };
            if !create
                && old["name"] == name
                && old["parent_id"] == b["parent_id"]
                && old["sort_order"] == sort
            {
                return Ok(old);
            }
            let row = if create {
                c.insert("knowledge_folders",json!({"project_id": p,"parent_id": b["parent_id"],"name": name,"sort_order": sort})).await?
            } else {
                one!(
                    c,
                    "UPDATE knowledge_folders SET name=?,parent_id=?,sort_order=? WHERE id=? RETURNING *",
                    name,
                    b["parent_id"].as_str(),
                    sort,
                    id
                )
            };
            c.audit(
                if create {
                    "folder_created"
                } else {
                    "folder_updated"
                },
                name,
                row.s("id"),
            )
            .await?;
            Ok(row)
        }
        _ => unreachable!(),
    }
}

async fn purge_project(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let project = c.project(id, "owner", true).await?;
    check(
        !project["deleted_at"].is_null(),
        409,
        "只能彻底删除已移入回收站的项目",
    )?;
    if i.op == Op::ProjectPurgePreview {
        return Ok(one!(
            c,
            "SELECT name,deleted_at,
            (SELECT count(*) FROM knowledge_folders WHERE project_id=?1) AS folders,
            (SELECT count(*) FROM documents WHERE project_id=?1) AS documents,
            (SELECT count(*) FROM document_revisions r JOIN documents d ON d.id=r.document_id
              WHERE d.project_id=?1 AND r.id<>d.current_revision_id) AS history,
            (SELECT count(*) FROM memos WHERE project_id=?1) AS memos,
            (SELECT count(*) FROM attachments WHERE project_id=?1) AS attachments,
            (SELECT coalesce(sum(size),0) FROM attachments WHERE project_id=?1) AS attachment_bytes
            FROM projects WHERE id=?1",
            id
        ));
    }
    check(
        i.body["deleted_at"] == project["deleted_at"],
        409,
        "项目删除记录已变化，请重新确认",
    )?;
    check(
        i.body["confirm_name"] == project["name"],
        409,
        "项目名称不匹配，请重新确认",
    )?;

    exec!(c,"DELETE FROM search_index WHERE resource IN (
        SELECT id FROM documents WHERE project_id=?1
        UNION ALL SELECT id FROM document_revisions WHERE document_id IN (SELECT id FROM documents WHERE project_id=?1)
        UNION ALL SELECT id FROM memos WHERE project_id=?1
        UNION ALL SELECT id FROM attachments WHERE project_id=?1)",id);
    exec!(c, "DELETE FROM memos WHERE project_id=?", id);
    // Incoming citations have no foreign key. Keep the source Markdown unchanged.
    exec!(
        c,
        "DELETE FROM document_citations WHERE target_id IN (SELECT id FROM documents WHERE project_id=?)",
        id
    );
    exec!(
        c,
        "DELETE FROM drafts WHERE document_id IN (SELECT id FROM documents WHERE project_id=?)",
        id
    );
    exec!(
        c,
        "DELETE FROM document_revisions WHERE document_id IN (SELECT id FROM documents WHERE project_id=?)",
        id
    );
    exec!(c, "DELETE FROM documents WHERE project_id=?", id);
    exec!(c, "DELETE FROM knowledge_folders WHERE project_id=?", id);
    files::remove_project_attachments(c, id).await?;
    remove_project_grants(c, id).await?;
    exec!(c, "DELETE FROM projects WHERE id=?", id);
    c.audit("project_purged", project.s("name"), id).await?;
    Ok(ok())
}

async fn purge_workspace(c: &mut Ctx, id: &str, confirm_name: &str) -> Result<V> {
    c.access(id, "owner").await?;
    let space = one!(c, "SELECT name FROM workspaces WHERE id=?", id);
    check(
        confirm_name == space.s("name"),
        409,
        "空间名称不匹配，请重新确认",
    )?;
    check(
        count!(c, "SELECT count(*) FROM projects WHERE workspace_id=?", id) == 0,
        409,
        "请先清空空间中的项目和已删除项目",
    )?;
    exec!(
        c,
        "UPDATE roles SET version=version+1 WHERE id IN (SELECT role_id FROM role_grants WHERE workspace_id=?)",
        id
    );
    exec!(c, "DELETE FROM role_grants WHERE workspace_id=?", id);
    exec!(c, "DELETE FROM members WHERE workspace_id=?", id);
    exec!(
        c,
        "UPDATE access_tokens SET version=version+1,
            access_workspace_ids=(SELECT json_group_array(value) FROM json_each(access_workspace_ids) WHERE value<>?1),
            workspace_ids=(SELECT json_group_array(value) FROM json_each(workspace_ids) WHERE value<>?1)
         WHERE EXISTS (SELECT 1 FROM json_each(workspace_ids) WHERE value=?1)
            OR EXISTS (SELECT 1 FROM json_each(access_workspace_ids) WHERE value=?1)",
        id
    );
    exec!(c, "DELETE FROM workspaces WHERE id=?", id);
    c.audit("workspace_purged", space.s("name"), id).await?;
    Ok(ok())
}

/// 在请求写事务内转移项目，同时撤销旧分享和所有令牌的指定项目授权。
async fn transfer_project(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let project = c.project(id, "owner", false).await?;
    let source = project.s("workspace_id");
    let target = i.body.s("target_workspace_id");
    check(
        source == i.body.s("source_workspace_id"),
        409,
        "项目所属空间已变更，请刷新后重试",
    )?;
    check(source != target, 422, "请选择其他工作空间")?;
    c.access(target, "owner").await?;
    let names = one!(
        c,
        "SELECT a.name AS source_name, b.name AS target_name
        FROM workspaces a, workspaces b WHERE a.id=? AND b.id=?",
        source,
        target
    );
    let label = format!("{}/{}", names.s("source_name"), project.s("name"));
    check(
        i.body.s("confirm_name") == label,
        409,
        "空间名或项目名不匹配，请重新确认",
    )?;
    names::project(c, i, target, project.s("name")).await?;
    exec!(
        c,
        "UPDATE projects SET workspace_id=? WHERE id=?",
        target,
        id
    );
    let revoked = exec!(
        c,
        "UPDATE document_shares SET revoked_at=?1
        WHERE revoked_at IS NULL AND expires_at>?1 AND revision_id IN (
          SELECT r.id FROM document_revisions r JOIN documents d ON d.id=r.document_id
          WHERE d.project_id=?2)",
        now(),
        id
    )
    .rows_affected();
    let tokens = remove_project_grants(c, id).await?;
    let details = json!({
        "project_id":id,"project_name":project["name"],
        "source_workspace_id":source,"source_name":names["source_name"],
        "target_workspace_id":target,"target_name":names["target_name"],
        "revoked_shares":revoked,"updated_tokens":tokens
    });
    c.audit_with_context(
        "project_transferred",
        &format!("{label} → {}", names.s("target_name")),
        id,
        Some(details.clone()),
    )
    .await?;
    Ok(details)
}

/// 清除显式授权并更新版本，避免其他窗口重新提交旧授权。
async fn remove_project_grants(c: &mut Ctx, id: &str) -> Result<u64> {
    Ok(exec!(
        c,
        "UPDATE access_tokens SET version=version+1,
        project_ids=(SELECT json_group_array(value) FROM json_each(project_ids) WHERE value<>?1)
        WHERE EXISTS (SELECT 1 FROM json_each(project_ids) WHERE value=?1)",
        id
    )
    .rows_affected())
}
