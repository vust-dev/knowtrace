//! 房间原图不进入附件列表。查看、转存和发送都必须重新核验房间身份。
use super::*;
use std::io::Cursor;

/// 限制解码尺寸及内存。仅预览图缩放，原始文件不经编码器。
fn preview(file: std::fs::File) -> Result<(u32, u32, String)> {
    let bad = || error(422, "图片无效或尺寸过大");
    let mut reader = image::ImageReader::new(std::io::BufReader::new(file))
        .with_guessed_format()
        .map_err(|_| bad())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let img = reader.decode().map_err(|_| bad())?;
    let mut out = Cursor::new(Vec::new());
    img.thumbnail(420, 320)
        .write_to(&mut out, image::ImageFormat::Png)?;
    Ok((
        img.width(),
        img.height(),
        URL_SAFE_NO_PAD.encode(out.into_inner()),
    ))
}

/// 上传只产生临时记录，消息发送前其他身份无法下载。
pub(super) async fn upload(c: &mut Ctx, i: &Input, member: &str) -> Result<V> {
    let f = i.upload.as_ref().context("upload")?;
    let ty = files::mime(&f.name, &f.head)?;
    let policy = system::limits(c).await?;
    check(
        matches!(ty, "image/png" | "image/jpeg" | "image/webp")
            && policy.has("attachment_extensions", &files::extension(&f.name)?),
        422,
        "仅支持系统允许的 PNG、JPEG 和 WebP",
    )?;
    let file = f.file.reopen()?;
    let (width, height, thumb) = tokio::task::spawn_blocking(move || preview(file)).await??;
    let key = uid();
    let dest = files::path(&c.cfg.data, &key)?;
    std::fs::create_dir_all(dest.parent().unwrap())?;
    std::fs::hard_link(f.file.path(), &dest)?;
    c.files.added.push(dest);
    exec!(
        c,
        "INSERT INTO room_images(id,room_id,member_id,original_filename,content_type,size,sha256,width,height,thumbnail,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        &key,
        i.params.s("room_id"),
        member,
        &f.name,
        ty,
        f.size,
        &f.sha,
        width,
        height,
        thumb,
        now()
    );
    Ok(json!({"id":key,"name":f.name,"width":width,"height":height,"size":f.size}))
}

/// 图片只可由同一成员在同一房间发送一次，任意失败使整条消息回滚。
pub(super) async fn bind(c: &mut Ctx, i: &Input, member: &str, message: &str) -> Result<()> {
    for (n, key) in i.body.list("image_ids").iter().enumerate() {
        let changed=sqlx::query("UPDATE room_images SET message_id=?,ordinal=? WHERE id=? AND room_id=? AND member_id=? AND message_id IS NULL AND unixepoch(created_at)>unixepoch()-86400")
 .bind(message).bind(n as i64).bind(key.as_str()).bind(i.params.s("room_id")).bind(member).execute(&mut *c.tx).await?;
        check(
            changed.rows_affected() == 1,
            409,
            "待发送图片无效或已过期，请重新上传",
        )?;
    }
    Ok(())
}

/// 仅读取已发布图片的元数据，统计接口不载入缩略图和原图。
pub(super) async fn list(c: &mut Ctx, i: &Input) -> Result<V> {
    let items = rows!(
        c,
        "SELECT a.id,a.original_filename AS name,a.width,a.height,a.size,a.ordinal,m.position FROM room_images a JOIN room_messages m ON m.id=a.message_id AND m.room_id=a.room_id WHERE a.room_id=?1 AND (?2 IS NULL OR m.position=?2) ORDER BY m.position,a.ordinal",
        i.params.s("room_id"),
        i.params["position"].as_i64()
    );
    Ok(V::Array(items))
}

/// 访问已发图片时，路径必须同时匹配项目、房间和图片标识。
pub(super) async fn get(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = i.params.s("image_id");
    let a = one!(
        c,
        "SELECT id,original_filename,content_type FROM room_images WHERE id=? AND room_id=? AND message_id IS NOT NULL",
        id,
        i.params.s("room_id")
    );
    if i.params["preview"] == true {
        let row = one!(c, "SELECT thumbnail FROM room_images WHERE id=?", id);
        c.output = Some(
            Response::builder()
                .header("content-type", "image/png")
                .body(Body::from(URL_SAFE_NO_PAD.decode(row.s("thumbnail"))?))?,
        );
        return Ok(V::Null);
    }
    c.output = Some(files::response(&c.cfg.data, &a)?);
    Ok(V::Null)
}

/// 独立附件与聊天图片使用不同标识，二者任一被清理时另一份仍然可读。
pub(super) async fn copy(c: &mut Ctx, i: &Input, id: &str, positions: Option<&str>) -> Result<V> {
    c.require("attachment:upload")?;
    let a = one!(
        c,
        "SELECT a.original_filename,a.size,a.sha256,a.content_type FROM room_images a JOIN room_messages m ON m.id=a.message_id AND m.room_id=a.room_id WHERE a.id=?1 AND a.room_id=?2 AND (?3 IS NULL OR m.position IN (SELECT value FROM json_each(?3)))",
        id,
        i.params.s("room_id"),
        positions
    );
    let policy = system::limits(c).await?;
    let name = a.s("original_filename");
    check(
        policy.has("attachment_extensions", &files::extension(name)?)
            && a["size"].as_i64().unwrap_or_default()
                <= policy["max_upload_size_mb"].as_i64().unwrap_or_default() * 1024 * 1024,
        422,
        "不符合当前附件限制",
    )?;
    let key = uid();
    let blob = files::blobs::store(
        &mut c.tx,
        &mut c.files,
        &c.cfg.data,
        &i.id,
        a.s("sha256"),
        a["size"].as_i64().context("image size")?,
        &files::path(&c.cfg.data, id)?,
    )
    .await?;
    c.insert("attachments",json!({"id":key,"blob_id":blob,"project_id":i.id,"created_by":c.me["id"],"original_filename":name,"content_type":a["content_type"],"size":a["size"],"sha256":a["sha256"]})).await?;
    c.index("attachment", &key, name).await?;
    c.audit("attachment_uploaded", name, &key).await?;
    Ok(json!({"id":key,"url":format!("/api/v1/attachments/{key}/content")}))
}
