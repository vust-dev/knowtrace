use super::*;
use chrono::{FixedOffset, NaiveTime};

#[derive(serde::Serialize, serde::Deserialize, sqlx::FromRow, PartialEq)]
struct Policy {
    enabled: bool,
    run_time: String,
    token_days: i64,
    share_days: i64,
}

impl Policy {
    async fn load(c: &mut Ctx) -> Result<Self> {
        Ok(
            sqlx::query_as("SELECT * FROM cleanup_policies WHERE id='global'")
                .fetch_optional(&mut *c.tx)
                .await?
                .unwrap_or(Self {
                    enabled: true,
                    run_time: "03:00".into(),
                    token_days: 30,
                    share_days: 30,
                }),
        )
    }

    fn next(&self, after: DateTime<Utc>) -> Result<Option<DateTime<Utc>>> {
        if !self.enabled {
            return Ok(None);
        }
        let zone = FixedOffset::east_opt(8 * 3600).unwrap();
        let time = NaiveTime::parse_from_str(&self.run_time, "%H:%M")?;
        let local_day = after.with_timezone(&zone).date_naive();
        let today = local_day
            .and_time(time)
            .and_local_timezone(zone)
            .unwrap()
            .to_utc();
        Ok(Some(if today > after {
            today
        } else {
            today + TimeDelta::days(1)
        }))
    }

    fn description(&self) -> String {
        let schedule = if self.enabled {
            format!("每天 {}", self.run_time)
        } else {
            "关闭自动清理".into()
        };
        format!(
            "{schedule}，令牌 {} 天，分享 {} 天",
            self.token_days, self.share_days
        )
    }

    async fn save(&self, c: &mut Ctx) -> Result<()> {
        let old = Self::load(c).await?;
        if *self == old {
            return Ok(());
        }
        let at = now();
        exec!(
            c,
            "INSERT OR REPLACE INTO cleanup_policies(id,created_at,enabled,run_time,token_days,share_days)
             VALUES('global',?,?,?,?,?)",
            &at,
            self.enabled,
            &self.run_time,
            self.token_days,
            self.share_days
        );
        if old.enabled != self.enabled || old.run_time != self.run_time {
            exec!(c, "UPDATE cleanup_runs SET scheduled_from=?", &at);
        }
        c.audit(
            "cleanup_settings",
            &format!("{} → {}", old.description(), self.description()),
            "",
        )
        .await
    }
}

async fn next_run(c: &mut Ctx, policy: &Policy) -> Result<Option<DateTime<Utc>>> {
    let anchor = sqlx::query_scalar::<_, String>("SELECT scheduled_from FROM cleanup_runs")
        .fetch_one(&mut *c.tx)
        .await?;
    policy.next(anchor.parse()?)
}

// Count and delete use exactly the same cutoff, including the earlier of expiry and revocation.
async fn records(c: &mut Ctx, policy: &Policy, at: DateTime<Utc>, delete: bool) -> Result<V> {
    let mut counts = json!({});
    for (table, name, days) in [
        ("access_tokens", "tokens", policy.token_days),
        ("document_shares", "shares", policy.share_days),
    ] {
        let cutoff = stamp(at - TimeDelta::days(days));
        let condition = format!("FROM {table} WHERE revoked_at<=?1 OR expires_at<=?1");
        counts[name] = if delete {
            json!(exec!(c, &format!("DELETE {condition}"), cutoff).rows_affected())
        } else {
            json!(count!(c, &format!("SELECT count(*) {condition}"), cutoff))
        };
    }
    Ok(counts)
}

fn confirmation(policy: &Policy, counts: &V) -> String {
    digest(json!([policy, counts]).to_string())
}

async fn status(c: &mut Ctx, policy: &Policy) -> Result<V> {
    let counts = records(c, policy, Utc::now(), false).await?;
    let last = sqlx::query_scalar::<_, Option<String>>("SELECT last_result FROM cleanup_runs")
        .fetch_one(&mut *c.tx)
        .await?;
    Ok(json!({
        "policy": policy,
        "pending": counts,
        "confirmation": confirmation(policy,&counts),
        "next_run_at": next_run(c,policy).await?.map(stamp),
        "last": last.map(|v| serde_json::from_str::<V>(&v)).transpose()?
    }))
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    c.admin()?;
    if i.op == Op::ConfigureCleanup {
        let policy: Policy = serde_json::from_value(i.body.clone())?;
        policy.save(c).await?;
    }
    let policy = Policy::load(c).await?;
    if i.op == Op::RunCleanup {
        let at = Utc::now();
        let counts = records(c, &policy, at, false).await?;
        check(
            i.body.s("confirmation") == confirmation(&policy, &counts),
            409,
            "清理策略或待清理数量已变化，请刷新后重新确认",
        )?;
        return run(c, &policy, at, false).await;
    }
    status(c, &policy).await
}

async fn run(c: &mut Ctx, policy: &Policy, at: DateTime<Utc>, automatic: bool) -> Result<V> {
    let start = std::time::Instant::now();
    tracing::debug!(
        automatic,
        tokenDays = policy.token_days,
        shareDays = policy.share_days,
        "Cleanup started"
    );
    // Roll back both deletions together on failure, but retain the failed attempt in the outer transaction.
    exec!(c, "SAVEPOINT cleanup");
    let deleted = records(c, policy, at, true).await;
    if deleted.is_err() {
        exec!(c, "ROLLBACK TO cleanup");
    }
    exec!(c, "RELEASE cleanup");
    let mut result = json!({
        "at": stamp(at),
        "automatic": automatic,
        "success": deleted.is_ok(),
        "elapsed_ms": start.elapsed().as_millis() as u64
    });
    let summary = if let Ok(counts) = &deleted {
        result["deleted"] = counts.clone();
        format!(
            "失效访问令牌 {} 条，失效分享链接 {} 条",
            counts["tokens"], counts["shares"]
        )
    } else {
        "清理失败，未删除记录".into()
    };
    if !automatic
        || deleted.is_err()
        || result["deleted"]["tokens"] != 0
        || result["deleted"]["shares"] != 0
    {
        c.audit(
            if automatic {
                "cleanup_auto"
            } else {
                "cleanup_manual"
            },
            &summary,
            "",
        )
        .await?;
    }
    exec!(
        c,
        "UPDATE cleanup_runs SET last_result=?,scheduled_from=CASE WHEN ? THEN ? ELSE scheduled_from END",
        result.to_string(),
        automatic,
        stamp(at)
    );
    if let Err(err) = deleted {
        c.commit_failure = true;
        return Err(anyhow::anyhow!("Data cleanup failed: {err:#}"));
    }
    Ok(result)
}

/// 事务提交后才报告已删除的数量，保留 API 中原有的整数毫秒值。
pub fn log_completed(result: &V, source: Option<&RequestSource>) {
    tracing::info!(
        automatic=%result["automatic"], tokens=%result["deleted"]["tokens"],
        shares=%result["deleted"]["shares"], duration=%logging::duration(Duration::from_millis(result["elapsed_ms"].as_u64().unwrap_or_default())),
        requestId = source.map(|s| s.request_id.as_str()),
        "Cleanup completed"
    );
}

async fn due(c: &mut Ctx, at: DateTime<Utc>) -> Result<Option<Policy>> {
    let policy = Policy::load(c).await?;
    Ok(next_run(c, &policy)
        .await?
        .filter(|next| *next <= at)
        .map(|_| policy))
}

async fn tick(app: &App, at: DateTime<Utc>) -> Result<()> {
    let mut read = api::context(app, false).await?;
    let abandoned=optional!(read,"SELECT id FROM room_images WHERE message_id IS NULL AND unixepoch(created_at)<unixepoch()-86400 LIMIT 1").is_some();
    let ready = due(&mut read, at).await?.is_some();
    let expired = optional!(
        read,
        "SELECT position FROM context_changes WHERE changed_at<unixepoch()-90*86400 LIMIT 1"
    )
    .is_some();
    read.tx.rollback().await?;
    if expired {
        sqlx::query("DELETE FROM context_changes WHERE changed_at<unixepoch()-90*86400")
            .execute(&app.pool)
            .await?;
    }
    if abandoned {
        let mut c = api::context(app, true).await?;
        for a in rows!(
            c,
            "DELETE FROM room_images WHERE message_id IS NULL AND unixepoch(created_at)<unixepoch()-86400 RETURNING id"
        ) {
            c.files.deleted.push(files::path(&c.cfg.data, a.s("id"))?);
        }
        c.tx.commit().await?;
        c.files.finish();
    }
    if !ready {
        return Ok(());
    }
    // Recheck under BEGIN IMMEDIATE so concurrent workers or policy edits cannot double-run a slot.
    let mut c = api::context(app, true).await?;
    let Some(policy) = due(&mut c, at).await? else {
        return Ok(());
    };
    c.me = json!({"username":"SYSTEM"});
    let result = run(&mut c, &policy, at, true).await;
    if result.is_ok() || c.commit_failure {
        c.tx.commit().await?;
    }
    log_completed(&result?, None);
    Ok(())
}

pub async fn schedule(app: App) {
    let mut monitor = logging::Monitor::default();
    loop {
        match monitor.change(tick(&app, Utc::now()).await) {
            Some(Err(reason)) => tracing::error!("Scheduled cleanup failed: {reason}"),
            Some(Ok(())) => tracing::info!("Scheduled cleanup recovered"),
            None => {}
        }
        tokio::time::sleep(Duration::from_secs(30)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn scheduled_cleanup_catches_up_once_and_skips_empty_audits() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let cfg = Arc::new(Config {
            data: dir.path().into(),
            ..Config::default()
        });
        let app = App {
            statistics: Default::default(),
            backup: Default::default(),
            pool: connect(&cfg).await?,
            cfg,
        };
        let mut c = api::context(&app, true).await?;
        exec!(
            c,
            "UPDATE cleanup_runs SET scheduled_from='2026-12-15T18:59:00Z'"
        );
        exec!(
            c,
            "INSERT INTO users(id,username,password_hash,is_active,is_admin,created_at) VALUES('u','member','-',1,0,'2026')"
        );
        exec!(c,"INSERT INTO access_tokens(id,user_id,name,token_hash,workspace_ids,project_ids,scopes,created_at,revoked_at)
            VALUES('t','u','tool','-','[]','[]','[]','2025','2025')");
        let policy = Policy::load(&mut c).await?;
        let next = next_run(&mut c, &policy).await?.unwrap();
        assert_eq!(next, "2026-12-15T19:00:00Z".parse::<DateTime<Utc>>()?);
        c.tx.commit().await?;
        tick(&app, next - TimeDelta::seconds(1)).await?;
        let mut c = api::context(&app, false).await?;
        assert!(status(&mut c, &policy).await?["last"].is_null());
        c.tx.rollback().await?;
        let late = next + TimeDelta::hours(49);
        tokio::try_join!(tick(&app, late), tick(&app, late))?;
        let mut c = api::context(&app, false).await?;
        let state = status(&mut c, &policy).await?;
        assert_eq!(state["last"]["deleted"]["tokens"], 1);
        assert_eq!(state["last"]["automatic"], true);
        assert_eq!(state["next_run_at"], stamp(next + TimeDelta::days(3)));
        c.tx.rollback().await?;
        tick(&app, next + TimeDelta::days(3)).await?;
        let mut c = api::context(&app, true).await?;
        assert_eq!(
            count!(
                c,
                "SELECT count(*) FROM audit_logs WHERE action='cleanup_auto' AND actor='SYSTEM'"
            ),
            1
        );
        assert_eq!(
            status(&mut c, &policy).await?["last"]["deleted"]["tokens"],
            0
        );
        let disabled = Policy {
            enabled: false,
            ..policy
        };
        disabled.save(&mut c).await?;
        assert!(due(&mut c, late + TimeDelta::days(365)).await?.is_none());
        Ok(())
    }
}
