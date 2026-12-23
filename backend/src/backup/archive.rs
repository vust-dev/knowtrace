//! 压缩工作只遍历本次生成的快照，不扫描运行目录。
use super::*;
use std::io::{Read, Write};
use zip::{ZipWriter, write::SimpleFileOptions};

const GUIDE: &str = "KnowTrace 离线恢复说明

1. 检查备份文件
   请使用来源可信且完整的 ZIP 备份包。根据 manifest.json 中的记录，
   确认备份时使用的 KnowTrace 版本，并校验各文件的大小和 SHA-256 值。

2. 解压备份文件
   停止原有服务，保留原数据目录以便回退。
   将备份包解压到一个新的空目录，限制目录访问权限，
   并确保运行 KnowTrace 的用户对 data/ 目录具有读写权限。

3. 启动恢复实例
   在隔离环境中，使用与备份时相同版本的 KnowTrace 启动服务。
   根据部署方式配置数据目录：
   - 直接部署：将环境变量 KNOWTRACE_DATA 设置为解压后 data/ 目录的绝对路径。
   - Docker 部署：将解压后的 data/ 目录以读写方式挂载到容器内的 /data，
     并确认容器内存在 /data/knowtrace.db 文件。

   如使用非 root 用户启动容器，或 NAS 限制文件属主变更，
   请手动为容器运行用户（10001:10001）授予读写权限。
   域名、反向代理、证书和环境变量等配置需另行恢复。

4. 验证恢复结果
   重新登录 KnowTrace，检查文章、历史版本、附件、访问令牌、
   用户权限和分享链接是否正常。
   对于备份完成后已撤销的授权和分享链接，请再次撤销。

5. 恢复正式服务
   确认数据完整、服务运行正常后，将访问流量切换至恢复后的实例。
   重新配置 WebDAV，手动执行一次备份，确认成功后再启用定时备份。

注意事项
请勿使用网页端的数据迁移功能或命令行 restore 命令恢复此备份包。
命令行 restore 会清除访问令牌。
";

/// 所有条目共用同一加密策略，避免清单或恢复说明意外以明文写入。
fn options(password: Option<&str>) -> zip::write::FileOptions<'_, ()> {
    let base = SimpleFileOptions::default().unix_permissions(0o600);
    match password {
        Some(value) => base.with_aes_encryption(zip::AesMode::Aes256, value),
        None => base,
    }
}

/// 压缩时同步计算摘要，内存用量与单个附件大小无关。
fn append(
    zip: &mut ZipWriter<fs::File>,
    base: &Path,
    dir: &Path,
    list: &mut Vec<V>,
    password: Option<&str>,
) -> Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            append(zip, base, &path, list, password)?;
            continue;
        }
        anyhow::ensure!(entry.file_type()?.is_file(), "快照包含特殊文件");
        let name = path
            .strip_prefix(base)?
            .to_str()
            .context("路径无效")?
            .replace('\\', "/");
        let mut file = fs::File::open(path)?;
        let size = file.metadata()?.len();
        zip.start_file(
            &name,
            options(password)
                .compression_method(zip::CompressionMethod::Deflated)
                .large_file(size >= 4_000_000_000),
        )?;
        let mut sha = Sha256::new();
        let mut buf = vec![0; 128 * 1024];
        loop {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            sha.update(&buf[..n]);
            zip.write_all(&buf[..n])?;
        }
        list.push(json!({"path":name,"size":size,"sha256":format!("{:x}",sha.finalize())}));
    }
    Ok(())
}

/// 只读打开快照读取迁移版本，打包前关闭连接，避免捎带 WAL 文件。
pub async fn create(app: &App, base: &Path, password: Option<&str>) -> Result<PathBuf> {
    let bytes: i64 = sqlx::query_scalar(
        "SELECT coalesce(sum(size),0) + (SELECT page_count FROM pragma_page_count)
         * (SELECT page_size FROM pragma_page_size) + (SELECT coalesce(sum(size),0) FROM room_images) FROM attachments",
    )
    .fetch_one(&app.pool)
    .await?;
    check(
        fs2::available_space(base)? > 2 * bytes as u64 + 64 * 1024 * 1024,
        422,
        "本机临时空间不足",
    )?;
    let data = base.join("data");
    let at = now();
    transfer::webdav_snapshot(&app.cfg, &data).await?;
    let pool = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(data.join("knowtrace.db"))
            .immutable(true)
            .read_only(true),
    )
    .await?;
    let versions: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM _sqlx_migrations WHERE success ORDER BY version")
            .fetch_all(&pool)
            .await?;
    pool.close().await;
    let base = base.to_owned();
    let password = password.map(str::to_owned);
    tokio::task::spawn_blocking(move || {
        let password = password.as_deref();
        let path = base.join("backup.zip");
        let mut zip = ZipWriter::new(fs::File::create_new(&path)?);
        let mut list = vec![];
        append(&mut zip, &base, &data, &mut list, password)?;
        let total: u64 = list.iter().filter_map(|v| v["size"].as_u64()).sum();
        zip.start_file("manifest.json", options(password))?;
        let manifest = json!({
            "format_version":1,"version":env!("CARGO_PKG_VERSION"),
            "commit":cli::COMMIT,"created_at":at,"migrations":versions,
            "count":list.len(),"size":total,"files":list
        });
        serde_json::to_writer_pretty(&mut zip, &manifest)?;
        zip.start_file("RESTORE.txt", options(password))?;
        zip.write_all(GUIDE.as_bytes())?;
        zip.finish()?.sync_all()?;
        Ok(path)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 用真实 SQLite 快照验证白名单、文件摘要与解压后的数据目录。
    #[tokio::test]
    async fn standalone_archive_excludes_local_settings() -> Result<()> {
        let root = tempfile::tempdir()?;
        let cfg = Arc::new(Config {
            data: root.path().into(),
            ..Config::default()
        });
        let app = App {
            pool: connect(&cfg).await?,
            cfg,
            statistics: Default::default(),
            backup: Default::default(),
        };
        let m = manager(&app).await?;
        fs::write(m.dir.join("config.json"), "本地凭证")?;
        fs::write(root.path().join("share.key"), [7; 32])?;
        let work = tempfile::tempdir_in(m.dir.join("work"))?;
        let file = create(&app, work.path(), None).await?;
        let mut zip = zip::ZipArchive::new(fs::File::open(file)?)?;
        assert_eq!(zip.len(), 4);
        let manifest: V = serde_json::from_reader(zip.by_name("manifest.json")?)?;
        assert_eq!(manifest["count"], 2);
        assert!(!manifest.list("migrations").is_empty());
        // 包括清单和恢复说明在内，每个条目都必须凭密码读取。
        let encrypted_work = tempfile::tempdir_in(m.dir.join("work"))?;
        let encrypted = create(&app, encrypted_work.path(), Some("123456")).await?;
        let mut protected = zip::ZipArchive::new(fs::File::open(encrypted)?)?;
        assert_eq!(protected.len(), zip.len());
        for index in 0..protected.len() {
            assert!(protected.by_index(index).is_err());
            let mut entry = protected.by_index_decrypt(index, b"123456")?;
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes)?;
            assert!(!bytes.is_empty());
        }
        let restored = tempfile::tempdir()?;
        zip.extract(restored.path())?;
        for item in manifest.list("files") {
            let data = fs::read(restored.path().join(item.s("path")))?;
            assert_eq!(data.len(), item["size"].as_u64().unwrap() as usize);
            assert_eq!(digest(data), item["sha256"]);
        }
        assert!(restored.path().join("RESTORE.txt").is_file());
        let data = restored.path().join("data");
        assert!(!data.join("backup").exists());
        assert_eq!(fs::read(data.join("share.key"))?, [7; 32]);
        let pool = connect(&Config {
            data,
            ..Config::default()
        })
        .await?;
        assert_eq!(
            sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
                .fetch_one(&pool)
                .await?,
            "ok"
        );
        Ok(())
    }
}
