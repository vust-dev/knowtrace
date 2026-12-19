//! 批注变更仅保存位置和删除标记，每次读取都按当前权限重新投影。
use super::*;
use hmac::{Hmac, Mac};

/// 游标过期、被篡改或授权范围变化时，客户端必须重建缓存并保留待提交草稿。
fn reset() -> anyhow::Error {
    Failure(
        410,
        json!({"code":"SYNC_RESET","message":"同步游标已失效，请保留本机草稿并重新同步"}),
    )
    .into()
}

/// 游标绑定实例快照、账号及可读空间。分页期间固定本轮上界，下轮再取并发写入。
fn cursor_mac(epoch: &str, owner: &str, spaces: &str, payload: &[u8]) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(epoch.as_bytes()).expect("HMAC 支持任意密钥长度");
    mac.update(owner.as_bytes());
    mac.update(spaces.as_bytes());
    mac.update(payload);
    mac
}

/// 仅会话可读取本人变更。相同批注多次修改合并为一次最新状态，删除不返回原文。
pub(super) async fn pull(c: &mut Ctx, p: &V) -> Result<V> {
    let owner = c.me.s("id");
    let stream = one!(
        c,
        "SELECT epoch,position FROM annotation_streams WHERE owner_id=?",
        owner
    );
    let epoch = stream.s("epoch");
    let high = stream["position"].as_i64().context("同步位置异常")?;
    let spaces = sqlx::query_scalar::<_, String>(
        "SELECT json_group_array(workspace_id ORDER BY workspace_id)
         FROM effective_members WHERE user_id=?",
    )
    .bind(owner)
    .fetch_one(&mut *c.tx)
    .await?;
    let (after, until) = if let Some(cursor) = p["cursor"].as_str() {
        let raw = URL_SAFE_NO_PAD.decode(cursor).map_err(|_| reset())?;
        if raw.len() != 48 {
            return Err(reset());
        }
        let (payload, signature) = raw.split_at(16);
        cursor_mac(epoch, owner, &spaces, payload)
            .verify_slice(signature)
            .map_err(|_| reset())?;
        let start = i64::from_be_bytes(payload[..8].try_into()?);
        let end = i64::from_be_bytes(payload[8..].try_into()?);
        if start < 0 || start > end || end > high {
            return Err(reset());
        }
        (start, if start == end { high } else { end })
    } else {
        (0, high)
    };
    let limit = p["limit"].as_i64().unwrap_or(100);
    let mut events = rows!(
        c,
        "SELECT x.position,x.annotation_id,a.* FROM annotation_changes x
        LEFT JOIN personal_annotations a ON a.owner_id=x.owner_id AND a.id=x.annotation_id
        WHERE x.owner_id=? AND x.position>? AND x.position<=? ORDER BY x.position LIMIT ?",
        owner,
        after,
        until,
        limit + 1
    );
    let more = events.len() > limit as usize;
    events.truncate(limit as usize);
    let next = if more {
        events.last().unwrap()["position"].as_i64().unwrap()
    } else {
        until
    };
    let mut payload = [next.to_be_bytes(), until.to_be_bytes()].concat();
    let signature = cursor_mac(epoch, owner, &spaces, &payload)
        .finalize()
        .into_bytes();
    payload.extend_from_slice(&signature);
    let events = events
        .into_iter()
        .map(|row| {
            let id = row["annotation_id"].clone();
            if row["id"].is_null() {
                json!({"kind":"delete","id":id})
            } else {
                let annotation = row.without(&["position", "annotation_id"]);
                json!({"kind":"upsert","id":id,"annotation":annotation})
            }
        })
        .collect::<Vec<_>>();
    // 在分页期间再次修改的记录会移到上界之外，提示客户端继续拉取下一轮。
    Ok(
        json!({"events":events,"has_more":more || until < high,"next_cursor":URL_SAFE_NO_PAD.encode(payload)}),
    )
}

/// 在原写事务内登记操作，重试时只返回当前仍有权查看的版本，不缓存任何私人正文。
pub(super) async fn write(c: &mut Ctx, i: &Input) -> Result<V> {
    let owner = c.me.s("id").to_owned();
    let op = i.body["operation_id"].as_str();
    // 清除过期删除标记时更换该账号的代次，避免旧设备错过删除。
    if exec!(
        c,
        "DELETE FROM annotation_changes WHERE owner_id=? AND removed_at<unixepoch()-90*86400",
        &owner
    )
    .rows_affected()
        > 0
    {
        exec!(
            c,
            "UPDATE annotation_streams SET epoch=lower(hex(randomblob(32))) WHERE owner_id=?",
            &owner
        );
    }
    exec!(
        c,
        "DELETE FROM annotation_operations WHERE owner_id=? AND created_at<unixepoch()-90*86400",
        &owner
    );
    let Some(operation) = op else {
        return super::apply(c, i).await;
    };
    let fingerprint = digest(format!("{:?}/{}/{}", i.op, i.id, i.body));
    if let Some(old) = optional!(
        c,
        "SELECT annotation_id,fingerprint FROM annotation_operations WHERE owner_id=? AND operation_id=?",
        &owner,
        operation
    ) {
        check(
            old["fingerprint"] == fingerprint,
            409,
            "操作标识已用于不同请求",
        )?;
        if i.op == Op::DeleteAnnotation {
            return Ok(ok());
        }
        return super::get(c, &owner, old.s("annotation_id")).await;
    }
    let result = super::apply(c, i).await?;
    let id = if i.op == Op::DeleteAnnotation {
        i.id.as_str()
    } else {
        result.s("id")
    };
    exec!(
        c,
        "INSERT INTO annotation_operations(owner_id,operation_id,fingerprint,annotation_id) VALUES(?,?,?,?)",
        owner,
        operation,
        fingerprint,
        id
    );
    Ok(result)
}
