//! 仅替换指定 WebDAV 连接的身份信任依据，握手签名仍由 rustls 验证。
use super::*;
use rustls::{
    CertificateError, ClientConfig, DigitallySignedStruct, Error, SignatureScheme,
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    pki_types::{CertificateDer, ServerName, UnixTime},
};
use std::sync::OnceLock;

/// 单个客户端的证书策略，不修改系统根证书或其他实例的信任。
#[derive(Debug)]
pub(super) struct Policy {
    origin: String,
    pin: String,
    system: rustls_platform_verifier::Verifier,
    rejected: OnceLock<V>,
}

impl Policy {
    /// 只允许当前 HTTPS 来源的指纹，端口由 URL 标准化。
    pub fn build(root: &url::Url, cfg: &V) -> Result<(ClientConfig, Arc<Self>)> {
        let origin = root.origin().ascii_serialization();
        let pin = cfg.s("certificate_pin").to_owned();
        check(
            pin.is_empty()
                || pin.strip_prefix(&format!("{origin}#")).is_some_and(|hash| {
                    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())
                }),
            422,
            "证书信任与当前主机或端口不匹配",
        )?;
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let policy = Arc::new(Self {
            origin,
            pin,
            system: rustls_platform_verifier::Verifier::new(provider.clone())?,
            rejected: OnceLock::new(),
        });
        let config = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .dangerous()
            .with_custom_certificate_verifier(policy.clone())
            .with_no_client_auth();
        Ok((config, policy))
    }
    /// 仅向管理员返回公开证书元数据，不包含原始网络错误。
    pub fn rejection(&self) -> Option<anyhow::Error> {
        self.rejected.get().map(|v| Failure(422, v.clone()).into())
    }
}
impl ServerCertVerifier for Policy {
    /// 未固定时执行系统校验。固定后即使新证书由公共 CA 签发也必须重新确认。
    fn verify_server_cert(
        &self,
        leaf: &CertificateDer<'_>,
        chain: &[CertificateDer<'_>],
        name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> std::result::Result<ServerCertVerified, Error> {
        let reject = Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure);
        if self.pin.is_empty() {
            match self.system.verify_server_cert(leaf, chain, name, ocsp, now) {
                Err(Error::InvalidCertificate(
                    CertificateError::UnknownIssuer
                    | CertificateError::NotValidForName
                    | CertificateError::NotValidForNameContext { .. },
                )) => {}
                // 部分 NAS 直接使用标有 CA 的自签名证书，只允许固定该叶证书，不将它加入根证书库。
                Err(Error::InvalidCertificate(CertificateError::Other(err)))
                    if matches!(
                        err.0.downcast_ref::<webpki::Error>(),
                        Some(webpki::Error::CaUsedAsEndEntity)
                    ) && x509_parser::parse_x509_certificate(leaf.as_ref())
                        .is_ok_and(|(_, cert)| cert.subject() == cert.issuer()) => {}
                other => return other,
            }
        }
        let (_, cert) = x509_parser::parse_x509_certificate(leaf.as_ref())
            .map_err(|_| Error::InvalidCertificate(CertificateError::BadEncoding))?;
        let from = cert.validity().not_before.timestamp();
        let until = cert.validity().not_after.timestamp();
        let time = now.as_secs() as i64;
        if time < from || time > until {
            let _=self.rejected.set(json!({"code":"CERTIFICATE_EXPIRED","message":"WebDAV 证书已过期或尚未生效，请检查时间或更新证书"}));
            return Err(reject);
        }
        let fingerprint = digest(leaf.as_ref());
        let pin = format!("{}#{fingerprint}", self.origin);
        if pin == self.pin {
            return Ok(ServerCertVerified::assertion());
        }
        let message = if self.pin.is_empty() {
            "WebDAV 证书未受信任，请核对指纹"
        } else {
            "WebDAV 证书已更换，请重新核对指纹"
        };
        let _ = self.rejected.set(json!({
            "code":"CERTIFICATE_CONFIRMATION","message":message,
            "certificate":{"origin":self.origin,"subject":cert.subject().to_string(),
            "issuer":cert.issuer().to_string(),"from":from,"until":until,
            "fingerprint":fingerprint,"pin":pin}
        }));
        Err(reject)
    }
    /// 保留系统验证器的 TLS 1.2 签名检查。
    fn verify_tls12_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        self.system.verify_tls12_signature(msg, cert, sig)
    }
    /// 保留系统验证器的 TLS 1.3 签名检查。
    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        self.system.verify_tls13_signature(msg, cert, sig)
    }
    /// 只协商系统验证器支持的算法。
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.system.supported_verify_schemes()
    }
}
