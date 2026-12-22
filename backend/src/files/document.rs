//! 只导出调用者看到的当前修订。文件生成与最终交付分开，避免大附件长期阻塞写入。
use super::*;
use pulldown_cmark::{Event, Tag};
use std::collections::BTreeMap;
use std::io::{Read, Seek};
use tokio::sync::Semaphore;

static PACKING: Semaphore = Semaphore::const_new(2);
const UNAVAILABLE: &str = "文章引用的附件不可用，请检查后重试";

/// 匿名临时文件随失败、请求取消或响应流结束释放。
pub struct Prepared {
    file: std::fs::File,
    name: String,
    format: &'static str,
}

/// 权限以原文实际所属空间为准。前端的 ID 只能缩小范围，不能决定授权。
async fn authorize(c: &mut Ctx, i: &Input) -> Result<()> {
    let d = c.doc(&i.id, "owner").await?;
    check(
        d["project_id"] == i.body["project_id"]
            && count!(
                c,
                "SELECT EXISTS(SELECT 1 FROM projects WHERE id=? AND workspace_id=?)",
                d.s("project_id"),
                i.body.s("workspace_id")
            ) == 1,
        409,
        "项目归属已变化，请刷新后重新下载",
    )?;
    check(
        d["current_revision_id"] == i.body["revision_id"],
        409,
        "文章已更新，请核对最新修订后重新下载",
    )
}

/// 记录解析器实际使用的目标在原文中的字节区间。多个引用可指向同一处链接定义。
fn targets(content: &str) -> Result<BTreeMap<usize, (usize, &str)>> {
    let mut targets = BTreeMap::new();
    for event in knowledge::markdown(content) {
        let Event::Start(Tag::Link { dest_url, .. } | Tag::Image { dest_url, .. }) = event else {
            continue;
        };
        let Some(id) = dest_url
            .strip_prefix("/api/v1/attachments/")
            .and_then(|s| s.strip_suffix("/content"))
        else {
            continue;
        };
        // 仅改写原生附件地址。解析器解码后无法定位的目标不能用全文替换猜测。
        let range = content
            .substr_range(&dest_url)
            .ok_or_else(|| error(409, UNAVAILABLE))?;
        let start = range.start + "/api/v1/attachments/".len();
        targets.insert(range.start, (range.end, &content[start..start + id.len()]));
    }
    Ok(targets)
}

/// 优先保留可辨识的标题，限制 UTF-8 字节数，并为修订号和扩展名预留空间。
fn basename(title: &str, id: &str, number: i64) -> String {
    let mut stem = clean(title);
    stem.truncate(stem.floor_char_boundary(220));
    let stem = stem.trim_end_matches([' ', '.']);
    let first = stem
        .split('.')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase();
    let reserved = matches!(first.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|p| {
            first
                .strip_prefix(p)
                .is_some_and(|v| matches!(v.as_bytes(), [b'1'..=b'9']))
        });
    if reserved
        || !stem.chars().any(char::is_alphanumeric)
        || !title.chars().any(char::is_alphanumeric)
    {
        format!("article-{:.8}-R{number}", id)
    } else {
        format!("{stem}-R{number}")
    }
}

/// 包内名称与磁盘路径独立，原始文件名仅提供经过校验的扩展名。
struct Asset {
    blob: String,
    entry: String,
    bytes: u64,
    sha256: String,
}

/// 边写边校验，文件缺失、被截断或内容变化时放弃整个压缩包。
fn append_asset(zip: &mut ZipWriter<&mut std::fs::File>, data: &Path, asset: Asset) -> Result<()> {
    let mut input = std::fs::File::open(blobs::path(data, &asset.blob)?)
        .map_err(|_| error(409, UNAVAILABLE))?;
    zip.start_file(asset.entry, options())?;
    let mut sha = Sha256::new();
    let mut remaining = asset.bytes;
    let mut buf = [0u8; 65536];
    loop {
        let n = input.read(&mut buf).map_err(|_| error(409, UNAVAILABLE))?;
        if n == 0 {
            break;
        }
        remaining = remaining
            .checked_sub(n as u64)
            .ok_or_else(|| error(409, UNAVAILABLE))?;
        sha.update(&buf[..n]);
        zip.write_all(&buf[..n])?;
    }
    check(
        remaining == 0 && format!("{:x}", sha.finalize()) == asset.sha256,
        409,
        UNAVAILABLE,
    )
}

/// 只查询正文中实际出现的附件，不遍历整个项目的文件或其他文章。
pub async fn prepare(app: &App, i: &Input, source: &RequestSource) -> Result<Prepared> {
    let mut c = api::context(app, false).await?;
    auth::authenticate(&mut c, i, false).await?;
    source.user_id.get_or_init(|| c.me.s("id").to_owned());
    authorize(&mut c, i).await?;
    let permit = PACKING
        .try_acquire()
        .map_err(|_| error(429, "正在生成其他下载，请稍后重试"))?;
    let r = c.revision(&i.id, i.body.s("revision_id")).await?;
    let name = basename(
        r.s("title"),
        &i.id,
        r["revision_number"].as_i64().context("revision")?,
    );
    let content = r.s("content");
    let targets = targets(content)?;
    let ids: HashSet<_> = targets.values().map(|(_, id)| *id).collect();
    let mut assets = HashMap::new();
    if !ids.is_empty() {
        for a in rows!(
            c,
            "SELECT id,blob_id,original_filename,size,sha256 FROM attachments
            WHERE project_id=? AND draft_id IS NULL AND id IN (SELECT value FROM json_each(?))",
            i.body.s("project_id"),
            serde_json::to_string(&ids)?
        ) {
            let key = a.s("id").to_owned();
            let ext = a
                .s("original_filename")
                .rsplit_once('.')
                .map(|(_, ext)| ext)
                .filter(|ext| {
                    !ext.is_empty()
                        && ext.len() <= 16
                        && ext.bytes().all(|b| b.is_ascii_alphanumeric())
                })
                .unwrap_or("bin");
            let asset = Asset {
                blob: a.s("blob_id").to_owned(),
                entry: format!("attachments/{key}.{ext}"),
                bytes: a["size"].as_u64().context("attachment size")?,
                sha256: a.s("sha256").to_owned(),
            };
            assets.insert(key, asset);
        }
        check(assets.len() == ids.len(), 409, UNAVAILABLE)?;
    }
    c.tx.rollback().await?;
    let mut text = String::with_capacity(content.len());
    let mut cursor = 0;
    for (start, (end, id)) in targets {
        text.push_str(&content[cursor..start]);
        text.push_str(&assets[id].entry);
        cursor = end;
    }
    text.push_str(&content[cursor..]);
    let cfg = app.cfg.clone();
    let limit = cfg.max_transfer_size_mb.saturating_mul(1024 * 1024) as u64;
    let size = assets
        .values()
        .fold(text.len() as u64, |total, a| total.saturating_add(a.bytes));
    check(size <= limit, 413, "文章下载超过大小限制")?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let mut file = tempfile::tempfile()?;
        let format = if assets.is_empty() {
            file.write_all(text.as_bytes())?;
            "md"
        } else {
            let mut zip = ZipWriter::new(&mut file);
            zip.start_file(format!("{name}.md"), options())?;
            zip.write_all(text.as_bytes())?;
            for asset in assets.into_values() {
                append_asset(&mut zip, &cfg.data, asset)?;
            }
            zip.finish()?;
            "zip"
        };
        file.rewind()?;
        Ok(Prepared {
            file,
            name: format!("{name}.{format}"),
            format,
        })
    })
    .await?
}

/// 交付前在新写事务中再次验证会话、所有权与修订，失败时不返回文件或记录成功。
pub async fn deliver(c: &mut Ctx, i: &Input, prepared: Prepared) -> Result<V> {
    authorize(c, i).await?;
    let r = one!(
        c,
        "SELECT p.name AS project,r.title,r.revision_number FROM document_revisions r
        JOIN projects p ON p.id=? WHERE r.id=? AND r.document_id=?",
        i.body.s("project_id"),
        i.body.s("revision_id"),
        &i.id
    );
    let label = format!(
        "{} / {} · R{} · {}",
        r.s("project"),
        r.s("title"),
        r["revision_number"],
        prepared.format
    );
    c.audit("document_export", &label, &i.id).await?;
    let mime = if prepared.format == "md" {
        "text/markdown; charset=utf-8"
    } else {
        "application/zip"
    };
    c.output = Some(stream(prepared.file, &prepared.name, mime)?);
    Ok(V::Null)
}

#[test]
fn filenames_preserve_revision_and_avoid_reserved_paths() {
    let id = "12345678-1234-1234-1234-123456789012";
    for title in ["..", " / ", "Nul.txt", "COM1", "LPT9.", "aux"] {
        assert_eq!(basename(title, id, 2), "article-12345678-R2");
    }
    assert_eq!(basename("file", id, 1), "file-R1");
    assert_eq!(basename("目录/规范. ", id, 3), "目录_规范-R3");
    let long = basename(&"文".repeat(120), id, i64::MAX);
    assert!(long.len() + ".zip".len() <= 255);
    assert!(long.ends_with("-R9223372036854775807"));
}
