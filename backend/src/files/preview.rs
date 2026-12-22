//! 文章图片预览。原附件保持不变，所有缓存命中均发生在附件鉴权之后。
use super::*;
use axum::body::Bytes;
use image::{
    DynamicImage, ImageDecoder, ImageReader,
    codecs::{jpeg::JpegDecoder, png::PngDecoder, webp::WebPDecoder},
    metadata::Orientation,
};
use std::{
    collections::VecDeque,
    io::{BufReader, Cursor, Read},
    sync::Mutex,
};
use tokio::sync::Semaphore;

// 两个并行解码任务，最多保留 64 份各不超过 512 KiB 的结果。
static WORKERS: Semaphore = Semaphore::const_new(2);
static CACHE: Mutex<VecDeque<(String, Bytes)>> = Mutex::new(VecDeque::new());

/// 只读文件头，避免文章打开时解码全部图片，旧附件也能直接参与布局。
fn dimensions(path: PathBuf) -> Option<(u32, u32)> {
    let mut file = std::fs::File::open(path).ok()?;
    let mut prefix = [0u8; 24];
    file.read_exact(&mut prefix).ok()?;
    if prefix.starts_with(b"GIF8") {
        let w = u16::from_le_bytes([prefix[6], prefix[7]]);
        let h = u16::from_le_bytes([prefix[8], prefix[9]]);
        return (w > 0 && h > 0).then_some((w.into(), h.into()));
    }
    let mut header = prefix.to_vec();
    file.take(65536).read_to_end(&mut header).ok()?;
    let mut reader = ImageReader::new(Cursor::new(header))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(8 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let (w, h) = decoder.dimensions();
    Some(match decoder.orientation().ok()? {
        Orientation::Rotate90
        | Orientation::Rotate270
        | Orientation::Rotate90FlipH
        | Orientation::Rotate270FlipH => (h, w),
        _ => (w, h),
    })
}

/// 仅计入站内标准图片引用，按出现顺序编号，忽略代码块与普通链接。
fn image_ids(content: &str) -> impl Iterator<Item = String> + '_ {
    knowledge::destinations(content).filter_map(|(image, url)| {
        if !image {
            return None;
        }
        let id = url
            .strip_prefix("/api/v1/attachments/")?
            .strip_suffix("/content")?;
        let canonical = uuid::Uuid::parse_str(id).ok()?.to_string();
        (canonical == id).then_some(canonical)
    })
}

/// 每次按实际修订解析图片，避免通过附件 ID 越过文章或项目边界。
pub async fn article(c: &mut Ctx, i: &Input) -> Result<V> {
    let doc = c.doc(&i.id, "viewer").await?;
    let revision = i.params["revision_id"]
        .as_str()
        .unwrap_or_else(|| doc.s("current_revision_id"));
    let r = c.revision(&i.id, revision).await?;
    let mut ids = image_ids(r.s("content"));
    let project = doc.s("project_id");
    if i.op == Op::ReadDocumentImage {
        let position = i.params["position"].as_u64().context("missing position")?;
        let id = ids
            .nth((position - 1) as usize)
            .ok_or_else(|| error(404, "指定图片不存在"))?;
        return Ok(one!(
            c,
            "SELECT * FROM attachments WHERE id=? AND project_id=? AND draft_id IS NULL AND content_type LIKE 'image/%'",
            id,
            project
        ));
    }
    let ids: Vec<_> = ids.collect();
    let rows = rows!(
        c,
        "SELECT id,blob_id,original_filename,content_type,size FROM attachments WHERE project_id=? AND draft_id IS NULL AND content_type LIKE 'image/%' AND id IN (SELECT value FROM json_each(?))",
        project,
        json!(ids).to_string()
    );
    let by_id: HashMap<_, _> = rows.iter().map(|a| (a.s("id"), a)).collect();
    let items: Vec<_> = ids
        .iter()
        .enumerate()
        .map(|(index, id)| {
            let mut item = by_id
                .get(id.as_str())
                .map_or_else(|| json!({}), |a| (*a).clone().without(&["blob_id"]));
            item["available"] = json!(by_id.contains_key(id.as_str()));
            item["position"] = json!(index + 1);
            item
        })
        .collect();
    c.article_images = Some(rows.into_iter().take(128).collect());
    Ok(json!({"revision_id":revision,"revision_number":r["revision_number"],"items":items}))
}

/// 限定为当前项目、当前正文实际引用的正式附件，损坏或缺失时省略对应尺寸。
pub async fn prepare(c: &mut Ctx, project: &str, content: &str) -> Result<()> {
    if !content.contains("/api/v1/attachments/") {
        return Ok(());
    }
    let ids: Vec<_> = image_ids(content).take(128).collect();
    if ids.is_empty() {
        return Ok(());
    }
    let rows = rows!(
        c,
        "SELECT id,blob_id FROM attachments WHERE project_id=? AND draft_id IS NULL AND content_type LIKE 'image/%' AND id IN (SELECT value FROM json_each(?))",
        project,
        json!(ids).to_string()
    );
    c.article_images = Some(rows);
    Ok(())
}

/// 在数据库事务结束后读取尺寸，避免慢磁盘阻塞分享浏览量等写入。
pub async fn sizes(data: PathBuf, rows: Vec<V>) -> Result<V> {
    Ok(tokio::task::spawn_blocking(move || {
        let mut sizes = json!({});
        for row in rows {
            let id = row.s("id");
            if let Some(size) = blobs::path(&data, row.s("blob_id"))
                .ok()
                .and_then(dimensions)
            {
                sizes[id] = json!(size)
            }
        }
        sizes
    })
    .await?)
}

/// 动画保留原件。限制解码像素和缓冲区，避免压缩率极高的图片耗尽内存。
fn convert(path: PathBuf, mime: &str, width: u32) -> Option<Bytes> {
    let file = std::fs::File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    if !(32 * 1024..=24 * 1024 * 1024).contains(&size) {
        return None;
    }
    let reader = BufReader::new(file);
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(96 * 1024 * 1024);
    let mut decoder: Box<dyn ImageDecoder> = match mime {
        "image/png" => {
            let png = PngDecoder::with_limits(reader, limits.clone()).ok()?;
            if png.is_apng().ok()? {
                return None;
            }
            Box::new(png)
        }
        "image/webp" => {
            let webp = WebPDecoder::new(reader).ok()?;
            if webp.has_animation() {
                return None;
            }
            Box::new(webp)
        }
        "image/jpeg" => Box::new(JpegDecoder::new(reader).ok()?),
        _ => return None,
    };
    decoder.set_limits(limits).ok()?;
    if decoder.total_bytes() > 64 * 1024 * 1024 {
        return None;
    }
    let orientation = decoder.orientation().ok()?;
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    image.apply_orientation(orientation);
    let rgba = if image.width() > width || image.height() > 2 * width {
        image.thumbnail(width, width * 2).into_rgba8()
    } else {
        image.into_rgba8()
    };
    let encoded = webp::Encoder::from_rgba(&rgba, rgba.width(), rgba.height())
        .encode_simple(false, 84.)
        .ok()?;
    ((encoded.len() as u64) < size).then(|| Bytes::copy_from_slice(&encoded))
}

/// 排队后再次检查缓存，避免并发阅读重复编码。任务取消时仍由工作线程持有配额。
async fn cached(key: String, path: PathBuf, mime: String, width: u32) -> Option<Bytes> {
    let lookup = || {
        CACHE
            .lock()
            .ok()?
            .iter()
            .find(|(k, _)| k == &key)
            .map(|(_, v)| v.clone())
    };
    if let Some(bytes) = lookup() {
        return Some(bytes);
    }
    let permit = WORKERS.acquire().await.ok()?;
    if let Some(bytes) = lookup() {
        return Some(bytes);
    }
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let bytes = convert(path, &mime, width)?;
        if bytes.len() <= 512 * 1024
            && let Ok(mut cache) = CACHE.lock()
        {
            if cache.len() >= 64 {
                cache.pop_front();
            }
            cache.push_back((key, bytes.clone()));
        }
        Some(bytes)
    })
    .await
    .ok()?
}

/// 使用弱验证器标识同一附件的同档预览。原图下载沿用原有禁止缓存策略。
pub async fn download(data: &Path, a: &V, i: &Input) -> Result<Response> {
    let mime = a.s("content_type");
    let Some(width) = i.params["preview"]
        .as_u64()
        .filter(|_| mime.starts_with("image/"))
    else {
        return response(data, a);
    };
    let path = blobs::path(data, a.s("blob_id"))?;
    if !path.is_file() {
        return Err(error(404, "附件不存在"));
    }
    let tag = format!(
        r#"W/"preview-v1-{}-{}-{}""#,
        a.s("id"),
        a.s("sha256"),
        width
    );
    let mut res = if i
        .header("if-none-match")
        .split(',')
        .any(|v| v.trim() == tag)
    {
        StatusCode::NOT_MODIFIED.into_response()
    } else if let Some(bytes) = cached(tag.clone(), path, mime.into(), width as u32).await {
        ([("content-type", "image/webp")], bytes).into_response()
    } else {
        response(data, a)?
    };
    let headers = res.headers_mut();
    headers.insert(
        "cache-control",
        "private, no-cache, must-revalidate".parse()?,
    );
    headers.insert("etag", tag.parse()?);
    headers.insert(
        "vary",
        "Cookie, Authorization, X-Share-Token, X-Share-Proof".parse()?,
    );
    Ok(res)
}
