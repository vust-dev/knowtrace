//! 将同一次提交的变化归为一条文章操作，关联名称取自提交时的快照。
use super::*;

/// 名称用于展示，外部地址只用于匹配，不持久化到历史中。
fn link_change(action: &str, link: &V) -> (String, String) {
    let kind = if link["document_id"].is_string() {
        "知识"
    } else {
        "外部资源"
    };
    let label = format!("{action}{kind}关联");
    let detail = format!("{label}《{}》", link.s("name"));
    (label, detail)
}

/// 先抵消未改变的关联，再按目标或资源名称匹配修改，保留重复项的数量。
fn links(old: &V, new: &V, out: &mut Vec<(String, String)>) {
    let mut removed = old.list("links").iter().collect::<Vec<_>>();
    let mut added = Vec::new();
    for link in new.list("links") {
        if let Some(i) = removed.iter().position(|l| *l == link) {
            removed.remove(i);
        } else {
            added.push(link);
        }
    }
    for link in added {
        let target = link["document_id"].as_str();
        let found = removed.iter().position(|l| match target {
            Some(id) => l["document_id"] == id,
            None => {
                l["document_id"].is_null() && (l["url"] == link["url"] || l["name"] == link["name"])
            }
        });
        if let Some(i) = found {
            let before = removed.remove(i);
            let (label, mut detail) = link_change("修改", link);
            if before["name"] != link["name"] {
                detail = format!("{label}《{}》 → 《{}》", before.s("name"), link.s("name"));
            }
            out.push((label, detail));
        } else {
            out.push(link_change("新增", link));
        }
    }
    for link in removed {
        out.push(link_change("移除", link));
    }
}

/// 目录名称使用变更当时的值，后续改名不会改写历史。
async fn folder(c: &mut Ctx, d: &V) -> Result<String> {
    if let Some(id) = d["folder_id"].as_str() {
        Ok(one!(c, "SELECT name FROM knowledge_folders WHERE id=?", id)
            .s("name")
            .to_owned())
    } else {
        Ok("根目录".into())
    }
}

/// 与工作台的文章状态名称一致。
fn status(d: &V) -> &str {
    match d.s("status") {
        "draft" => "草稿",
        "active" => "有效",
        "deprecated" => "已废弃",
        "archived" => "已归档",
        s => s,
    }
}

/// 比较保存前后的正式文章，忽略个人草稿。
pub(super) async fn diff(
    c: &mut Ctx,
    before: &V,
    after: &V,
    revision: Option<String>,
) -> Result<Vec<(String, String)>> {
    let mut out = Vec::new();
    if let Some(label) = revision {
        out.push((label.clone(), label));
    }
    for (key, label) in [("links", "调整关联顺序"), ("tags", "调整标签顺序")] {
        if before[key] == after[key] {
            continue;
        }
        let start = out.len();
        if key == "links" {
            links(before, after, &mut out);
        } else {
            for (a, b, action) in [(before, after, "移除标签"), (after, before, "添加标签")]
            {
                for tag in a.list(key).iter().filter(|t| !b.list(key).contains(t)) {
                    out.push((
                        action.into(),
                        format!("{action}「{}」", tag.as_str().unwrap_or_default()),
                    ));
                }
            }
        }
        if out.len() == start {
            out.push((label.into(), label.into()));
        }
    }
    if before["folder_id"] != after["folder_id"] {
        out.push((
            "移动目录".into(),
            format!(
                "移动目录「{}」 → 「{}」",
                folder(c, before).await?,
                folder(c, after).await?
            ),
        ));
    }
    if before["status"] != after["status"] {
        out.push((
            "修改状态".into(),
            format!("修改状态「{}」 → 「{}」", status(before), status(after)),
        ));
    }
    Ok(out)
}

/// 在调用方事务内记录操作，文章更新时间与记录时间完全一致。
pub(super) async fn record(c: &mut Ctx, id: &str, changes: Vec<(String, String)>) -> Result<()> {
    let Some((first, _)) = changes.first() else {
        return Ok(());
    };
    let summary = if changes.len() == 1 {
        first.clone()
    } else {
        format!("{first}等 {} 项变更", changes.len())
    };
    let details = changes
        .into_iter()
        .map(|(_, text)| text)
        .collect::<Vec<_>>();
    let at = now();
    c.insert("document_activity",json!({"document_id":id,"created_by":c.me["id"],"created_at":at,
        "source":if c.token.is_object() {"token"} else {"web"},"summary":summary,"changes":details})).await?;
    exec!(c, "UPDATE documents SET updated_at=? WHERE id=?", &at, id);
    Ok(())
}
