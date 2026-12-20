//! 个人操作记录与管理审计共用写入事务，独立限定来源、对象权限和返回字段。
use super::*;

/// 时间边界统一转换为数据库使用的 UTC 微秒格式。
fn boundary(value: &str) -> Result<String> {
    if value.is_empty() {
        return Ok(String::new());
    }
    Ok(stamp(
        DateTime::parse_from_rfc3339(value)
            .map_err(|_| error(422, "时间格式无效"))?
            .to_utc(),
    ))
}

/// 白名单同时确定对象解析方式，禁止把审计快照当成当前可见名称。
pub async fn list(c: &mut Ctx, i: &Input) -> Result<V> {
    const TYPES: &str = include_str!("personal-actions.json");
    let p = &i.params;
    let action = p.s("action");
    valid(action.is_empty() || serde_json::from_str::<V>(TYPES)?.get(action).is_some())?;
    let from = boundary(p.s("from"))?;
    let to = boundary(p.s("to"))?;
    check(
        from.is_empty() || to.is_empty() || from < to,
        422,
        "结束时间须晚于开始时间",
    )?;
    let size = p["page_size"].as_i64().unwrap_or(20);
    let offset = (p["page"].as_i64().unwrap_or(1) - 1) * size;
    let sql = include_str!("personal.sql");
    // 计数与列表共用事务和完整过滤条件，翻到空页仍能返回总数。
    let args = [
        c.me.s("id").to_owned(),
        TYPES.to_owned(),
        action.to_owned(),
        p.s("source").to_owned(),
        p.s("token_id").to_owned(),
        from,
        to,
        p.s("scope").to_owned(),
        p.s("project_id").to_owned(),
        p.s("q").trim().to_owned(),
    ];
    let count_sql = format!("SELECT count(*) FROM ({sql})");
    let list_sql = format!("{sql} ORDER BY created_at DESC,id DESC LIMIT ?11 OFFSET ?12");
    let mut count = sqlx::query_scalar::<_, i64>(&count_sql);
    let mut list = sqlx::query(&list_sql);
    for value in &args {
        count = count.bind(value);
        list = list.bind(value);
    }
    let total = count.fetch_one(&mut *c.tx).await?;
    c.headers
        .insert("x-total-count", total.to_string().parse()?);
    c.headers
        .insert("cache-control", "private, no-store".parse()?);
    let rows = list.bind(size).bind(offset).fetch_all(&mut *c.tx).await?;
    Ok(V::Array(
        rows.into_iter().map(db::row_json).collect::<Result<_>>()?,
    ))
}
