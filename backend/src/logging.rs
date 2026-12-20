//! 统一处理应用事件的单行编码、字段筛选和输出分流。审计记录独立写入数据库。
use std::{
    fmt,
    io::{self, Write},
    sync::Mutex,
    time::Duration,
};
use tracing::{
    Event, Level, Subscriber,
    field::{Field, Visit},
};
use tracing_appender::non_blocking::NonBlocking;
use tracing_subscriber::{EnvFilter, Layer, layer::Context, prelude::*};

const LIMIT: usize = 4096;

/// 保留 tracing 的目标级别配置，但不转发第三方库可能含 SQL、URL 或请求头的自由文本。
pub fn init(access: Option<NonBlocking>) {
    tracing_subscriber::registry()
        .with(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("warn,knowtrace=info")),
        )
        .with(Output(access))
        .init();
}

/// 应用中只接受经过审查的事件来源，模块名与 Rust 的完整路径解耦。
fn module(target: &str) -> Option<&'static str> {
    Some(match target {
        crate::api::ACCESS_LOG => "http",
        "knowtrace" | "knowtrace::api" => "server",
        "knowtrace::database" => "database",
        "knowtrace::backup" | "knowtrace::backup::dav" => "backup",
        "knowtrace::cleanup" => "cleanup",
        "knowtrace::files" => "storage",
        "knowtrace::contributions" => "contributions",
        _ => return None,
    })
}

/// 将控制字符转为可见文本，字段中的分隔符仅在引号内出现。
fn escape(value: &str, field: bool) -> String {
    let quoted = field
        && (value.is_empty()
            || value.contains(['"', ',', '(', ')'])
            || value.contains(char::is_whitespace));
    let mut out = String::new();
    if quoted {
        out.push('"');
    }
    for ch in value.chars() {
        match ch {
            '"' if quoted => out.push_str("\\\""),
            '\\' if quoted => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{2028}' | '\u{2029}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' => {
                out.extend(ch.escape_unicode())
            }
            c if c.is_control() => out.extend(c.escape_unicode()),
            c => out.push(c),
        }
    }
    if quoted {
        out.push('"');
    }
    out
}

/// 请求 ID 单独保留到行末，其他字段按事件声明顺序输出。
#[derive(Default)]
struct Fields {
    message: String,
    details: Vec<String>,
    request: Option<uuid::Uuid>,
}

impl Fields {
    /// 整行只取一次时间。先为换行、括号和请求 ID 留出空间，再按 UTF-8 边界截断。
    fn line(&self, level: Level, module: &str) -> String {
        let time = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f %:z");
        let mut line = format!(
            "{time} {:<5} [{module}] {}",
            level.as_str(),
            escape(&self.message, false)
        );
        let request = self.request.map(|id| format!("requestId={id}"));
        let mut suffix = request
            .as_ref()
            .map_or_else(|| "\n".to_owned(), |id| format!(" ({id})\n"));
        if !self.details.is_empty() {
            let details = self.details.join(", ");
            let tail = request
                .as_ref()
                .map_or_else(|| ")\n".to_owned(), |id| format!(", {id})\n"));
            if line.len() + 2 + tail.len() + '…'.len_utf8() <= LIMIT {
                line.push_str(" (");
                line.push_str(&details);
                suffix = tail;
            }
        }
        if line.len() + suffix.len() > LIMIT {
            line.truncate(line.floor_char_boundary(LIMIT - suffix.len() - '…'.len_utf8()));
            line.push('…');
        }
        line.push_str(&suffix);
        line
    }
}

impl Visit for Fields {
    fn record_str(&mut self, field: &Field, value: &str) {
        match field.name() {
            "message" => self.message = value.to_owned(),
            "requestId" => self.request = value.parse().ok(),
            "version" | "duration" | "clientIp" | "userId" | "automatic" | "tokens" | "shares"
            | "tokenDays" | "shareDays" | "size" | "jobId" | "attempt" | "delay"
            | "remoteStatus" | "failed" | "reason" => {
                self.details
                    .push(format!("{}={}", field.name(), escape(value, true)))
            }
            _ => {}
        }
    }

    fn record_debug(&mut self, field: &Field, value: &dyn fmt::Debug) {
        self.record_str(field, &format!("{value:?}"));
    }
}

/// 控制台和访问文件分别写入，任一路失败都不能跳过另一路。
struct Output(Option<NonBlocking>);

impl<S: Subscriber> Layer<S> for Output {
    fn on_event(&self, event: &Event<'_>, _: Context<'_, S>) {
        let meta = event.metadata();
        let Some(name) = module(meta.target()) else {
            return;
        };
        let mut fields = Fields::default();
        event.record(&mut fields);
        let line = fields.line(*meta.level(), name);
        if *meta.level() <= Level::WARN {
            let _ = io::stderr().lock().write_all(line.as_bytes());
        } else {
            static STDOUT: Mutex<Option<io::ErrorKind>> = Mutex::new(None);
            let result = io::stdout().lock().write_all(line.as_bytes());
            report_io(&STDOUT, "Standard output", &result);
        }
        if meta.target() == crate::api::ACCESS_LOG
            && let Some(mut access) = self.0.clone()
        {
            static QUEUE: Mutex<Option<io::ErrorKind>> = Mutex::new(None);
            report_io(
                &QUEUE,
                "Access log queue",
                &access.write_all(line.as_bytes()),
            );
        }
    }
}

/// 直接报告启动失败和日志通道状态，避免递归调用订阅器。
fn diagnostic(level: Level, module: &str, message: String) {
    let line = Fields {
        message,
        ..Default::default()
    }
    .line(level, module);
    if level <= Level::WARN {
        let _ = io::stderr().lock().write_all(line.as_bytes());
    } else {
        let _ = io::stdout().lock().write_all(line.as_bytes());
    }
}

/// 每个输出通道独立记录首次故障、错误类型变化与恢复。
pub fn report_io(state: &Mutex<Option<io::ErrorKind>>, channel: &str, result: &io::Result<()>) {
    let mut previous = state.lock().unwrap_or_else(|e| e.into_inner());
    let current = result.as_ref().err().map(io::Error::kind);
    if *previous != current {
        *previous = current;
        if let Some(kind) = current {
            diagnostic(Level::ERROR, "storage", format!("{channel} failed: {kind}"));
        } else {
            diagnostic(Level::INFO, "storage", format!("{channel} recovered"));
        }
    }
}

/// 使用单调时钟的测量结果，避免接近一分钟时进位成 60s。
pub fn duration(value: Duration) -> String {
    let seconds = value.as_secs();
    match seconds {
        0 if !value.is_zero() && value.as_millis() == 0 => "<1ms".into(),
        0 => format!("{}ms", value.as_millis()),
        1..60 => format!("{}s", decimal((value.as_millis() / 10) as f64 / 100.0)),
        60..3600 => format!("{}m{:02}s", seconds / 60, seconds % 60),
        _ => format!(
            "{}h{:02}m{:02}s",
            seconds / 3600,
            seconds / 60 % 60,
            seconds % 60
        ),
    }
}

/// 备份大小按二进制单位显示，数据库中仍保留原始字节。
pub fn size(bytes: u64) -> String {
    let mut value = bytes as f64;
    let mut unit = "B";
    for next in ["KiB", "MiB", "GiB", "TiB", "PiB", "EiB"] {
        if value < 1024.0 {
            break;
        }
        value /= 1024.0;
        unit = next;
    }
    format!("{}{unit}", decimal(value))
}

/// 小数最多两位，整数不附加小数点。
fn decimal(value: f64) -> String {
    format!("{value:.2}")
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_owned()
}

/// 只允许由调用方提供静态阶段描述，禁止把错误链直接拼进日志。
#[derive(Debug)]
pub struct Stage(pub &'static str, pub &'static str);

impl fmt::Display for Stage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.1)
    }
}

/// 运行错误只公开可确定的类别，保留未知错误与已确认原因之间的区别。
pub fn reason(err: &anyhow::Error) -> Option<&'static str> {
    if let Some(e) = err.downcast_ref::<io::Error>() {
        return Some(match e.kind() {
            io::ErrorKind::PermissionDenied => "Permission denied",
            io::ErrorKind::StorageFull => "Storage full",
            io::ErrorKind::NotFound => "File or directory not found",
            io::ErrorKind::AlreadyExists => "File already exists",
            io::ErrorKind::AddrInUse => "Address already in use",
            io::ErrorKind::ConnectionRefused => "Connection refused",
            io::ErrorKind::TimedOut => "Operation timed out",
            _ => "I/O error",
        });
    }
    if err.is::<sqlx::Error>() {
        return Some("Database error");
    }
    if err.is::<sqlx::migrate::MigrateError>() {
        return Some("Migration failed");
    }
    None
}

/// 配置解析和访问文件打开可能早于 tracing 初始化，仍使用统一的单行格式和退出码。
pub fn fatal(err: &anyhow::Error) {
    let Stage(module, stage) = err
        .downcast_ref::<Stage>()
        .unwrap_or(&Stage("server", "Server failed"));
    let message = match err.downcast_ref::<sqlx::migrate::MigrateError>() {
        Some(sqlx::migrate::MigrateError::VersionMismatch(version)) => {
            format!("{stage}: Migration checksum mismatch (version={version})")
        }
        _ => match reason(err) {
            Some(why) => format!("{stage}: {why}"),
            None => stage.to_string(),
        },
    };
    diagnostic(Level::ERROR, module, message);
}

/// 每个后台检查独立跟踪故障，抑制连续相同的告警，成功后报告恢复。
#[derive(Default)]
pub struct Monitor(Option<&'static str>);

impl Monitor {
    /// 返回需要报告的状态变化。正常轮询和故障未变化时静默。
    pub fn change(&mut self, result: anyhow::Result<()>) -> Option<Result<(), &'static str>> {
        let current = result.map_err(|e| reason(&e).unwrap_or("Unknown cause"));
        let failure = current.err();
        if failure == self.0 {
            return None;
        }
        self.0 = failure;
        Some(current)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 短耗时、跨分钟和 IEC 单位不依赖机器时区或系统语言。
    #[test]
    fn readable_units() {
        assert_eq!(duration(Duration::from_nanos(1)), "<1ms");
        for (ms, expected) in [
            (0, "0ms"),
            (145, "145ms"),
            (1000, "1s"),
            (1250, "1.25s"),
            (3200, "3.2s"),
            (59999, "59.99s"),
            (65000, "1m05s"),
            (10509000, "2h55m09s"),
        ] {
            assert_eq!(duration(Duration::from_millis(ms)), expected);
        }
        assert_eq!(size(512), "512B");
        assert_eq!(size(1024), "1KiB");
        assert_eq!(size(3 << 29), "1.5GiB");
    }

    /// 长文本先转义再计字节，保留结果和完整的关联 ID。
    #[test]
    fn one_physical_line() {
        let id = uuid::Uuid::new_v4();
        let fields = Fields {
            message: "Failed: invalid input\r\n\t\x1b[31m\u{2028}\u{2029}\u{85}".into(),
            details: vec![format!("reason={}", "中文".repeat(2000))],
            request: Some(id),
        };
        for level in [Level::INFO, Level::WARN, Level::ERROR, Level::DEBUG] {
            let line = fields.line(level, "server");
            assert!((LIMIT - 2..=LIMIT).contains(&line.len()));
            assert!(line.contains(r"Failed: invalid input\r\n\t"));
            assert!(line.ends_with(&format!("…, requestId={id})\n")));
            assert!(
                !line
                    .trim_end_matches('\n')
                    .contains(|c: char| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
            );
        }
        assert_eq!(escape("a (b), \"c\"", true), r#""a (b), \"c\"""#);
        let long = Fields {
            message: "结果".repeat(2000),
            ..fields
        };
        let line = long.line(Level::ERROR, "server");
        assert!(line.len() <= LIMIT && line.ends_with(&format!("… (requestId={id})\n")));
        assert!(module("sqlx::query").is_none());
    }

    /// 同一故障不刷屏，两个调度器互不吞掉对方的首条告警和恢复消息。
    #[test]
    fn independent_recovery() {
        let mut monitor = Monitor::default();
        let failure = || Err(io::Error::new(io::ErrorKind::StorageFull, "secret-path").into());
        assert_eq!(monitor.change(Ok(())), None);
        assert_eq!(monitor.change(failure()), Some(Err("Storage full")));
        assert_eq!(monitor.change(failure()), None);
        assert_eq!(
            Monitor::default().change(failure()),
            Some(Err("Storage full"))
        );
        assert_eq!(
            monitor.change(Err(anyhow::anyhow!("secret"))),
            Some(Err("Unknown cause"))
        );
        assert_eq!(monitor.change(Ok(())), Some(Ok(())));
        assert_eq!(monitor.change(Ok(())), None);
    }
}
