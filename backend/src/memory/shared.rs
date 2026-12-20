//! 按当前授权重新组装候选项。同步缓存只保存文章标识和不可逆的变化指纹。
use super::*;
use std::collections::BTreeMap;

/// 关联记忆跟随来源精选项的启停、摘要和复核进度。空间精选独立维护策略和复核修订。
async fn external(c: &mut Ctx, r: &V) -> Result<Option<V>> {
    let Some(mut item)=optional!(c,"SELECT d.id AS document_id,d.project_id AS source_project_id,
 v.title,v.id AS revision_id,v.revision_number,length(v.content) AS characters,
 e.summary,e.reviewed_at,e.reviewed_revision_id,b.revision_number AS reviewed_revision_number
 FROM documents d JOIN document_revisions v ON v.id=d.current_revision_id AND v.document_id=d.id
 LEFT JOIN context_entries e ON e.document_id=d.id AND e.enabled AND e.project_id=d.project_id
 JOIN document_revisions b ON b.document_id=d.id AND b.id=CASE WHEN ?1='entry' THEN e.reviewed_revision_id ELSE ?2 END
 WHERE d.id=?3 AND d.project_id=?4 AND d.status='active' AND d.deleted_at IS NULL",r.s("kind"),r["reviewed_revision_id"].as_str(),r.s("resource_id"),r.s("source_id"))else{return Ok(None)};
    if r["kind"] == "memory" {
        item["summary"] = r["summary"].clone();
        item["reviewed_at"] = r["updated_at"].clone();
        item["reviewed_revision_id"] = r["reviewed_revision_id"].clone();
    }
    for k in ["priority", "sort_order", "strategy"] {
        item[k] = r[k].clone();
    }
    item["source_project"] = r["project"].clone();
    item["enabled"] = json!(true);
    item["status"] = json!("active");
    item["sources"] = json!([{"id":r["id"],"kind":r["kind"],"project":r["project"],"audience":r["audience"],"strategy":r["strategy"],"priority":r["priority"]}]);
    Ok(Some(item))
}

/// 同一文档只返回一次。优先级决定排序，但不隐藏低优先级来源或策略分歧。
pub(super) async fn merge(
    c: &mut Ctx,
    project: &V,
    mut local: Vec<V>,
    rules: &[V],
) -> Result<Vec<V>> {
    for row in &mut local {
        row["priority"] = json!(80);
        row["source_project_id"] = project["id"].clone();
        row["source_project"] = project["name"].clone();
        row["sources"] = json!([{"kind":"local","project":project["name"],"strategy":row["strategy"],"priority":80}]);
    }
    for rule in rules {
        if let Some(item) = external(c, rule).await? {
            local.push(item);
        }
    }
    local.sort_by_key(|r| {
        (
            std::cmp::Reverse(r["priority"].as_i64()),
            r["sort_order"].as_i64(),
            r.s("document_id").to_owned(),
        )
    });
    let mut result = Vec::<V>::new();
    let mut index = HashMap::<String, usize>::new();
    for mut row in local {
        let id = row.s("document_id").to_owned();
        if let Some(&n) = index.get(&id) {
            let first = &mut result[n];
            if first["strategy"] != row["strategy"]
                || first["reviewed_revision_id"] != row["reviewed_revision_id"]
            {
                first["strategy_conflict"] = json!(true);
            }
            first["sources"]
                .as_array_mut()
                .unwrap()
                .extend_from_slice(row.list("sources"));
        } else {
            row["conflicts"] = json!([]);
            index.insert(id, result.len());
            result.push(row)
        }
    }
    for rule in rules {
        if let (Some(&a), Some(&b)) = (
            index.get(rule.s("resource_id")),
            index.get(rule.s("conflict_id")),
        ) {
            result[a]["conflicts"]
                .as_array_mut()
                .unwrap()
                .push(rule["conflict_id"].clone());
            result[b]["conflicts"]
                .as_array_mut()
                .unwrap()
                .push(rule["resource_id"].clone());
        }
    }
    Ok(result)
}

/// 快照键绑定当前主体、授权、项目和恢复代次。旧客户端游标切换到合并视图时必须全量重建。
pub(super) async fn delta(
    c: &mut Ctx,
    i: &Input,
    scope: &V,
    epoch: &str,
    at: i64,
    result: &mut V,
) -> Result<()> {
    let identity = digest(json!([epoch, scope]).to_string());
    let mut previous: BTreeMap<String, String> = if i.op == Op::ContextChanges {
        let saved=optional!(c,"SELECT fingerprints FROM shared_snapshots WHERE cursor=? AND scope=? AND issued>? AND issued<=?",i.params.s("cursor"),&identity,at-RETENTION,at).ok_or_else(reset)?;
        serde_json::from_str(saved.s("fingerprints"))?
    } else {
        BTreeMap::new()
    };
    let mut current = BTreeMap::new();
    result["entries"].as_array_mut().unwrap().retain(|entry| {
        let id = entry.s("document_id");
        let hash = digest(entry.to_string());
        let changed = previous.remove(id).as_ref() != Some(&hash);
        current.insert(id.to_owned(), hash);
        changed
    });
    result["removed"] = json!(previous.keys().collect::<Vec<_>>());
    if result["complete"] == true {
        let data = serde_json::to_string(&current)?;
        let key = format!("s.{}", digest(format!("{identity}:{data}")));
        exec!(
            c,
            "DELETE FROM shared_snapshots WHERE issued<=?",
            at - RETENTION
        );
        exec!(
            c,
            "INSERT INTO shared_snapshots(cursor,scope,fingerprints,issued) VALUES(?,?,?,?) ON CONFLICT(cursor) DO UPDATE SET issued=excluded.issued",
            &key,
            &identity,
            data,
            at
        );
        result["next_cursor"] = json!(key);
    }
    Ok(())
}
