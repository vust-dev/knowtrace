//! 所有跨项目读取在消费项目权限内解析一次，不展开来源项目自己的关联。
use super::*;

/// 适用名单有两种语义：全部项目减去排除项，或仅显式选择的项目。
fn applies(rule: &V, project: &str) -> bool {
    (rule["audience"] == "all") != rule.has("project_ids", project)
}

/// 只在请求当前工作空间内解析来源，令牌和账号必须同时可读。
pub async fn rules(c: &mut Ctx, project: &V) -> Result<Vec<V>> {
    let mut rows = rows!(
        c,
        "SELECT r.*,p.name AS project FROM knowledge_rules r JOIN projects p ON p.id=r.source_id AND p.workspace_id=r.workspace_id WHERE r.workspace_id=? AND p.deleted_at IS NULL ORDER BY priority DESC,sort_order,r.id",
        project.s("workspace_id")
    );
    rows.retain(|r| c.allowed(r.s("source_id")) && applies(r, project.s("id")));
    Ok(rows)
}

/// 来源清单只允许空间所有者通过网页登录修改，配置写入基于版本号。
pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let p = c.project(&i.id, "viewer", false).await?;
    let w = p.s("workspace_id");
    let role = c.access(w, "viewer").await?;
    if i.op == Op::Sharing {
        let list = if role == "owner" {
            rows!(
                c,
                "SELECT r.*,p.name AS project,coalesce(v.title,f.name,p.name) AS label,d.current_revision_id FROM knowledge_rules r JOIN projects p ON p.id=r.source_id AND p.workspace_id=r.workspace_id LEFT JOIN documents d ON d.id=r.resource_id AND d.project_id=p.id AND d.deleted_at IS NULL LEFT JOIN document_revisions v ON v.id=d.current_revision_id LEFT JOIN knowledge_folders f ON f.id=r.resource_id AND f.project_id=p.id WHERE r.workspace_id=? AND p.deleted_at IS NULL ORDER BY priority DESC,sort_order,r.id",
                w
            )
        } else {
            vec![]
        };
        let effective = rules(c, &p)
            .await?
            .into_iter()
            .map(|r| json!({"id":r["id"],"project":r["project"],"kind":r["kind"]}))
            .collect::<Vec<_>>();
        let notices = if role == "viewer" {
            vec![]
        } else {
            notices(c, &p).await?
        };
        return Ok(json!({"rules":list,"effective":effective,"notices":notices}));
    }
    check(
        role == "owner" && c.token.is_null(),
        403,
        "仅空间所有者可管理共享",
    )?;
    let b = &i.body;
    let key = b.s("id");
    if !key.is_empty() {
        let old = one!(
            c,
            "SELECT version FROM knowledge_rules WHERE id=? AND workspace_id=?",
            key,
            w
        );
        check(
            old["version"] == b["version"],
            409,
            "配置已更新，请刷新后重试",
        )?;
        exec!(c, "DELETE FROM knowledge_rules WHERE id=?", key);
        if b["remove"] == true {
            c.audit_only("knowledge_unshared", "取消共享", key).await?;
            return Ok(ok());
        }
    }
    let src = c.project(b.s("source_id"), "viewer", false).await?;
    check(src["workspace_id"] == w, 422, "来源不属于当前空间")?;
    let kind = b.s("kind");
    let id = b.s("resource_id");
    let audience = b.list("project_ids");
    valid(
        (b["audience"] == "all" && matches!(kind, "public" | "memory"))
            || (b["audience"] == "selected" && !audience.is_empty()),
    )?;
    for item in audience {
        valid(
            c.project(item.as_str().unwrap_or_default(), "viewer", false)
                .await?["workspace_id"]
                == w,
        )?;
    }
    let mut revision = V::Null;
    match kind {
        "public" | "project" => valid(id.is_empty())?,
        "folder" => {
            valid(c.resource("knowledge_folders", id, "viewer").await?["project_id"] == src["id"])?
        }
        "document" | "entry" | "memory" => {
            let d = c.doc(id, "viewer").await?;
            valid(d["project_id"] == src["id"] && d["status"] == "active")?;
            if kind == "entry" {
                check(
                    count!(
                        c,
                        "SELECT count(*) FROM context_entries WHERE document_id=? AND enabled",
                        id
                    ) == 1,
                    422,
                    "请先启用来源项目的精选记忆",
                )?;
            }
            if kind == "memory" {
                check(
                    d["current_revision_id"] == b["reviewed_revision_id"],
                    409,
                    "请重新核对记忆原文",
                )?;
                revision = d["current_revision_id"].clone();
            }
        }
        _ => return Err(error(422, "请选择来源类型")),
    }
    if let Some(other) = b["conflict_id"].as_str() {
        let d = c.doc(other, "viewer").await?;
        valid(
            kind == "memory"
                && other != id
                && c.project(d.s("project_id"), "viewer", false).await?["workspace_id"] == w,
        )?;
    }
    if kind == "memory" && b["strategy"] == "on_demand" {
        check(
            !b.s("summary").trim().is_empty(),
            422,
            "按需读取必须填写记忆摘要",
        )?;
    }
    let rule = if key.is_empty() {
        uid()
    } else {
        key.to_owned()
    };
    c.insert("knowledge_rules",json!({"id":rule,"workspace_id":w,"source_id":src["id"],"kind":kind,"resource_id":b["resource_id"],"audience":b["audience"],"project_ids":audience,"strategy":b.s("strategy"),"summary":b.s("summary"),"priority":b["priority"],"sort_order":b["sort_order"],"reviewed_revision_id":revision,"conflict_id":b["conflict_id"],"actor_id":c.me["id"],"version":b["version"].as_i64().unwrap_or(0)+1,"updated_at":now()})).await?;
    c.audit_only("knowledge_shared", src.s("name"), &rule)
        .await?;
    Ok(json!({"id":rule}))
}

/// 只展开实际关联到的目录子树。全文检索在分页、摘录之前用授权文章集合过滤。
pub async fn allowed_docs(c: &mut Ctx, p: &V, public: bool) -> Result<HashMap<String, Vec<V>>> {
    let mut map = HashMap::<String, Vec<V>>::new();
    for r in rules(c, p).await? {
        if public && r["kind"] != "public" {
            continue;
        }
        let ids=sqlx::query_scalar::<_,String>("WITH RECURSIVE subtree(id) AS (
 SELECT id FROM knowledge_folders WHERE id=?1 AND project_id=?2 AND ?3='folder'
 UNION SELECT f.id FROM knowledge_folders f JOIN subtree t ON f.parent_id=t.id WHERE f.project_id=?2)
 SELECT d.id FROM documents d WHERE d.project_id=?2 AND d.deleted_at IS NULL AND d.status='active'
 AND (?3 IN ('public','project') OR (?3='folder' AND d.folder_id IN subtree)
 OR (d.id=?1 AND (?3 IN ('document','memory') OR (?3='entry' AND EXISTS(SELECT 1 FROM context_entries e WHERE e.document_id=d.id AND e.enabled)))))")
 .bind(r["resource_id"].as_str()).bind(r.s("source_id")).bind(r.s("kind")).fetch_all(&mut *c.tx).await?;
        for id in ids {
            map.entry(id)
                .or_default()
                .push(json!({"id":r["id"],"kind":r["kind"],"project":r["project"],"audience":r["audience"]}));
        }
    }
    Ok(map)
}

/// 动态计算尚未核对的引用与记忆。来源失效后不再展示其标题或数量。
async fn notices(c: &mut Ctx, p: &V) -> Result<Vec<V>> {
    let mut out=rows!(c,"SELECT DISTINCT t.id,r.title,r.revision_number,sp.name AS project,'citation' AS kind
 FROM document_citations e JOIN documents a ON a.id=e.source_id JOIN documents t ON t.id=e.target_id
 JOIN projects sp ON sp.id=t.project_id JOIN document_revisions r ON r.id=t.current_revision_id
 JOIN document_revisions ar ON ar.id=a.current_revision_id
 WHERE a.project_id=? AND a.deleted_at IS NULL AND sp.workspace_id=? AND sp.deleted_at IS NULL AND t.status='active' AND t.deleted_at IS NULL AND r.created_at>ar.created_at AND t.project_id<>a.project_id",p.s("id"),p.s("workspace_id"));
    if !out.is_empty() {
        let allowed = allowed_docs(c, p, false).await?;
        out.retain(|row| allowed.contains_key(row.s("id")));
    }
    for rule in rules(c, p).await? {
        if !matches!(rule.s("kind"), "memory" | "entry") {
            continue;
        }
        if let Some(row) = optional!(
            c,
            "SELECT d.id,r.title,r.revision_number,p.name AS project,'memory' AS kind FROM documents d JOIN document_revisions r ON r.id=d.current_revision_id JOIN projects p ON p.id=d.project_id LEFT JOIN context_entries e ON e.document_id=d.id WHERE d.id=? AND d.project_id=? AND d.deleted_at IS NULL AND d.status='active' AND d.current_revision_id<>CASE WHEN ?='memory' THEN ? WHEN e.enabled THEN e.reviewed_revision_id END",
            rule.s("resource_id"),
            rule.s("source_id"),
            rule.s("kind"),
            rule["reviewed_revision_id"].as_str()
        ) && !out.iter().any(|x| x["id"] == row["id"])
        {
            out.push(row)
        }
    }
    Ok(out)
}

/// 从原文反查可用范围。只列授权项目，不把仅可检索的项目计作真实使用者。
pub async fn consumers(c: &mut Ctx, doc: &V) -> Result<Vec<V>> {
    if doc["status"] != "active" || !doc["deleted_at"].is_null() {
        return Ok(vec![]);
    }
    let mut users = rows!(c, "WITH RECURSIVE ancestors(id,parent_id) AS (
        SELECT id,parent_id FROM knowledge_folders WHERE id=?1 AND project_id=?2
        UNION SELECT f.id,f.parent_id FROM knowledge_folders f JOIN ancestors a ON f.id=a.parent_id WHERE f.project_id=?2
    )
    SELECT DISTINCT p.id,p.name AS project,
        CASE WHEN r.kind IN ('memory','entry') THEN 'memory'
             WHEN r.kind='public' THEN 'public' ELSE 'linked' END AS kind
    FROM knowledge_rules r JOIN projects p ON p.workspace_id=r.workspace_id
    JOIN projects source ON source.id=r.source_id AND source.workspace_id=r.workspace_id
    WHERE r.source_id=?2 AND p.deleted_at IS NULL AND p.id<>?2
      AND (r.audience='all')<>EXISTS (SELECT 1 FROM json_each(r.project_ids) WHERE value=p.id)
      AND (r.kind IN ('public','project') OR (r.kind='folder' AND r.resource_id IN (SELECT id FROM ancestors))
         OR (r.resource_id=?3 AND (r.kind IN ('memory','document') OR (r.kind='entry' AND EXISTS (
           SELECT 1 FROM context_entries WHERE document_id=?3 AND enabled)))))
    ORDER BY kind,p.name,p.id",doc["folder_id"].as_str(),doc.s("project_id"),doc.s("id"));
    users.retain(|p| c.allowed(p.s("id")));
    Ok(users)
}
