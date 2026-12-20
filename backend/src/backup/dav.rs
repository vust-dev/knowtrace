//! WebDAV 只在已验证的目标内创建、发布和清理文件。
use super::*;
use reqwest::{Client, Method, RequestBuilder, Response, Url};
use std::net::IpAddr;

/// 每次任务重新解析并固定地址，防止校验后再次解析到其他主机。
pub(super) struct Dav<'a> {
    client: Client,
    settings: &'a V,
    root: Url,
}

/// 两种协议共用地址限制，拒绝环回、链路本地与特殊地址。
fn permitted(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v) => {
            v.is_private()
                || (!v.is_loopback()
                    && !v.is_link_local()
                    && !v.is_documentation()
                    && v.octets()[0] > 0
                    && v.octets()[0] < 224
                    && !(v.octets()[0] == 100 && (64..128).contains(&v.octets()[1]))
                    && !v.is_multicast()
                    && v.octets() != [168, 63, 129, 16])
        }
        IpAddr::V6(v) => v.is_unique_local() || (v.segments()[0] >> 13 == 1),
    }
}

/// 统一目录尾斜杠，避免相对路径替换用户填写的最后一级目录。
pub(super) fn normalize(cfg: &V) -> Result<Url> {
    let mut u = Url::parse(cfg.s("url")).map_err(|_| error(422, "请输入有效的 WebDAV 目录地址"))?;
    check(
        matches!(u.scheme(), "http" | "https")
            && u.host().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && u.query().is_none()
            && u.fragment().is_none()
            && !cfg.s("username").contains(':'),
        422,
        "请使用不含凭证、查询参数和片段的 HTTP(S) 目录地址，用户名不能包含冒号",
    )?;
    check(
        u.scheme() == "https" || cfg["allow_http"] == true,
        422,
        "请确认 HTTP 明文传输风险",
    )?;
    if !u.path().ends_with('/') {
        u.path_segments_mut().unwrap().push("");
    }
    Ok(u)
}

/// 供决定重试或放弃的调用层使用，原有 Failure 继续提供用户可见的诊断。
#[derive(Debug)]
pub(super) struct Incident {
    stage: &'static str,
    pub remote: Option<u16>,
    cause: &'static str,
}

impl std::fmt::Display for Incident {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "WebDAV {} failed: {}", self.stage, self.cause)
    }
}

/// 只保留固定阶段和分类，不带入远端地址、凭据或响应正文。
fn failure(
    step: &str,
    remote: Option<u16>,
    reason: &str,
    cause: &'static str,
    retry: bool,
) -> anyhow::Error {
    let stage = match step.split_whitespace().next_back() {
        Some("PUT") => "upload",
        Some("MOVE") => "rename",
        Some("DELETE") => "deletion",
        Some("HEAD") => "verification",
        Some("MKCOL") => "directory creation",
        Some("PROPFIND") => "directory check",
        Some("解析主机名") => "DNS lookup",
        _ => "operation",
    };
    let status = remote
        .map(|code| format!("（远端 HTTP {code}）"))
        .unwrap_or_default();
    error(
        if retry { 503 } else { 422 },
        &format!("WebDAV {step} 失败{status}，{reason}"),
    )
    .context(Incident {
        stage,
        remote,
        cause,
    })
}

/// 保留原始 HTTP 状态，同时独立判断后台任务是否应退避重试。
fn rejected(step: &str, code: u16) -> anyhow::Error {
    let reason = match code {
        401 | 403 => "请检查账号、密码和目录权限",
        404 => "请检查目录或文件是否存在",
        405 | 501 => "请检查服务器和反向代理是否支持该方法",
        507 => "远端存储空间不足",
        300..=399 => "不允许重定向，请填写最终目录地址",
        _ => "请检查 WebDAV 服务和反向代理日志",
    };
    failure(
        step,
        Some(code),
        reason,
        "Unexpected HTTP status",
        matches!(code, 408 | 429 | 500 | 502..=504),
    )
}

/// 未收到 HTTP 响应时区分证书、超时、连接与传输错误。
async fn send(step: &str, req: RequestBuilder, expected: &[u16]) -> Result<Response> {
    let res = req.send().await.map_err(|e| {
        let mut cause: Option<&dyn std::error::Error> = Some(&e);
        while let Some(c) = cause {
            if c.to_string().to_ascii_lowercase().contains("certificate") {
                return failure(
                    step,
                    None,
                    "TLS 证书验证失败，请检查证书链和域名",
                    "Certificate validation failed",
                    false,
                );
            }
            cause = c.source();
        }
        let (reason, cause) = if e.is_timeout() {
            ("请求超时", "Request timed out")
        } else if e.is_connect() {
            ("无法建立连接", "Connection failed")
        } else {
            ("传输中断或响应格式无效", "Invalid or interrupted response")
        };
        failure(step, None, reason, cause, true)
    })?;
    let code = res.status().as_u16();
    if !expected.contains(&code) {
        return Err(rejected(step, code));
    }
    Ok(res)
}
impl<'a> Dav<'a> {
    /// 禁用重定向和代理，确保授权头只发送给检查过的目标。
    pub async fn connect(settings: &'a V) -> Result<Self> {
        let root = normalize(settings)?;
        let host = root.host_str().unwrap().trim_matches(['[', ']']);
        let addresses: Vec<_> = tokio::time::timeout(
            Duration::from_secs(10),
            tokio::net::lookup_host((host, root.port_or_known_default().unwrap())),
        )
        .await
        .map_err(|_| {
            failure(
                "解析主机名",
                None,
                "DNS 查询超时",
                "Request timed out",
                true,
            )
        })?
        .map_err(|_| {
            failure(
                "解析主机名",
                None,
                "请检查域名和 DNS 设置",
                "DNS lookup failed",
                true,
            )
        })?
        .collect();
        check(
            !addresses.is_empty() && addresses.iter().all(|a| permitted(a.ip())),
            422,
            "目标地址受限，请检查是否解析到环回、链路本地或其他保留地址",
        )?;
        let builder = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addresses)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45));
        if root.scheme() == "https" {
            let (config, policy) = tls::Policy::build(&root, settings)?;
            let client = builder.tls_backend_preconfigured(config).build()?;
            return Self::prepare(client, settings, root)
                .await
                .map_err(|err| policy.rejection().unwrap_or(err));
        }
        check(
            settings.s("certificate_pin").is_empty(),
            422,
            "HTTP 地址不支持证书信任",
        )?;
        Self::prepare(builder.build()?, settings, root).await
    }

    /// 基础目录由管理员提供，仅创建固定的下一级目录。
    async fn prepare(client: Client, settings: &'a V, root: Url) -> Result<Self> {
        let dav = Self {
            client,
            settings,
            root,
        };
        let find = |path| dav.request("PROPFIND", path).header("Depth", "0");
        send("检查根目录 PROPFIND", find(""), &[207, 200]).await?;
        if send(
            "检查备份目录 PROPFIND",
            find("KnowTrace/"),
            &[207, 200, 404],
        )
        .await?
        .status()
            == 404
        {
            send(
                "创建备份目录 MKCOL",
                dav.request("MKCOL", "KnowTrace/"),
                &[201, 405],
            )
            .await?;
            send("检查备份目录 PROPFIND", find("KnowTrace/"), &[207, 200]).await?;
        }
        Ok(dav)
    }
    /// 路径由服务端生成，不接受任意远程文件名。
    fn request(&self, verb: &str, path: &str) -> RequestBuilder {
        self.client
            .request(
                Method::from_bytes(verb.as_bytes()).unwrap(),
                self.root.join(path).unwrap(),
            )
            .basic_auth(
                self.settings.s("username"),
                Some(self.settings.s("password")),
            )
    }
    /// 通过长度验证上传完整性，保存强实体标签用于条件删除。
    async fn verify(&self, path: &str, size: u64) -> Result<Option<String>> {
        let r = send(
            if path.ends_with(".part") {
                "校验临时文件 HEAD"
            } else {
                "校验目标文件 HEAD"
            },
            self.request("HEAD", path),
            &[200],
        )
        .await?;
        check(
            r.headers()
                .get("content-length")
                .and_then(|h| h.to_str().ok()?.parse::<u64>().ok())
                == Some(size),
            422,
            "远程文件大小校验失败",
        )?;
        Ok(r.headers()
            .get("etag")
            .and_then(|h| h.to_str().ok())
            .filter(|s| s.starts_with('"') && s.ends_with('"'))
            .map(str::to_owned))
    }
    /// 同一发布流程同时用于测试探针与正式备份。临时文件未创建成功时绝不删除。
    pub async fn publish(
        &self,
        body: impl Into<reqwest::Body>,
        size: u64,
        prefix: &str,
        ext: &str,
    ) -> Result<(String, Option<String>)> {
        let tmp = format!("KnowTrace/{}.part", uid());
        send(
            "上传临时文件 PUT",
            self.request("PUT", &tmp)
                .header("If-None-Match", "*")
                .header("Content-Length", size)
                .body(body)
                .timeout(Duration::from_secs(7200)),
            &[201, 204],
        )
        .await?;
        let mut temporary_tag = None;
        let mut moved = false;
        let result = async {
            temporary_tag = self.verify(&tmp, size).await?;
            for _ in 0..3 {
                let name = format!("{prefix}-{}.{ext}", &uid()[..8]);
                let path = format!("KnowTrace/{name}");
                // 代理可能改写主机或协议。先发绝对路径，兼容只接收完整 URL 的服务器。
                let destination = self.root.join(&path)?;
                let rename = |value: &str| {
                    self.request("MOVE", &tmp)
                        .header("Destination", value)
                        .header("Overwrite", "F")
                };
                let step = "重命名文件 MOVE";
                let first = send(
                    step,
                    rename(destination.path()),
                    &[201, 412, 400, 409, 422, 502],
                )
                .await?;
                let res = if matches!(first.status().as_u16(), 400 | 409 | 422 | 502) {
                    tracing::debug!(
                        remoteStatus = first.status().as_u16(),
                        "Retrying WebDAV MOVE with absolute destination"
                    );
                    send(step, rename(destination.as_str()), &[201, 412]).await?
                } else {
                    first
                };
                if res.status() == 201 {
                    moved = true;
                    return Ok((name, self.verify(&path, size).await?));
                }
            }
            Err(failure(
                "重命名文件 MOVE",
                Some(412),
                "多次尝试后仍存在文件名冲突",
                "File name conflict",
                false,
            ))
        }
        .await;
        if result.is_err() && !moved {
            let mut cleanup = self.request("DELETE", &tmp);
            if let Some(tag) = temporary_tag {
                cleanup = cleanup.header("If-Match", tag);
            }
            let _ = send("清理临时文件 DELETE", cleanup, &[204, 200, 404]).await;
        }
        result
    }
    /// 仅删除本次探针或与成功记录的实体标签一致的文件。
    pub async fn delete(&self, name: &str, tag: Option<&str>) -> Result<()> {
        check(
            !name.contains(['/', '\\', '%', '?', '#']) && name.starts_with("KnowTrace-"),
            422,
            "文件名无效",
        )?;
        let mut req = self.request("DELETE", &format!("KnowTrace/{name}"));
        if let Some(etag) = tag {
            req = req.header("If-Match", etag);
        }
        send(
            if name.ends_with(".tmp") {
                "删除测试文件 DELETE"
            } else {
                "删除旧备份 DELETE"
            },
            req,
            &[200, 204, 404],
        )
        .await?;
        Ok(())
    }
    /// 在保存前验证完整的写入、移动与删除能力。
    pub async fn probe(&self) -> Result<()> {
        let (name, tag) = self.publish("probe", 5, "KnowTrace-test", "tmp").await?;
        self.delete(&name, tag.as_deref()).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn http_requires_consent_and_errors_keep_context() {
        let mut cfg = json!({"url":"http://dav.example.com/test/"});
        assert!(normalize(&cfg).is_err());
        cfg["allow_http"] = json!(true);
        assert!(normalize(&cfg).is_ok());
        let err = rejected("重命名文件 MOVE", 502);
        let f = err.downcast_ref::<Failure>().unwrap();
        assert_eq!(f.0, 503);
        assert!(f.1.s("message").contains("MOVE"));
        assert!(f.1.s("message").contains("502"));
        assert_eq!(
            rejected("上传临时文件 PUT", 507)
                .downcast_ref::<Failure>()
                .unwrap()
                .0,
            422
        );
    }
    #[test]
    fn address_scope() {
        for ip in [
            "127.0.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "169.254.169.254",
            "fe80::1",
            "0.0.0.0",
            "224.0.0.1",
            "168.63.129.16",
        ] {
            assert!(!permitted(ip.parse().unwrap()));
        }
        assert!(permitted("10.0.0.9".parse().unwrap()));
        assert!(permitted("2606:4700:4700::1111".parse().unwrap()));
        assert!(permitted("8.8.8.8".parse().unwrap()));
    }
}

#[cfg(test)]
mod protocol {
    use super::*;
    use axum::{
        Router,
        extract::{Request, State},
    };
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// 按协议顺序模拟空目录、同名冲突、成功发布和条件删除。
    async fn fixture(State(step): State<Arc<AtomicUsize>>, req: Request) -> ResponseFixture {
        let i = step.fetch_add(1, Ordering::SeqCst);
        let (method, status) = [
            ("PROPFIND", 207),
            ("PROPFIND", 404),
            ("MKCOL", 201),
            ("PROPFIND", 207),
            ("PUT", 201),
            ("HEAD", 200),
            ("MOVE", 412),
            ("MOVE", 502),
            ("MOVE", 201),
            ("HEAD", 200),
            ("DELETE", 204),
        ][i];
        assert_eq!(req.method().as_str(), method);
        assert!(req.headers().contains_key("authorization"));
        assert!(
            req.uri()
                .path()
                .starts_with(if i == 0 { "/test/" } else { "/test/KnowTrace/" })
        );
        match method {
            "PROPFIND" => assert_eq!(req.headers()["depth"], "0"),
            "PUT" => {
                assert_eq!(req.headers()["if-none-match"], "*");
                assert!(req.uri().path().ends_with(".part"));
                assert_eq!(
                    axum::body::to_bytes(req.into_body(), 5).await.unwrap(),
                    "probe"
                );
            }
            "MOVE" => {
                assert_eq!(
                    req.headers()["destination"]
                        .to_str()
                        .unwrap()
                        .starts_with("http://"),
                    i == 8
                );
                assert_eq!(req.headers()["overwrite"], "F");
                assert!(
                    req.headers()["destination"]
                        .to_str()
                        .unwrap()
                        .contains("/test/KnowTrace/KnowTrace-test-")
                );
            }
            "DELETE" => assert_eq!(req.headers()["if-match"], "\"test\""),
            _ => {}
        }
        let mut response = StatusCode::from_u16(status).unwrap().into_response();
        if method == "HEAD" {
            response
                .headers_mut()
                .insert("content-length", "5".parse().unwrap());
            response
                .headers_mut()
                .insert("etag", "\"test\"".parse().unwrap());
        }
        response
    }
    type ResponseFixture = axum::response::Response;

    #[tokio::test]
    async fn probe_handles_collision_without_overwriting() -> Result<()> {
        let step = Arc::new(AtomicUsize::new(0));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let cfg = json!({"url":format!("http://{}/test",listener.local_addr()?),"username":"user","password":"example","allow_http":true});
        let router = Router::new().fallback(fixture).with_state(step.clone());
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let dav = Dav::prepare(
            Client::builder().no_proxy().build()?,
            &cfg,
            normalize(&cfg)?,
        )
        .await?;
        dav.probe().await?;
        assert_eq!(step.load(Ordering::SeqCst), 11);
        task.abort();
        Ok(())
    }
}
