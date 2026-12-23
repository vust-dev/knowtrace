use reqwest::{
    Method,
    blocking::{
        Client, RequestBuilder, Response,
        multipart::{Form, Part},
    },
};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Cursor, Read},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};
use tempfile::TempDir;
use zip::ZipArchive;

mod accounts;
mod annotations;
mod attachments;
mod backup;
mod benchmark;
mod cleanup;
mod contributions;
mod documents;
mod export;
mod fields;
mod memory;
mod migration;
mod names;
mod permissions;
mod personal;
mod rooms;
mod shares;
mod skill;
mod statistics;
mod tokens;

const BIN: &str = env!("CARGO_BIN_EXE_knowtrace");
struct Server {
    process: Child,
    dir: TempDir,
    base: String,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

impl Server {
    fn start() -> Self {
        Self::with_proxies("")
    }
    fn with_proxies(proxies: &str) -> Self {
        let (server, mut stdout) = Self::with_output(proxies);
        std::thread::spawn(move || std::io::copy(&mut stdout, &mut std::io::sink()));
        server
    }

    fn with_output(proxies: &str) -> (Self, BufReader<std::process::ChildStdout>) {
        Self::start_in(tempfile::tempdir().unwrap(), proxies)
    }

    /// 在指定目录启动，便于验证重启后的数据和密钥。
    fn start_in(dir: TempDir, proxies: &str) -> (Self, BufReader<std::process::ChildStdout>) {
        let process = Command::new(BIN)
            .current_dir(dir.path())
            .env_clear()
            .env("KNOWTRACE_TRUSTED_PROXIES", proxies)
            .env("KNOWTRACE_BIND", "127.0.0.1:0")
            .env("KNOWTRACE_PUBLIC_URL", "https://docs.example.com")
            .env("TOKIO_WORKER_THREADS", "2")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut server = Self {
            process,
            dir,
            base: String::new(),
        };
        let mut line = String::new();
        let mut stdout = BufReader::new(server.process.stdout.take().unwrap());
        stdout.read_line(&mut line).unwrap();
        let address = line
            .split_once(" INFO  [server] Listening on ")
            .and_then(|(_, tail)| tail.split_once(" (version="))
            .map(|(address, _)| address)
            .expect("server did not report a listening address");
        server.base = format!("http://{address}");
        (server, stdout)
    }

    fn root(&self) -> PathBuf {
        self.dir.path().join("data")
    }

    fn file(&self, key: &str) -> PathBuf {
        attachment_path(&self.root(), key)
    }

    fn client(&self) -> Api {
        Api {
            base: self.base.clone(),
            client: Client::builder()
                .no_proxy()
                .cookie_store(true)
                .timeout(Duration::from_secs(30))
                .build()
                .unwrap(),
            token: None,
        }
    }

    fn login(&self, name: &str) -> Api {
        let u = self.client();
        u.post("auth/login", credentials(name));
        u
    }

    fn backup(&self) -> PathBuf {
        let dst = self.dir.path().join("backup");
        snapshot("backup", &self.root(), &dst);
        dst
    }
}

/// 查找实际原件，便于断言磁盘内容和模拟文件损坏。
fn attachment_path(root: &Path, key: &str) -> PathBuf {
    let blob = database(root, async |db| {
        sqlx::query_scalar::<_, String>("SELECT blob_id FROM attachments WHERE id=?")
            .bind(key)
            .fetch_optional(db)
            .await
            .unwrap()
    });
    if let Some(blob) = blob {
        root.join("blobs").join(&blob[..2]).join(blob)
    } else {
        root.join("attachments").join(&key[..2]).join(key)
    }
}

fn snapshot(action: &str, root: &Path, arg: &Path) {
    assert!(
        Command::new(BIN)
            .current_dir(root.parent().unwrap())
            .env_clear()
            .env("KNOWTRACE_DATA", root)
            .env("TOKIO_WORKER_THREADS", "2")
            .arg(action)
            .arg(arg)
            .status()
            .unwrap()
            .success()
    );
}

fn database<T>(dir: &Path, run: impl AsyncFnOnce(&mut sqlx::SqliteConnection) -> T) -> T {
    use sqlx::Connection;
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            let mut conn = sqlx::SqliteConnection::connect_with(
                &sqlx::sqlite::SqliteConnectOptions::new().filename(dir.join("knowtrace.db")),
            )
            .await
            .unwrap();
            run(&mut conn).await
        })
}

fn digest(s: &str) -> String {
    format!("{:x}", Sha256::digest(s))
}

fn credentials(name: &str) -> V {
    json!({"username":name,"password":"test-password"})
}

fn id(v: &V) -> String {
    v["id"].as_str().unwrap().into()
}

fn path(v: &V) -> String {
    format!("documents/{}", id(v))
}

fn revision(v: &V) -> &str {
    v["current_revision_id"].as_str().unwrap()
}

fn list(v: &V) -> &[V] {
    v.as_array().unwrap()
}

fn find<'a>(rows: &'a V, key: &str, value: &str) -> &'a V {
    list(rows).iter().find(|x| x[key] == value).unwrap()
}

fn has(rows: &V, key: &str) -> bool {
    list(rows).iter().any(|x| x["id"] == key)
}

#[track_caller]
fn status(r: Response, expected: u16) -> Response {
    if r.status().as_u16() != expected {
        panic!(
            "expected {expected}, got {} {}: {}",
            r.status(),
            r.url().clone(),
            r.text().unwrap()
        );
    }
    r
}

#[track_caller]
fn success(r: Response) -> Response {
    if !r.status().is_success() {
        panic!("{} {}: {}", r.status(), r.url().clone(), r.text().unwrap())
    }
    r
}

#[track_caller]
fn decode(r: Response) -> V {
    success(r).json().unwrap()
}

fn zip(r: Response) -> ZipArchive<Cursor<Vec<u8>>> {
    ZipArchive::new(Cursor::new(success(r).bytes().unwrap().to_vec())).unwrap()
}

fn member(z: &mut ZipArchive<Cursor<Vec<u8>>>, name: &str) -> Vec<u8> {
    let mut data = vec![];
    z.by_name(name).unwrap().read_to_end(&mut data).unwrap();
    data
}

#[derive(Clone)]
struct Api {
    base: String,
    client: Client,
    token: Option<String>,
}

impl Api {
    fn bearer(&self, t: &V) -> Self {
        Self {
            token: Some(t["token"].as_str().unwrap().into()),
            ..self.clone()
        }
    }

    fn request(&self, method: &str, p: impl AsRef<str>) -> RequestBuilder {
        let mut r = self
            .client
            .request(
                method.parse::<Method>().unwrap(),
                format!("{}/api/v1/{}", self.base, p.as_ref()),
            )
            .header("X-KnowTrace", "1");
        if let Some(t) = &self.token {
            r = r.bearer_auth(t);
        }
        r
    }

    #[track_caller]
    fn send(&self, method: &str, p: impl AsRef<str>, b: V) -> Response {
        let r = self.request(method, p);
        if b.is_null() { r } else { r.json(&b) }.send().unwrap()
    }

    #[track_caller]
    fn error(&self, method: &str, p: impl AsRef<str>, b: V, code: u16) -> V {
        status(self.send(method, p, b), code).json().unwrap()
    }

    #[track_caller]
    fn get(&self, p: impl AsRef<str>) -> V {
        decode(self.send("GET", p, V::Null))
    }

    #[track_caller]
    fn post(&self, p: impl AsRef<str>, b: V) -> V {
        decode(self.send("POST", p, b))
    }

    #[track_caller]
    fn put(&self, p: impl AsRef<str>, b: V) -> V {
        decode(self.send("PUT", p, b))
    }

    #[track_caller]
    fn patch(&self, p: impl AsRef<str>, b: V) -> V {
        decode(self.send("PATCH", p, b))
    }

    #[track_caller]
    fn delete(&self, p: impl AsRef<str>) {
        success(self.send("DELETE", p, V::Null));
    }

    fn upload(&self, p: impl AsRef<str>, name: &str, bytes: impl Into<Vec<u8>>) -> Response {
        let part = Part::bytes(bytes.into()).file_name(name.to_owned());
        self.request("POST", p)
            .multipart(Form::new().part("file", part))
            .send()
            .unwrap()
    }

    fn file(&self, p: &str, name: &str) -> V {
        decode(self.upload(format!("projects/{p}/attachments"), name, b"content"))
    }

    fn workspace(&self) -> String {
        id(&self.post(
            "workspaces",
            json!({"name":format!("空间-{}", uuid::Uuid::new_v4())}),
        ))
    }

    fn project(&self, w: &str) -> String {
        id(&self.post(
            format!("workspaces/{w}/projects"),
            json!({"name":format!("项目-{}", uuid::Uuid::new_v4())}),
        ))
    }

    fn doc(&self, p: &str, b: V) -> V {
        decode(status(
            self.send("POST", format!("projects/{p}/documents"), b),
            201,
        ))
    }

    fn user(&self, name: &str) -> String {
        id(&decode(status(
            self.send("POST", "users", credentials(name)),
            201,
        )))
    }

    fn assign(&self, w: &str, name: &str, role: &str) {
        self.put(
            format!("workspaces/{w}/members"),
            json!({"username":name,"role":role}),
        );
    }
}

fn owner() -> (Server, Api, String, String) {
    let server = Server::start();
    let c = server.client();
    assert_eq!(c.get("auth/status")["initialized"], false);
    let admin = credentials("admin");
    assert_eq!(
        decode(status(c.send("POST", "auth/setup", admin.clone()), 201))["is_admin"],
        true
    );
    assert_eq!(c.get("auth/status")["initialized"], true);
    c.error("POST", "auth/setup", admin, 403);
    assert_eq!(c.get("workspaces"), json!([]));
    let w = id(&c.post("workspaces", json!({"name":"测试空间"})));
    assert_eq!(c.get(format!("workspaces/{w}/projects")), json!([]));
    let p = id(&c.post(
        format!("workspaces/{w}/projects"),
        json!({"name":"测试项目"}),
    ));
    (server, c, w, p)
}

/// 在无账号、无前端构建时也能读取随二进制内置的服务端许可。
#[test]
fn server_notices_match_build_and_compression() {
    let server = Server::start();
    let client = Client::new();
    let about: V = client
        .get(format!("{}/about.json", server.base))
        .send()
        .unwrap()
        .json()
        .unwrap();
    assert_eq!(about["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(about["repository_url"], env!("CARGO_PKG_REPOSITORY"));
    assert_eq!(about["license"], include_str!("../../../LICENSE"));
    assert_eq!(about["notice"], include_str!("../../../NOTICE"));
    let url = format!("{}/server-notices.json", server.base);
    let plain = client.get(&url).send().unwrap().bytes().unwrap();
    let list: Vec<V> = serde_json::from_slice(&plain).unwrap();
    for name in ["axum", "SQLite", "sqlx", "tokio"] {
        assert!(list.iter().any(|item| item["name"] == name));
    }
    assert!(list.iter().all(|item| {
        ["name", "version", "text", "license", "url"]
            .iter()
            .all(|field| item[*field].as_str().is_some_and(|s| !s.trim().is_empty()))
    }));
    let encoded = client
        .get(url)
        .header("accept-encoding", "gzip")
        .send()
        .unwrap();
    assert_eq!(encoded.headers()["content-encoding"], "gzip");
    let mut decoded = Vec::new();
    flate2::read::GzDecoder::new(encoded)
        .read_to_end(&mut decoded)
        .unwrap();
    assert_eq!(decoded, plain);
}

#[cfg(embedded_web)]
#[test]
fn embedded_frontend_serves_assets_without_a_static_directory() {
    let server = Server::start();
    let client = Client::new();
    let get = |path: &str| client.get(format!("{}{path}", server.base)).send().unwrap();
    let home = get("/");
    assert_eq!(home.headers()["cache-control"], "no-cache");
    assert!(
        home.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/html")
    );
    let html = home.text().unwrap();
    assert_eq!(get("/doc/example").text().unwrap(), html);
    let script = html
        .split("src=\"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    let js = get(script);
    assert_eq!(js.status(), 200);
    assert!(
        js.headers()["content-type"]
            .to_str()
            .unwrap()
            .contains("javascript")
    );
    assert!(
        js.headers()["cache-control"]
            .to_str()
            .unwrap()
            .contains("immutable")
    );
    assert_eq!(js.headers()["vary"], "Accept-Encoding");
    assert!(!js.headers().contains_key("content-encoding"));
    let original = js.bytes().unwrap();
    assert!(!original.is_empty());
    let encoded = |accept: &str| {
        client
            .get(format!("{}{script}", server.base))
            .header("accept-encoding", accept)
            .send()
            .unwrap()
    };
    let br = encoded("gzip, br");
    assert_eq!(br.headers()["content-encoding"], "br");
    assert!(
        br.headers()["content-type"]
            .to_str()
            .unwrap()
            .contains("javascript")
    );
    assert!(br.bytes().unwrap().len() < original.len());
    let gzip = encoded("br;q=0.4, gzip");
    assert_eq!(gzip.headers()["content-encoding"], "gzip");
    let mut decoded = Vec::new();
    flate2::read::GzDecoder::new(gzip)
        .read_to_end(&mut decoded)
        .unwrap();
    assert_eq!(decoded, original);
    assert_eq!(encoded("gzip;q=0, br;q=0").bytes().unwrap(), original);
    assert_eq!(encoded("br;q=0, *").headers()["content-encoding"], "gzip");
    assert_eq!(encoded("*;q=0").status(), 406);
    assert_eq!(get(&format!("{script}.br")).status(), 404);
    assert_eq!(get("/favicon.ico").status(), 200);
    for path in [
        "/assets/missing.js",
        "/api/v1/missing",
        "/data/knowtrace.db",
    ] {
        assert_eq!(get(path).status(), 404);
    }
}

#[test]
fn cli_reports_build_metadata_and_validates_arguments_before_startup() {
    let dir = tempfile::tempdir().unwrap();
    let run = |args: &[&str]| {
        Command::new(BIN)
            .env_clear()
            .current_dir(dir.path())
            .args(args)
            .output()
            .unwrap()
    };
    let output = run(&["--version"]);
    assert!(output.status.success());
    let version = String::from_utf8(output.stdout).unwrap();
    assert!(version.starts_with(concat!("KnowTrace ", env!("CARGO_PKG_VERSION"), "\n")));
    for label in ["commit_hash: ", "build_time: ", "rustc: ", "target: "] {
        assert!(
            version
                .lines()
                .any(|line| line.strip_prefix(label).is_some_and(|v| !v.is_empty()))
        );
    }
    let help = run(&["--help"]);
    assert!(help.status.success());
    for command in ["health", "migrate", "backup", "restore"] {
        assert!(String::from_utf8_lossy(&help.stdout).contains(command));
    }
    for args in [
        &["backup"][..],
        &["restore"],
        &["migrate", "extra"],
        &["unknown"],
    ] {
        assert_eq!(run(args).status.code(), Some(2));
    }
    assert!(!dir.path().join("data").exists());
}

#[test]
fn access_logs_match_console_and_omit_sensitive_values() {
    let (mut s, mut stdout) = Server::with_output("");
    let client = s.client();
    for (path, status) in [
        ("health", 200),
        ("openapi.json?token=secret-query", 200),
        ("unknown/secret-path", 404),
    ] {
        let res = client
            .request("GET", path)
            .header("x-forwarded-for", "192.0.2.42")
            .bearer_auth("secret-token")
            .send()
            .unwrap();
        assert_eq!(res.status(), status);
    }
    let logs = s.root().join("logs");
    let read_logs = || {
        fs::read_dir(&logs)
            .unwrap()
            .map(|entry| {
                let path = entry.unwrap().path();
                let name = path.file_name().unwrap().to_str().unwrap();
                assert!(name.starts_with("access.") && name.ends_with(".log"));
                fs::read_to_string(path).unwrap()
            })
            .collect::<String>()
    };
    for _ in 0..200 {
        if read_logs().contains("returned 404 Not Found") {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let logs = read_logs();
    assert_eq!(logs.lines().count(), 2, "{logs}");
    for line in logs.lines() {
        let timestamp =
            chrono::DateTime::parse_from_str(&line[..30], "%Y-%m-%d %H:%M:%S%.3f %:z").unwrap();
        assert_eq!(
            timestamp.offset(),
            timestamp.with_timezone(&chrono::Local).offset()
        );
    }
    assert_eq!(logs.matches("clientIp=127.0.0.1").count(), 2);
    assert!(!logs.contains("192.0.2.42") && !logs.contains("userId="));
    assert!(logs.contains(" INFO  [http] GET /api/v1/openapi.json returned 200 OK (duration="));
    assert!(logs.contains("returned 404 Not Found") && !logs.contains("secret-"));
    assert!(
        logs.contains("GET /api/{*rest} returned 404 Not Found")
            && logs.matches(", requestId=").count() == 2
    );
    for line in logs.lines() {
        let (_, id) = line
            .strip_suffix(')')
            .unwrap()
            .rsplit_once(", requestId=")
            .unwrap();
        assert!(uuid::Uuid::parse_str(id).is_ok());
        assert!(!line.contains(char::is_control));
    }
    let mut console = String::new();
    s.process.kill().unwrap();
    stdout.read_to_string(&mut console).unwrap();
    assert_eq!(logs, console);
}

#[test]
fn access_log_records_trusted_client_and_authenticated_user() {
    let (mut s, mut stdout) = Server::with_output("127.0.0.1,10.0.0.1");
    let client = s.client();
    let user = decode(status(
        client.send("POST", "auth/setup", credentials("admin")),
        201,
    ));
    let login = client
        .request("POST", "auth/login")
        .header("x-forwarded-for", "2001:db8::12")
        .json(&credentials("admin"))
        .send()
        .unwrap();
    success(login);
    let events = client.get("system/audit?action=login&q=2001:DB8::12");
    assert_eq!(list(&events).len(), 1);
    let request_id = events[0]["request_id"].as_str().unwrap();
    assert_eq!(events[0]["client_ip"], "2001:db8::12");
    assert_eq!(client.get(format!("system/audit?q={request_id}")), events);
    let response = client
        .request("GET", "auth/me")
        .header("x-forwarded-for", "192.0.2.99, 203.0.113.7, 10.0.0.1")
        .send()
        .unwrap();
    assert_eq!(response.status(), 200);
    s.process.kill().unwrap();
    let mut console = String::new();
    stdout.read_to_string(&mut console).unwrap();
    assert!(console.lines().any(|line| line.contains("/auth/login")
        && line.contains("clientIp=2001:db8::12")
        && line.contains(&format!("requestId={request_id}"))));
    let line = console
        .lines()
        .find(|line| line.contains("/auth/me"))
        .unwrap();
    assert!(line.contains("clientIp=203.0.113.7"), "{line}");
    assert!(
        line.contains(&format!("userId={}", user["id"].as_str().unwrap())),
        "{line}"
    );
}

/// 无法打开访问目录时保留启动失败条件，同时防止路径及控制字符进入诊断。
#[test]
fn access_log_startup_failure_is_safe() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("secret-path\nforged");
    fs::create_dir(&data).unwrap();
    fs::write(data.join("logs"), "occupied").unwrap();
    let output = Command::new(BIN)
        .current_dir(dir.path())
        .env_clear()
        .env("KNOWTRACE_DATA", data)
        .output()
        .unwrap();
    let err = String::from_utf8(output.stderr).unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(err.lines().count(), 1);
    assert!(err.contains("ERROR [storage] Cannot open access log"));
    assert!(!err.contains("secret-path"));
}

/// 个人页沿用审计记录编号，登录失败只留安全审计。移走旧访问文件后仍可关联数据库中的事件。
#[test]
fn audit_and_activity_survive_access_log_removal() {
    let (mut server, mut stdout) = Server::with_output("");
    let client = server.client();
    client.post("auth/setup", credentials("admin"));
    server.client().error(
        "POST",
        "auth/login",
        json!({"username":"admin","password":"secret-wrong-password"}),
        401,
    );
    let admin = server.login("admin");
    let login = admin.get("system/audit?action=login");
    let failed = admin.get("system/audit?action=login_failed");
    assert_eq!(list(&failed).len(), 1);
    let personal = admin.get("auth/me/activity?scope=login");
    assert!(
        list(&personal)
            .iter()
            .any(|row| row["id"] == login[0]["id"])
    );
    assert!(
        !list(&personal)
            .iter()
            .any(|row| row["id"] == failed[0]["id"])
    );
    let mut console = String::new();
    server.process.kill().unwrap();
    stdout.read_to_string(&mut console).unwrap();
    let dir = std::mem::replace(&mut server.dir, tempfile::tempdir().unwrap());
    drop(server);
    assert!(!console.contains("secret-wrong-password"));
    for (event, status) in [(&login[0], "200 OK"), (&failed[0], "401 Unauthorized")] {
        let id = event["request_id"].as_str().unwrap();
        assert!(
            console.lines().any(|line| line
                .contains(&format!("POST /api/v1/auth/login returned {status}"))
                && line.ends_with(&format!("requestId={id})"))),
            "{console}"
        );
    }
    fs::remove_dir_all(dir.path().join("data/logs")).unwrap();
    let (server, _stdout) = Server::start_in(dir, "");
    let admin = server.login("admin");
    for event in [&login[0], &failed[0]] {
        assert_eq!(
            admin.get(format!(
                "system/audit?q={}",
                event["request_id"].as_str().unwrap()
            ))[0],
            *event
        );
    }
    assert!(
        list(&admin.get("auth/me/activity?scope=login"))
            .iter()
            .any(|row| row["id"] == login[0]["id"])
    );
}

/// 一个请求可以产生多条独立审计事件，不能按请求编号合并或补写普通读取。
#[test]
fn access_log_links_a_compound_update_to_both_events() {
    let (mut server, mut stdout) = Server::with_output("");
    let admin = server.client();
    admin.post("auth/setup", credentials("admin"));
    let workspace = admin.workspace();
    let project = admin.project(&workspace);
    admin.patch(
        format!("projects/{project}"),
        json!({"name":"secret-name","description":"secret-description"}),
    );
    let renamed = admin.get("system/audit?action=project_renamed");
    let request = renamed[0]["request_id"].as_str().unwrap();
    let events = admin.get(format!("system/audit?q={request}"));
    assert_eq!(list(&events).len(), 2);
    assert_ne!(events[0]["id"], events[1]["id"]);
    assert!(
        list(&events)
            .iter()
            .any(|e| e["action"] == "project_description_updated")
    );
    let before = admin.get("system/audit");
    admin.get(format!("workspaces/{workspace}/projects"));
    assert_eq!(admin.get("system/audit"), before);
    server.process.kill().unwrap();
    let mut console = String::new();
    stdout.read_to_string(&mut console).unwrap();
    let lines: Vec<_> = console
        .lines()
        .filter(|line| line.contains(request))
        .collect();
    assert_eq!(lines.len(), 1);
    assert!(lines[0].contains("PATCH /api/v1/projects/{id} returned 200 OK"));
    assert!(!console.contains("secret-") && !console.contains(&project));
}
