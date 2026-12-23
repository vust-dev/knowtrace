//! 管理员按需查看全站数据规模。缓存仅属于当前服务实例，不持久化统计历史。
use super::*;
use std::{fs, io::ErrorKind, time::Instant};

/// 普通访问仅在上次采集成功十分钟后重新统计，不主动轮询。
const CACHE_TTL: Duration = Duration::from_secs(600);

/// 只缓存成功结果。等待锁的刷新请求可复用等待期间完成的采集。
#[derive(Default)]
pub struct Cache {
    snapshot: tokio::sync::Mutex<Option<(Instant, V)>>,
}

impl Cache {
    /// 等待采集时不占用鉴权连接，避免多个管理员同时刷新耗尽连接池。
    pub async fn load(&self, app: &App, refresh: bool) -> Result<V> {
        let requested = Instant::now();
        let mut cache = self.snapshot.lock().await;
        if let Some((at, data)) = cache.as_ref()
            && (*at >= requested || (!refresh && at.elapsed() < CACHE_TTL))
        {
            return Ok(data.clone());
        }
        let mut c = api::context(app, false).await?;
        let counts = one!(c, include_str!("statistics.sql"));
        let projects = rows!(c, include_str!("project_statistics.sql"));
        c.tx.commit().await?;
        let root = app.cfg.data.clone();
        let storage = tokio::task::spawn_blocking(move || storage(&root)).await??;
        let data =
            json!({"collected_at":now(),"counts":counts,"projects":projects,"storage":storage});
        *cache = Some((Instant::now(), data.clone()));
        Ok(data)
    }
}

/// 文件分类按数据目录的第一层确定。大小按普通文件长度计算，不跟随符号链接。
#[derive(Default, serde::Serialize)]
struct Storage {
    database: u64,
    auxiliary: u64,
    blobs: u64,
    attachments: u64,
    logs: u64,
    backup: u64,
    other: u64,
    total: u64,
    capacity: u64,
    available: u64,
}

/// 目录遍历在阻塞线程进行。轮转、删除导致的文件消失可忽略，权限等错误不能算作零。
fn storage(root: &Path) -> Result<Storage> {
    let mut result = Storage {
        capacity: fs2::total_space(root)?,
        available: fs2::available_space(root)?,
        ..Default::default()
    };
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let entries = match fs::read_dir(&dir) {
            Err(e) if e.kind() == ErrorKind::NotFound && dir != root => continue,
            value => value?,
        };
        for entry in entries {
            let entry = entry?;
            let meta = match entry.metadata() {
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                value => value?,
            };
            let path = entry.path();
            if meta.is_dir() {
                pending.push(path);
            } else if meta.is_file() {
                let relative = path.strip_prefix(root)?;
                let bucket = match relative.iter().next().and_then(|part| part.to_str()) {
                    Some("knowtrace.db") => &mut result.database,
                    Some("knowtrace.db-wal" | "knowtrace.db-shm") => &mut result.auxiliary,
                    Some("blobs") => &mut result.blobs,
                    Some("attachments") => &mut result.attachments,
                    Some("logs") => &mut result.logs,
                    Some("backup") => &mut result.backup,
                    _ => &mut result.other,
                };
                *bucket += meta.len();
                result.total += meta.len();
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 两个并发的强制刷新应共用同一个时间点，后续独立刷新仍须读取最新文件。
    #[tokio::test]
    async fn concurrent_refresh() -> Result<()> {
        let root = tempfile::tempdir()?;
        let cfg = Arc::new(Config {
            data: root.path().into(),
            ..Config::default()
        });
        let app = App {
            pool: connect(&cfg).await?,
            cfg,
            backup: Default::default(),
            statistics: Default::default(),
        };
        let cache = &app.statistics;
        let (first, second) = tokio::try_join!(cache.load(&app, true), cache.load(&app, true))?;
        assert_eq!(first, second);
        fs::write(root.path().join("example"), [1; 36])?;
        // 仅调整测试快照的时间，验证第 599 秒仍能命中，第 600 秒按需重新采集。
        cache.snapshot.lock().await.as_mut().unwrap().0 -= Duration::from_secs(599);
        assert_eq!(cache.load(&app, false).await?, first);
        cache.snapshot.lock().await.as_mut().unwrap().0 -= Duration::from_secs(1);
        assert_eq!(cache.load(&app, false).await?["storage"]["other"], 36);
        fs::write(root.path().join("example"), [1; 48])?;
        assert_eq!(cache.load(&app, true).await?["storage"]["other"], 48);
        Ok(())
    }

    /// 目录外文件和符号链接不能增加实例用量。
    #[test]
    fn file_categories() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path().join("data");
        for (i, name) in [
            "knowtrace.db",
            "knowtrace.db-wal",
            "knowtrace.db-shm",
            "blobs/ab/id",
            "attachments/cd/id",
            "logs/access.log",
            "backup/work/tmp",
            "other",
        ]
        .iter()
        .enumerate()
        {
            let file = root.join(name);
            fs::create_dir_all(file.parent().unwrap())?;
            fs::write(file, vec![0; i + 1])?;
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(temp.path(), root.join("link"))?;
        let s = storage(&root)?;
        assert_eq!(
            [
                s.database,
                s.auxiliary,
                s.blobs,
                s.attachments,
                s.logs,
                s.backup,
                s.other,
                s.total
            ],
            [1, 5, 4, 5, 6, 7, 8, 36]
        );
        assert!(s.capacity >= s.available);
        Ok(())
    }
}
