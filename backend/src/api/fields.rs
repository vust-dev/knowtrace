//! 在通用请求模型校验前按 OpenAPI 上限返回具体字段错误，创建与编辑共用规则。
use super::*;

/// 单行字段先拒绝控制字符，再按去除首尾空白后的码点数校验。
fn single(rule: &V, label: &str, value: &str, required: bool) -> Result<()> {
    check(
        !value.contains(|ch: char| ch.is_control() || matches!(ch, '\u{2028}' | '\u{2029}')),
        422,
        &format!("{label}不能包含换行或控制字符"),
    )?;
    let value = value.trim();
    check(
        !required || !value.is_empty(),
        422,
        &format!("{label}不能为空"),
    )?;
    length(
        label,
        value,
        rule["maxLength"].as_u64().context("缺少字段长度约束")?,
    )
}

/// 多行内容仅检查长度，不改动正文和引用的偏移。
fn length(label: &str, value: &str, limit: u64) -> Result<()> {
    let count = value.chars().count();
    check(
        count <= limit as usize,
        422,
        &format!("{label}不能超过 {limit} 个字符，当前 {count} 个字符"),
    )
}

/// 只检查对应请求模型中的字段，缺失或类型不符由模型校验处理。
pub(super) fn request(op: Op, schema: &str, body: &V) -> Result<()> {
    let schemas = &CONTRACT["components"]["schemas"];
    let rules = &schemas[schema]["properties"];
    let label = match schema {
        "Named" if matches!(op, Op::CreateSpace | Op::RenameSpace) => Some("工作空间名称"),
        "Named" => Some("项目名称"),
        "FolderData" => Some("目录名称"),
        "RoleInput" => Some("角色名称"),
        "Grant" | "TokenUpdate" => Some("访问令牌名称"),
        "RoomCreate" => Some("协作室名称"),
        "RoomJoin" => Some("智能体名称"),
        _ => None,
    };
    if let (Some(label), Some(name)) = (label, body["name"].as_str()) {
        single(&rules["name"], label, name, true)?;
    }
    if matches!(
        schema,
        "Credentials" | "Membership" | "NewUser" | "Deletion"
    ) && let Some(username) = body["username"].as_str()
    {
        single(&rules["username"], "用户名", username, true)?;
    }
    if matches!(schema, "Save" | "Note" | "RoomPublish")
        && let Some(title) = body["title"].as_str()
    {
        single(
            &rules["title"],
            if schema == "Note" {
                "备忘标题"
            } else {
                "文章标题"
            },
            title,
            true,
        )?;
    }
    if schema == "Save" {
        for (key, label) in [
            ("product_version", "产品版本号"),
            ("change_summary", "变更摘要"),
        ] {
            if let Some(value) = body[key].as_str() {
                single(&rules[key], label, value, false)?;
            }
        }
        for tag in body.list("tags") {
            single(
                &rules["tags"]["items"],
                "标签",
                tag.as_str().unwrap_or_default(),
                true,
            )?;
        }
        for link in body.list("links") {
            single(
                &schemas["Link"]["properties"]["name"],
                "资源名称",
                link.s("name"),
                true,
            )?;
        }
    }
    for (field, label) in [
        (
            "content",
            match schema {
                "RoomPost" => "协作室消息",
                "RoomPublish" => "整理正文",
                _ => "批注正文",
            },
        ),
        ("summary", "记忆摘要"),
        ("description", "描述"),
        ("duty", "智能体职责"),
        ("quote", "批注摘录"),
    ] {
        if let (Some(value), Some(limit)) =
            (body[field].as_str(), rules[field]["maxLength"].as_u64())
        {
            length(label, value, limit)?;
        }
    }
    Ok(())
}
