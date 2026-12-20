//! 项目记忆引用当前有效修订，配置并发序号与供智能体同步的 M 号分开计数。
use super::*;
mod shared;
use hmac::{Hmac, Mac};

const BODY_LIMIT: i64 = 50_000;
const RETENTION: i64 = 90 * 86400;

/// 在同一个读写快照内取得最新位置。没有精选记录的项目从 M0 开始。
async fn versions(c: &mut Ctx, project: &str) -> Result<V> {
    let latest = optional!(
        c,
        "SELECT config_version,memory_version FROM context_history
         WHERE project_id=? ORDER BY config_version DESC LIMIT 1",
        project
    );
    Ok(latest.unwrap_or_else(|| json!({"config_version":0,"memory_version":0})))
}

/// 写操作和历史共用调用方事务，停用项的配置调整只推进并发序号。
async fn record(
    c: &mut Ctx,
    doc: &V,
    action: &str,
    previous: Option<&str>,
    effective: bool,
) -> Result<V> {
    let project = doc.s("project_id");
    let current = versions(c, project).await?;
    let config = current["config_version"].as_i64().context("配置序号无效")? + 1;
    let memory = current["memory_version"].as_i64().context("记忆版本无效")? + i64::from(effective);
    c.insert(
        "context_history",
        json!({"project_id":project,"actor_id":c.me["id"],"document_id":doc["id"],
        "action":action,"revision_id":doc["current_revision_id"],"previous_revision_id":previous,
        "memory_version":memory,"config_version":config}),
    )
    .await?;
    if effective {
        exec!(
            c,
            "INSERT INTO context_changes(project_id,document_id,position) VALUES(?,?,?)
             ON CONFLICT(project_id,document_id) DO UPDATE SET position=excluded.position,changed_at=unixepoch()",
            project, doc.s("id"), memory
        );
    }
    Ok(json!({"config_version":config,"memory_version":memory}))
}

/// 覆盖 Web、App、令牌和历史恢复共用的提交路径，恢复文章时不自动恢复精选。
pub async fn article_changed(c: &mut Ctx, id: &str, previous: &str) -> Result<()> {
    let Some(doc) = optional!(
        c,
        "SELECT d.id,d.project_id,d.current_revision_id,d.status,d.deleted_at FROM context_entries e
         JOIN documents d ON d.id=e.document_id WHERE e.document_id=? AND e.enabled",
        id
    ) else {
        return Ok(());
    };
    let unavailable = doc["status"] != "active" || !doc["deleted_at"].is_null();
    if unavailable {
        exec!(
            c,
            "UPDATE context_entries SET enabled=0 WHERE document_id=?",
            id
        );
    } else if doc["current_revision_id"] == previous {
        return Ok(());
    }
    record(
        c,
        &doc,
        if unavailable {
            "来源失效，自动停用"
        } else {
            "更新文章"
        },
        Some(previous),
        true,
    )
    .await?;
    Ok(())
}

/// 彻底清除时仅追加操作标识，外键负责移除配置。回收时已经撤回的条目不重复增加 M。
pub async fn purge(c: &mut Ctx, doc: &V) -> Result<()> {
    if let Some(entry) = optional!(
        c,
        "SELECT enabled FROM context_entries WHERE document_id=?",
        doc.s("id")
    ) {
        record(c, doc, "清除来源文章", None, entry["enabled"] == true).await?;
    }
    Ok(())
}

/// 逻辑迁移保留原 ID；拒绝跨项目引用、错误的复核来源和超量配置。
pub async fn validate_import(c: &mut Ctx) -> Result<()> {
    let inconsistent = count!(
        c,
        "SELECT count(*) FROM context_entries e
         JOIN documents d ON e.document_id=d.id
         JOIN document_revisions r ON r.id=e.reviewed_revision_id
         WHERE e.project_id<>d.project_id OR r.document_id<>d.id
            OR (e.enabled AND (d.deleted_at IS NOT NULL OR d.status<>'active'))
            OR NOT EXISTS (SELECT 1 FROM context_history h WHERE h.project_id=e.project_id AND h.document_id=e.document_id)"
    );
    valid(inconsistent == 0)?;
    let over_limit = optional!(
        c,
        "SELECT project_id FROM context_entries GROUP BY project_id
         HAVING count(*)>200 OR sum(enabled AND strategy='always')>20"
    );
    valid(over_limit.is_none())?;
    valid(
        count!(
            c,
            "SELECT count(*) FROM context_history h JOIN documents d ON h.document_id=d.id WHERE d.project_id<>h.project_id"
        ) == 0,
    )
}

/// 对编辑期间发生的配置或正文变化统一要求重新核对。
fn unchanged(ok: bool) -> Result<()> {
    check(ok, 409, "项目记忆或文章已更新，请重新读取并核对后再操作")
}

/// 对单篇配置先验证新状态，再决定是否需要复核或推进 M 号。
async fn update(c: &mut Ctx, i: &Input) -> Result<V> {
    let b = if i.op == Op::RemoveContext {
        &i.params
    } else {
        &i.body
    };
    let id = if i.op == Op::AddContext {
        b.s("document_id")
    } else {
        i.params.s("document_id")
    };
    let doc = one!(
        c,
        "SELECT id,project_id,status,deleted_at,current_revision_id FROM documents WHERE id=? AND project_id=?",
        id,
        &i.id
    );
    let current = versions(c, &i.id).await?;
    unchanged(
        current["config_version"] == b["base_version"]
            && doc["current_revision_id"] == b["base_revision_id"],
    )?;
    let prior = optional!(
        c,
        "SELECT * FROM context_entries WHERE document_id=? AND project_id=?",
        id,
        &i.id
    );
    unchanged(prior.is_none() == (i.op == Op::AddContext))?;
    let old = prior.unwrap_or_default();
    let active = old["enabled"] == true;
    if i.op == Op::RemoveContext {
        exec!(c, "DELETE FROM context_entries WHERE document_id=?", id);
        c.audit("memory_removed", "移出记忆", id).await?;
        return record(c, &doc, "移出记忆", None, active).await;
    }
    let mut entry = if old.is_null() {
        json!({"document_id":id,"project_id":i.id,"enabled":true,"sort_order":100,"strategy":"on_demand","summary":""})
    } else {
        old.clone()
    };
    for key in ["summary", "strategy", "sort_order", "enabled"] {
        if let Some(v) = b.get(key) {
            entry[key] = v.clone()
        }
    }
    let summary = entry.s("summary").trim().to_owned();
    check(
        !summary.contains('\0') && (entry["strategy"] == "always" || !summary.is_empty()),
        422,
        "按需读取必须填写记忆摘要",
    )?;
    entry["summary"] = json!(summary);
    let enabled = entry["enabled"] == true;
    check(
        !enabled || (doc["status"] == "active" && doc["deleted_at"].is_null()),
        422,
        "仅正常状态的文章可启用记忆",
    )?;
    if old.is_null() {
        check(
            count!(
                c,
                "SELECT count(*) FROM context_entries WHERE project_id=?",
                &i.id
            ) < 200,
            422,
            "每个项目最多配置 200 条记忆",
        )?;
    }
    if enabled && entry["strategy"] == "always" && (!active || old["strategy"] != "always") {
        let totals = one!(
            c,
            "SELECT count(*) AS n,coalesce(sum(length(r.content)),0) AS chars FROM document_revisions r
             JOIN documents d ON d.current_revision_id=r.id
             WHERE d.id IN (SELECT document_id FROM context_entries WHERE project_id=? AND enabled AND strategy='always' UNION SELECT ?)",
            &i.id, id
        );
        check(
            totals["n"].as_i64().unwrap_or_default() <= 20
                && totals["chars"].as_i64().unwrap_or_default() <= BODY_LIMIT,
            422,
            "始终读取最多 20 篇、合计 50,000 字符，请改为按需读取",
        )?;
    }
    let pending =
        if b["review"] == true && old["reviewed_revision_id"] == doc["current_revision_id"] {
            let project = c.project(&i.id, "viewer", false).await?;
            pending_dependencies(c, &project).await?.contains(id)
        } else {
            false
        };
    if old["summary"] != entry["summary"]
        || b["review"] == true
            && (old["reviewed_revision_id"] != doc["current_revision_id"] || pending)
    {
        entry["reviewed_revision_id"] = doc["current_revision_id"].clone();
        entry["reviewed_at"] = json!(now());
        entry["reviewed_by"] = c.me["id"].clone();
    }
    if entry == old {
        return Ok(current);
    }
    let action = if old.is_null() {
        "加入记忆"
    } else if active != enabled {
        if enabled {
            "重新启用"
        } else {
            "停用记忆"
        }
    } else if entry["summary"] != old["summary"] {
        "修改摘要"
    } else if entry["strategy"] != old["strategy"] {
        "调整读取策略"
    } else if entry["sort_order"] != old["sort_order"] {
        "调整顺序"
    } else {
        "复核摘要"
    };
    if old.is_null() {
        c.insert("context_entries", entry).await?;
    } else {
        exec!(
            c,
            "UPDATE context_entries SET strategy=?,summary=?,sort_order=?,enabled=?,reviewed_revision_id=?,reviewed_by=?,reviewed_at=? WHERE document_id=?",
            entry.s("strategy"),
            entry.s("summary"),
            entry["sort_order"].as_i64(),
            enabled,
            entry.s("reviewed_revision_id"),
            entry.s("reviewed_by"),
            entry.s("reviewed_at"),
            id
        );
    }
    c.audit("memory_updated", action, id).await?;
    record(
        c,
        &doc,
        action,
        old["reviewed_revision_id"].as_str(),
        active || enabled,
    )
    .await
}

/// 仅当引用目标仍在当前共享范围、且修订晚于最近复核时，提示消费项目维护者。
async fn pending_dependencies(c: &mut Ctx, project: &V) -> Result<HashSet<String>> {
    let rows = rows!(
        c,
        "SELECT e.document_id,edge.target_id FROM context_entries e
      JOIN document_citations edge ON edge.source_id=e.document_id
      JOIN documents d ON d.id=edge.target_id AND d.project_id<>e.project_id
      JOIN document_revisions r ON r.id=d.current_revision_id
      WHERE e.project_id=? AND r.created_at>e.reviewed_at",
        project.s("id")
    );
    let mut pending = HashSet::new();
    if !rows.is_empty() {
        let allowed = sharing::allowed_docs(c, project, false).await?;
        for row in rows {
            if allowed.contains_key(row.s("target_id")) {
                pending.insert(row.s("document_id").to_owned());
            }
        }
    }
    Ok(pending)
}

/// 游标绑定当前授权及恢复代次。显式传递游标的多个会话互不推进进度。
fn cursor_mac(epoch: &str, scope: &V, data: &[u8]) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(epoch.as_bytes()).expect("HMAC 支持任意密钥长度");
    mac.update(scope.to_string().as_bytes());
    mac.update(data);
    mac
}

/// 游标过期、快照回退或授权变化均要求丢弃旧基线。
fn reset() -> anyhow::Error {
    Failure(
        410,
        json!({"code":"CONTEXT_RESET","message":"记忆游标失效，请重新读取完整项目记忆"}),
    )
    .into()
}

/// 只接受同一授权范围且仍在保留窗口内的完整快照位置。
fn decode(epoch: &str, scope: &V, cursor: &str, high: i64, at: i64) -> Result<i64> {
    let bytes = URL_SAFE_NO_PAD.decode(cursor).map_err(|_| reset())?;
    if bytes.len() != 48 {
        return Err(reset());
    }
    let (data, signature) = bytes.split_at(16);
    cursor_mac(epoch, scope, data)
        .verify_slice(signature)
        .map_err(|_| reset())?;
    let position = i64::from_be_bytes(data[..8].try_into()?);
    let issued = i64::from_be_bytes(data[8..].try_into()?);
    if !(0..=high).contains(&position) || issued <= at - RETENTION || issued > at {
        return Err(reset());
    }
    Ok(position)
}

/// 清单与正文分开读取，避免预览或按需条目意外拉取大篇正文。
async fn read(c: &mut Ctx, i: &Input, scope: V, manage: bool) -> Result<V> {
    let p = &i.id;
    let mode = i.params.s("mode");
    let full =
        i.op == Op::ContextChanges || mode == "full" && i.params.get("document_id").is_none();
    let mut result = versions(c, p).await?;
    let high = result["memory_version"].as_i64().context("记忆版本无效")?;
    let epoch = one!(c, "SELECT epoch FROM context_epoch WHERE id=1");
    let key = epoch.s("epoch");
    let at = Utc::now().timestamp();
    let mut changed = std::collections::BTreeSet::new();
    let project = c.project(p, "viewer", false).await?;
    let mut rules = sharing::rules(c, &project).await?;
    let pending = if rules.is_empty() {
        HashSet::new()
    } else {
        pending_dependencies(c, &project).await?
    };
    let combined = (mode != "manage" && i.params.get("document_id").is_none() && !rules.is_empty())
        || i.params.s("cursor").starts_with("s.");
    rules.retain(|r| matches!(r.s("kind"), "entry" | "memory"));
    if i.op == Op::ContextChanges && !combined {
        let after = decode(key, &scope, i.params.s("cursor"), high, at)?;
        for row in rows!(
            c,
            "SELECT document_id FROM context_changes WHERE project_id=? AND position>?",
            p,
            after
        ) {
            changed.insert(row.s("document_id").to_owned());
        }
        if after < high && changed.is_empty() {
            return Err(reset());
        }
    }
    let rows = rows!(
        c,
        "SELECT e.document_id,e.strategy,e.summary,e.enabled,e.sort_order,e.reviewed_at,
        e.reviewed_revision_id,v.revision_number AS reviewed_revision_number,
        r.id AS revision_id,r.title,r.revision_number,length(r.content) AS characters,
        d.status,d.deleted_at FROM context_entries e JOIN documents d ON d.id=e.document_id AND d.project_id=e.project_id
        JOIN document_revisions r ON r.id=d.current_revision_id AND r.document_id=d.id
        JOIN document_revisions v ON v.id=e.reviewed_revision_id AND v.document_id=d.id
        WHERE e.project_id=? AND (? OR e.enabled) AND (? IS NULL OR e.document_id=?)
        ORDER BY e.sort_order,e.document_id",
        p, mode == "manage", i.params["document_id"].as_str(), i.params["document_id"].as_str()
    );
    let rows = if combined {
        shared::merge(c, &project, rows, rules.as_slice()).await?
    } else {
        rows
    };
    let mut body_count = 0;
    let mut external_left = 15000;
    let mut summaries_left = 10000;
    let mut entries = vec![];
    let mut omitted = vec![];
    let mut remaining = BODY_LIMIT;
    for mut row in rows {
        let id = row.s("document_id").to_owned();
        let available = row["status"] == "active" && row["deleted_at"].is_null();
        if !available && mode != "manage" {
            continue;
        }
        row = row.without(&["status", "deleted_at"]);
        row["available"] = json!(available);
        if pending.contains(&id) {
            row["dependency_changed"] = json!(true);
        }
        row["needs_review"] =
            json!(pending.contains(&id) || row["revision_id"] != row["reviewed_revision_id"]);
        row["url"] = json!(format!("/#/doc/{id}"));
        let include = combined || i.op != Op::ContextChanges || changed.remove(&id);
        if combined {
            if row["needs_review"] == true {
                row["summary"] = json!("");
            }
            if !row.s("summary").is_empty() {
                let n = row.s("summary").chars().count();
                if n > summaries_left {
                    omitted.push(id.clone());
                    row["summary"] = json!("");
                } else {
                    summaries_left -= n;
                }
            }
        }
        if full && row["strategy"] == "always" {
            let len = row["characters"].as_i64().context("正文长度异常")?;
            let external = combined && row["source_project_id"] != project["id"];
            if len > remaining || (external && len > external_left) || body_count >= 20 {
                omitted.push(id.clone());
            } else {
                body_count += 1;
                if external {
                    external_left -= len;
                }
                remaining -= len;
                if include {
                    let content = one!(
                        c,
                        "SELECT content FROM document_revisions WHERE id=?",
                        row.s("revision_id")
                    )["content"]
                        .take();
                    // SQLite 的 length 在空字符处终止，最终以实际返回的字符数兜底。
                    if content.as_str().context("缺少正文")?.chars().count() as i64 > len {
                        omitted.push(id.clone());
                    } else {
                        row["content"] = content;
                    }
                }
            }
        }
        if include {
            entries.push(row)
        }
    }
    if full && !combined && omitted.is_empty() {
        let mut data = [high.to_be_bytes(), at.to_be_bytes()].concat();
        data.extend(cursor_mac(key, &scope, &data).finalize().into_bytes());
        result["next_cursor"] = json!(URL_SAFE_NO_PAD.encode(data));
    }
    result["project_id"] = json!(p);
    result["can_manage"] = json!(manage);
    result["entries"] = json!(entries);
    result["removed"] = json!(changed);
    result["complete"] = json!(omitted.is_empty());
    result["omitted"] = json!(omitted);
    if combined {
        result["shared"] = json!(true);
        if full {
            shared::delta(c, i, &scope, key, at, &mut result).await?;
        }
    }
    Ok(result)
}

/// 读写均重新检查当前成员身份和令牌，不能由全局管理员身份绕过项目边界。
pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    c.require("read")?;
    let project = c.project(&i.id, "viewer", false).await?;
    let role = c.access(project.s("workspace_id"), "viewer").await?;
    let manage = role == "owner" && (c.token.is_null() || c.token.has("scopes", "context:manage"));
    if !matches!(i.op, Op::ReadContext | Op::ContextChanges) || i.params["mode"] == "manage" {
        check(manage, 403, "管理项目记忆需要工作空间所有者身份及相应授权")?;
    }
    match i.op {
        Op::ReadContext | Op::ContextChanges => {
            let scope = json!([
                i.id,
                project["workspace_id"],
                role,
                c.me["id"],
                c.token["id"],
                c.token["version"]
            ]);
            read(c, i, scope, manage).await
        }
        Op::ContextHistory => {
            let before = i.params["before"].as_i64().unwrap_or(i64::MAX);
            let history = rows!(
                c,
                "SELECT h.*,u.username AS actor,r.title FROM context_history h
                 JOIN users u ON u.id=h.actor_id
                 LEFT JOIN document_revisions r ON r.id=h.revision_id AND r.document_id=h.document_id
                 WHERE h.project_id=? AND h.config_version<? ORDER BY h.config_version DESC LIMIT 50",
                &i.id, before
            );
            Ok(V::Array(history))
        }
        _ => update(c, i).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 固定时间验证九十天边界和实例恢复后的代次失效，避免测试依赖系统时钟。
    #[test]
    fn cursor_expiry_and_restore() {
        let scope = json!(["project", "workspace", "owner", "user", null, null]);
        let mut bytes = [3_i64.to_be_bytes(), 100_i64.to_be_bytes()].concat();
        bytes.extend(cursor_mac("epoch", &scope, &bytes).finalize().into_bytes());
        let cursor = URL_SAFE_NO_PAD.encode(bytes);
        assert_eq!(
            decode("epoch", &scope, &cursor, 3, 99 + RETENTION).unwrap(),
            3
        );
        assert!(decode("epoch", &scope, &cursor, 3, 100 + RETENTION).is_err());
        assert!(decode("restored", &scope, &cursor, 3, 101).is_err());
        assert!(decode("epoch", &scope, &cursor, 2, 101).is_err());
    }
}
