//! 只为已运行 v0.4.0 分步迁移的开发库衔接合并后的正式迁移。
use super::*;
use sqlx::migrate::{MigrateError, Migrator};

static MIGRATOR: Migrator = sqlx::migrate!();
const STEP: &str = "\n-- v0.4.0 step\n";

/// 正常安装和发布版升级完全由 SQLx 管理，只有已知的版本冲突才检查开发库。
pub async fn run(pool: &SqlitePool) -> Result<()> {
    match MIGRATOR.run(pool).await {
        Err(err @ (MigrateError::VersionMismatch(4) | MigrateError::VersionMissing(5 | 6))) => {
            if !upgrade_preview(pool).await? {
                return Err(err.into());
            }
            MIGRATOR.run(pool).await?;
        }
        result => result?,
    }
    Ok(())
}

/// 逐项匹配历史脚本，补齐剩余步骤与收拢迁移记录在同一事务内完成。
async fn upgrade_preview(pool: &SqlitePool) -> Result<bool> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let rows: Vec<(i64, Vec<u8>, bool)> =
        sqlx::query_as("SELECT version,checksum,success FROM _sqlx_migrations ORDER BY version")
            .fetch_all(&mut *tx)
            .await?;
    let release = MIGRATOR
        .iter()
        .find(|m| m.version == 4)
        .context("缺少 v0.4.0 迁移")?;
    let steps: Vec<_> = release.sql.split(STEP).collect();
    let expected = MIGRATOR.iter().take(3).map(|m| m.checksum.to_vec()).chain(
        steps
            .iter()
            .take(3)
            .map(|sql| sha2::Sha384::digest(sql.as_bytes()).to_vec()),
    );
    if steps.len() != 4
        || !(4..=6).contains(&rows.len())
        || rows
            .iter()
            .zip(expected)
            .enumerate()
            .any(|(i, ((version, checksum, ok), want))| {
                !ok || *version != i as i64 + 1 || *checksum != want
            })
    {
        return Ok(false);
    }
    for sql in &steps[rows.len() - 3..] {
        sqlx::raw_sql(sql).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM _sqlx_migrations WHERE version IN (5,6)")
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE _sqlx_migrations SET description=?, checksum=? WHERE version=4")
        .bind(release.description.as_ref())
        .bind(release.checksum.as_ref())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::migrate::{Migrate, Migration, MigrationType};

    /// 从 v0.5.0 升级后保留历史勋章和精选顺序，已有勋章默认不佩戴。
    #[tokio::test]
    async fn upgrade_existing_badges() -> Result<()> {
        let pool = SqlitePool::connect("sqlite::memory:").await?;
        let mut conn = pool.acquire().await?;
        conn.ensure_migrations_table().await?;
        for migration in MIGRATOR.iter().take(5) {
            conn.apply(migration).await?;
        }
        sqlx::raw_sql(
            "INSERT INTO users(id,username,password_hash,is_admin,is_active,created_at)
                VALUES('u','测试','',0,1,'2026');
             INSERT INTO user_badges(id,user_id,badge,featured,created_at)
                VALUES('a','u','first',1,'2026'),('b','u','writer',2,'2026');",
        )
        .execute(&mut *conn)
        .await?;
        drop(conn);
        run(&pool).await?;
        let badges: Vec<(String, i64, Option<i64>)> =
            sqlx::query_as("SELECT badge,featured,worn FROM user_badges ORDER BY featured")
                .fetch_all(&pool)
                .await?;
        assert_eq!(
            badges,
            vec![("first".into(), 1, None), ("writer".into(), 2, None)]
        );
        sqlx::query("UPDATE user_badges SET worn=1 WHERE id='a'")
            .execute(&pool)
            .await?;
        let err = sqlx::query("UPDATE user_badges SET worn=1 WHERE id='b'")
            .execute(&pool)
            .await
            .unwrap_err();
        assert!(
            err.as_database_error()
                .is_some_and(|e| e.is_unique_violation())
        );
        Ok(())
    }

    /// 分别构造已发布的 v0.3.0 和三个开发版进度，确认升级不会重跑排序或放过未知校验和。
    #[tokio::test]
    async fn upgrade_release_and_previews() -> Result<()> {
        let sql = include_str!("../migrations/0004_v0_4_0.sql");
        for applied in 0..=3 {
            let temp = tempfile::tempdir()?;
            let cfg = Config {
                data: temp.path().into(),
                ..Config::default()
            };
            let pool = SqlitePool::connect_with(
                SqliteConnectOptions::new()
                    .filename(cfg.data.join("knowtrace.db"))
                    .create_if_missing(true),
            )
            .await?;
            let mut conn = pool.acquire().await?;
            conn.ensure_migrations_table().await?;
            for migration in MIGRATOR.iter().take(3) {
                conn.apply(migration).await?;
            }
            sqlx::raw_sql(
                "INSERT INTO workspaces(id,name,created_at) VALUES('w','空间','2026');
                INSERT INTO projects(id,workspace_id,name,created_at) VALUES('p','w','工程','2026');
                INSERT INTO documents(id,project_id,status,tags,links,created_at,updated_at)
                    VALUES('d','p','active','[]','[]','2026','2026');",
            )
            .execute(&mut *conn)
            .await?;
            for (n, step) in sql.split(STEP).take(applied).enumerate() {
                conn.apply(&Migration::new(
                    4 + n as i64,
                    "preview".into(),
                    MigrationType::Simple,
                    step.into(),
                    false,
                ))
                .await?;
            }
            if applied > 0 {
                sqlx::query("UPDATE documents SET sort_order=42")
                    .execute(&mut *conn)
                    .await?;
            }
            if applied == 3 {
                let update = "UPDATE _sqlx_migrations SET checksum=? WHERE version=6";
                let checksum: Vec<u8> =
                    sqlx::query_scalar("SELECT checksum FROM _sqlx_migrations WHERE version=6")
                        .fetch_one(&mut *conn)
                        .await?;
                sqlx::query(update)
                    .bind(vec![0_u8; 48])
                    .execute(&mut *conn)
                    .await?;
                assert!(run(&pool).await.is_err());
                assert_eq!(
                    sqlx::query_scalar::<_, i64>("SELECT count(*) FROM _sqlx_migrations")
                        .fetch_one(&mut *conn)
                        .await?,
                    6
                );
                sqlx::query(update)
                    .bind(checksum)
                    .execute(&mut *conn)
                    .await?;
            }
            drop(conn);
            pool.close().await;
            let pool = connect(&cfg).await?;
            run(&pool).await?;
            let row: (String, String, i64) = sqlx::query_as(
                "SELECT w.description,p.description,d.sort_order FROM documents d
                 JOIN projects p ON d.project_id=p.id JOIN workspaces w ON p.workspace_id=w.id",
            )
            .fetch_one(&pool)
            .await?;
            assert_eq!(
                row,
                (
                    String::new(),
                    String::new(),
                    if applied == 0 { 1 } else { 42 }
                )
            );
            let versions: Vec<i64> =
                sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
                    .fetch_all(&pool)
                    .await?;
            assert_eq!(
                versions,
                MIGRATOR.iter().map(|m| m.version).collect::<Vec<_>>()
            );
            pool.close().await;
        }
        Ok(())
    }
}
