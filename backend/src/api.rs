use super::*;
mod fields;
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, MatchedPath, Request, State},
    middleware::{self, Next},
    routing::{MethodFilter, get, on},
};
use std::{net::SocketAddr, sync::LazyLock};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

static CONTRACT: LazyLock<V> = LazyLock::new(|| {
    let mut api: V = serde_json::from_str(include_str!("../openapi.json")).unwrap();
    api["info"]["version"] = json!(env!("CARGO_PKG_VERSION"));
    api
});
static VALIDATORS: LazyLock<HashMap<String, jsonschema::Validator>> = LazyLock::new(|| {
    let mut validators = HashMap::new();
    for name in CONTRACT["components"]["schemas"]
        .as_object()
        .unwrap()
        .keys()
    {
        let schema = json!({
            "components": CONTRACT["components"],
            "$ref": format!("#/components/schemas/{name}")
        });
        let validator = jsonschema::options()
            .should_validate_formats(true)
            .build(&schema)
            .expect("invalid request schema");
        validators.insert(name.clone(), validator);
    }
    validators
});

pub fn validate(name: &str, body: &V) -> Result<()> {
    valid(VALIDATORS[name].is_valid(body))
}

pub async fn health() -> Result<()> {
    let mut address: SocketAddr = bind_address().parse()?;
    if address.ip().is_unspecified() {
        address.set_ip(if address.is_ipv4() {
            std::net::Ipv4Addr::LOCALHOST.into()
        } else {
            std::net::Ipv6Addr::LOCALHOST.into()
        });
    }
    let mut stream = tokio::net::TcpStream::connect(address).await?;
    stream
        .write_all(b"GET /api/v1/health HTTP/1.0\r\nHost: localhost\r\n\r\n")
        .await?;
    let mut buf = [0; 12];
    stream.read_exact(&mut buf).await?;
    anyhow::ensure!(&buf[9..] == b"200", "health check failed");
    Ok(())
}

pub fn router(app: App) -> Router {
    let mut router = Router::new();
    for (path, methods) in CONTRACT["paths"].as_object().unwrap() {
        for method in methods.as_object().unwrap().keys() {
            operation(method, path);
            let filter = match method.as_str() {
                "get" => MethodFilter::GET,
                "post" => MethodFilter::POST,
                "put" => MethodFilter::PUT,
                "patch" => MethodFilter::PATCH,
                "delete" => MethodFilter::DELETE,
                _ => unreachable!(),
            };
            router = router.route(path, on(filter, handle));
        }
    }
    router
        .route("/about.json", get(about))
        .route("/server-notices.json", get(server_notices))
        .route(
            "/api/v1/openapi.json",
            get(|| async { Json(CONTRACT.clone()) }),
        )
        .route(
            "/api/{*rest}",
            axum::routing::any(|| async { StatusCode::NOT_FOUND }),
        )
        .fallback(get(frontend))
        .layer(DefaultBodyLimit::disable())
        .layer(middleware::from_fn_with_state(app.cfg.clone(), protect))
        .with_state(app)
}

/// 只公开不含凭证、查询参数或片段的仓库主页，未配置时隐藏仓库入口。
fn repository_url(raw: &str) -> Option<String> {
    let url = url::Url::parse(raw.trim()).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path().trim_matches('/').is_empty()
    {
        return None;
    }
    Some(
        url.as_str()
            .trim_end_matches('/')
            .trim_end_matches(".git")
            .to_owned(),
    )
}

/// 版本与源码入口取自正在运行的二进制，避免前端自行推断服务端版本。
async fn about() -> impl IntoResponse {
    let revision = option_env!("KNOWTRACE_BUILD_COMMIT")
        .filter(|s| !s.is_empty())
        .unwrap_or(cli::build::COMMIT_HASH);
    (
        [("cache-control", "no-cache")],
        Json(json!({
            "version": env!("CARGO_PKG_VERSION"), "revision":revision,
            "repository_url":option_env!("KNOWTRACE_REPOSITORY_URL").and_then(repository_url),
            "license":include_str!("../../LICENSE"),"notice":include_str!("../../NOTICE")
        })),
    )
}

/// 许可文本按需传输，未声明支持 gzip 的客户端也能读取完整清单。
async fn server_notices(headers: HeaderMap) -> Response {
    use std::io::Read;
    let data = include_bytes!(concat!(env!("OUT_DIR"), "/server-notices.json.gz"));
    let meta = [
        ("content-type", "application/json"),
        ("cache-control", "no-cache"),
        ("vary", "Accept-Encoding"),
    ];
    if encoding_quality(&headers, "gzip") > 0.0 {
        return (meta, [("content-encoding", "gzip")], &data[..]).into_response();
    }
    let mut plain = Vec::new();
    flate2::read::GzDecoder::new(&data[..])
        .read_to_end(&mut plain)
        .expect("内置许可清单应为有效 gzip");
    (meta, plain).into_response()
}

#[cfg(embedded_web)]
fn frontend_file(name: &str) -> Option<rust_embed::EmbeddedFile> {
    #[derive(rust_embed::RustEmbed)]
    #[folder = "../frontend/dist/"]
    struct Assets;

    Assets::get(name)
}

#[cfg(not(embedded_web))]
fn frontend_file(_: &str) -> Option<rust_embed::EmbeddedFile> {
    None
}

// Explicit weights override the wildcard. Identity is the fallback unless excluded.
fn encoding_quality(headers: &HeaderMap, encoding: &str) -> f32 {
    let mut wildcard = None;
    for item in headers
        .get_all("accept-encoding")
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|h| h.split(','))
    {
        let mut parts = item.split(';');
        let name = parts.next().unwrap().trim();
        let q = parts
            .find_map(|p| {
                let (key, value) = p.split_once('=')?;
                key.trim().eq_ignore_ascii_case("q").then(|| {
                    value
                        .trim()
                        .parse::<f32>()
                        .ok()
                        .filter(|v| (0.0..=1.0).contains(v))
                        .unwrap_or(0.0)
                })
            })
            .unwrap_or(1.0);
        if name.eq_ignore_ascii_case(encoding) {
            return q;
        }
        if name == "*" {
            wildcard = Some(q);
        }
    }
    if encoding == "identity" && wildcard != Some(0.0) {
        return f32::MIN_POSITIVE;
    }
    wildcard.unwrap_or(0.0)
}

async fn frontend(uri: axum::http::Uri, headers: HeaderMap) -> Response {
    let path = uri.path().trim_start_matches('/');
    if path == "api" || path.starts_with("api/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let asset = path.starts_with("assets/");
    let name = if !asset && Path::new(path).extension().is_none() {
        "index.html"
    } else {
        path
    };
    if name.ends_with(".gz") || name.ends_with(".br") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let mut variants = [("br", ".br"), ("gzip", ".gz"), ("identity", "")]
        .map(|(encoding, suffix)| (encoding_quality(&headers, encoding), encoding, suffix));
    variants.sort_by(|a, b| b.0.total_cmp(&a.0));
    let selected = variants
        .into_iter()
        .find_map(|(quality, encoding, suffix)| {
            let file = if suffix.is_empty() {
                frontend_file(name)?
            } else if quality > 0.0 {
                frontend_file(&format!("{name}{suffix}"))?
            } else {
                return None;
            };
            Some((quality, encoding, file))
        });
    let Some((quality, encoding, file)) = selected else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if quality == 0.0 {
        return (StatusCode::NOT_ACCEPTABLE, [("vary", "Accept-Encoding")]).into_response();
    }
    let cache = if asset {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let mime = mime_guess::from_path(name).first_or_octet_stream();
    let mut response = (
        [
            ("content-type", mime.as_ref()),
            ("cache-control", cache),
            ("vary", "Accept-Encoding"),
        ],
        Body::from(file.data),
    )
        .into_response();
    if encoding != "identity" {
        response.headers_mut().insert(
            "content-encoding",
            axum::http::HeaderValue::from_static(encoding),
        );
    }
    response
}

pub const ACCESS_LOG: &str = "knowtrace::access";

/// 扩展方法可能包含调用方提供的任意文本，无标准短语的状态码只显示数字。
fn access_message(method: &axum::http::Method, route: &str, status: StatusCode) -> String {
    let method = match method.as_str() {
        m @ ("GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS" | "CONNECT"
        | "TRACE") => m,
        _ => "OTHER",
    };
    let reason = status.canonical_reason().unwrap_or_default();
    format!(
        "{method} {route} returned {}{}{}",
        status.as_u16(),
        if reason.is_empty() { "" } else { " " },
        reason
    )
}

/// 只保留路由模板和服务端生成的标识，响应就绪后记录一次访问结果。
async fn protect(
    State(cfg): State<Arc<Config>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    mut req: Request,
    next: Next,
) -> Response {
    let start = std::time::Instant::now();
    let source = RequestSource {
        client_ip: cfg.proxies.client(peer.ip(), req.headers()).to_string(),
        request_id: uid(),
        user_id: Default::default(),
    };
    req.extensions_mut().insert(source.clone());
    let api = req.uri().path().starts_with("/api/");
    let health = req.uri().path() == "/api/v1/health";
    let route = req.extensions().get::<MatchedPath>().cloned();
    let method = req.method().clone();
    let mut res = if !matches!(req.method().as_str(), "GET" | "HEAD" | "OPTIONS")
        && (req.headers().get("x-knowtrace").is_none_or(|h| h != "1")
            || req
                .headers()
                .get("sec-fetch-site")
                .is_some_and(|h| h == "cross-site"))
    {
        problem(error(403, "请求来源无效"))
    } else {
        next.run(req).await
    };
    let status = res.status();
    if !health || status.as_u16() >= 400 {
        let elapsed = start.elapsed();
        let route = route.as_ref().map_or("static", MatchedPath::as_str);
        macro_rules! access {
            ($level:expr) => {
                tracing::event!(target: ACCESS_LOG, $level,
                    duration = %logging::duration(elapsed),
                    clientIp = source.client_ip.as_str(),
                    userId = source.user_id.get().map(String::as_str),
                    requestId = source.request_id.as_str(),
                    "{}", access_message(&method, route, status))
            };
        }
        if status.is_server_error() {
            access!(tracing::Level::ERROR);
        } else {
            access!(tracing::Level::INFO);
        }
    }
    let headers = res.headers_mut();
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert("x-frame-options", "DENY".parse().unwrap());
    if api && !headers.contains_key("cache-control") {
        headers.insert("cache-control", "no-store".parse().unwrap());
    }
    res
}

fn problem(err: anyhow::Error) -> Response {
    if let Some(f) = err.downcast_ref::<Failure>() {
        let mut res = (StatusCode::from_u16(f.0).unwrap(), Json(&f.1)).into_response();
        if let Some(seconds) = f.1["retry_after"].as_u64() {
            res.headers_mut().insert("retry-after", seconds.into());
        }
        return res;
    }
    if let Some(sqlx::Error::Database(db)) = err.downcast_ref::<sqlx::Error>()
        && (db.is_unique_violation() || db.is_foreign_key_violation())
    {
        return problem(error(409, "资源已存在或仍被引用"));
    }
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({"message": "服务内部错误"})),
    )
        .into_response()
}

async fn handle(
    State(app): State<App>,
    axum::Extension(source): axum::Extension<RequestSource>,
    path: MatchedPath,
    axum::extract::Path(params): axum::extract::Path<HashMap<String, String>>,
    req: Request,
) -> Response {
    let id = source.request_id.clone();
    run(app, source, path.as_str(), params, req)
        .await
        .unwrap_or_else(|err| {
            let reason = logging::reason(&err);
            let response = problem(err);
            if response.status().is_server_error()
                && let Some(reason) = reason
            {
                tracing::error!(
                    requestId = id.as_str(),
                    "Request processing failed: {reason}"
                );
            }
            response
        })
}

fn normalize(name: &str, body: &mut V) -> Result<()> {
    // Ignore extra properties sent by the UI, including fields from other operations.
    let fields = &CONTRACT["components"]["schemas"][name]["properties"];
    if let Some(obj) = body.as_object_mut() {
        // Dart 生成客户端会显式传递可选字段的空值。批注和记忆配置均不使用 null 清空字段。
        let omit_null = name.starts_with("Room")
            || matches!(
                name,
                "ContextEdit"
                    | "Named"
                    | "ContextAdd"
                    | "CreateAnnotation"
                    | "EditAnnotation"
                    | "DeleteAnnotation"
            );
        obj.retain(|k, v| fields.get(k).is_some() && !(omit_null && v.is_null()));
        if matches!(name, "Note" | "Save") && obj.get("status").is_some_and(V::is_null) {
            obj.remove("status");
        }
    }
    if name == "Save" {
        for key in ["product_version", "change_summary"] {
            if let Some(V::String(value)) = body.get_mut(key) {
                *value = value.trim().to_owned();
            }
        }
    }
    for k in ["title", "name", "username", "type", "description"] {
        if let Some(V::String(s)) = body.get_mut(k) {
            *s = s.trim().to_owned();
        }
    }
    if let Some(V::Array(tags)) = body.get_mut("tags") {
        for tag in tags {
            if let V::String(s) = tag {
                *s = s.trim().to_owned();
            }
        }
    }
    if let Some(V::Array(links)) = body.get_mut("links") {
        for link in links {
            normalize("Link", link)?;
            if link.is_object() {
                if link.get("type").is_none() {
                    link["type"] = json!("related");
                }
                if let Some(addr) = link["url"].as_str() {
                    valid(url::Url::parse(addr).is_ok_and(|x| {
                        matches!(x.scheme(), "https" | "http") && x.host().is_some()
                    }))?;
                }
            }
        }
    }
    Ok(())
}

pub(crate) async fn context(app: &App, write: bool) -> Result<Ctx> {
    let tx = app
        .pool
        .begin_with(if write { "BEGIN IMMEDIATE" } else { "BEGIN" })
        .await?;
    Ok(Ctx {
        source: None,
        tx,
        cfg: app.cfg.clone(),
        me: V::Null,
        token: V::Null,
        headers: HeaderMap::new(),
        output: None,
        article_images: None,
        commit_failure: false,
        files: files::Changes::default(),
    })
}

async fn run(
    app: App,
    source: RequestSource,
    path: &str,
    captures: HashMap<String, String>,
    req: Request,
) -> Result<Response> {
    let method = if req.method() == axum::http::Method::HEAD {
        "get".to_owned()
    } else {
        req.method().as_str().to_lowercase()
    };
    let spec = &CONTRACT["paths"][path][&method];
    let op = operation(&method, path);
    if op == Op::Capabilities {
        // 能力探测只说明服务实现范围，账号权限由实际请求单独校验。
        return Ok(Json(json!({
            "server_version":env!("CARGO_PKG_VERSION"), "api_version":"v1",
            "annotations":true, "annotation_tokens":true, "annotation_sync":true,
            "rooms":true,"room_images":true,"document_images":true,"workspace_knowledge":true,"active_documents_only":true,"document_export":true,
            "project_context":true,"personal_drafts":true, "voice_annotations":false, "anchor_format":1
        }))
        .into_response());
    }
    if op == Op::Health {
        return Ok(Json(json!({"status": "ok"})).into_response());
    }
    let headers = req.headers().clone();
    let mut params = json!(captures);
    let query: HashMap<_, _> =
        url::form_urlencoded::parse(req.uri().query().unwrap_or("").as_bytes())
            .into_owned()
            .collect();
    if op == Op::PersonalActivity {
        check(
            query
                .keys()
                .all(|key| spec.list("parameters").iter().any(|p| p.s("name") == key)),
            422,
            "不支持的操作记录筛选条件",
        )?;
    }
    for param in spec.list("parameters") {
        let k = param.s("name");
        if param["in"] != "query" && param["in"] != "path" {
            continue;
        }
        let schema = &param["schema"];
        if param["in"] == "query" {
            if let Some(val) = query.get(k) {
                params[k] = match schema.s("type") {
                    "boolean" => match val.as_str() {
                        "true" | "1" => json!(true),
                        "false" | "0" => json!(false),
                        _ => return Err(error(422, "布尔参数无效")),
                    },
                    "integer" => json!(val.parse::<i64>().map_err(|_| error(422, "整数参数无效"))?),
                    _ => json!(val),
                };
            } else if param["required"] == true {
                return Err(error(422, "缺少查询参数"));
            } else if schema.get("default").is_some() {
                params[k] = schema["default"].clone();
            }
        }
        if !params[k].is_null() {
            valid(jsonschema::is_valid(schema, &params[k]))?;
        }
    }
    if let Some(draft) = params["draft_id"].as_str() {
        params["draft_id"] = json!(
            uuid::Uuid::parse_str(draft)
                .map_err(|_| error(422, "草稿标识无效"))?
                .to_string()
        );
    }
    let mut body = json!({});
    let mut request_stream = Some(req);
    let multipart = matches!(op, Op::Upload | Op::UploadRoomImage | Op::RestoreInstance);
    let request = &spec["requestBody"];
    if !multipart && !request.is_null() {
        let limit = if op == Op::SetAvatar {
            96 * 1024
        } else {
            files::max_bytes(&app, false)
                .await?
                .saturating_add(1024 * 1024)
        };
        let raw = axum::body::to_bytes(request_stream.take().unwrap().into_body(), limit as usize)
            .await
            .map_err(|_| error(413, "请求过大"))?;
        if !raw.is_empty() {
            body = serde_json::from_slice(&raw).map_err(|_| error(422, "JSON 格式错误"))?;
        }
        if request["required"] == true || !body.is_null() {
            let schema = &request["content"]["application/json"]["schema"];
            let reference = schema["$ref"]
                .as_str()
                .or_else(|| schema["anyOf"][0]["$ref"].as_str())
                .context("request schema")?;
            let name = reference.rsplit('/').next().unwrap();
            fields::request(op, name, &body)?;
            normalize(name, &mut body)?;
            validate(name, &body)?;
        }
    }
    let mut i = Input {
        op,
        id: params.s("id").to_owned(),
        params,
        ip: digest(&source.client_ip),
        headers,
        body,
        upload: None,
    };
    if multipart {
        let restore = op == Op::RestoreInstance;
        if restore {
            check(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM users")
                    .fetch_one(&app.pool)
                    .await?
                    == 0,
                409,
                "仅未初始化的实例可以还原",
            )?;
        } else {
            // Avoid receiving unauthorised files. Repeat the checks after streaming,
            // so no database transaction is held open during a slow upload.
            let mut preflight = context(&app, false).await?;
            auth::authenticate(&mut preflight, &i, false).await?;
            preflight.project(&i.id, "editor", false).await?;
            preflight.tx.rollback().await?;
        }
        i.upload = Some(
            files::receive(
                request_stream.unwrap(),
                &app,
                restore,
                op == Op::UploadRoomImage,
            )
            .await?,
        );
    }
    // 单篇打包只在准备和交付时访问数据库，文件复制期间不持有写锁。
    let document_export = if op == Op::ExportDocument {
        Some(files::document::prepare(&app, &i, &source).await?)
    } else {
        None
    };
    let write = method != "get"
        || i.headers.contains_key("authorization")
        || matches!(op, Op::ExportProject | Op::ReadContext | Op::ContextChanges);
    let mut c = context(&app, write).await?;
    let account = source.user_id.clone();
    c.source = Some(source);
    auth::authenticate(&mut c, &i, true).await?;
    if let Some(id) = c.me["id"].as_str() {
        account.get_or_init(|| id.to_owned());
    }
    if matches!(op, Op::RoomEvents | Op::ProjectRoomEvents)
        || (op == Op::RoomMessages && i.params["wait"].as_i64().unwrap_or(0) > 0)
    {
        return Box::pin(rooms::listen(app, c, i)).await;
    }
    let result = match op {
        Op::DocumentImages | Op::ReadDocumentImage => {
            Box::pin(files::preview::article(&mut c, &i)).await
        }
        Op::UploadRoomImage
        | Op::RoomImages
        | Op::ReadRoomImage
        | Op::SaveRoomImage
        | Op::Rooms
        | Op::CreateRoom
        | Op::JoinRoom
        | Op::LeaveRoom
        | Op::ArchiveRoom
        | Op::UnarchiveRoom
        | Op::DeleteRoom
        | Op::RoomMembers
        | Op::RoomMessages
        | Op::PublishRoomKnowledge
        | Op::SendRoomMessage
        | Op::ReadRoomThrough
        | Op::ProjectRoomEvents
        | Op::RoomEvents => Box::pin(rooms::handle(&mut c, &i)).await,
        Op::Health | Op::Capabilities => unreachable!("handled without a transaction"),
        Op::ContributionProfile
        | Op::ProfileSummary
        | Op::MyBadges
        | Op::FeatureBadges
        | Op::SetAvatarFrame
        | Op::SeeBadges
        | Op::ReadFeedback
        | Op::Vote => Box::pin(contributions::handle(&mut c, &i)).await,
        Op::SetAvatar | Op::ReadAvatar => avatars::handle(&mut c, &i).await,
        Op::BackupStatus | Op::SaveBackup | Op::TestBackup | Op::RunBackup | Op::BackupHistory => {
            c.admin()?;
            check(!c.token.is_object(), 403, "请使用管理员会话")?;
            c.tx.commit().await?;
            return Ok(
                Json(Box::pin(backup::handle(&app, &i, c.me, c.source)).await?).into_response(),
            );
        }
        Op::Statistics => {
            c.admin()?;
            check(!c.token.is_object(), 403, "请使用管理员会话")?;
            c.tx.commit().await?;
            let result = app
                .statistics
                .load(&app, i.params["refresh"] == true)
                .await?;
            return Ok(Json(result).into_response());
        }
        Op::CleanupStatus | Op::ConfigureCleanup | Op::RunCleanup => {
            Box::pin(cleanup::handle(&mut c, &i)).await
        }
        Op::PersonalActivity => personal::list(&mut c, &i).await,
        Op::AuditLogs | Op::SystemInfo | Op::ConfigureSystem => {
            Box::pin(system::handle(&mut c, &i)).await
        }
        Op::AuthStatus
        | Op::Setup
        | Op::Login
        | Op::Logout
        | Op::Profile
        | Op::SetAppearance
        | Op::ChangePassword
        | Op::ListTokens
        | Op::CreateToken
        | Op::UpdateToken
        | Op::RevokeToken
        | Op::TokenIdentity => Box::pin(auth::handle(&mut c, &i)).await,
        Op::Users
        | Op::CreateUser
        | Op::UpdateUser
        | Op::DeleteUser
        | Op::TransferOwnership
        | Op::DeletionPreview
        | Op::Roles
        | Op::CreateRole
        | Op::UpdateRole
        | Op::DeleteRole
        | Op::AssignRoles
        | Op::SpaceRoles
        | Op::RevokeSpaceRole => Box::pin(admin::handle(&mut c, &i)).await,
        Op::Sharing | Op::SetSharing => Box::pin(sharing::handle(&mut c, &i)).await,
        Op::ReadContext
        | Op::ContextChanges
        | Op::ContextHistory
        | Op::AddContext
        | Op::EditContext
        | Op::RemoveContext => Box::pin(memory::handle(&mut c, &i)).await,
        Op::AnnotationChanges => Box::pin(annotations::changes(&mut c, &i.params)).await,
        Op::Annotations
        | Op::DocumentAnnotations
        | Op::CreateAnnotation
        | Op::Annotation
        | Op::EditAnnotation
        | Op::DeleteAnnotation => Box::pin(annotations::handle(&mut c, &i)).await,
        Op::ExportInstance | Op::RestoreInstance => Box::pin(transfer::handle(&mut c, &i)).await,
        Op::Spaces
        | Op::SetDefaultWorkspace
        | Op::CreateSpace
        | Op::RenameSpace
        | Op::Members
        | Op::Assign
        | Op::Projects
        | Op::SetDefaultProject
        | Op::CreateProject
        | Op::TransferProject
        | Op::RenameProject
        | Op::RemoveProject
        | Op::ProjectPurgePreview
        | Op::PurgeProject
        | Op::PurgeWorkspace
        | Op::RecoverProject
        | Op::Folders
        | Op::CreateFolder
        | Op::EditFolder
        | Op::RemoveFolder
        | Op::Locate => Box::pin(spaces::handle(&mut c, &i)).await,
        Op::MoveDocument
        | Op::MoveFolder
        | Op::SharedDocument
        | Op::Documents
        | Op::CreateDocument
        | Op::Tags
        | Op::ReadDocument
        | Op::UpdateDocument
        | Op::TrashDocument
        | Op::RecoverDocument
        | Op::PurgePreview
        | Op::Purge
        | Op::Draft
        | Op::MyDrafts
        | Op::DropDraft
        | Op::Activity
        | Op::History
        | Op::Snapshot
        | Op::RestoreRevision
        | Op::Notes
        | Op::NewNote
        | Op::DeleteNote
        | Op::EditNote
        | Op::Convert
        | Op::Backlinks
        | Op::Search => Box::pin(knowledge::handle(&mut c, &i)).await,
        Op::ToggleSharing
        | Op::CreateShare
        | Op::ListShares
        | Op::RevokeShare
        | Op::ReadShare
        | Op::SharedFile
        | Op::ShareLink
        | Op::RotateShare => Box::pin(shares::handle(&mut c, &i)).await,
        Op::ExportDocument => {
            files::document::deliver(&mut c, &i, document_export.context("missing export")?).await
        }
        Op::Files
        | Op::Upload
        | Op::Download
        | Op::DiscardDraft
        | Op::DeleteAttachment
        | Op::ExportProject => Box::pin(files::handle(&mut c, &i)).await,
    };
    if let Some(user_id) = c.me["id"].as_str() {
        // 登录、初始化等操作到此时才确定账号。
        account.get_or_init(|| user_id.to_owned());
    }
    if result.is_ok() || c.commit_failure {
        // 提交已交给 SQLite 后即使请求被取消也不能再删除原件。失败的孤儿由启动扫描回收。
        c.files.added.clear();
        c.tx.commit().await?;
        c.files.finish();
    }
    let mut value = result?;
    if let Some(images) = c.article_images {
        value["image_sizes"] = files::preview::sizes(c.cfg.data.clone(), images).await?;
    }
    // 文件权限已校验。释放数据库事务后再等待缩放和编码。
    if matches!(op, Op::Download | Op::SharedFile | Op::ReadDocumentImage) {
        c.output = Some(files::preview::download(&c.cfg.data, &value, &i).await?);
    }
    if matches!(
        op,
        Op::PublishRoomKnowledge
            | Op::SendRoomMessage
            | Op::ArchiveRoom
            | Op::UnarchiveRoom
            | Op::DeleteRoom
            | Op::JoinRoom
            | Op::LeaveRoom
    ) {
        rooms::notify(i.params.s("room_id"));
        rooms::notify_project(&i.id);
    } else if op == Op::CreateRoom {
        rooms::notify_project(&i.id);
    } else if op == Op::ReadRoomThrough && !c.token.is_object() {
        rooms::notify_read(&i.id, c.me.s("id"));
    }
    if op == Op::RunCleanup {
        cleanup::log_completed(&value, c.source.as_ref());
    }
    let status = if spec["responses"].get("201").is_some() {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    let mut res = c
        .output
        .unwrap_or_else(|| (status, Json(value)).into_response());
    res.headers_mut().extend(c.headers);
    Ok(res)
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Hash)]
pub enum Op {
    Health,
    Capabilities,
    Rooms,
    CreateRoom,
    JoinRoom,
    LeaveRoom,
    ArchiveRoom,
    UnarchiveRoom,
    DeleteRoom,
    RoomMembers,
    RoomMessages,
    SendRoomMessage,
    UploadRoomImage,
    RoomImages,
    ReadRoomImage,
    SaveRoomImage,

    ReadRoomThrough,
    RoomEvents,
    ProjectRoomEvents,
    PublishRoomKnowledge,
    Sharing,
    SetSharing,
    SharedDocument,
    ReadContext,
    ContextChanges,
    ContextHistory,
    AddContext,
    EditContext,
    RemoveContext,
    AnnotationChanges,
    AuthStatus,
    Setup,
    Login,
    Logout,
    Profile,
    SetAppearance,
    ChangePassword,
    ContributionProfile,
    ProfileSummary,
    MyBadges,
    FeatureBadges,
    SetAvatarFrame,
    SeeBadges,
    ReadFeedback,
    Vote,
    SetAvatar,
    ReadAvatar,
    Users,
    CreateUser,
    UpdateUser,
    DeleteUser,
    TransferOwnership,
    DeletionPreview,
    ListTokens,
    CreateToken,
    UpdateToken,
    RevokeToken,
    TokenIdentity,
    Roles,
    CreateRole,
    UpdateRole,
    DeleteRole,
    AssignRoles,
    SpaceRoles,
    RevokeSpaceRole,
    PersonalActivity,
    AuditLogs,
    SystemInfo,
    ConfigureSystem,
    BackupStatus,
    SaveBackup,
    TestBackup,
    RunBackup,
    BackupHistory,
    Statistics,
    CleanupStatus,
    ConfigureCleanup,
    RunCleanup,
    ExportInstance,
    RestoreInstance,
    Spaces,
    SetDefaultWorkspace,
    CreateSpace,
    RenameSpace,
    Members,
    Assign,
    Projects,
    SetDefaultProject,
    CreateProject,
    TransferProject,
    RenameProject,
    RemoveProject,
    RecoverProject,
    ProjectPurgePreview,
    PurgeProject,
    PurgeWorkspace,
    Folders,
    CreateFolder,
    EditFolder,
    MoveFolder,
    MoveDocument,
    RemoveFolder,
    Locate,
    Documents,
    CreateDocument,
    Tags,
    ReadDocument,
    DocumentImages,
    ReadDocumentImage,
    UpdateDocument,
    TrashDocument,
    RecoverDocument,
    PurgePreview,
    Purge,
    Draft,
    MyDrafts,
    DropDraft,
    Activity,
    History,
    Snapshot,
    RestoreRevision,
    Annotations,
    DocumentAnnotations,
    CreateAnnotation,
    Annotation,
    EditAnnotation,
    DeleteAnnotation,
    Notes,
    NewNote,
    EditNote,
    DeleteNote,
    Convert,
    Backlinks,
    Search,
    ToggleSharing,
    CreateShare,
    ListShares,
    RevokeShare,
    ReadShare,
    SharedFile,
    ShareLink,
    RotateShare,
    Files,
    Upload,
    Download,
    DiscardDraft,
    DeleteAttachment,
    ExportProject,
    ExportDocument,
}

fn operation(method: &str, path: &str) -> Op {
    match (method, path) {
        ("get", "/api/v1/projects/{id}/room-events") => Op::ProjectRoomEvents,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/images") => Op::UploadRoomImage,
        ("get", "/api/v1/projects/{id}/rooms/{room_id}/images") => Op::RoomImages,
        ("get", "/api/v1/projects/{id}/rooms/{room_id}/images/{image_id}") => Op::ReadRoomImage,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/images/{image_id}/attachment") => {
            Op::SaveRoomImage
        }
        ("get", "/api/v1/projects/{id}/rooms") => Op::Rooms,
        ("post", "/api/v1/projects/{id}/rooms") => Op::CreateRoom,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/join") => Op::JoinRoom,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/leave") => Op::LeaveRoom,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/unarchive") => Op::UnarchiveRoom,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/delete") => Op::DeleteRoom,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/archive") => Op::ArchiveRoom,
        ("get", "/api/v1/projects/{id}/rooms/{room_id}/members") => Op::RoomMembers,
        ("get", "/api/v1/projects/{id}/rooms/{room_id}/messages") => Op::RoomMessages,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/messages") => Op::SendRoomMessage,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/knowledge") => Op::PublishRoomKnowledge,
        ("post", "/api/v1/projects/{id}/rooms/{room_id}/read") => Op::ReadRoomThrough,
        ("get", "/api/v1/projects/{id}/rooms/{room_id}/events") => Op::RoomEvents,
        ("get", "/api/v1/projects/{id}/knowledge-sharing") => Op::Sharing,
        ("post", "/api/v1/projects/{id}/knowledge-sharing") => Op::SetSharing,
        ("get", "/api/v1/projects/{id}/shared/{document_id}") => Op::SharedDocument,
        ("get", "/api/v1/projects/{id}/context") => Op::ReadContext,
        ("get", "/api/v1/projects/{id}/context/changes") => Op::ContextChanges,
        ("get", "/api/v1/projects/{id}/context/history") => Op::ContextHistory,
        ("post", "/api/v1/projects/{id}/context/entries") => Op::AddContext,
        ("patch", "/api/v1/projects/{id}/context/entries/{document_id}") => Op::EditContext,
        ("delete", "/api/v1/projects/{id}/context/entries/{document_id}") => Op::RemoveContext,
        ("get", "/api/v1/capabilities") => Op::Capabilities,
        ("get", "/api/v1/annotations/changes") => Op::AnnotationChanges,
        ("get", "/api/v1/health") => Op::Health,
        ("get", "/api/v1/auth/status") => Op::AuthStatus,
        ("post", "/api/v1/auth/setup") => Op::Setup,
        ("post", "/api/v1/auth/login") => Op::Login,
        ("post", "/api/v1/auth/logout") => Op::Logout,
        ("get", "/api/v1/profiles/{id}/summary") => Op::ProfileSummary,
        ("get", "/api/v1/profiles/{id}") => Op::ContributionProfile,
        ("get", "/api/v1/auth/me/badges") => Op::MyBadges,
        ("put", "/api/v1/auth/me/badges") => Op::FeatureBadges,
        ("put", "/api/v1/auth/me/avatar-frame") => Op::SetAvatarFrame,
        ("put", "/api/v1/auth/me/badges/seen") => Op::SeeBadges,
        ("get", "/api/v1/documents/{id}/feedback") => Op::ReadFeedback,
        ("put", "/api/v1/documents/{id}/feedback") => Op::Vote,
        ("put", "/api/v1/auth/me/appearance") => Op::SetAppearance,
        ("get", "/api/v1/auth/me") => Op::Profile,
        ("patch", "/api/v1/auth/me") => Op::ChangePassword,
        ("put", "/api/v1/auth/me/avatar") => Op::SetAvatar,
        ("get", "/api/v1/avatars/{id}") => Op::ReadAvatar,
        ("get", "/api/v1/users") => Op::Users,
        ("post", "/api/v1/users") => Op::CreateUser,
        ("patch", "/api/v1/users/{id}") => Op::UpdateUser,
        ("delete", "/api/v1/users/{id}") => Op::DeleteUser,
        ("post", "/api/v1/users/{id}/handover") => Op::TransferOwnership,
        ("get", "/api/v1/users/{id}/deletion") => Op::DeletionPreview,
        ("get", "/api/v1/tokens") => Op::ListTokens,
        ("post", "/api/v1/tokens") => Op::CreateToken,
        ("patch", "/api/v1/tokens/{id}") => Op::UpdateToken,
        ("delete", "/api/v1/tokens/{id}") => Op::RevokeToken,
        ("get", "/api/v1/tokens/current") => Op::TokenIdentity,
        ("get", "/api/v1/roles") => Op::Roles,
        ("post", "/api/v1/roles") => Op::CreateRole,
        ("put", "/api/v1/roles/{id}") => Op::UpdateRole,
        ("delete", "/api/v1/roles/{id}") => Op::DeleteRole,
        ("put", "/api/v1/users/{id}/roles") => Op::AssignRoles,
        ("get", "/api/v1/workspaces/{id}/roles") => Op::SpaceRoles,
        ("delete", "/api/v1/workspaces/{id}/roles/{role_id}") => Op::RevokeSpaceRole,
        ("get", "/api/v1/auth/me/activity") => Op::PersonalActivity,
        ("get", "/api/v1/system/audit") => Op::AuditLogs,
        ("get", "/api/v1/system/backup") => Op::BackupStatus,
        ("put", "/api/v1/system/backup") => Op::SaveBackup,
        ("post", "/api/v1/system/backup/test") => Op::TestBackup,
        ("post", "/api/v1/system/backup/run") => Op::RunBackup,
        ("get", "/api/v1/system/backup/history") => Op::BackupHistory,
        ("get", "/api/v1/system/statistics") => Op::Statistics,
        ("get", "/api/v1/system/cleanup") => Op::CleanupStatus,
        ("put", "/api/v1/system/cleanup") => Op::ConfigureCleanup,
        ("post", "/api/v1/system/cleanup/run") => Op::RunCleanup,
        ("get", "/api/v1/system/info") => Op::SystemInfo,
        ("put", "/api/v1/system/settings") => Op::ConfigureSystem,
        ("post", "/api/v1/system/export") => Op::ExportInstance,
        ("post", "/api/v1/system/restore") => Op::RestoreInstance,
        ("get", "/api/v1/workspaces") => Op::Spaces,
        ("post", "/api/v1/workspaces") => Op::CreateSpace,
        ("patch", "/api/v1/workspaces/{id}") => Op::RenameSpace,
        ("get", "/api/v1/workspaces/{id}/members") => Op::Members,
        ("put", "/api/v1/workspaces/{id}/members") => Op::Assign,
        ("get", "/api/v1/workspaces/{id}/projects") => Op::Projects,
        ("put", "/api/v1/workspaces/{id}/default-project") => Op::SetDefaultProject,
        ("put", "/api/v1/workspaces/{id}/default") => Op::SetDefaultWorkspace,
        ("post", "/api/v1/workspaces/{id}/projects") => Op::CreateProject,
        ("post", "/api/v1/projects/{id}/transfer") => Op::TransferProject,
        ("patch", "/api/v1/projects/{id}") => Op::RenameProject,
        ("delete", "/api/v1/projects/{id}") => Op::RemoveProject,
        ("get", "/api/v1/projects/{id}/purge") => Op::ProjectPurgePreview,
        ("post", "/api/v1/projects/{id}/purge") => Op::PurgeProject,
        ("post", "/api/v1/workspaces/{id}/purge") => Op::PurgeWorkspace,
        ("post", "/api/v1/projects/{id}/recover") => Op::RecoverProject,
        ("get", "/api/v1/projects/{id}/folders") => Op::Folders,
        ("post", "/api/v1/projects/{id}/folders") => Op::CreateFolder,
        ("post", "/api/v1/folders/{id}/move") => Op::MoveFolder,
        ("post", "/api/v1/documents/{id}/move") => Op::MoveDocument,
        ("patch", "/api/v1/folders/{id}") => Op::EditFolder,
        ("delete", "/api/v1/folders/{id}") => Op::RemoveFolder,
        ("get", "/api/v1/locations/{kind}/{id}") => Op::Locate,
        ("get", "/api/v1/projects/{id}/documents") => Op::Documents,
        ("post", "/api/v1/projects/{id}/documents") => Op::CreateDocument,
        ("get", "/api/v1/projects/{id}/tags") => Op::Tags,
        ("get", "/api/v1/documents/{id}") => Op::ReadDocument,
        ("get", "/api/v1/documents/{id}/images") => Op::DocumentImages,
        ("get", "/api/v1/documents/{id}/images/content") => Op::ReadDocumentImage,
        ("patch", "/api/v1/documents/{id}") => Op::UpdateDocument,
        ("delete", "/api/v1/documents/{id}") => Op::TrashDocument,
        ("post", "/api/v1/documents/{id}/recover") => Op::RecoverDocument,
        ("get", "/api/v1/documents/{id}/purge") => Op::PurgePreview,
        ("post", "/api/v1/documents/{id}/purge") => Op::Purge,
        ("get", "/api/v1/drafts") => Op::MyDrafts,
        ("delete", "/api/v1/documents/{id}/draft") => Op::DropDraft,
        ("put", "/api/v1/documents/{id}/draft") => Op::Draft,
        ("get", "/api/v1/documents/{id}/activity") => Op::Activity,
        ("get", "/api/v1/documents/{id}/revisions") => Op::History,
        ("get", "/api/v1/documents/{id}/revisions/{revision_id}") => Op::Snapshot,
        ("post", "/api/v1/documents/{id}/restore") => Op::RestoreRevision,
        ("get", "/api/v1/annotations") => Op::Annotations,
        ("get", "/api/v1/documents/{id}/annotations") => Op::DocumentAnnotations,
        ("post", "/api/v1/documents/{id}/annotations") => Op::CreateAnnotation,
        ("get", "/api/v1/annotations/{id}") => Op::Annotation,
        ("patch", "/api/v1/annotations/{id}") => Op::EditAnnotation,
        ("delete", "/api/v1/annotations/{id}") => Op::DeleteAnnotation,
        ("get", "/api/v1/projects/{id}/memos") => Op::Notes,
        ("post", "/api/v1/projects/{id}/memos") => Op::NewNote,
        ("delete", "/api/v1/memos/{id}") => Op::DeleteNote,
        ("patch", "/api/v1/memos/{id}") => Op::EditNote,
        ("post", "/api/v1/memos/{id}/convert") => Op::Convert,
        ("get", "/api/v1/documents/{id}/backlinks") => Op::Backlinks,
        ("get", "/api/v1/search") => Op::Search,
        ("put", "/api/v1/workspaces/{id}/sharing") => Op::ToggleSharing,
        ("post", "/api/v1/documents/{id}/shares") => Op::CreateShare,
        ("get", "/api/v1/workspaces/{id}/shares") => Op::ListShares,
        ("delete", "/api/v1/shares/{id}") => Op::RevokeShare,
        ("post", "/api/v1/public/read") => Op::ReadShare,
        ("get", "/api/v1/public/files/{id}") => Op::SharedFile,
        ("post", "/api/v1/shares/{id}/link") => Op::ShareLink,
        ("post", "/api/v1/shares/{id}/rotate") => Op::RotateShare,
        ("get", "/api/v1/projects/{id}/attachments") => Op::Files,
        ("post", "/api/v1/projects/{id}/attachments") => Op::Upload,
        ("get", "/api/v1/attachments/{id}/content") => Op::Download,
        ("delete", "/api/v1/projects/{id}/draft-attachments/{draft_id}") => Op::DiscardDraft,
        ("delete", "/api/v1/attachments/{id}") => Op::DeleteAttachment,
        ("get", "/api/v1/projects/{id}/export") => Op::ExportProject,
        ("post", "/api/v1/documents/{id}/export") => Op::ExportDocument,
        _ => unreachable!("missing OpenAPI operation"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 补充实际静态文件路由暂时不会返回的 304，以及无标准短语的响应。
    #[test]
    fn access_status_and_untrusted_method() {
        use axum::http::Method;
        assert_eq!(
            access_message(&Method::GET, "static", StatusCode::NOT_MODIFIED),
            "GET static returned 304 Not Modified"
        );
        assert_eq!(
            access_message(
                &Method::from_bytes(b"secret-method").unwrap(),
                "static",
                StatusCode::from_u16(599).unwrap()
            ),
            "OTHER static returned 599"
        );
    }

    #[test]
    fn each_operation_has_a_distinct_handler() {
        let mut handlers = HashSet::new();
        for (path, methods) in CONTRACT["paths"].as_object().unwrap() {
            for method in methods.as_object().unwrap().keys() {
                assert!(handlers.insert(operation(method, path)), "{method} {path}");
            }
        }
    }

    #[test]
    fn accepted_fields_are_operation_specific() {
        let mut body = json!({"title":"  修订  ", "tags":[" 功能 "], "created_by":"other",
            "links":[{"name":" 设计 ", "document_id":"abc","id":"unexpected"}]});
        normalize("Save", &mut body).unwrap();
        validate("Save", &body).unwrap();
        assert_eq!(
            body,
            json!({"title":"修订", "tags":["功能"],
            "links":[{"name":"设计", "type":"related", "document_id":"abc"}]})
        );
        assert!(validate("Save", &json!({"title": ""})).is_err());
        assert!(
            validate(
                "Credentials",
                &json!({"username": "user","password": "1234"})
            )
            .is_err()
        );
    }

    /// 先按 v0.1.0 建库并写入令牌，再通过正常启动流程验证升级不会扩权。
    #[tokio::test]
    async fn migration_preserves_grants_and_retires_old_links() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let cfg = Config {
            data: temp.path().into(),
            ..Config::default()
        };
        let baseline = temp.path().join("baseline");
        std::fs::create_dir(&baseline)?;
        std::fs::write(
            baseline.join("0001_initial.sql"),
            include_bytes!("../migrations/0001_initial.sql"),
        )?;
        let pool = SqlitePoolOptions::new()
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(cfg.data.join("knowtrace.db"))
                    .create_if_missing(true),
            )
            .await?;
        sqlx::migrate::Migrator::new(baseline.as_path())
            .await?
            .run(&pool)
            .await?;
        sqlx::raw_sql(r#"INSERT INTO users VALUES('alice','hash',0,1,'u','2026',NULL);
            INSERT INTO access_tokens(id,user_id,name,token_hash,workspace_ids,project_ids,scopes,created_at)
            VALUES('t','u','工具','digest','[]','["a"]','["read"]','2026');
            INSERT INTO workspaces VALUES('空间','w','2026',1);
            INSERT INTO projects VALUES('w','项目',NULL,'p','2026');
            INSERT INTO documents VALUES(NULL,'r','active','[]','[]','2026',NULL,'p','d','2026');
            INSERT INTO document_revisions VALUES('d',1,'文章','','','','',NULL,NULL,'u','r','2026');
            INSERT INTO document_shares VALUES
              ('r','a',NULL,0,'2999-01-01',NULL,3,'u','active','2026'),
              ('r','b',NULL,0,'2000-01-01',NULL,2,'u','expired','1999'),
              ('r','c',NULL,0,'2999-01-01','2026-01-01',1,'u','revoked','2025');"#).execute(&pool).await?;
        pool.close().await;
        let pool = connect(&cfg).await?;
        let row: (String, String, String, i64) = sqlx::query_as(
            "SELECT token_hash,project_ids,access_workspace_ids,version FROM access_tokens",
        )
        .fetch_one(&pool)
        .await?;
        let links: Vec<(String, Option<String>, i64)> = sqlx::query_as(
            "SELECT id,revoked_at,views FROM document_shares WHERE token_seed IS NULL ORDER BY id",
        )
        .fetch_all(&pool)
        .await?;
        assert_eq!(links.len(), 3);
        assert!(links[0].1.is_some());
        assert_eq!(links[0].2, 3);
        assert!(links[1].1.is_none());
        assert_eq!(links[2].1.as_deref(), Some("2026-01-01"));
        // 从已发布的初始结构升级时，令牌授权和文章操作记录应同时就绪。
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM document_activity")
                .fetch_one(&pool)
                .await?,
            0
        );
        assert_eq!(row, ("digest".into(), r#"["a"]"#.into(), "[]".into(), 1));
        Ok(())
    }

    #[tokio::test]
    async fn migrations_preserve_existing_documents_and_search() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let cfg = Config {
            data: temp.path().into(),
            ..Config::default()
        };
        let pool = connect(&cfg).await?;
        sqlx::query("INSERT INTO workspaces(id,name,created_at) VALUES('w','workspace','2026')")
            .execute(&pool)
            .await?;
        sqlx::query("INSERT INTO search_index VALUES('document','d','历史文章')")
            .execute(&pool)
            .await?;
        pool.close().await;
        let pool = connect(&cfg).await?;
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM workspaces")
                .fetch_one(&pool)
                .await?,
            1
        );
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT resource FROM search_index WHERE search_index MATCH '历史文章'"
            )
            .fetch_one(&pool)
            .await?,
            "d"
        );
        pool.close().await;
        Ok(())
    }
}

#[cfg(test)]
mod repository_tests {
    use super::repository_url;

    #[test]
    fn only_expose_public_repository_urls() {
        for raw in [
            "",
            "  ",
            "file:///project",
            "https://example.org/a/b?key=value",
            "https://user:pass@example.org/a/b",
            "https://example.org/a/b#ref",
        ] {
            assert_eq!(repository_url(raw), None);
        }
        assert_eq!(
            repository_url(" https://example.org/a/b.git/ ").as_deref(),
            Some("https://example.org/a/b")
        );
    }
}
