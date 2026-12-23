mod activity;
mod drafts;
mod search;
mod tree;
use super::*;
use pulldown_cmark::{Event, Options, Parser, Tag};
use regex::Regex;
use std::sync::LazyLock;

/// 链接识别与离线导出共用同一套 Markdown 语法。
pub fn markdown(content: &str) -> Parser<'_> {
    Parser::new_ext(
        content,
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH,
    )
}

pub fn destinations(content: &str) -> impl Iterator<Item = (bool, String)> + '_ {
    markdown(content).filter_map(|event| match event {
        Event::Start(Tag::Link { dest_url, .. }) => Some((false, dest_url.into_string())),
        Event::Start(Tag::Image { dest_url, .. }) => Some((true, dest_url.into_string())),
        _ => None,
    })
}

pub fn references(content: &str) -> impl Iterator<Item = String> + '_ {
    static TARGET: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^/#/doc/([a-f0-9-]{36})(?:\?revision=[a-f0-9-]{36})?$").unwrap()
    });
    destinations(content).filter_map(|(image, url)| {
        if image {
            return None;
        }
        TARGET.captures(&url).map(|m| m[1].to_owned())
    })
}

fn points_to(content: &str, id: &str) -> bool {
    content.contains(id) && references(content).any(|s| s == id)
}

async fn backlinks(c: &mut Ctx, id: &str) -> Result<V> {
    let list = rows!(
        c,
        "SELECT d.id,d.project_id,p.name AS project,r.title,r.revision_number,r.content,d.links
            FROM document_citations edge
            JOIN documents d ON d.id=edge.source_id
            JOIN document_revisions r ON r.id=d.current_revision_id
            JOIN projects p ON p.id=d.project_id
            JOIN effective_members b ON b.workspace_id=p.workspace_id AND b.user_id=?1
            WHERE p.deleted_at IS NULL AND d.deleted_at IS NULL AND edge.target_id=?2",
        c.me.s("id"),
        id
    );
    let mut revisions = HashMap::new();
    if list
        .iter()
        .any(|row| row.s("content").contains("?revision="))
    {
        for rev in rows!(
            c,
            "SELECT id,revision_number FROM document_revisions WHERE document_id=?",
            id
        ) {
            revisions.insert(rev.s("id").to_owned(), rev["revision_number"].clone());
        }
    }
    Ok(V::Array(
        list.into_iter()
            .filter(|v| c.allowed(v.s("project_id")))
            .map(|v| {
              let mut fixed=Vec::new();
              let mut latest=v.list("links").iter().any(|l| l["document_id"]==id);
              let prefix=format!("/#/doc/{id}");
              for (image,url) in destinations(v.s("content")){
               if image{continue}
               if url==prefix{latest=true;}
               if let Some(rev)=url.strip_prefix(&format!("{prefix}?revision=")) && uuid::Uuid::parse_str(rev).is_ok(){fixed.push(rev.to_owned());}
              }
              let numbers=fixed.iter().filter_map(|k| revisions.get(k).map(|n|(k,n))).collect::<HashMap<_,_>>();
              json!({"fixed_numbers":numbers,"id":v["id"],"title":v["title"],"project":v["project"],"project_id":v["project_id"],"revision_number":v["revision_number"],"fixed_revisions":fixed,"latest":latest})
            })
            .collect(),
    ))
}

/// 先按权限和全部关键词过滤、排序、分页，再为当前页生成摘要。
async fn search(c: &mut Ctx, p: &V) -> Result<V> {
    let q = p.s("q");
    let mut scope = p.s("scope");
    let mut workspace = p["workspace_id"].as_str().map(str::to_owned);
    let mut project = p["project_id"].as_str();
    let mut allowed = HashMap::new();
    if !scope.is_empty() {
        let current = c.project(p.s("project_id"), "viewer", false).await?;
        workspace = Some(current.s("workspace_id").to_owned());
        if scope == "auto" {
            scope = if sharing::rules(c, &current).await?.is_empty() {
                ""
            } else {
                "related"
            };
        }
        if matches!(scope, "related" | "public" | "workspace") {
            allowed = sharing::allowed_docs(c, &current, scope == "public").await?;
        }
        if matches!(scope, "workspace" | "related" | "public") {
            project = None
        }
    }
    let terms = search::terms(q);
    if terms.is_empty() {
        return Ok(json!([]));
    }
    let (fts, short) = search::condition(&terms);
    let sql = include_str!("search.sql")
        .replace(
            "{condition}",
            if fts.is_empty() {
                "1"
            } else {
                "search_index MATCH ?10"
            },
        )
        .replace(
            "{rank}",
            if fts.is_empty() {
                "length(s.body)"
            } else {
                "s.rank"
            },
        );
    let mut stmt = sqlx::query(&sql)
        .bind(terms.concat())
        .bind(c.me.s("id"))
        .bind(
            c.token
                .is_object()
                .then(|| c.token["project_ids"].to_string()),
        );
    stmt = stmt.bind(workspace).bind(project);
    for k in ["kind", "status", "tag"] {
        stmt = stmt.bind(p[k].as_str());
    }
    stmt = stmt.bind(p["offset"].as_i64().unwrap_or(0));
    stmt = stmt.bind(fts);
    let ids = matches!(scope, "related" | "public")
        .then(|| json!(allowed.keys().collect::<Vec<_>>()).to_string());
    stmt = stmt
        .bind(ids)
        .bind((scope == "related").then(|| p.s("project_id")))
        .bind(if scope.is_empty() { 100 } else { 10 })
        .bind(p["active_documents_only"] == true)
        .bind(json!(terms).to_string())
        .bind(json!(short).to_string())
        .bind(terms.join(" "));
    let matcher = search::matcher(&terms);
    // 逐行截取摘要，避免整页长文随结果一起驻留内存。
    let mut hits = stmt
        .map(|row| {
            let mut hit = db::row_json(row)?;
            hit["excerpt"] = json!(search::excerpt(hit.s("excerpt"), &matcher, terms.len()));
            Ok(hit)
        })
        .fetch_all(&mut *c.tx)
        .await?
        .into_iter()
        .collect::<Result<Vec<_>>>()?;
    for hit in &mut hits {
        if let Some(folder) = hit["folder_id"].as_str() {
            let chain = rows!(
                c,
                "WITH RECURSIVE parents(id,name,parent_id) AS (SELECT id,name,parent_id FROM knowledge_folders WHERE id=?1 AND project_id=?2 UNION SELECT f.id,f.name,f.parent_id FROM knowledge_folders f JOIN parents t ON t.parent_id=f.id WHERE f.project_id=?2) SELECT name FROM parents",
                folder,
                hit.s("project_id")
            );
            hit["folder_path"] = json!(
                chain
                    .iter()
                    .rev()
                    .map(|f| f.s("name"))
                    .collect::<Vec<_>>()
                    .join(" / ")
            );
        } else {
            hit["folder_path"] = json!("根目录");
        }
        if let Some(src) = allowed.get(hit.s("document_id")) {
            hit["sources"] = json!(src);
        }
    }
    Ok(V::Array(hits))
}

const SUMMARY: &str = "d.*,r.created_by,r.title,r.revision_number,r.product_version,
    u.username || CASE WHEN u.deleted_at IS NULL THEN '' ELSE '（已删除）' END author,u.avatar";
const DOCUMENT_SOURCE: &str = "FROM documents d
    JOIN document_revisions r ON r.id=d.current_revision_id AND r.document_id=d.id
    JOIN users_with_avatar u ON u.id=r.created_by";

async fn describe(c: &mut Ctx, id: &str) -> Result<V> {
    Ok(one!(
        c,
        &format!(
            "SELECT {SUMMARY},r.content,r.effective_at,r.change_summary {DOCUMENT_SOURCE} WHERE d.id=?"
        ),
        id
    ))
}

pub(super) async fn new_doc(c: &mut Ctx, p: &str) -> Result<V> {
    c.insert(
        "documents",
        json!({
            "project_id": p,
            "status": "active",
            "folder_id": null,
            "current_revision_id": null,
            "tags": [],
            "links": [],
            "updated_at": now()
        }),
    )
    .await
}

fn index_text(r: &V) -> String {
    ["title", "content", "change_summary", "product_version"]
        .map(|k| r.s(k))
        .join("\n")
}

fn time(v: &V) -> Result<Option<DateTime<chrono::FixedOffset>>> {
    v.as_str()
        .map(|s| DateTime::parse_from_rfc3339(s).map_err(|_| error(422, "生效时间格式错误")))
        .transpose()
}

/// 正文写入与跨端草稿均以用户实际核对过的修订为基准。
fn check_revision(d: &V, b: &V) -> Result<()> {
    if b["base_revision_id"] != d["current_revision_id"] {
        return Err(Failure(
            409,
            json!({
                "message": "知识文档已被其他用户修改",
                "code": "DOCUMENT_REVISION_CONFLICT",
                "details": {"current_revision_id": d["current_revision_id"]}
            }),
        )
        .into());
    }
    Ok(())
}

pub(super) async fn save(c: &mut Ctx, d: V, b: &V, source: Option<&str>) -> Result<V> {
    save_as(c, d, b, source, None).await
}

/// 复合写入以实际业务动作记一次，恢复修订由调用方记录原版本。
pub(super) async fn save_as(
    c: &mut Ctx,
    mut d: V,
    b: &V,
    source: Option<&str>,
    action: Option<&str>,
) -> Result<V> {
    check_revision(&d, b)?;
    if let Some(base) = b.get("base_folder_id") {
        check(
            b.get("folder_id").is_none() || base == &d["folder_id"],
            409,
            "文章已移动，请核对最新目录",
        )?;
    }
    let before = d.clone();
    for k in ["folder_id", "links", "status", "tags"] {
        if let Some(v) = b.get(k) {
            d[k] = v.clone();
        }
    }
    let mut seen = HashSet::new();
    if let Some(tags) = d["tags"].as_array_mut() {
        tags.retain(|s| seen.insert(s.clone()));
    }
    let id = d.s("id");
    let pid = d.s("project_id");
    if let Some(folder) = b["folder_id"].as_str() {
        check(
            one!(
                c,
                "SELECT project_id FROM knowledge_folders WHERE id=?",
                folder
            )["project_id"]
                == pid,
            400,
            "目录不属于当前项目",
        )?;
    }
    for link in b.list("links") {
        if let Some(target) = link["document_id"].as_str() {
            check(
                target != id
                    && one!(c, "SELECT project_id FROM documents WHERE id=?", target)["project_id"]
                        == pid,
                400,
                "关联文档无效",
            )?;
        } else {
            check(!link.s("url").is_empty(), 400, "缺少关联地址")?;
        }
    }
    let old = if d["current_revision_id"].is_null() {
        V::Null
    } else {
        c.revision(id, d.s("current_revision_id")).await?
    };
    let mut next = json!({
        "title": b["title"],
        "change_summary": b.s("change_summary"),
        "document_id": id,
        "created_by": c.me["id"],
        "revision_number": old["revision_number"].as_i64().unwrap_or(0)+1,
        "from_memo": action == Some("memo_published"),
        "restored_from_revision_id": source
    });
    for k in ["content", "product_version"] {
        next[k] = json!(b[k].as_str().unwrap_or_else(|| old.s(k)));
    }
    next["effective_at"] = b
        .get("effective_at")
        .unwrap_or(&old["effective_at"])
        .clone();
    let mut revision = None;
    let rid = if source.is_some()
        || ["title", "content", "product_version"]
            .iter()
            .any(|k| old[*k] != next[*k])
        || time(&old["effective_at"])? != time(&next["effective_at"])?
        || (!b.s("change_summary").trim().is_empty()
            && old["change_summary"] != next["change_summary"])
    {
        check(!points_to(next.s("content"), id), 400, "不能引用文章自身")?;
        next["content_hash"] = json!(digest(next.s("content")));
        let number = &next["revision_number"];
        revision = Some(if old.is_null() {
            format!("创建文章 R{number}")
        } else if source.is_some() {
            format!("从 R{} 恢复至 R{number}", b["revision_number"])
        } else {
            format!("更新至 R{number}")
        });
        let r = c.insert("document_revisions", next).await?;
        c.index("revision", r.s("id"), &index_text(&r)).await?;
        r.s("id").to_owned()
    } else {
        d.s("current_revision_id").to_owned()
    };
    if old.is_null() || before["folder_id"] != d["folder_id"] {
        exec!(
            c,
            "UPDATE documents SET sort_order=(SELECT COALESCE(MAX(sort_order),0)+1 FROM documents WHERE project_id=? AND folder_id IS ? AND id<>?) WHERE id=?",
            pid,
            d["folder_id"].as_str(),
            id,
            id
        );
    }
    let changes = activity::diff(c, &before, &d, revision).await?;
    if changes.is_empty() {
        return describe(c, id).await;
    }
    activity::record(c, id, changes).await?;
    exec!(
        c,
        "UPDATE documents SET current_revision_id=?,folder_id=?,status=?,links=?,tags=? WHERE id=?",
        rid,
        d["folder_id"].as_str(),
        d.s("status"),
        d["links"].to_string(),
        d["tags"].to_string(),
        id
    );
    memory::article_changed(c, id, before.s("current_revision_id")).await?;
    if d["status"] == "draft" {
        shares::invalidate(c).await?;
    }
    if source.is_none() {
        let kind = action.unwrap_or(if old.is_null() {
            "document_created"
        } else if before["links"] != d["links"] {
            "document_links_updated"
        } else {
            "document_updated"
        });
        c.audit(kind, b.s("title"), id).await?;
    }
    let result = describe(c, id).await?;
    let mut text = index_text(&result);
    for tag in d.list("tags") {
        text.push('\n');
        text.push_str(tag.as_str().unwrap_or_default());
    }
    c.index("document", id, &text).await?;
    contributions::saved(c, &result).await?;
    Ok(result)
}

async fn purge(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let b = &i.body;
    let d = c.resource("documents", id, "editor").await?;
    let pid = d.s("project_id");
    check(
        !d["deleted_at"].is_null(),
        409,
        "只能彻底删除回收站中的文章",
    )?;
    let p = c.project(pid, "editor", false).await?;
    let owner = c.access(p.s("workspace_id"), "editor").await? == "owner";
    check(
        owner
            || count!(
                c,
                "SELECT count(*) FROM document_revisions WHERE document_id=? AND revision_number=1 AND created_by=?",
                id,
                c.me.s("id")
            ) > 0,
        403,
        "仅空间所有者或文章原作者可以彻底删除",
    )?;
    let preview = i.op == Op::PurgePreview;
    check(
        preview || b["deleted_at"] == d["deleted_at"],
        409,
        "回收站记录已变化，请刷新后重试",
    )?;
    let mut removed = vec![];
    for a in rows!(
        c,
        "SELECT a.*
            FROM attachments a
            WHERE project_id=?
            AND draft_id IS NULL
            AND (? OR created_by=?)
            AND EXISTS (SELECT 1
            FROM document_revisions
            WHERE document_id=?
            AND instr(content,'/api/v1/attachments/'||a.id||'/content'))",
        pid,
        owner,
        c.me.s("id"),
        id
    ) {
        if (preview || b.has("attachment_ids", a.s("id")))
            && !files::referenced(c, a.s("id"), Some(id), None).await?
        {
            if preview {
                removed.push(json!({"id": a["id"],"name": a["original_filename"]}));
            } else {
                files::remove(c, &a, false).await?;
                removed.push(a["id"].clone());
            }
        }
    }
    if preview {
        return Ok(V::Array(removed));
    }
    let rev = c.revision(id, d.s("current_revision_id")).await?;
    // 彻底删除目标文章时，同步解释其他文章上自动移除的关联。
    for before in rows!(
        c,
        "SELECT id,links FROM documents WHERE project_id=? AND EXISTS
        (SELECT 1 FROM json_each(links) WHERE json_extract(value,'$.document_id')=?)",
        pid,
        id
    ) {
        let mut after = before.clone();
        if let Some(links) = after["links"].as_array_mut() {
            links.retain(|l| l["document_id"] != id);
        }
        let changes = activity::diff(c, &before, &after, None).await?;
        let key = before.s("id");
        exec!(
            c,
            "UPDATE documents SET links=? WHERE id=?",
            after["links"].to_string(),
            key
        );
        activity::record(c, key, changes).await?;
    }
    exec!(
        c,
        "UPDATE drafts SET version=version+1,body=json_set(body,'$.links',(SELECT json_group_array(json(value))
            FROM json_each(body,'$.links')
            WHERE json_extract(value,'$.document_id') IS NOT ?1))
            WHERE document_id IN (SELECT id
            FROM documents
            WHERE project_id=?2)
            AND instr(body,?1)
            AND json_type(body,'$.links')='array'",
        id,
        pid
    );
    exec!(
        c,
        "DELETE
            FROM search_index
            WHERE resource=?1 OR resource IN (SELECT id
            FROM document_revisions
            WHERE document_id=?1)",
        id
    );
    exec!(c, "DELETE FROM drafts WHERE document_id=?", id);
    memory::purge(c, &d).await?;
    exec!(c, "DELETE FROM document_revisions WHERE document_id=?", id);
    exec!(c, "DELETE FROM documents WHERE id=?", id);
    c.audit("document_purged", rev.s("title"), id).await?;
    Ok(json!({"deleted_attachments": removed}))
}

/// 在当前事务内同时清理原文和全文索引，避免删除后仍能搜到片段。
async fn remove_memo(c: &mut Ctx, id: &str) -> Result<()> {
    exec!(
        c,
        "DELETE FROM search_index WHERE kind='memo' AND resource=?",
        id
    );
    exec!(c, "DELETE FROM memos WHERE id=?", id);
    Ok(())
}

/// 备忘仅在待整理与归档之间流转，转为文章后由修订记录承担来源统计。
async fn notes(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let b = &i.body;
    if i.op == Op::Notes {
        c.project(id, "viewer", false).await?;
        return Ok(V::Array(rows!(
            c,
            "SELECT * FROM memos WHERE project_id=? AND (?2='all' OR status=?2) ORDER BY updated_at DESC",
            id,
            i.params.s("status")
        )));
    }
    let status = b["status"].as_str().unwrap_or("inbox");
    let key = if i.op == Op::NewNote {
        c.project(id, "editor", false).await?;
        c.insert(
            "memos",
            json!({
                "project_id": id,
                "title": b["title"],
                "content": b["content"],
                "status": status,
                "created_by": c.me["id"],
                "updated_at": now()
            }),
        )
        .await?
        .s("id")
        .to_owned()
    } else {
        let m = c.resource("memos", id, "editor").await?;
        if i.op == Op::DeleteNote {
            remove_memo(c, id).await?;
            c.audit("memo_deleted", m.s("title"), id).await?;
            return Ok(json!({"deleted":true}));
        }
        if i.op == Op::Convert {
            check(m["status"] == "inbox", 409, "请先恢复为待整理再转为文章")?;
            let (d, mut data) = if let Some(target) = b["document_id"].as_str() {
                c.require("doc:update")?;
                let d = c.doc(target, "editor").await?;
                check(d["project_id"] == m["project_id"], 400, "不能跨项目合并")?;
                let r = c.revision(target, d.s("current_revision_id")).await?;
                (
                    d,
                    json!({
                        "title": r["title"],
                        "content": format!("{}\n\n## {}\n\n{}",r.s("content"),m.s("title"),m.s("content")),
                        "base_revision_id": b["base_revision_id"]
                    }),
                )
            } else {
                c.require("doc:create")?;
                (
                    new_doc(c, m.s("project_id")).await?,
                    json!({"title": m["title"],"content": m["content"],"folder_id": b["folder_id"]}),
                )
            };
            data["change_summary"] = json!(format!("来自备忘：{}", m.s("title")));
            let article = save_as(c, d, &data, None, Some("memo_published")).await?;
            remove_memo(c, id).await?;
            return Ok(article);
        }
        if m["title"] == b["title"] && m["content"] == b["content"] && m["status"] == status {
            return Ok(m);
        }
        exec!(
            c,
            "UPDATE memos SET title=?,content=?,status=?,updated_at=? WHERE id=?",
            b.s("title"),
            b.s("content"),
            status,
            now(),
            id
        );
        id.to_owned()
    };
    c.index(
        "memo",
        &key,
        &format!("{}\n{}", b.s("title"), b.s("content")),
    )
    .await?;
    c.audit(
        if i.op == Op::NewNote {
            "memo_created"
        } else {
            "memo_updated"
        },
        b.s("title"),
        &key,
    )
    .await?;
    Ok(one!(c, "SELECT * FROM memos WHERE id=?", key))
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let b = &i.body;
    let p = &i.params;
    match i.op {
        Op::MoveDocument | Op::MoveFolder => tree::relocate(c, i).await,
        Op::Documents => {
            let trash = p["trash"] == true;
            c.project(id, if trash { "editor" } else { "viewer" }, false)
                .await?;
            check(!trash || c.token.is_null(), 403, "令牌不可访问回收站")?;
            let creator = if trash {
                ",(SELECT created_by FROM document_revisions WHERE document_id=d.id AND revision_number=1) creator_id"
            } else {
                ""
            };
            let sql = format!(
                "SELECT {SUMMARY}{creator}, a.summary AS last_action, a.created_by AS last_actor_id, actor.avatar AS last_actor_avatar,
                actor.username || CASE WHEN actor.deleted_at IS NULL THEN '' ELSE '（已删除）' END AS last_actor
                {DOCUMENT_SOURCE}
                LEFT JOIN document_activity a ON a.id=(SELECT id FROM document_activity
                    WHERE document_id=d.id ORDER BY created_at DESC,rowid DESC LIMIT 1)
                LEFT JOIN users_with_avatar actor ON actor.id=a.created_by
                WHERE d.project_id=? AND (d.deleted_at IS NOT NULL)=? ORDER BY d.updated_at DESC"
            );
            Ok(V::Array(rows!(c, &sql, id, trash)))
        }
        Op::Tags => {
            c.project(id, "viewer", false).await?;
            Ok(json!(
                sqlx::query_scalar::<_, String>(
                    "SELECT DISTINCT value
                FROM documents,json_each(tags)
                WHERE project_id=?
                AND deleted_at IS NULL
                ORDER BY value"
                )
                .bind(id)
                .fetch_all(&mut *c.tx)
                .await?
            ))
        }
        Op::CreateDocument => {
            c.project(id, "editor", false).await?;
            let draft = p["draft_id"].as_str();
            check(
                draft.is_none() || c.token.is_null(),
                403,
                "令牌不可访问草稿",
            )?;
            let d = new_doc(c, id).await?;
            let result = save(c, d, b, None).await?;
            if let Some(key) = draft {
                files::finish_uploads(c, id, key, b.s("content")).await?;
            }
            Ok(result)
        }
        Op::SharedDocument => {
            let p = c.project(id, "viewer", false).await?;
            let doc = i.params.s("document_id");
            let allowed = sharing::allowed_docs(c, &p, false).await?;
            check(allowed.contains_key(doc), 404, "文章不在当前共享范围")?;
            c.doc(doc, "viewer").await?;
            describe(c, doc).await
        }
        Op::ReadDocument => {
            c.doc(id, "viewer").await?;
            let mut d = describe(c, id).await?;
            drafts::attach(c, &mut d).await?;
            let impact = backlinks(c, id).await?;
            d["backlinks"] = json!(
                impact
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| json!({"id":v["id"],"title":v["title"]}))
                    .collect::<Vec<_>>()
            );
            d["sharing_impact"] = json!(sharing::consumers(c, &d).await?);
            d["reference_impact"] = impact;
            files::preview::prepare(c, d.s("project_id"), d.s("content")).await?;
            Ok(d)
        }
        Op::UpdateDocument | Op::Draft | Op::DropDraft | Op::MyDrafts => {
            Box::pin(drafts::handle(c, i)).await
        }
        Op::TrashDocument | Op::RecoverDocument => {
            let deleting = i.op == Op::TrashDocument;
            let d = if deleting {
                c.doc(id, "editor").await?
            } else {
                c.resource("documents", id, "editor").await?
            };
            if deleting
                && (c.token.is_object() || p.get("base_revision_id").is_some())
                && d["current_revision_id"] != p["base_revision_id"]
            {
                return Err(Failure(
                    409,
                    json!({"code": "DOCUMENT_REVISION_CONFLICT","message": "请核对最新版本后再删除"}),
                )
                .into());
            }
            if !deleting && d["deleted_at"].is_null() {
                return describe(c, id).await;
            }
            let action = if deleting {
                "移入回收站"
            } else {
                "从回收站恢复"
            };
            activity::record(c, id, vec![(action.into(), action.into())]).await?;
            exec!(
                c,
                "UPDATE documents SET deleted_at=? WHERE id=?",
                deleting.then(now),
                id
            );
            memory::article_changed(c, id, d.s("current_revision_id")).await?;
            let r = c.revision(id, d.s("current_revision_id")).await?;
            c.audit(
                if deleting {
                    "document_deleted"
                } else {
                    "document_recovered"
                },
                r.s("title"),
                id,
            )
            .await?;
            if deleting {
                shares::invalidate(c).await?;
                Ok(ok())
            } else {
                let doc = describe(c, id).await?;
                contributions::saved(c, &doc).await?;
                Ok(doc)
            }
        }
        Op::Purge | Op::PurgePreview => purge(c, i).await,
        Op::Activity => {
            c.doc(id, "viewer").await?;
            Ok(V::Array(rows!(
                c,
                "SELECT a.id,a.created_at,a.source,a.changes,a.created_by,u.avatar,
                u.username || CASE WHEN u.deleted_at IS NULL THEN '' ELSE '（已删除）' END AS actor
                FROM document_activity a JOIN users_with_avatar u ON u.id=a.created_by
                WHERE a.document_id=? ORDER BY a.created_at DESC,a.rowid DESC",
                id
            )))
        }
        Op::History => {
            c.doc(id, "viewer").await?;
            Ok(V::Array(rows!(
                c,
                "SELECT r.id,r.created_at,r.created_by,r.revision_number,r.document_id,r.title,r.product_version,r.effective_at,r.change_summary,r.restored_from_revision_id,u.username||CASE WHEN u.deleted_at IS NULL THEN '' ELSE '（已删除）' END author,u.avatar
                    FROM document_revisions r
                    JOIN users_with_avatar u ON u.id=r.created_by
                    WHERE r.document_id=?
                    ORDER BY r.revision_number DESC",
                id
            )))
        }
        Op::Snapshot => {
            let d = c.doc(id, "viewer").await?;
            let r = c
                .revision(id, p.s("revision_id"))
                .await?
                .without(&["content_hash"]);
            files::preview::prepare(c, d.s("project_id"), r.s("content")).await?;
            Ok(r)
        }
        Op::RestoreRevision => {
            let d = c.doc(id, "editor").await?;
            let mut r = c.revision(id, b.s("revision_id")).await?;
            c.audit(
                "revision_restored",
                &format!("{} · R{}", r.s("title"), r["revision_number"]),
                r.s("id"),
            )
            .await?;
            r["change_summary"] = json!(format!("恢复版本 {}", r["revision_number"]));
            r["base_revision_id"] = b["base_revision_id"].clone();
            save(c, d, &r, Some(b.s("revision_id"))).await
        }
        Op::Backlinks => {
            if c.token.is_null() {
                c.resource("documents", id, "editor").await?;
            } else {
                c.doc(id, "viewer").await?;
            }
            backlinks(c, id).await
        }
        Op::Search => search(c, p).await,
        _ => notes(c, i).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn references_only_follow_markdown_links() {
        let id = uid();
        let link = format!("[read](/#/doc/{id}?revision={})", uid());
        assert!(points_to(&link, &id));
        for content in [
            format!("!{link}"),
            format!("`{link}`"),
            format!("```\n{link}\n```"),
            format!("[other](https://example.org/#/doc/{id})"),
        ] {
            assert!(!points_to(&content, &id));
        }
    }
}
