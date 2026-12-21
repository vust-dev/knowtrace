//! 在授权后的写事务内检查资源名称。只对判重查询启用自定义比较，
//! 不改写历史名称、确认文本、原有排序或数据库结构。
use super::*;
use std::cmp::Ordering;
use unicase::UniCase;

/// 使用与区域无关的 Unicode 全量大小写折叠，不合并内部空白或全半角。
pub fn compare(a: &str, b: &str) -> Ordering {
    UniCase::unicode(a.trim()).cmp(&UniCase::unicode(b.trim()))
}

/// 升级和还原只检查存量，不因旧重名拒绝启动，也不把名称或资源编号写入日志。
pub async fn inspect_existing<'e>(db: impl sqlx::Executor<'e, Database = Sqlite>) {
    let result = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM members m JOIN workspaces w ON w.id=m.workspace_id
            WHERE m.role='owner' GROUP BY m.user_id,w.name COLLATE kt_name HAVING count(*)>1
            UNION ALL
            SELECT 1 FROM projects WHERE deleted_at IS NULL
            GROUP BY workspace_id,name COLLATE kt_name HAVING count(*)>1
            UNION ALL
            SELECT 1 FROM knowledge_folders
            GROUP BY project_id,parent_id,name COLLATE kt_name HAVING count(*)>1
        )",
    )
    .fetch_one(db)
    .await;
    match result {
        Ok(true) => {
            tracing::warn!(target: "knowtrace::database", "Existing duplicate names preserved. Review workspace, project and folder names.")
        }
        Err(_) => tracing::warn!(target: "knowtrace::database", "Could not check existing names"),
        Ok(false) => {}
    }
}

/// 仅报告当前操作可用的信息，不暴露其他所有者和令牌范围外的资源。
fn available(c: &Ctx, conflict: i64, message: &str) -> Result<()> {
    if conflict != 0 {
        let message = if c.token.is_object() {
            "该名称不可用，请更换名称"
        } else {
            message
        };
        return Err(Failure(409, json!({"code":"NAME_CONFLICT","message":message})).into());
    }
    Ok(())
}

/// 创建空间、添加共同所有者和交接共用此入口。禁用账号仍保留其直接所有权。
pub async fn add_owner(c: &mut Ctx, workspace: &str, user: &str) -> Result<()> {
    let conflict = count!(
        c,
        "SELECT EXISTS(
            SELECT 1 FROM members m
            JOIN workspaces other ON other.id=m.workspace_id
            JOIN workspaces current ON current.id=?1
            WHERE m.user_id=?2 AND m.role='owner' AND m.workspace_id<>?1
              AND other.name=current.name COLLATE kt_name
        )",
        workspace,
        user
    );
    available(c, conflict, "工作空间名称不可用，请更换名称")
}

/// 改名需要同时满足全部直接所有者的约束，角色授权不占用名称。
pub async fn rename_space(c: &mut Ctx, workspace: &str, name: &str) -> Result<()> {
    let conflict = count!(
        c,
        "SELECT EXISTS(
            SELECT 1 FROM members current
            JOIN members other ON other.user_id=current.user_id
            JOIN workspaces w ON w.id=other.workspace_id
            WHERE current.workspace_id=?1 AND current.role='owner'
              AND other.role='owner' AND other.workspace_id<>?1
              AND w.name=?2 COLLATE kt_name
        )",
        workspace,
        name
    );
    available(c, conflict, "工作空间名称不可用，请更换名称")
}

/// 回收站不占用名称，恢复和转移均以即将进入的工作空间为准。
pub async fn project(c: &mut Ctx, i: &Input, workspace: &str, name: &str) -> Result<()> {
    let exclude = (i.op != Op::CreateProject).then_some(i.id.as_str());
    let conflict = count!(
        c,
        "SELECT EXISTS(
            SELECT 1 FROM projects WHERE workspace_id=? AND deleted_at IS NULL
              AND id IS NOT ? AND name=? COLLATE kt_name
        )",
        workspace,
        exclude,
        name
    );
    let message = match i.op {
        Op::RecoverProject => "当前工作空间已有同名项目，请先修改在用项目的名称再恢复",
        Op::TransferProject => "目标工作空间已有同名项目，请先修改项目名称再转移",
        _ => "当前工作空间已有同名项目，请更换名称",
    };
    available(c, conflict, message)
}

/// 以最终父目录为准。IS 同时处理普通目录和父标识为 NULL 的根层。
pub async fn folder(
    c: &mut Ctx,
    project: &str,
    parent: Option<&str>,
    name: &str,
    exclude: Option<&str>,
) -> Result<()> {
    let conflict = count!(
        c,
        "SELECT EXISTS(
            SELECT 1 FROM knowledge_folders WHERE project_id=? AND parent_id IS ?
              AND id IS NOT ? AND name=? COLLATE kt_name
        )",
        project,
        parent,
        exclude,
        name
    );
    available(
        c,
        conflict,
        "同级已有同名目录，请修改目录名或选择其他上级目录",
    )
}
