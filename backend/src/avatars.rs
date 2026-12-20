use super::*;
use base64::engine::general_purpose::STANDARD;
use image::{ImageFormat, ImageReader, codecs::jpeg::JpegEncoder};
use std::io::Cursor;

const PREFIX: &str = "data:image/jpeg;base64,";

// Only store a small, decoded and re-encoded JPEG. Strip EXIF and trailing data.
fn normalize(encoded: &str) -> Result<String> {
    valid(encoded.len() <= 90000)?;
    let invalid = || error(422, "请选择有效的头像图片");
    let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
    let dims = ImageReader::with_format(Cursor::new(&bytes), ImageFormat::Jpeg)
        .into_dimensions()
        .map_err(|_| invalid())?;
    valid(dims == (128, 128))?;
    let img =
        image::load_from_memory_with_format(&bytes, ImageFormat::Jpeg).map_err(|_| invalid())?;
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, 90).encode_image(&img.to_rgb8())?;
    Ok(STANDARD.encode(jpeg))
}

pub fn validate_import(row: &mut V) -> Result<()> {
    if let Some(encoded) = row["image"].as_str() {
        valid(row["preset"].is_null())?;
        row["image"] = json!(normalize(encoded)?);
    } else {
        valid(row["preset"].is_string() && !row.s("preset").starts_with(PREFIX))?;
        api::validate("Avatar", &json!({"avatar":row["preset"]}))?;
    }
    Ok(())
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    if i.op == Op::ReadAvatar {
        let row = one!(
            c,
            "SELECT image FROM user_avatars WHERE id=? AND image IS NOT NULL",
            &i.id
        );
        c.output = Some(
            (
                [("content-type", "image/jpeg")],
                STANDARD.decode(row.s("image"))?,
            )
                .into_response(),
        );
        return Ok(V::Null);
    }
    let user = c.me.s("id").to_owned();
    let value = &i.body["avatar"];
    if value == &c.me["avatar"] {
        return Ok(json!({"avatar":value}));
    }
    let mut avatar = value.clone();
    if let Some(s) = value.as_str() {
        let (preset, image) = if let Some(data) = s.strip_prefix(PREFIX) {
            (None, Some(normalize(data)?))
        } else {
            (Some(s), None)
        };
        if let Some(ref data) = image
            && let Some(old) = optional!(
                c,
                "SELECT id FROM user_avatars WHERE user_id=? AND image=?",
                &user,
                data
            )
        {
            return Ok(json!({"avatar":old["id"]}));
        }
        exec!(c, "DELETE FROM user_avatars WHERE user_id=?", &user);
        let saved = c
            .insert(
                "user_avatars",
                json!({"user_id":user,"preset":preset,"image":image}),
            )
            .await?;
        if preset.is_none() {
            avatar = saved["id"].clone();
        }
    } else {
        exec!(c, "DELETE FROM user_avatars WHERE user_id=?", &user);
    }
    let name = c.me.s("username").to_owned();
    c.audit("avatar_changed", &name, &user).await?;
    Ok(json!({"avatar":avatar}))
}
