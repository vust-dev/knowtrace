pub mod blobs;
pub mod document;
pub mod preview;
use super::*;
use axum::extract::{FromRequest, Multipart, Request};
use std::io::Write;
use tempfile::NamedTempFile;
use tokio::io::AsyncWriteExt;
use zip::{ZipWriter, write::SimpleFileOptions};

pub const DEFAULT_EXTENSIONS: &[&str] = &[
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".docx", ".xlsx", ".pptx", ".txt", ".md",
    ".csv", ".json", ".log", ".zip", ".html", ".htm", ".yaml", ".yml", ".xml", ".toml", ".sql",
    ".py", ".rs", ".js", ".ts", ".css", ".java", ".go", ".c", ".cpp", ".h", ".rar", ".7z", ".tar",
    ".gz", ".mp4", ".mp3",
];
pub struct Upload {
    pub file: NamedTempFile,
    pub name: String,
    pub size: i64,
    pub sha: String,
    pub head: Vec<u8>,
}

pub async fn max_bytes(app: &App, restore: bool) -> Result<i64> {
    let limit = if restore {
        app.cfg.max_transfer_size_mb
    } else {
        sqlx::query_scalar::<_, i64>(
            "SELECT max_upload_size_mb FROM system_config WHERE id='limits'",
        )
        .fetch_optional(&app.pool)
        .await?
        .unwrap_or(app.cfg.max_upload_size_mb)
    }
    .saturating_mul(1024 * 1024);
    Ok(limit)
}

pub async fn receive(req: Request, app: &App, restore: bool, room_image: bool) -> Result<Upload> {
    let mut limit = max_bytes(app, restore).await?;
    if room_image {
        limit = limit.min(20 * 1024 * 1024);
    }
    if let Some(size) = req
        .headers()
        .get("content-length")
        .and_then(|h| h.to_str().ok()?.parse::<i64>().ok())
    {
        check(size <= limit.saturating_add(1024 * 1024), 413, "请求过大")?;
    }
    let bad = || error(422, "请上传文件");
    let mut multipart = Multipart::from_request(req, &()).await.map_err(|_| bad())?;
    let mut field = multipart
        .next_field()
        .await
        .map_err(|_| bad())?
        .ok_or_else(bad)?;
    valid(field.name() == Some("file"))?;
    let name = upload_name(
        field
            .file_name()
            .unwrap_or_default()
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or_default(),
    );
    let file = NamedTempFile::new_in(&app.cfg.data)?;
    let mut out = tokio::fs::File::from_std(file.reopen()?);
    let mut sha = Sha256::new();
    let mut size = 0;
    let mut head = vec![];
    while let Some(bytes) = field.chunk().await.map_err(|_| bad())? {
        size += bytes.len() as i64;
        check(size <= limit, 413, "文件超过大小限制")?;
        head.extend(bytes.iter().take(12 - head.len()));
        sha.update(&bytes);
        out.write_all(&bytes).await?;
    }
    out.flush().await?;
    check(size > 0, 413, "文件为空")?;
    Ok(Upload {
        file,
        name,
        size,
        sha: format!("{:x}", sha.finalize()),
        head,
    })
}

pub fn path(data: &Path, id: &str) -> Result<PathBuf> {
    valid(uuid::Uuid::parse_str(id).is_ok_and(|x| x.to_string() == id))?;
    Ok(data.join("attachments").join(&id[..2]).join(id))
}

fn clean(name: &str) -> String {
    let safe = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || ". -_".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect::<String>();
    let s = safe.trim_matches(['.', ' ']);
    if s.is_empty() {
        "file".into()
    } else {
        s.chars().take(100).collect()
    }
}

// Keep the original suffix even if the name needs truncation.
fn upload_name(name: &str) -> String {
    let name = name.trim_matches(['.', ' ']);
    if name.chars().count() <= 100 {
        return clean(name);
    }
    if let Some((stem, suffix)) = name.rsplit_once('.')
        && valid_suffix(suffix)
    {
        return format!(
            "{}.{}",
            clean(stem)
                .chars()
                .take(99 - suffix.len())
                .collect::<String>(),
            suffix
        );
    }
    "file".into()
}

pub fn extension(name: &str) -> Result<String> {
    let (stem, suffix) = name
        .rsplit_once('.')
        .ok_or_else(|| error(400, "附件缺少扩展名"))?;
    check(
        !stem.is_empty() && valid_suffix(suffix),
        400,
        "附件扩展名无效",
    )?;
    Ok(format!(".{}", suffix.to_ascii_lowercase()))
}

fn valid_suffix(s: &str) -> bool {
    (1..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

pub fn normalize_extensions(value: &V) -> Result<Vec<String>> {
    let list = value.as_array().context("attachment extensions")?;
    let mut extensions = Vec::new();
    for item in list {
        let raw = item.as_str().context("attachment extension")?.trim();
        let suffix = raw.strip_prefix('.').unwrap_or(raw);
        check(
            valid_suffix(suffix),
            422,
            "扩展名请使用 1 至 16 位英文字母或数字，例如 html",
        )?;
        let ext = format!(".{}", suffix.to_ascii_lowercase());
        if !extensions.contains(&ext) {
            extensions.push(ext);
        }
    }
    Ok(extensions)
}

// Restore checks the stored media type independently of today's upload policy.
pub fn mime(name: &str, head: &[u8]) -> Result<&'static str> {
    let ext = extension(name)?;
    match ext.as_str() {
        ".png" if head.starts_with(b"\x89PNG\r\n\x1a\n") => Ok("image/png"),
        ".jpeg" | ".jpg" if head.starts_with(b"\xff\xd8\xff") => Ok("image/jpeg"),
        ".gif" if head.starts_with(b"GIF8") => Ok("image/gif"),
        ".webp" if head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WEBP") => {
            Ok("image/webp")
        }
        ".png" | ".jpeg" | ".jpg" | ".gif" | ".webp" => Err(error(400, "图片格式错误")),
        _ => Ok("application/octet-stream"),
    }
}

// Before commit discard new files on failure. Only unlink removed files after commit.
#[derive(Default)]
pub struct Changes {
    pub added: Vec<PathBuf>,
    pub deleted: Vec<PathBuf>,
}

impl Changes {
    pub fn finish(&mut self) {
        self.added = std::mem::take(&mut self.deleted);
    }
}

impl Drop for Changes {
    fn drop(&mut self) {
        let failed = self
            .added
            .iter()
            .filter(|path| std::fs::remove_file(path).is_err())
            .count();
        if failed > 0 {
            tracing::warn!(failed, "Attachment cleanup failed");
        }
    }
}

pub async fn referenced(
    c: &mut Ctx,
    id: &str,
    excluded: Option<&str>,
    author: Option<&str>,
) -> Result<bool> {
    Ok(count!(
        c,
        "SELECT EXISTS(SELECT 1
            FROM document_revisions
            WHERE document_id IS NOT ?2
            AND instr(content,?1)
            UNION ALL SELECT 1
            FROM drafts
            WHERE document_id IS NOT ?2
            AND created_by IS NOT ?3
            AND instr(body,?1)
            UNION ALL SELECT 1
            FROM documents
            WHERE id IS NOT ?2
            AND instr(links,?1)
            UNION ALL SELECT 1
            FROM memos
            WHERE instr(content,?1))",
        id,
        excluded,
        author
    ) != 0)
}

pub async fn remove_project_attachments(c: &mut Ctx, project_id: &str) -> Result<()> {
    let ids = sqlx::query_scalar::<_, String>(
        "SELECT i.id FROM room_images i JOIN rooms r ON r.id=i.room_id WHERE r.project_id=?1",
    )
    .bind(project_id)
    .fetch_all(&mut *c.tx)
    .await?;
    for id in ids {
        c.files.deleted.push(path(&c.cfg.data, &id)?);
    }
    exec!(c, "DELETE FROM attachments WHERE project_id=?", project_id);
    for blob in rows!(
        c,
        "DELETE FROM attachment_blobs WHERE project_id=? RETURNING id",
        project_id
    ) {
        c.files
            .deleted
            .push(blobs::path(&c.cfg.data, blob.s("id"))?);
    }
    Ok(())
}

/// 主动删除附件才进入个人操作记录，级联清理仅供系统审计。
pub async fn remove(c: &mut Ctx, a: &V, direct: bool) -> Result<()> {
    let id = a.s("id");
    exec!(c, "DELETE FROM search_index WHERE resource=?", id);
    let deleted = one!(
        c,
        "DELETE FROM attachments WHERE id=? RETURNING blob_id",
        id
    );
    if direct && a["draft_id"].is_null() {
        c.audit("attachment_deleted", a.s("original_filename"), id)
            .await?;
    } else {
        c.audit_only("attachment_deleted", a.s("original_filename"), id)
            .await?;
    }
    blobs::release(c, deleted.s("blob_id")).await?;
    Ok(())
}

pub async fn finish_uploads(c: &mut Ctx, p: &str, draft: &str, content: &str) -> Result<()> {
    for a in rows!(
        c,
        "SELECT * FROM attachments WHERE project_id=? AND created_by=? AND draft_id=?",
        p,
        c.me.s("id"),
        draft
    ) {
        let id = a.s("id");
        if content.contains(id) {
            exec!(c, "UPDATE attachments SET draft_id=NULL WHERE id=?", id);
            c.index("attachment", id, a.s("original_filename")).await?;
        } else if !referenced(c, id, None, None).await? {
            remove(c, &a, false).await?;
        }
    }
    Ok(())
}

fn stream(file: std::fs::File, name: &str, mime: &str) -> Result<Response> {
    let disposition = if mime.starts_with("image/") {
        "inline"
    } else {
        "attachment"
    };
    let encoded = percent_encoding::utf8_percent_encode(name, percent_encoding::NON_ALPHANUMERIC);
    Ok(Response::builder()
        .header("content-type", mime)
        .header("content-length", file.metadata()?.len())
        .header(
            "content-disposition",
            format!("{disposition}; filename*=UTF-8''{encoded}"),
        )
        .header("content-security-policy", "default-src 'none'; sandbox")
        .body(Body::from_stream(tokio_util::io::ReaderStream::new(
            tokio::fs::File::from_std(file),
        )))?)
}

pub fn response(data: &Path, a: &V) -> Result<Response> {
    let target = if a.get("blob_id").is_some() {
        blobs::path(data, a.s("blob_id"))?
    } else {
        path(data, a.s("id"))?
    };
    let file = std::fs::File::open(target).map_err(|_| error(404, "附件不存在"))?;
    stream(file, a.s("original_filename"), a.s("content_type"))
}

pub fn archive(c: &mut Ctx, file: NamedTempFile, name: &str) -> Result<V> {
    c.output = Some(stream(file.reopen()?, name, "application/zip")?);
    Ok(V::Null)
}

pub fn options() -> SimpleFileOptions {
    SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .large_file(true)
}

async fn export(c: &mut Ctx, id: &str, history: bool) -> Result<V> {
    c.admin()?;
    let p = c.project(id, "editor", false).await?;
    let file = NamedTempFile::new()?;
    let mut z = ZipWriter::new(file.reopen()?);
    let mut docs = vec![];
    let mut attached = HashSet::new();
    let mut refs = HashMap::new();
    let mut originals = HashMap::new();
    for a in rows!(
        c,
        "SELECT id,original_filename,blob_id FROM attachments WHERE project_id=? AND draft_id IS NULL",
        id
    ) {
        let key = a.s("id");
        originals.insert(key.to_owned(), a.s("blob_id").to_owned());
        let name = clean(a.s("original_filename"));
        refs.insert(
            key.to_owned(),
            format!(
                "attachments/{key}.{}",
                name.rsplit('.').next().unwrap_or_default()
            ),
        );
    }
    let pattern = regex::Regex::new(r"/api/v1/attachments/([a-f0-9-]+)/content")?;
    for d in rows!(
        c,
        "SELECT * FROM documents WHERE project_id=? AND deleted_at IS NULL",
        id
    ) {
        let mut folders = vec![];
        let mut parent = d["folder_id"].clone();
        let mut seen = HashSet::new();
        while let Some(key) = parent.as_str() {
            valid(seen.insert(key.to_owned()))?;
            let f = one!(
                c,
                "SELECT * FROM knowledge_folders WHERE id=? AND project_id=?",
                key,
                id
            );
            folders.push(clean(f.s("name")));
            parent = f["parent_id"].clone();
        }
        folders.reverse();
        for r in rows!(
            c,
            "SELECT * FROM document_revisions WHERE document_id=? AND (? OR id=?) ORDER BY revision_number",
            d.s("id"),
            history,
            d.s("current_revision_id")
        ) {
            let current = r["id"] == d["current_revision_id"];
            let mut parts = if current {
                folders.clone()
            } else {
                vec!["revisions".to_owned(), d.s("id").to_owned()]
            };
            let prefix = "../".repeat(parts.len());
            parts.push(format!("{}-{}.md", clean(r.s("title")), r.s("id")));
            let name = parts.join("/");
            let text = pattern.replace_all(r.s("content"), |m: &regex::Captures| {
                if let Some(target) = refs.get(&m[1]) {
                    attached.insert(m[1].to_owned());
                    format!("{prefix}{target}")
                } else {
                    m[0].to_owned()
                }
            });
            z.start_file(&name, options())?;
            z.write_all(text.as_bytes())?;
            docs.push(json!({
                "file": name,
                "current": current,
                "revision": r.without(&["content","content_hash"]),
                "tags": d["tags"],
                "links": d["links"],
                "status": d["status"]
            }));
        }
    }
    for key in attached {
        z.start_file(&refs[&key], options())?;
        std::io::copy(
            &mut std::fs::File::open(blobs::path(&c.cfg.data, &originals[&key])?)?,
            &mut z,
        )?;
    }
    z.start_file("manifest.json", options())?;
    serde_json::to_writer_pretty(&mut z, &json!({"name": p["name"],"documents": docs}))?;
    z.finish()?;
    c.audit("export", p.s("name"), id).await?;
    archive(c, file, "knowtrace.zip")
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.id.as_str();
    let p = &i.params;
    match i.op {
        Op::Files => {
            c.project(id, "viewer", false).await?;
            Ok(V::Array(rows!(
                c,
                "SELECT id,project_id,original_filename,content_type,size,sha256,created_by,created_at
                    FROM attachments
                    WHERE project_id=?1
                    AND (draft_id IS NOT NULL)=?2
                    AND (?2=0 OR created_by=?3)
                    ORDER BY created_at DESC",
                id,
                p["draft"] == true,
                c.me.s("id")
            )))
        }
        Op::Upload => {
            c.project(id, "editor", false).await?;
            let f = i.upload.as_ref().context("upload")?;
            let policy = system::limits(c).await?;
            check(
                policy.has("attachment_extensions", &extension(&f.name)?),
                400,
                "此附件格式未获允许，请查看支持的格式或联系管理员",
            )?;
            let ty = mime(&f.name, &f.head)?;
            let key = uid();
            let blob = blobs::store(
                &mut c.tx,
                &mut c.files,
                &c.cfg.data,
                id,
                &f.sha,
                f.size,
                f.file.path(),
            )
            .await?;
            let mut a = c
                .insert(
                    "attachments",
                    json!({
                        "id": key,
                        "project_id": id,
                        "created_by": c.me["id"],
                        "draft_id": p["draft_id"],
                        "original_filename": f.name,
                        "size": f.size,
                        "content_type": ty,
                        "blob_id": blob,
                        "sha256": f.sha
                    }),
                )
                .await?
                .without(&["draft_id", "blob_id"]);
            if p["draft_id"].is_null() {
                c.index("attachment", &key, &f.name).await?;
                c.audit("attachment_uploaded", &f.name, &key).await?;
            }
            a["url"] = json!(format!("/api/v1/attachments/{key}/content"));
            Ok(a)
        }
        Op::Download | Op::DeleteAttachment => {
            let read = i.op == Op::Download;
            let a = c
                .resource("attachments", id, if read { "viewer" } else { "editor" })
                .await?;
            check(
                a["draft_id"].is_null() || a["created_by"] == c.me["id"],
                404,
                "附件不存在",
            )?;
            if read {
                return Ok(a);
            }
            if a["created_by"] != c.me["id"] {
                c.project(a.s("project_id"), "owner", false).await?;
            }
            check(
                !referenced(c, id, None, None).await?,
                409,
                "附件仍被正文、历史版本、备忘或草稿引用",
            )?;
            remove(c, &a, true).await?;
            Ok(ok())
        }
        Op::DiscardDraft => {
            c.project(id, "editor", false).await?;
            finish_uploads(c, id, p.s("draft_id"), "").await?;
            Ok(ok())
        }
        Op::ExportProject => export(c, id, p["history"] == true).await,
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_paths_and_mime_types_are_checked() {
        let root = Path::new("data");
        assert!(path(root, "../../other").is_err());
        let id = uid();
        assert_eq!(
            path(root, &id).unwrap(),
            root.join("attachments").join(&id[..2]).join(&id)
        );
        let long = upload_name(&format!("{}.txt.exe", "a".repeat(96)));
        assert_eq!(extension(&long).unwrap(), ".exe");
        assert!(mime("a.webp", b"RIFF0000text").is_err());
        assert_eq!(mime("a.webp", b"RIFF0000WEBP").unwrap(), "image/webp");
        assert_eq!(mime("a.HTML", b"text").unwrap(), "application/octet-stream");
    }

    #[test]
    fn rollback_discards_only_new_files() -> Result<()> {
        let dir = tempfile::tempdir()?;
        for commit in [false, true] {
            let old = dir.path().join("old");
            let new = dir.path().join("new");
            std::fs::write(&old, "old")?;
            std::fs::write(&new, "new")?;
            let mut changes = Changes {
                added: vec![new.clone()],
                deleted: vec![old.clone()],
            };
            if commit {
                changes.finish();
            }
            drop(changes);
            assert_eq!(old.exists(), !commit);
            assert_eq!(new.exists(), commit);
        }
        Ok(())
    }
}
