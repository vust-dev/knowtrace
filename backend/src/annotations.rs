//! 个人批注按本人及令牌授权范围隔离，原文信息始终经授权视图读取。
mod sync;
use super::*;
use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};

/// v1 按可见文本的非空白 Unicode 码点定位，忽略排版换行、图片和图表。
fn visible(markdown: &str) -> Vec<char> {
    let mut text = Vec::new();
    let mut skip = 0;
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS | Options::ENABLE_STRIKETHROUGH;
    for event in Parser::new_ext(markdown, options) {
        match event {
            Event::Start(Tag::Image { .. }) => skip += 1,
            Event::End(TagEnd::Image) => skip -= 1,
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(lang)))
                if lang
                    .split_whitespace()
                    .next()
                    .is_some_and(|s| s.eq_ignore_ascii_case("mermaid")) =>
            {
                skip += 1
            }
            Event::End(TagEnd::CodeBlock) if skip > 0 => skip -= 1,
            Event::Text(s) | Event::Code(s) if skip == 0 => {
                text.extend(s.chars().filter(|ch| !ch.is_whitespace()))
            }
            _ => {}
        }
    }
    text
}

/// 根据原始修订核对选区，前后文由服务端提取，避免信任客户端提供的定位信息。
fn anchor(row: &mut V, body: &V, markdown: &str) -> Result<()> {
    let Some(quote) = body["quote"].as_str() else {
        return valid(body["start_offset"].is_null() && body["anchor_format"].is_null());
    };
    valid(body["anchor_format"] == 1)?;
    let start = body["start_offset"]
        .as_u64()
        .ok_or_else(|| error(422, "缺少选区起点"))? as usize;
    let text = visible(markdown);
    let selection: Vec<_> = quote.chars().filter(|ch| !ch.is_whitespace()).collect();
    let end = start.saturating_add(selection.len());
    check(
        !selection.is_empty() && text.get(start..end) == Some(selection.as_slice()),
        422,
        "无法核对选区，请重新选择正文或添加全文批注",
    )?;
    row["quote"] = json!(quote.trim());
    row["start_offset"] = json!(start);
    row["end_offset"] = json!(end);
    row["prefix"] = json!(
        text[start.saturating_sub(32)..start]
            .iter()
            .collect::<String>()
    );
    row["suffix"] = json!(
        text[end..text.len().min(end + 32)]
            .iter()
            .collect::<String>()
    );
    row["anchor_format"] = json!(1);
    Ok(())
}

/// 先按本人和可见来源筛选，再统计并分页。导航角标仅查询待处理总数。
async fn inbox(c: &mut Ctx, owner: &str, p: &V) -> Result<V> {
    let projects = c
        .token
        .is_object()
        .then(|| c.token["project_ids"].to_string());
    let scope = "FROM personal_annotations WHERE owner_id=?1 AND (?2 IS NULL OR project_id IN (SELECT value FROM json_each(?2)))";
    if p["summary"] == true {
        let pending = count!(
            c,
            &format!("SELECT COUNT(*) {scope} AND status='pending'"),
            owner,
            projects
        );
        return Ok(json!({"pending":pending}));
    }
    let sources = rows!(
        c,
        &format!(
            "SELECT DISTINCT workspace_id,workspace_name,project_id,project_name,document_id,title {scope} AND document_id IS NOT NULL ORDER BY workspace_name,project_name,title"
        ),
        owner,
        &projects
    );
    let filter=format!("{scope} AND (?3='' OR status=?3)
        AND (?4='' OR workspace_id=?4) AND (?5='' OR project_id=?5) AND (?6='' OR document_id=?6)
        AND (?7='' OR instr(lower(content),lower(?7)) OR instr(lower(title),lower(?7)) OR instr(lower(quote),lower(?7)))");
    let order = if p["sort"] == "created" {
        "created_at"
    } else {
        "updated_at"
    };
    let status = p.s("status");
    let w = p.s("workspace_id");
    let project = p.s("project_id");
    let doc = p.s("document_id");
    let q = p.s("q").trim();
    let total = count!(
        c,
        &format!("SELECT COUNT(*) {filter}"),
        owner,
        &projects,
        status,
        w,
        project,
        doc,
        q
    );
    let page = p["page"]
        .as_i64()
        .unwrap_or(1)
        .min(((total + 19) / 20).max(1));
    let items = rows!(
        c,
        &format!("SELECT * {filter} ORDER BY {order} DESC,id DESC LIMIT 20 OFFSET ?8"),
        owner,
        &projects,
        status,
        w,
        project,
        doc,
        q,
        (page - 1) * 20
    );
    Ok(json!({"items":items,"total":total,"page":page,"sources":sources}))
}

/// 创建时保留阅读中的修订，重试相同客户端标识不会重复写入。
async fn create(c: &mut Ctx, owner: &str, doc: &str, b: &V) -> Result<V> {
    let rid = b.s("revision_id");
    let revision = c.revision(doc, rid).await?;
    let content = b.s("content").trim();
    check(!content.is_empty(), 422, "请输入批注内容")?;
    let id = if let Some(id) = b["id"].as_str() {
        valid(uuid::Uuid::try_parse(id).is_ok())?;
        if let Some(old) = optional!(
            c,
            "SELECT * FROM personal_annotations WHERE id=? AND owner_id=?",
            id,
            owner
        ) {
            check(c.allowed(old.s("project_id")), 404, "资源不存在")?;
            check(
                old["revision_id"] == rid
                    && old["content"] == content
                    && old["quote"] == b["quote"]
                    && old["start_offset"] == b["start_offset"],
                409,
                "批注标识已使用",
            )?;
            return Ok(old);
        }
        id.to_owned()
    } else {
        uid()
    };
    let time = now();
    let mut row = json!({"id":id,"owner_id":owner,"document_id":doc,"revision_id":rid,"content":content,"created_at":time,"updated_at":time});
    anchor(&mut row, b, revision.s("content"))?;
    c.insert("annotations", row).await?;
    Ok(one!(
        c,
        "SELECT * FROM personal_annotations WHERE id=? AND owner_id=?",
        id,
        owner
    ))
}

/// 令牌不得查看授权范围外或已脱离来源的批注，统一按不存在处理。
async fn get(c: &mut Ctx, owner: &str, id: &str) -> Result<V> {
    let row = one!(
        c,
        "SELECT * FROM personal_annotations WHERE id=? AND owner_id=?",
        id,
        owner
    );
    check(c.allowed(row.s("project_id")), 404, "资源不存在")?;
    Ok(row)
}

/// 个人同步仅使用会话，令牌不能通过同步流枚举其他项目。
pub async fn changes(c: &mut Ctx, p: &V) -> Result<V> {
    check(c.token.is_null(), 403, "仅限本人会话同步")?;
    sync::pull(c, p).await
}

/// 所有批注写入都在同一事务内校验版本和重试标识。
pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    if matches!(
        i.op,
        Op::CreateAnnotation | Op::EditAnnotation | Op::DeleteAnnotation
    ) {
        return sync::write(c, i).await;
    }
    apply(c, i).await
}

/// 登录账号失去原文权限后仍可在个人汇总中处理自写文字。
async fn apply(c: &mut Ctx, i: &Input) -> Result<V> {
    let owner = c.me.s("id").to_owned();
    let id = &i.id;
    let b = &i.body;
    match i.op {
        Op::Annotations => return inbox(c, &owner, &i.params).await,
        Op::DocumentAnnotations | Op::CreateAnnotation => {
            c.doc(id, "viewer").await?;
            if i.op == Op::CreateAnnotation {
                return create(c, &owner, id, b).await;
            }
            return Ok(json!(rows!(
                c,
                "SELECT * FROM personal_annotations WHERE owner_id=? AND document_id=? ORDER BY updated_at DESC,id DESC",
                owner,
                id
            )));
        }
        _ => {}
    }
    let old = get(c, &owner, id).await?;
    if i.op == Op::Annotation {
        return Ok(old);
    }
    check(
        b["version"] == old["version"],
        409,
        "批注已变更，请核对最新内容后重试",
    )?;
    if i.op == Op::DeleteAnnotation {
        exec!(
            c,
            "DELETE FROM annotations WHERE id=? AND owner_id=?",
            id,
            owner
        );
        return Ok(json!({"ok":true}));
    }
    valid(b.get("content").is_some() || b.get("status").is_some())?;
    let content = b["content"].as_str().unwrap_or(old.s("content")).trim();
    check(!content.is_empty(), 422, "请输入批注内容")?;
    let status = b["status"].as_str().unwrap_or(old.s("status"));
    let time = now();
    exec!(c,"UPDATE annotations SET content=?1,status=?2,updated_at=?3,version=version+1,
        resolved_at=CASE WHEN ?2='resolved' THEN coalesce(resolved_at,?3) END WHERE id=?4 AND owner_id=?5",
        content,status,time,id,&owner);
    Ok(one!(
        c,
        "SELECT * FROM personal_annotations WHERE id=? AND owner_id=?",
        id,
        owner
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Markdown 装饰、图表和图片不占用跨端选区位置。
    #[test]
    fn unicode_offsets() {
        let text = "- 中😀e\u{301} [链接](https://example.com) ![图](x)\n\n`code`\n\n~~~mermaid\nA-->B\n~~~\n\n|表|\n|---|\n|格|";
        assert_eq!(
            visible(text).iter().collect::<String>(),
            "中😀e\u{301}链接code表格"
        );
    }
}
