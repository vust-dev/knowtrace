use anyhow::{Context, Result};
use axum::{
    Json, Router,
    body::Body,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, TimeDelta, Utc};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use sqlx::{
    Sqlite, SqlitePool, Transaction,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
#[macro_use]
mod db;
mod access_log;
mod admin;
mod annotations;
mod api;
use api::Op;
mod auth;
mod avatars;
mod backup;
mod cleanup;
mod cli;
mod contributions;
mod files;
mod knowledge;
mod memory;
mod migrations;
mod personal;
mod rooms;
mod security;
mod shares;
mod sharing;
mod spaces;
mod system;
mod transfer;

fn uid() -> String {
    uuid::Uuid::new_v4().to_string()
}

fn now() -> String {
    stamp(Utc::now())
}

fn stamp(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(chrono::SecondsFormat::Micros, false)
}

fn digest(data: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(data))
}

fn secret() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>())
}

fn ok() -> V {
    json!({"ok": true})
}

trait Fields {
    fn s(&self, key: &str) -> &str;
    fn list(&self, key: &str) -> &[V];
    fn has(&self, key: &str, value: &str) -> bool;
    fn without(self, keys: &[&str]) -> V;
}

impl Fields for V {
    fn s(&self, k: &str) -> &str {
        self[k].as_str().unwrap_or_default()
    }
    fn list(&self, k: &str) -> &[V] {
        self[k].as_array().map(Vec::as_slice).unwrap_or_default()
    }
    fn has(&self, k: &str, value: &str) -> bool {
        self.list(k).iter().any(|v| v == value)
    }
    fn without(mut self, keys: &[&str]) -> V {
        if let Some(o) = self.as_object_mut() {
            for k in keys {
                o.remove(*k);
            }
        }
        self
    }
}

#[derive(Debug)]
struct Failure(u16, V);
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.1)
    }
}

impl std::error::Error for Failure {}
fn error(code: u16, msg: &str) -> anyhow::Error {
    let kind = match code {
        401 => "UNAUTHORIZED",
        404 => "NOT_FOUND",
        422 => "INVALID_INPUT",
        409 => "CONFLICT",
        _ => "REQUEST_ERROR",
    };
    Failure(code, json!({"message": msg, "code": kind})).into()
}

fn check(cond: bool, code: u16, msg: &str) -> Result<()> {
    if !cond {
        return Err(error(code, msg));
    }
    Ok(())
}

fn valid(cond: bool) -> Result<()> {
    check(cond, 422, "请检查输入字段、密码长度或链接格式")
}

#[derive(serde::Deserialize, Clone)]
#[serde(default)]
struct Config {
    data: PathBuf,
    busy_timeout_ms: u64,
    max_upload_size_mb: i64,
    max_transfer_size_mb: i64,
    session_expire_hours: i64,
    trusted_proxies: String,
    #[serde(skip)]
    proxies: security::TrustedProxies,
    secure_cookie: bool,
    public_url: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            data: "data".into(),
            busy_timeout_ms: 5000,
            max_upload_size_mb: 50,
            max_transfer_size_mb: 8192,
            session_expire_hours: 168,
            trusted_proxies: String::new(),
            proxies: Default::default(),
            secure_cookie: false,
            public_url: String::new(),
        }
    }
}

impl Config {
    fn load() -> Result<Self> {
        let mut cfg = if Path::new("config.toml").exists() {
            toml::from_str::<Self>(&std::fs::read_to_string("config.toml")?)?
        } else {
            Self::default()
        };
        macro_rules! load {
            ($field:ident,$key:literal) => {
                if let Ok(v) = std::env::var(concat!("KNOWTRACE_", $key)) {
                    cfg.$field = v.parse()?;
                }
            };
        }
        load!(data, "DATA");
        load!(busy_timeout_ms, "BUSY_TIMEOUT_MS");
        load!(max_upload_size_mb, "MAX_UPLOAD_SIZE_MB");
        load!(max_transfer_size_mb, "MAX_TRANSFER_SIZE_MB");
        load!(session_expire_hours, "SESSION_EXPIRE_HOURS");
        load!(trusted_proxies, "TRUSTED_PROXIES");
        cfg.proxies = cfg.trusted_proxies.parse()?;
        load!(secure_cookie, "SECURE_COOKIE");
        load!(public_url, "PUBLIC_URL");
        cfg.public_url = system::origin(&cfg.public_url)?;
        anyhow::ensure!(
            cfg.max_upload_size_mb > 0
                && cfg.max_transfer_size_mb > 0
                && cfg.session_expire_hours > 0,
            "invalid limits"
        );
        Ok(cfg)
    }
}

#[derive(Clone)]
struct App {
    backup: Arc<tokio::sync::OnceCell<backup::Manager>>,
    pool: SqlitePool,
    cfg: Arc<Config>,
}

#[derive(Clone)]
struct RequestSource {
    client_ip: String,
    request_id: String,
}

struct Ctx {
    source: Option<RequestSource>,
    tx: Transaction<'static, Sqlite>,
    cfg: Arc<Config>,
    me: V,
    token: V,
    headers: HeaderMap,
    output: Option<Response>,
    commit_failure: bool,
    files: files::Changes,
}

struct Input {
    op: Op,
    id: String,
    params: V,
    body: V,
    headers: HeaderMap,
    ip: String,
    upload: Option<files::Upload>,
}

impl Input {
    fn header(&self, k: &str) -> &str {
        self.headers
            .get(k)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
    }
    fn cookie(&self) -> &str {
        self.header("cookie")
            .split(';')
            .find_map(|v| v.trim().strip_prefix("session="))
            .unwrap_or_default()
    }
}

async fn connect(cfg: &Config) -> Result<SqlitePool> {
    std::fs::create_dir_all(&cfg.data)?;
    let opts = SqliteConnectOptions::new()
        .filename(cfg.data.join("knowtrace.db"))
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_millis(cfg.busy_timeout_ms));
    let pool = SqlitePoolOptions::new()
        .max_connections(8)
        .connect_with(opts)
        .await?;
    migrations::run(&pool).await?;
    Ok(pool)
}

fn bind_address() -> String {
    std::env::var("KNOWTRACE_BIND").unwrap_or_else(|_| "127.0.0.1:8000".into())
}

async fn shutdown() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("SIGTERM");
        tokio::select! {
            _=tokio::signal::ctrl_c()=>(),
            _=term.recv()=>()
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
    rooms::shutdown();
}

#[tokio::main]
async fn main() -> Result<()> {
    use clap::Parser;
    use cli::{Cli, Command};
    use tracing_subscriber::{
        EnvFilter,
        fmt::writer::{BoxMakeWriter, MakeWriterExt},
    };

    let cli = Cli::parse();
    let cfg = Config::load()?;
    let console = std::io::stderr
        .with_max_level(tracing::Level::WARN)
        .or_else(std::io::stdout);
    let _guard;
    let writer = if cli.command.is_none() {
        let file = access_log::AccessLog::open(cfg.data.join("logs")).with_context(|| {
            format!(
                "无法打开访问日志目录 {}，请检查服务用户的读写权限及挂载状态",
                cfg.data.join("logs").display()
            )
        })?;
        let (access, guard) = tracing_appender::non_blocking::NonBlockingBuilder::default()
            .lossy(false)
            .finish(file);
        _guard = guard;
        tokio::spawn(access_log::rotate_at_midnight(access.clone()));
        BoxMakeWriter::new(console.and(access.with_filter(|meta| meta.target() == api::ACCESS_LOG)))
    } else {
        BoxMakeWriter::new(console)
    };
    tracing_subscriber::fmt()
        .with_timer(access_log::LocalTime)
        .with_writer(writer)
        .with_ansi(false)
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("warn,knowtrace=info")),
        )
        .init();
    match cli.command {
        Some(Command::Backup { directory }) => {
            transfer::snapshot(&cfg, &directory, false).await?;
            tracing::info!("Backup complete");
            return Ok(());
        }
        Some(Command::Restore { directory }) => {
            transfer::snapshot(&cfg, &directory, true).await?;
            tracing::info!("Restore complete");
            return Ok(());
        }
        Some(Command::Migrate) => {
            connect(&cfg).await?.close().await;
            tracing::info!("Database migrations complete");
            return Ok(());
        }
        Some(Command::Health) => return api::health().await,
        None => {}
    }
    let pool = connect(&cfg).await?;
    let state = App {
        backup: Default::default(),
        pool,
        cfg: Arc::new(cfg),
    };
    let listener = tokio::net::TcpListener::bind(bind_address()).await?;
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        address = %listener.local_addr()?,
        "KnowTrace listening"
    );
    let backups = tokio::spawn(backup::schedule(state.clone()));
    let cleanup = tokio::spawn(cleanup::schedule(state.clone()));
    let anniversaries = tokio::spawn(contributions::check_anniversaries(state.clone()));
    axum::serve(
        listener,
        api::router(state).into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await?;
    backups.abort();
    cleanup.abort();
    anniversaries.abort();
    tracing::info!("Server stopped");
    Ok(())
}
