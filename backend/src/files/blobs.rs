//! 项目内原件去重。所有关联变更持有 SQLite 写锁，文件名永不复用。
use super::*;
use std::fs;

/// 物理键与对外的附件 ID 分离，协作室临时图片仍位于原目录。
pub fn path(data: &Path, id: &str) -> Result<PathBuf> {
    valid(uuid::Uuid::parse_str(id).is_ok_and(|x| x.to_string() == id))?;
    Ok(data.join("blobs").join(&id[..2]).join(id))
}

/// 只使用服务端已验证的摘要。命中时不再读取上传临时文件。
pub async fn store(
    db: &mut sqlx::SqliteConnection,
    changes: &mut Changes,
    data: &Path,
    project: &str,
    sha: &str,
    size: i64,
    source: &Path,
) -> Result<String> {
    if let Some(id) = sqlx::query_scalar::<_, String>(
        "SELECT id FROM attachment_blobs WHERE project_id=? AND sha256=unhex(?) AND size=?",
    )
    .bind(project)
    .bind(sha)
    .bind(size)
    .fetch_optional(&mut *db)
    .await?
    {
        let meta = fs::symlink_metadata(path(data, &id)?)?;
        anyhow::ensure!(meta.is_file() && meta.len() == size as u64, "附件原件异常");
        return Ok(id);
    }
    let id = uid();
    let target = path(data, &id)?;
    fs::create_dir_all(target.parent().unwrap())?;
    fs::hard_link(source, &target)?;
    changes.added.push(target);
    sqlx::query("INSERT INTO attachment_blobs(id,project_id,sha256,size,created_at) VALUES(?,?,unhex(?),?,?)")
        .bind(&id).bind(project).bind(sha).bind(size).bind(now()).execute(db).await?;
    Ok(id)
}

/// 删除逻辑附件后才检查剩余关联，避免维护额外的可漂移计数器。
pub async fn release(c: &mut Ctx, blob: &str) -> Result<()> {
    if exec!(c, "DELETE FROM attachment_blobs WHERE id=?1 AND NOT EXISTS (SELECT 1 FROM attachments WHERE blob_id=?1)", blob).rows_affected() != 0 {
        c.files.deleted.push(path(&c.cfg.data, blob)?);
    }
    Ok(())
}

/// 老库首次启动及快照还原时验证每一份原件。校验失败时保留全部旧路径，可重试。
pub async fn initialize(pool: &SqlitePool, data: &Path) -> Result<()> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let mismatch: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM attachments a LEFT JOIN attachment_blobs b ON b.id=a.blob_id
         WHERE a.blob_id IS NOT NULL AND (b.id IS NULL OR b.project_id<>a.project_id
         OR b.size<>a.size OR b.sha256 IS NOT unhex(a.sha256)))",
    )
    .fetch_one(&mut *tx)
    .await?;
    anyhow::ensure!(!mismatch, "附件与原件索引不一致，停止迁移和清理");
    let mut changes = Changes::default();
    let legacy = sqlx::query_as::<_, (String, String, String, i64)>(
        "SELECT id,project_id,sha256,size FROM attachments WHERE blob_id IS NULL",
    )
    .fetch_all(&mut *tx)
    .await?;
    let migrated = legacy.len();
    if migrated != 0 {
        sqlx::query("INSERT OR IGNORE INTO attachment_legacy_cleanup SELECT id FROM attachments WHERE blob_id IS NULL")
            .execute(&mut *tx).await?;
    }
    for (id, project, sha, size) in legacy {
        let source = super::path(data, &id)?;
        let verify = source.clone();
        let (bytes, hash) = tokio::task::spawn_blocking(move || -> Result<_> {
            let mut digest = Sha256::new();
            let bytes = std::io::copy(&mut fs::File::open(verify)?, &mut digest)?;
            Ok((bytes, format!("{:x}", digest.finalize())))
        })
        .await?
        .with_context(|| format!("无法读取原附件 {id}"))?;
        anyhow::ensure!(bytes == size as u64 && hash == sha, "附件校验失败 {id}");
        let blob = store(&mut tx, &mut changes, data, &project, &sha, size, &source).await?;
        sqlx::query("UPDATE attachments SET blob_id=? WHERE id=?")
            .bind(blob)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    // 避免提交期间任务被取消时移除已提交的文件，未提交的孤儿由后续启动回收。
    changes.added.clear();
    tx.commit().await?;

    if migrated != 0 {
        tracing::info!(migrated, "已完成存量附件校验和去重");
    }
    sweep(pool, data).await
}

/// 在写锁内仅扫描专用分片目录的规范 UUID 原件，跳过符号链接和非托管文件。
async fn sweep(pool: &SqlitePool, data: &Path) -> Result<()> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    // 队列与关联一同提交，重复执行时旧路径可能已经不存在。
    let pending = sqlx::query_scalar::<_, String>("SELECT id FROM attachment_legacy_cleanup")
        .fetch_all(&mut *tx)
        .await?;
    for id in pending {
        match fs::remove_file(super::path(data, &id)?) {
            Ok(()) => (),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(e) => {
                tracing::warn!(%e,"存量附件旧路径清理失败");
                continue;
            }
        }
        sqlx::query("DELETE FROM attachment_legacy_cleanup WHERE id=?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    let live: HashSet<String> = sqlx::query_scalar("SELECT id FROM attachment_blobs")
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .collect();
    let root = data.join("blobs");
    if root.try_exists()? && fs::symlink_metadata(&root)?.is_dir() {
        let mut removed = 0;
        for dir in fs::read_dir(&root)? {
            let dir = dir?;
            if !dir.file_type()?.is_dir() {
                continue;
            }
            for file in fs::read_dir(dir.path())? {
                let file = file?;
                let name = file.file_name();
                let Some(id) = name.to_str() else { continue };
                if !live.contains(id)
                    && file.file_type()?.is_file()
                    && path(data, id).is_ok_and(|p| p == file.path())
                {
                    match fs::remove_file(file.path()) {
                        Ok(()) => removed += 1,
                        Err(e) => tracing::warn!(%e,"孤立附件清理失败"),
                    }
                }
            }
        }
        if removed > 0 {
            tracing::info!(removed, "已清理孤立附件原件");
        }
    }
    tx.commit().await?;
    Ok(())
}
