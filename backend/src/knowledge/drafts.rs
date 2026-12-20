//! 同一账号对一篇已有文章只有一份草稿。写事务内同时核对文章修订和草稿代次。
use super::*;

/// 清单与文章详情共用当前编辑权限，不向降权用户或访问令牌暴露个人内容。
pub(super) async fn attach(c: &mut Ctx, d: &mut V) -> Result<()> {
    let row = if c.token.is_null() {
        optional!(
            c,
            "SELECT a.id,a.version,a.updated_at,a.body FROM drafts a
            JOIN documents d ON a.document_id=d.id JOIN projects p ON p.id=d.project_id
            JOIN effective_members m ON m.workspace_id=p.workspace_id AND m.user_id=a.created_by
            WHERE a.document_id=? AND a.created_by=? AND m.role IN ('owner','editor')",
            d.s("id"),
            c.me.s("id")
        )
    } else {
        None
    };
    let draft = row.unwrap_or_default();
    d["draft"] = draft["body"].clone();
    d["draft_meta"] = draft.without(&["body"]);
    Ok(())
}

/// 跨项目列出本人仍能编辑的文章，标题以草稿为准，不传输正文。
async fn list(c: &mut Ctx) -> Result<V> {
    let mut rows = rows!(c, "SELECT a.id,a.version,a.updated_at,a.document_id,
            json_extract(a.body,'$.title') AS title,json_extract(a.body,'$.base_revision_id') AS base_revision_id,
            (json_type(a.body,'$.base_folder_id') IS NOT NULL AND json_extract(a.body,'$.base_folder_id') IS NOT d.folder_id) AS moved,
            d.current_revision_id,r.revision_number,base.revision_number AS base_revision_number,
            w.id AS workspace_id,w.name AS workspace_name,p.id AS project_id,p.name AS project_name
            FROM drafts a JOIN documents d ON d.id=a.document_id
            JOIN document_revisions r ON r.id=d.current_revision_id
            LEFT JOIN document_revisions base ON base.document_id=d.id AND base.id=json_extract(a.body,'$.base_revision_id')
            JOIN projects p ON p.id=d.project_id JOIN workspaces w ON w.id=p.workspace_id
            JOIN effective_members m ON m.workspace_id=w.id AND m.user_id=a.created_by
            WHERE a.created_by=? AND m.role IN ('editor','owner') AND d.deleted_at IS NULL AND p.deleted_at IS NULL
            ORDER BY a.updated_at DESC,a.id DESC", c.me.s("id"));
    for row in &mut rows {
        let moved = row.as_object_mut().unwrap().remove("moved") == Some(json!(1));
        row["needs_review"] = json!(moved || row["base_revision_id"] != row["current_revision_id"]);
    }
    Ok(V::Array(rows))
}

/// 无标识仅能创建。已消费或被替换的旧草稿不能因延迟请求复活。
fn check_draft(p: &V, old: &V) -> Result<()> {
    valid(p["draft_id"].is_null() == p["draft_version"].is_null())?;
    if p["draft_id"] != old["id"] || p["draft_version"] != old["version"] {
        return Err(Failure(
            409,
            json!({"code":"DRAFT_CONFLICT","message":"个人草稿已更新、提交或放弃，请核对最新内容"}),
        )
        .into());
    }
    Ok(())
}

/// 轻量客户端不提交生成模型中的空元数据，保留草稿里其他端已编辑的字段。
fn merge(old: &V, i: &Input) -> V {
    let mut body = old["body"].clone();
    if body.is_null() {
        body = json!({});
    }
    for (key, value) in i.body.as_object().expect("已校验 Save 对象") {
        if i.params["text_only"] != true
            || matches!(
                key.as_str(),
                "title" | "content" | "base_revision_id" | "change_summary"
            )
        {
            body[key] = value.clone();
        }
    }
    body
}

/// 提交和消费处于同一事务，任何失败均保留原草稿。令牌只能独立更新正式正文。
pub(super) async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    if i.op == Op::MyDrafts {
        return list(c).await;
    }
    let d = c.doc(&i.id, "editor").await?;
    if i.op != Op::DropDraft {
        check_revision(&d, &i.body)?;
    }
    if c.token.is_object() {
        return save(c, d, &i.body, None).await;
    }
    let owner = c.me.s("id").to_owned();
    let old = optional!(
        c,
        "SELECT id,version,body FROM drafts WHERE document_id=? AND created_by=?",
        &i.id,
        &owner
    )
    .unwrap_or_default();
    check_draft(&i.params, &old)?;
    if i.op == Op::Draft {
        let body = merge(&old, i);
        let t = now();
        return Ok(one!(
            c,
            "INSERT INTO drafts(id,created_at,document_id,created_by,updated_at,body)
            VALUES(?1,?2,?3,?4,?2,?5)
            ON CONFLICT(document_id,created_by) DO UPDATE SET updated_at=excluded.updated_at,
            body=excluded.body,version=drafts.version+1 RETURNING id,version,updated_at",
            uid(),
            &t,
            &i.id,
            &owner,
            body.to_string()
        ));
    }
    let result = if i.op == Op::DropDraft {
        valid(!old.is_null())?;
        ok()
    } else {
        save(c, d, &merge(&old, i), None).await?
    };
    if !old.is_null() {
        exec!(
            c,
            "DELETE FROM drafts WHERE id=? AND created_by=?",
            old.s("id"),
            owner
        );
    }
    Ok(result)
}
