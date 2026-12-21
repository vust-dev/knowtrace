//! 在同一写事务中核对拖动时的同级列表、移动节点并保存目标顺序。
use super::*;

/// 目录与文章各自排序，根节点的父标识为 NULL。
async fn siblings(c: &mut Ctx, folder: bool, project: &str, parent: &V) -> Result<Vec<String>> {
    let sql = if folder {
        "SELECT id FROM knowledge_folders WHERE project_id=? AND parent_id IS ? ORDER BY sort_order,name,id"
    } else {
        "SELECT id FROM documents WHERE project_id=? AND folder_id IS ? AND deleted_at IS NULL ORDER BY sort_order,id"
    };
    Ok(sqlx::query_scalar(sql)
        .bind(project)
        .bind(parent.as_str())
        .fetch_all(&mut *c.tx)
        .await?)
}

/// 同组拖动先移除自身再计算插入位置。客户端不能提交任意一组待更新的节点。
pub(super) async fn relocate(c: &mut Ctx, i: &Input) -> Result<V> {
    let folder = i.op == Op::MoveFolder;
    let id = i.id.as_str();
    let b = &i.body;
    let node = if folder {
        c.resource("knowledge_folders", id, "editor").await?
    } else {
        c.doc(id, "editor").await?
    };
    let project = node.s("project_id");
    let parent = &node[if folder { "parent_id" } else { "folder_id" }];
    let dest = &b["parent_id"];
    let stale = "目录位置或顺序已变化，请核对最新目录后重试";
    check(
        *parent == b["from_id"] && project == b.s("project_id"),
        409,
        stale,
    )?;
    if !folder {
        check_revision(&node, b)?;
    }
    let mut cursor = dest.as_str().map(str::to_owned);
    let mut visited = HashSet::new();
    while let Some(key) = cursor {
        check(
            (!folder || key != id) && visited.insert(key.clone()),
            400,
            "不能移入自身或子目录",
        )?;
        let row = one!(
            c,
            "SELECT parent_id FROM knowledge_folders WHERE id=? AND project_id=?",
            &key,
            project
        );
        cursor = row["parent_id"].as_str().map(str::to_owned);
    }
    let source = siblings(c, folder, project, parent).await?;
    check(b["source"] == json!(source), 409, stale)?;
    let mut target = if parent == dest {
        source.clone()
    } else {
        let result = siblings(c, folder, project, dest).await?;
        check(b["target"] == json!(result), 409, stale)?;
        result
    };
    target.retain(|s| s != id);
    let pos = b["index"].as_u64().context("缺少插入位置")? as usize;
    check(pos <= target.len(), 422, "插入位置无效")?;
    target.insert(pos, id.to_owned());
    if parent == dest && target == source {
        return Ok(ok());
    }
    if folder {
        if parent != dest {
            names::folder(c, project, dest.as_str(), node.s("name"), Some(id)).await?;
        }
        exec!(
            c,
            "UPDATE knowledge_folders SET parent_id=? WHERE id=?",
            dest.as_str(),
            id
        );
        c.audit("folder_updated", node.s("name"), id).await?;
    } else {
        // 老客户端保存的草稿没有父目录基准。在首次跨目录移动前保留该条件，正文和个人选择不变。
        if parent != dest {
            exec!(
                c,
                "UPDATE drafts SET body=json_set(body,'$.base_folder_id',?)
                  WHERE document_id=? AND json_type(body,'$.folder_id') IS NOT NULL
                  AND json_type(body,'$.base_folder_id') IS NULL",
                parent.as_str(),
                id
            );
        }
        let mut after = node.clone();
        after["folder_id"] = dest.clone();
        let mut changes = activity::diff(c, &node, &after, None).await?;
        if changes.is_empty() {
            changes.push((
                "调整排序".into(),
                format!("调整至同级文章第 {} 位", pos + 1),
            ));
        }
        activity::record(c, id, changes).await?;
        exec!(
            c,
            "UPDATE documents SET folder_id=? WHERE id=?",
            dest.as_str(),
            id
        );
        let rev = c.revision(id, node.s("current_revision_id")).await?;
        c.audit("document_updated", rev.s("title"), id).await?;
    }
    let table = if folder {
        "knowledge_folders"
    } else {
        "documents"
    };
    let sql = format!(
        "UPDATE {table} SET sort_order=j.key+1 FROM json_each(?) j WHERE {table}.id=j.value AND {table}.project_id=? AND {table}.sort_order<>j.key+1"
    );
    exec!(c, &sql, json!(target).to_string(), project);
    Ok(ok())
}
