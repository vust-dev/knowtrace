//! 实例级备份。配置与执行记录独立于业务库，不随快照迁移。
use super::*;
use chrono::{Datelike, NaiveTime};
use std::fs;
use tokio::sync::{Mutex, OwnedMutexGuard};
mod archive;
mod dav;
mod tls;

/// 单实例任务锁覆盖快照、重试和清理，配置测试期间也不允许切换目标。
pub struct Manager {
    dir: PathBuf,
    db: SqlitePool,
    instance: String,
    gate: Arc<Mutex<()>>,
}
type Actor = (V, Option<RequestSource>);

/// 固定按北京时间计算最近到期时间与下一次计划，停机多天也只补一次。
fn slots(cfg: &V, at: DateTime<Utc>) -> Result<(DateTime<Utc>, DateTime<Utc>)> {
    let zone = TimeDelta::hours(8);
    let day = (at + zone).date_naive();
    let weekday = cfg["weekday"].as_i64().unwrap_or_default();
    let period = TimeDelta::days(if weekday == 0 { 1 } else { 7 });
    let delta = if weekday == 0 {
        0
    } else {
        (day.weekday().number_from_monday() as i64 - weekday).rem_euclid(7)
    };
    let mut last = day
        .and_time(NaiveTime::parse_from_str(cfg.s("run_time"), "%H:%M")?)
        .and_utc()
        - zone
        - TimeDelta::days(delta);
    if last > at {
        last -= period;
    }
    Ok((last, last + period))
}

/// 目标与账号共同决定远程文件的管理范围。
fn target(cfg: &V) -> String {
    digest(format!("{}\n{}", cfg.s("url"), cfg.s("username")))
}

/// 审计写入使用独立短事务，不跨网络操作持有业务库写锁。
async fn audit(app: &App, actor: &Actor, action: &str, id: &str) -> Result<()> {
    let mut c = api::context(app, true).await?;
    c.me = actor.0.clone();
    c.source = actor.1.clone();
    c.audit(action, "WebDAV", id).await?;
    c.tx.commit().await?;
    Ok(())
}

/// 密码按 Unicode 字符计数。启用后密码缺失时拒绝任务，不能降级为明文备份。
fn archive_password(cfg: &V) -> Result<Option<&str>> {
    if cfg["encrypted"] != true {
        return Ok(None);
    }
    let password = cfg.s("encryption_password");
    check(
        password.chars().count() >= 6,
        422,
        "备份加密密码至少需要 6 个字符",
    )?;
    Ok(Some(password))
}

/// 旧客户端未传开关时保留原策略，显式关闭才移除本机密码。
fn merge_encryption(cfg: &mut V, old: &V) -> Result<()> {
    let enabled = cfg["encrypted"]
        .as_bool()
        .unwrap_or(old["encrypted"] == true);
    cfg["encrypted"] = json!(enabled);
    if !enabled {
        if let Some(fields) = cfg.as_object_mut() {
            fields.remove("encryption_password");
        }
    } else if cfg.s("encryption_password").is_empty() && old["encrypted"] == true {
        cfg["encryption_password"] = old["encryption_password"].clone();
    }
    archive_password(cfg)?;
    Ok(())
}

/// 首次访问时恢复中断状态，仅清理专用工作目录。
async fn manager(app: &App) -> Result<&Manager> {
    app.backup
        .get_or_try_init(|| open(app.cfg.data.join("backup")))
        .await
}

/// 只回收带本实例前缀的工作目录，避免误删用户存放的其他文件。
async fn open(dir: PathBuf) -> Result<Manager> {
    fs::create_dir_all(&dir)?;
    #[cfg(unix)]
    fs::set_permissions(&dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    let db = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(dir.join("state.db"))
            .create_if_missing(true),
    )
    .await?;
    sqlx::raw_sql(include_str!("state.sql"))
        .execute(&db)
        .await?;
    sqlx::query("INSERT OR IGNORE INTO identity VALUES(1,?)")
        .bind(uid())
        .execute(&db)
        .await?;
    let instance: String = sqlx::query_scalar("SELECT instance FROM identity")
        .fetch_one(&db)
        .await?;
    sqlx::query(
        "UPDATE jobs SET status='interrupted',stage='服务重启，任务中断',
         finished=? WHERE status='running'",
    )
    .bind(now())
    .execute(&db)
    .await?;
    let work = dir.join("work");
    fs::create_dir_all(&work)?;
    for entry in fs::read_dir(work)? {
        let entry = entry?;
        if entry.file_type()?.is_dir()
            && entry
                .file_name()
                .to_string_lossy()
                .starts_with(&format!("{instance}-"))
        {
            fs::remove_dir_all(entry.path())?;
        }
    }
    Ok(Manager {
        dir,
        db,
        instance,
        gate: Default::default(),
    })
}
impl Manager {
    /// 配置缺失表示尚未启用，解析失败时绝不写回默认值。
    fn config(&self) -> Result<V> {
        match fs::read(self.dir.join("config.json")) {
            Ok(bytes) => {
                let mut cfg: V = serde_json::from_slice(&bytes)?;
                if cfg.get("encrypted").is_none() {
                    cfg["encrypted"] = json!(false);
                }
                api::validate("BackupSettings", &cfg)?;
                Ok(cfg)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(
                json!({"url":"","username":"","encrypted":false,"enabled":false,"run_time":"02:00","weekday":0,"keep":0,"allow_http":false}),
            ),
            Err(e) => Err(e.into()),
        }
    }
    /// 同目录原子替换，避免写入中断丢失可用配置。
    fn save(&self, cfg: &V) -> Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(&self.dir)?;
        #[cfg(unix)]
        file.as_file()
            .set_permissions(std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
        serde_json::to_writer(&mut file, cfg)?;
        file.as_file().sync_all()?;
        file.persist(self.dir.join("config.json"))?;
        Ok(())
    }
    /// 查询结果使用显式字段列表，不向客户端返回凭证或远端实体标签。
    async fn history(&self, offset: i64) -> Result<V> {
        let items = sqlx::query(
            "SELECT id,kind,started,finished,status,stage,filename,size
             FROM jobs ORDER BY rowid DESC LIMIT 10 OFFSET ?",
        )
        .bind(offset)
        .fetch_all(&self.db)
        .await?
        .into_iter()
        .map(db::row_json)
        .collect::<Result<Vec<_>>>()?;
        let total: i64 = sqlx::query_scalar("SELECT count(*) FROM jobs")
            .fetch_one(&self.db)
            .await?;
        Ok(json!({"items":items,"total":total}))
    }
    /// 执行中状态独立于历史分页。
    async fn status(&self, cfg: V) -> Result<V> {
        let next = if cfg["enabled"] == true {
            Some(stamp(slots(&cfg, Utc::now())?.1))
        } else {
            None
        };
        let count: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM jobs WHERE kind='auto' AND target=?
             AND removed=0 AND status IN ('success','warning')",
        )
        .bind(target(&cfg))
        .fetch_one(&self.db)
        .await?;
        let last: Option<String> = sqlx::query_scalar(
            "SELECT max(finished) FROM jobs WHERE status IN ('success','warning')",
        )
        .fetch_one(&self.db)
        .await?;
        let mut active: Option<String> =
            sqlx::query_scalar("SELECT stage FROM jobs WHERE status='running' LIMIT 1")
                .fetch_optional(&self.db)
                .await?;
        if active.is_none() && self.gate.try_lock().is_err() {
            active = Some("正在完成备份操作".into());
        }
        let configured = !cfg.s("password").is_empty();
        Ok(json!({
            "settings":cfg.without(&["password","encryption_password","anchor"]),
            "configured":configured,"next":next,"last":last,"active":active,"count":count
        }))
    }
    /// 任务记录兼作定时游标，保证进程重启后不重复触发同一计划。
    async fn start(
        &self,
        app: &App,
        actor: Actor,
        cfg: V,
        slot: Option<String>,
        guard: OwnedMutexGuard<()>,
    ) -> Result<V> {
        check(!cfg.s("password").is_empty(), 409, "请先保存 WebDAV 设置")?;
        let kind = if slot.is_some() { "auto" } else { "manual" };
        let id = uid();
        sqlx::query(
            "INSERT INTO jobs(id,kind,started,target,slot,status,stage)
             VALUES(?,?,?,?,?,'running','检查存储')",
        )
        .bind(&id)
        .bind(kind)
        .bind(now())
        .bind(target(&cfg))
        .bind(slot)
        .execute(&self.db)
        .await?;
        let result = json!({"id":id});
        let app = app.clone();
        tokio::spawn(async move {
            let _guard = guard;
            let m = app.backup.get().unwrap();
            let _ = audit(
                &app,
                &actor,
                if kind == "auto" {
                    "backup_auto"
                } else {
                    "backup_manual"
                },
                &id,
            )
            .await;
            let start = std::time::Instant::now();
            let outcome = m.run(&app, &id, &cfg, kind).await;
            let (status, msg) = match &outcome {
                Ok((true, _)) => ("success", "备份成功"),
                Ok((false, _)) => ("warning", "备份成功，清理异常，请检查权限和强 ETag 支持"),
                Err(e) => (
                    "failed",
                    e.downcast_ref::<Failure>()
                        .map(|f| f.1.s("message"))
                        .unwrap_or("备份失败，请检查本机空间、数据库与附件完整性"),
                ),
            };
            if sqlx::query("UPDATE jobs SET status=?,stage=?,finished=? WHERE id=?")
                .bind(status)
                .bind(msg)
                .bind(now())
                .bind(&id)
                .execute(&m.db)
                .await
                .is_err()
            {
                tracing::error!(jobId = id.as_str(), "Failed to save backup result");
            }
            let duration = logging::duration(start.elapsed());
            match outcome {
                Ok((true, bytes)) => {
                    tracing::info!(jobId = id.as_str(), size = %logging::size(bytes), duration, "Backup completed")
                }
                Ok((false, bytes)) => {
                    tracing::warn!(jobId = id.as_str(), size = %logging::size(bytes), duration, "Backup completed but pruning failed")
                }
                Err(err) => log_failure(&err, Some(&id), &duration, actor.1.as_ref()),
            }
            let _ = audit(&app, &actor, &format!("backup_{status}"), &id).await;
        });
        Ok(result)
    }
    /// 进度持久化以便关闭浏览器后重新查看。
    async fn stage(&self, id: &str, text: &str) -> Result<()> {
        sqlx::query("UPDATE jobs SET stage=? WHERE id=?")
            .bind(text)
            .bind(id)
            .execute(&self.db)
            .await?;
        Ok(())
    }
    /// 传输重试复用同一份本机快照，每次重新打开文件从头上传。
    async fn run(&self, app: &App, id: &str, cfg: &V, kind: &str) -> Result<(bool, u64)> {
        let work = tempfile::Builder::new()
            .prefix(&format!("{}-", self.instance))
            .tempdir_in(self.dir.join("work"))?;
        let password = archive_password(cfg)?;
        let marker = if password.is_some() { "-encrypted" } else { "" };
        let mut archive = None;
        let prefix = format!(
            "KnowTrace-{}-{}-{kind}{marker}",
            &self.instance[..8],
            (Utc::now() + TimeDelta::hours(8)).format("%Y%m%d-%H%M%S")
        );
        for (attempt, delay) in [0, 1, 5, 15].into_iter().enumerate() {
            if delay > 0 {
                tracing::debug!(jobId = id, attempt = attempt + 1, delay = %logging::duration(Duration::from_secs(delay * 60)), "Retrying WebDAV backup");
                self.stage(id, &format!("网络异常，{delay} 分钟后重试"))
                    .await?;
                tokio::time::sleep(Duration::from_secs(delay * 60)).await;
            }
            let result = async {
                let dav = dav::Dav::connect(cfg).await?;
                let path = match &archive {
                    Some(path) => path,
                    None => {
                        self.stage(id, "生成快照并压缩").await?;
                        archive.insert(archive::create(app, work.path(), password).await?)
                    }
                };
                self.stage(id, "上传并校验").await?;
                let file = tokio::fs::File::open(path).await?;
                let size = file.metadata().await?.len();
                let (name, tag) = dav.publish(file, size, &prefix, "zip").await?;
                Ok::<_, anyhow::Error>((dav, name, tag, size))
            }
            .await;
            match result {
                Err(e)
                    if attempt < 3 && e.downcast_ref::<Failure>().is_some_and(|f| f.0 == 503) =>
                {
                    continue;
                }
                Err(e) => return Err(e),
                Ok((dav, name, tag, size)) => {
                    sqlx::query(
                        "UPDATE jobs SET filename=?,etag=?,size=?,status='success',
                         finished=?,stage='备份成功' WHERE id=?",
                    )
                    .bind(name)
                    .bind(tag)
                    .bind(size as i64)
                    .bind(now())
                    .bind(id)
                    .execute(&self.db)
                    .await?;
                    let keep = cfg["keep"].as_i64().unwrap_or_default();
                    if kind == "auto" && keep > 0 {
                        let result = self.prune(&dav, cfg, keep).await;
                        let _ = audit(
                            app,
                            &(json!({"username":"系统"}), None),
                            if result.is_ok() {
                                "backup_pruned"
                            } else {
                                "backup_prune_failed"
                            },
                            id,
                        )
                        .await;
                        return Ok((result.is_ok(), size));
                    }
                    return Ok((true, size));
                }
            }
        }
        unreachable!()
    }
    /// 只操作同一目标上本实例已确认的定时文件，缺少强标签时保守跳过。
    async fn prune(&self, dav: &dav::Dav<'_>, cfg: &V, keep: i64) -> Result<()> {
        let rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
            "SELECT id,filename,etag FROM jobs WHERE kind='auto' AND target=?
             AND removed=0 AND status IN ('success','warning')
             ORDER BY rowid DESC LIMIT -1 OFFSET ?",
        )
        .bind(target(cfg))
        .bind(keep)
        .fetch_all(&self.db)
        .await?;
        let mut skipped = false;
        for (id, name, tag) in rows {
            if let Some(tag) = tag
                && name.starts_with(&format!("KnowTrace-{}-", &self.instance[..8]))
                && dav.delete(&name, Some(&tag)).await.is_ok()
            {
                sqlx::query("UPDATE jobs SET removed=1 WHERE id=?")
                    .bind(id)
                    .execute(&self.db)
                    .await?;
            } else {
                skipped = true;
            }
        }
        check(!skipped, 409, "部分历史备份未清理")
    }
}

/// 仅在探测结束或任务放弃时记录一次结果，避免逐次重试产生告警。
fn log_failure(
    err: &anyhow::Error,
    job: Option<&str>,
    duration: &str,
    source: Option<&RequestSource>,
) {
    let request = source.map(|s| s.request_id.as_str());
    if let Some(incident) = err.downcast_ref::<dav::Incident>() {
        tracing::warn!(
            requestId = request,
            jobId = job,
            remoteStatus = incident.remote,
            duration,
            "{incident}"
        );
    } else {
        tracing::warn!(
            requestId = request,
            jobId = job,
            reason = logging::reason(err),
            duration,
            "WebDAV backup operation failed"
        );
    }
}

/// 仅由已通过会话与系统管理员检查的路由调用。
pub async fn handle(app: &App, i: &Input, me: V, source: Option<RequestSource>) -> Result<V> {
    let m = manager(app).await?;
    if i.op == Op::BackupHistory {
        return m
            .history(i.params["offset"].as_i64().unwrap_or_default())
            .await;
    }
    if i.op == Op::BackupStatus {
        return m.status(m.config()?).await;
    }
    let guard = m
        .gate
        .clone()
        .try_lock_owned()
        .map_err(|_| error(409, "已有备份或连接测试正在进行"))?;
    let old = m.config()?;
    let actor = (me, source);
    if i.op == Op::RunBackup {
        return m.start(app, actor, old, None, guard).await;
    }
    let mut cfg = i.body.clone();
    cfg["url"] = json!(dav::normalize(&cfg)?.as_str());
    if cfg.s("password").is_empty() {
        check(
            old["url"] == cfg["url"]
                && old["username"] == cfg["username"]
                && !old.s("password").is_empty(),
            422,
            "请填写 WebDAV 密码，变更目录或账号需重新输入",
        )?;
        cfg["password"] = old["password"].clone();
    }
    merge_encryption(&mut cfg, &old)?;
    // 撤销信任不依赖远端可用性，也不能借此绕过其他配置的连接测试。
    if i.op == Op::SaveBackup
        && cfg.s("certificate_pin").is_empty()
        && !old.s("certificate_pin").is_empty()
        && i.body.s("password").is_empty()
        && cfg.clone().without(&["certificate_pin"])
            == old.clone().without(&["certificate_pin", "anchor"])
    {
        let mut strict = old;
        strict["certificate_pin"] = json!("");
        m.save(&strict)?;
        audit(app, &actor, "backup_untrusted", "").await?;
        drop(guard);
        return m.status(strict).await;
    }
    let start = std::time::Instant::now();
    async { dav::Dav::connect(&cfg).await?.probe().await }
        .await
        .inspect_err(|err| {
            log_failure(
                err,
                None,
                &logging::duration(start.elapsed()),
                actor.1.as_ref(),
            )
        })?;
    if i.op == Op::TestBackup {
        return Ok(ok());
    }
    cfg["anchor"] = if ["enabled", "weekday", "run_time", "url", "username"]
        .iter()
        .all(|k| cfg[*k] == old[*k])
    {
        old["anchor"].clone()
    } else {
        json!(now())
    };
    m.save(&cfg)?;
    audit(app, &actor, "backup_configured", "").await?;
    drop(guard);
    m.status(cfg).await
}

/// 忙碌时不推进游标，下轮重新判断是否需要补执行。
async fn tick(app: &App) -> Result<()> {
    if !app.cfg.data.join("backup").exists() {
        return Ok(());
    }
    let m = manager(app).await?;
    let Ok(guard) = m.gate.clone().try_lock_owned() else {
        return Ok(());
    };
    let cfg = m.config()?;
    if cfg["enabled"] != true {
        return Ok(());
    }
    let due = stamp(slots(&cfg, Utc::now())?.0);
    if due.as_str() <= cfg.s("anchor") {
        return Ok(());
    }
    let last: Option<String> = sqlx::query_scalar("SELECT max(slot) FROM jobs")
        .fetch_one(&m.db)
        .await?;
    if last.is_none_or(|s| s < due) {
        m.start(
            app,
            (json!({"username":"系统"}), None),
            cfg,
            Some(due),
            guard,
        )
        .await?;
    }
    Ok(())
}

/// 独立后台任务，单次调度异常不终止后续检查。
pub async fn schedule(app: App) {
    let mut monitor = logging::Monitor::default();
    loop {
        match monitor.change(tick(&app).await) {
            Some(Err(reason)) => tracing::warn!("Backup schedule check failed: {reason}"),
            Some(Ok(())) => tracing::info!("Backup schedule check recovered"),
            None => {}
        }
        tokio::time::sleep(Duration::from_secs(30)).await;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn beijing_daily_weekly() {
        let at = "2026-12-20T18:00:00Z".parse().unwrap();
        for (weekday, last, next) in [
            (0, "2026-12-20T18:00:00Z", "2026-12-21T18:00:00Z"),
            (7, "2026-12-19T18:00:00Z", "2026-12-26T18:00:00Z"),
        ] {
            let (a, b) = slots(&json!({"weekday":weekday,"run_time":"02:00"}), at).unwrap();
            assert_eq!(a, last.parse::<DateTime<Utc>>().unwrap());
            assert_eq!(b, next.parse::<DateTime<Utc>>().unwrap());
        }
    }

    /// 忙碌时延后，重复轮询不会补跑多次。
    #[tokio::test]
    async fn catch_up_only_once_after_busy_period() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let cfg = Arc::new(Config {
            data: dir.path().into(),
            ..Config::default()
        });
        let app = App {
            pool: connect(&cfg).await?,
            cfg,
            statistics: Default::default(),
            backup: Default::default(),
        };
        let m = manager(&app).await?;
        // 使用会被地址校验拒绝的目标，不访问外部服务。
        m.save(&json!({
            "url":"https://127.0.0.1/","username":"example","password":"example",
            "enabled":true,"weekday":0,"run_time":"02:00","allow_http":false,
            "keep":0,"anchor":"2000-01-01T00:00:00Z"
        }))?;
        let guard = m.gate.lock().await;
        tick(&app).await?;
        assert_eq!(m.history(0).await?["total"], 0);
        drop(guard);
        tick(&app).await?;
        drop(m.gate.lock().await);
        tick(&app).await?;
        let history = m.history(0).await?;
        assert_eq!(history["total"], 1);
        assert_eq!(history["items"][0]["kind"], "auto");
        assert_eq!(history["items"][0]["status"], "failed");
        Ok(())
    }

    #[test]
    fn encryption_lifecycle() -> Result<()> {
        let mut cfg = json!({"encrypted":true,"encryption_password":"一二三四五"});
        assert!(merge_encryption(&mut cfg, &json!({})).is_err());
        cfg["encryption_password"] = json!("一二三四五六");
        merge_encryption(&mut cfg, &json!({}))?;
        let mut unchanged = json!({"encryption_password":""});
        merge_encryption(&mut unchanged, &cfg)?;
        assert_eq!(unchanged, cfg);
        let mut disabled = json!({"encrypted":false,"encryption_password":"123456"});
        merge_encryption(&mut disabled, &cfg)?;
        assert!(disabled.get("encryption_password").is_none());
        assert!(archive_password(&disabled)?.is_none());
        Ok(())
    }
}
