//! 项目协作室。消息和回执以 SQLite 为准，进程内通知只用于唤醒在线客户端。
use super::*;
mod images;
use std::sync::{LazyLock, Mutex};
use tokio::{io::AsyncWriteExt, sync::broadcast, time::Instant};

static STOP: LazyLock<tokio::sync::watch::Sender<bool>> =
    LazyLock::new(|| tokio::sync::watch::channel(false).0);

/// 服务退出前通知长连接结束，避免等待事件流导致重启卡住。
pub fn shutdown() {
    STOP.send_replace(true);
}

static CHANGES: LazyLock<broadcast::Sender<String>> = LazyLock::new(|| broadcast::channel(512).0);
static ONLINE: LazyLock<Mutex<HashMap<String, [usize; 2]>>> = LazyLock::new(Default::default);

/// 同一身份可以打开多个窗口。最后一条连接断开时才移除在线标记。
struct Presence {
    room: String,
    member: String,
    waiting: usize,
}

impl Presence {
    /// 长轮询表示脚本在等待，SSE 仅表示界面在线。
    fn enter(room: &str, member: &str, waiting: bool) -> Self {
        let lease = Self {
            room: room.into(),
            member: member.into(),
            waiting: usize::from(waiting),
        };
        let mut map = ONLINE.lock().unwrap();
        let count = &mut map.entry(member.into()).or_default()[lease.waiting];
        *count += 1;
        if *count == 1 {
            notify(room);
        }
        lease
    }
}
impl Drop for Presence {
    fn drop(&mut self) {
        let mut map = ONLINE.lock().unwrap();
        if let Some(counts) = map.get_mut(&self.member) {
            counts[self.waiting] -= 1;
            if counts[self.waiting] == 0 {
                notify(&self.room);
            }
            if *counts == [0, 0] {
                map.remove(&self.member);
            }
        }
    }
}

/// 仅在事务提交后广播，不在通知中携带用户内容。
pub fn notify(room: &str) {
    let _ = CHANGES.send(room.to_owned());
}

/// 项目列表与房间使用不同的订阅键，在线状态变化只唤醒房间。
pub fn notify_project(project: &str) {
    notify(&format!("project:{project}"));
}

/// 网页已读只通知本账号的其他窗口，避免每个读者都触发全项目刷新。
pub fn notify_read(project: &str, user: &str) {
    notify(&format!("read:{project}:{user}"));
}

/// 只从当前账号取身份。浏览器使用本人的空名称身份，令牌必须明确选择智能体。
async fn identity(c: &mut Ctx, i: &Input) -> Result<String> {
    let member = if i.op == Op::PublishRoomKnowledge
        || i.op == Op::SendRoomMessage
        || i.op == Op::ReadRoomThrough
        || i.op == Op::LeaveRoom
    {
        i.body.s("member_id")
    } else {
        i.params.s("member_id")
    };
    let agent = c.token.is_object();
    check(!agent || !member.is_empty(), 422, "请指定智能体成员 ID")?;
    let id = optional!(
        c,
        "SELECT id FROM room_members WHERE room_id=? AND user_id=? AND left_at IS NULL
        AND (name<>'')=? AND (?='' OR id=?)",
        i.params.s("room_id"),
        c.me.s("id"),
        agent,
        member,
        member
    )
    .ok_or_else(|| error(403, "请先以当前身份加入协作室"))?;
    Ok(id.s("id").to_owned())
}

/// 列表按当前身份计算未读和定向提及。只为已加入的身份聚合头像，
/// 在截取前九名之前统计全部有效成员，避免逐个房间请求成员列表。
async fn list(c: &mut Ctx, i: &Input) -> Result<V> {
    let name = if c.token.is_object() {
        i.params["name"].as_str().filter(|s| !s.is_empty())
    } else {
        Some("")
    };
    Ok(json!(rows!(c,"SELECT r.*,m.id AS member_id,coalesce(m.last_read,0) AS last_read,
        CASE WHEN m.id IS NOT NULL THEN (
          SELECT json_object('count',coalesce(max(total),0),
            'creator',(SELECT username FROM users WHERE id=r.created_by),
            'avatars',json_group_array(json_object('user_id',user_id,'username',username,
              'avatar',avatar,'agent',json(CASE WHEN name='' THEN 'false' ELSE 'true' END))))
          FROM (
            SELECT rm.user_id,rm.name,u.username,u.avatar,count(*) OVER () AS total
            FROM room_members rm JOIN active_room_members a ON a.id=rm.id
            JOIN users_with_avatar u ON u.id=rm.user_id
            WHERE rm.room_id=r.id ORDER BY rm.created_at,rm.id LIMIT 9
          )
        ) END AS member_preview,
        coalesce((SELECT max(position) FROM room_messages WHERE room_id=r.id),0) AS latest,
        (SELECT count(*) FROM room_messages x WHERE x.room_id=r.id AND x.position>m.last_read AND x.author_id<>m.id) AS unread,
        (SELECT count(*) FROM room_messages x WHERE x.room_id=r.id AND x.position>m.last_read AND x.author_id<>m.id
         AND m.id IN (SELECT value FROM json_each(x.mentions))) AS mention_count,
        coalesce((SELECT max(x.position) FROM room_messages x WHERE x.room_id=r.id AND x.position>m.last_read AND x.author_id<>m.id
         AND m.id IN (SELECT value FROM json_each(x.mentions))),0) AS latest_mention
        FROM rooms r LEFT JOIN room_members m ON m.room_id=r.id AND m.user_id=? AND m.name=? AND m.left_at IS NULL
        WHERE r.project_id=? ORDER BY r.archived_at IS NOT NULL,r.created_at DESC",c.me.s("id"),name,&i.id)
        .into_iter().map(|mut row|{row["mentions"]=row["mention_count"].take();row.without(&["mention_count"])}).collect::<Vec<_>>()))
}

/// 成员退出后仍保留历史消息署名，但不再接受提及。
async fn members(c: &mut Ctx, room: &str) -> Result<Vec<V>> {
    let mut rows = rows!(
        c,
        "SELECT m.id,m.user_id,u.username,u.avatar,m.name,m.duty,m.created_at,m.left_at,a.id AS active_id FROM room_members m
        LEFT JOIN active_room_members a ON a.id=m.id
        JOIN users_with_avatar u ON u.id=m.user_id WHERE m.room_id=? ORDER BY m.created_at",
        room
    );
    let map = ONLINE.lock().unwrap();
    for row in &mut rows {
        let counts = map.get(row.s("id")).copied().unwrap_or_default();
        let active = !row["active_id"].take().is_null();
        row.as_object_mut().unwrap().remove("active_id");
        row["active"] = json!(active);
        row["online"] = json!(active && counts != [0, 0]);
        row["waiting"] = json!(active && counts[1] > 0);
    }
    Ok(rows)
}

/// 房间名在项目内唯一，退出再加入恢复原身份与已读位置。
async fn join(c: &mut Ctx, i: &Input) -> Result<V> {
    let room = i.params.s("room_id");
    let name = i.body.s("name");
    valid(name.is_empty() == c.token.is_null())?;
    let m=one!(c,"INSERT INTO room_members(id,room_id,user_id,name,duty,created_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(room_id,user_id,name) DO UPDATE SET left_at=NULL,duty=excluded.duty RETURNING id",
        uid(),room,c.me.s("id"),name,i.body.s("duty").trim(),now());
    members(c, room)
        .await?
        .into_iter()
        .find(|v| v["id"] == m["id"])
        .context("加入协作室失败")
}

// 根据文章关联识别新旧回执，避免误判普通发言。
const MESSAGES: &str =
    "SELECT CASE WHEN x.document_id IS NULL THEN 'message' ELSE 'receipt' END AS kind,x.id,x.room_id,x.document_id,x.revision_id,x.position,x.author_id,x.content,(SELECT json_group_array(a.id ORDER BY ordinal) FROM room_images a WHERE a.message_id=x.id) AS image_ids,x.mentions,x.article_refs,x.reply_to,x.created_at,
    q.author_id AS reply_author_id,substr(q.content,1,180) AS reply_content FROM room_messages x LEFT JOIN room_messages q
    ON q.room_id=x.room_id AND q.id=x.reply_to WHERE x.room_id=?";

/// 只按房间位置分页。补读和确认分离，网络中断不会丢失未处理消息。
async fn page(c: &mut Ctx, i: &Input, member: &str, archived: bool) -> Result<V> {
    let room = i.params.s("room_id");
    let before = i.params["before"].as_i64();
    let after = i.params["after"].as_i64();
    valid(before.is_none() || (after.is_none() && i.params["wait"].as_i64().unwrap_or(0) == 0))?;
    // 来源回查不推进已读位置，只返回明确选择的消息。
    if let Some(raw) = i.params["positions"].as_str() {
        valid(before.is_none() && after.is_none() && i.params.get("wait").is_none())?;
        let ids = raw
            .split(',')
            .map(str::parse::<i64>)
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| error(422, "消息序号无效"))?;
        valid(!ids.is_empty() && ids.len() <= 50)?;
        let mut items = rows!(
            c,
            &format!(
                "{MESSAGES} AND x.document_id IS NULL AND x.position IN (SELECT value FROM json_each(?)) ORDER BY x.position"
            ),
            room,
            json!(ids).to_string()
        );
        // 引用摘要可能来自未选消息，精确回查时不额外带出原文。
        for item in &mut items {
            item["reply_content"] = V::Null;
        }
        check(
            items.len() == ids.len(),
            422,
            "来源消息不可用或包含系统回执",
        )?;
        return Ok(
            json!({"next_cursor": items.last().unwrap()["position"],"items":items,"has_more":false,"archived":archived}),
        );
    }
    let cursor = match before.or(after) {
        Some(n) => n,
        None => count!(c, "SELECT last_read FROM room_members WHERE id=?", member),
    };
    let order = if before.is_some() {
        "< ? ORDER BY x.position DESC"
    } else {
        "> ? ORDER BY x.position"
    };
    let mut items = rows!(
        c,
        &format!("{MESSAGES} AND x.position {order} LIMIT 51"),
        room,
        cursor
    );
    let more = items.len() > 50;
    items.truncate(50);
    if before.is_some() {
        items.reverse();
    }
    let next = items
        .last()
        .and_then(|x| x["position"].as_i64())
        .unwrap_or(cursor);
    Ok(json!({"items":items,"next_cursor":next,"has_more":more,"archived":archived}))
}

/// 比较原始引用意图，避免重试时重新解析已经变化的最新版本。
fn same_references(saved: &[V], requested: &[V]) -> bool {
    saved.len() == requested.len()
        && saved.iter().zip(requested).all(|(old, new)| {
            ["document_id", "start", "end"]
                .iter()
                .all(|k| old[*k] == new[*k])
                && if old["fixed"] == true {
                    old["revision_id"] == new["revision_id"]
                } else {
                    new["revision_id"].is_null()
                }
        })
}

/// 同一写事务中校验项目、修订归属和有序区间，标题与版本号仅取自数据库。
async fn freeze_references(
    c: &mut Ctx,
    project: &str,
    content: &str,
    refs: &[V],
) -> Result<Vec<V>> {
    if refs.is_empty() {
        return Ok(vec![]);
    }
    c.require("read")?;
    let units: Vec<_> = content.encode_utf16().collect();
    let mut last = 0;
    let mut result = Vec::with_capacity(refs.len());
    for item in refs {
        let start = item["start"].as_u64().unwrap_or(u64::MAX) as usize;
        let end = item["end"].as_u64().unwrap_or(u64::MAX) as usize;
        check(
            start >= last
                && start < end
                && end <= units.len()
                && String::from_utf16(&units[start..end]).is_ok(),
            422,
            "文章引用位置无效",
        )?;
        last = end;
        let doc = item.s("document_id");
        let fixed = item["revision_id"].as_str();
        let mut row = optional!(
            c,
            "SELECT r.document_id,r.id AS revision_id,r.title,r.revision_number
             FROM documents d JOIN document_revisions r ON r.document_id=d.id
             AND r.id=coalesce(?,d.current_revision_id)
             WHERE d.id=? AND d.project_id=? AND d.deleted_at IS NULL",
            fixed,
            doc,
            project
        )
        .ok_or_else(|| error(422, "只能引用当前项目中可用的文章和修订"))?;
        row["start"] = json!(start);
        row["end"] = json!(end);
        row["fixed"] = json!(fixed.is_some());
        result.push(row);
    }
    Ok(result)
}

/// BEGIN IMMEDIATE 串行化房间内的序号分配。相同操作标识只接受相同消息。
async fn send(c: &mut Ctx, i: &Input, member: &str, archived: bool) -> Result<V> {
    let b = &i.body;
    let room = i.params.s("room_id");
    let label = format!("[{} 张图片]", b.list("image_ids").len());
    let content = if b.s("content").trim().is_empty() && !b.list("image_ids").is_empty() {
        &label
    } else {
        b.s("content").trim()
    };
    valid(!content.is_empty())?;
    let mentions = b.list("mentions");
    let key = b.s("operation_id");
    if let Some(old) = optional!(
        c,
        &format!("{MESSAGES} AND x.author_id=? AND x.operation_id=?"),
        room,
        member,
        key
    ) {
        check(
            old["document_id"].is_null()
                && old["content"] == content
                && old.list("image_ids") == b.list("image_ids")
                && same_references(old.list("article_refs"), b.list("article_refs"))
                && old["mentions"] == json!(mentions)
                && old["reply_to"] == b["reply_to"],
            409,
            "该操作标识已用于其他消息",
        )?;
        return Ok(old);
    }
    check(!archived, 409, "协作室已归档，只能查看历史消息")?;
    if let Some(reply) = b["reply_to"].as_str() {
        valid(
            count!(
                c,
                "SELECT count(*) FROM room_messages WHERE room_id=? AND id=? AND document_id IS NULL",
                room,
                reply
            ) == 1,
        )?;
    }
    let ids = json!(mentions).to_string();
    valid(
        count!(
            c,
            "SELECT count(*) FROM active_room_members WHERE room_id=?
        AND id IN (SELECT value FROM json_each(?))",
            room,
            &ids
        ) == mentions.len() as i64,
    )?;
    let refs = freeze_references(c, &i.id, content, b.list("article_refs")).await?;
    let id = uid();
    exec!(c,"INSERT INTO room_messages(id,room_id,position,author_id,operation_id,content,mentions,reply_to,article_refs,created_at)
        SELECT ?,?,coalesce(max(position),0)+1,?,?,?,?,?,?,? FROM room_messages WHERE room_id=?",
        &id,room,member,key,content,ids,b["reply_to"].as_str(),json!(refs).to_string(),now(),room);
    images::bind(c, i, member, &id).await?;
    Ok(one!(c, &format!("{MESSAGES} AND x.id=?"), room, id))
}

/// 房间操作同时校验路径中的项目、账号角色、令牌范围和成员身份。
pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let manage = matches!(
        i.op,
        Op::CreateRoom | Op::ArchiveRoom | Op::UnarchiveRoom | Op::DeleteRoom
    );
    let project = c
        .project(
            &i.id,
            if manage
                || matches!(
                    i.op,
                    Op::UploadRoomImage
                        | Op::SaveRoomImage
                        | Op::SendRoomMessage
                        | Op::PublishRoomKnowledge
                )
            {
                "editor"
            } else {
                "viewer"
            },
            false,
        )
        .await?;
    if i.op == Op::ProjectRoomEvents {
        return Ok(ok());
    }
    if i.op == Op::Rooms {
        return list(c, i).await;
    }
    if i.op == Op::CreateRoom {
        let mut row = c
            .insert(
                "rooms",
                json!({"project_id":i.id,"name":i.body["name"],"created_by":c.me["id"]}),
            )
            .await?;
        c.audit("room_created", row.s("name"), row.s("id")).await?;
        row["latest"] = json!(0);
        row["last_read"] = json!(0);
        row["unread"] = json!(0);
        row["mentions"] = json!(0);
        row["latest_mention"] = json!(0);
        row["member_id"] = V::Null;
        row["member_preview"] = V::Null;
        row["archived_at"] = V::Null;
        return Ok(row);
    }
    let room = i.params.s("room_id");
    let r = one!(
        c,
        "SELECT * FROM rooms WHERE id=? AND project_id=?",
        room,
        &i.id
    );
    let archived = !r["archived_at"].is_null();
    match i.op {
        Op::JoinRoom => return join(c, i).await,
        Op::DeleteRoom => {
            // 永久删除只允许网页登录。成员与消息由外键级联清理，知识文章独立保留。
            c.access(project.s("workspace_id"), "owner").await?;
            check(archived, 409, "请先归档协作室")?;
            check(i.body.s("name") == r.s("name"), 422, "协作室名称不匹配")?;
            for a in rows!(c, "SELECT id FROM room_images WHERE room_id=?", room) {
                c.files.deleted.push(files::path(&c.cfg.data, a.s("id"))?);
            }
            exec!(c, "DELETE FROM rooms WHERE id=?", room);
            c.audit("room_deleted", r.s("name"), room).await?;
            return Ok(ok());
        }
        Op::ArchiveRoom | Op::UnarchiveRoom => {
            if r["created_by"] != c.me["id"] {
                c.access(project.s("workspace_id"), "owner").await?;
            }
            let archive = i.op == Op::ArchiveRoom;
            if archive != archived {
                exec!(
                    c,
                    "UPDATE rooms SET archived_at=? WHERE id=?",
                    archive.then(now),
                    room
                );
                c.audit(
                    if archive {
                        "room_archived"
                    } else {
                        "room_unarchived"
                    },
                    r.s("name"),
                    room,
                )
                .await?;
            }
            return Ok(ok());
        }
        _ => {}
    }
    let member = identity(c, i).await?;
    match i.op {
        Op::UploadRoomImage => {
            check(!archived, 409, "协作室已归档")?;
            images::upload(c, i, &member).await
        }
        Op::RoomImages => images::list(c, i).await,
        Op::ReadRoomImage => images::get(c, i).await,
        Op::SaveRoomImage => images::copy(c, i, i.params.s("image_id"), None).await,
        Op::LeaveRoom => {
            exec!(
                c,
                "UPDATE room_members SET left_at=? WHERE id=?",
                now(),
                &member
            );
            Ok(ok())
        }
        Op::RoomMembers => Ok(json!(members(c, room).await?)),
        Op::ReadRoomThrough => {
            let pos = i.body["position"].as_i64().context("回执位置无效")?;
            valid(
                pos == 0
                    || count!(
                        c,
                        "SELECT count(*) FROM room_messages WHERE room_id=? AND position=?",
                        room,
                        pos
                    ) == 1,
            )?;
            exec!(
                c,
                "UPDATE room_members SET last_read=max(last_read,?) WHERE id=?",
                pos,
                member
            );
            Ok(ok())
        }
        Op::PublishRoomKnowledge => Box::pin(publish(c, i, &member, archived)).await,
        Op::SendRoomMessage => send(c, i, &member, archived).await,
        Op::RoomMessages => page(c, i, &member, archived).await,
        Op::RoomEvents => Ok(ok()),
        _ => unreachable!(),
    }
}

/// 按订阅键等待变更，缓冲溢出时回库核对，避免漏读。
async fn changed(rx: &mut broadcast::Receiver<String>, key: &str, read_key: Option<&str>) {
    loop {
        match rx.recv().await {
            Ok(id) if id != key && Some(id.as_str()) != read_key => continue,
            _ => return,
        }
    }
}

/// 每次醒来重新检查令牌、会话与项目权限，等待期间不占用连接池。
async fn refresh(app: &App, i: &Input) -> Result<V> {
    let mut c = api::context(app, false).await?;
    auth::authenticate(&mut c, i, false).await?;
    let value = handle(&mut c, i).await?;
    c.tx.commit().await?;
    Ok(value)
}

/// SSE 仅发送刷新信号，数据仍通过受权限保护的分页接口读取。
async fn events(
    app: App,
    i: Input,
    mut rx: broadcast::Receiver<String>,
    lease: Option<Presence>,
    read_key: Option<String>,
    mut writer: tokio::io::DuplexStream,
) {
    let mut stop = STOP.subscribe();
    // 项目订阅不占用房间在线身份，连接中断时同步释放房间租约。
    let key = lease
        .as_ref()
        .map_or_else(|| format!("project:{}", i.id), |l| l.room.clone());
    let mut update = true;
    while !*stop.borrow_and_update() {
        let frame = if update {
            b"data: refresh\n\n".as_slice()
        } else {
            b": keep-alive\n\n"
        };
        if !matches!(
            tokio::time::timeout(Duration::from_secs(5), writer.write_all(frame)).await,
            Ok(Ok(()))
        ) {
            break;
        }
        update = tokio::select! {
            _=stop.changed()=>break,
            _=changed(&mut rx,&key,read_key.as_deref())=>true,
            _=tokio::time::sleep(Duration::from_secs(10))=>false,
        };
        if refresh(&app, &i).await.is_err() {
            let _ = writer.write_all(b"event: revoked\ndata: stop\n\n").await;
            break;
        }
    }
}

/// 先订阅再读快照，避免查询和开始等待之间出现空隙。
pub async fn listen(app: App, mut c: Ctx, i: Input) -> Result<Response> {
    let room = i.params.s("room_id");
    let mut rx = CHANGES.subscribe();
    let mut result = handle(&mut c, &i).await?;
    let member = if i.op == Op::ProjectRoomEvents {
        None
    } else {
        Some(identity(&mut c, &i).await?)
    };
    c.tx.commit().await?;
    if matches!(i.op, Op::RoomEvents | Op::ProjectRoomEvents) {
        let lease = member.as_deref().map(|id| Presence::enter(room, id, false));
        let (reader, writer) = tokio::io::duplex(1024);
        let read_key = lease
            .is_none()
            .then(|| format!("read:{}:{}", i.id, c.me.s("id")));
        tokio::spawn(events(app, i, rx, lease, read_key, writer));
        return Ok((
            [
                ("content-type", "text/event-stream"),
                ("x-accel-buffering", "no"),
            ],
            Body::from_stream(tokio_util::io::ReaderStream::new(reader)),
        )
            .into_response());
    }
    let member = member.context("缺少协作室成员身份")?;
    let deadline = Instant::now() + Duration::from_secs(i.params["wait"].as_u64().unwrap_or(0));
    let mut lease = None;
    let mut stop = STOP.subscribe();
    while result.list("items").is_empty() && result["archived"] != true && Instant::now() < deadline
    {
        lease.get_or_insert_with(|| Presence::enter(room, &member, true));
        let next = deadline.min(Instant::now() + Duration::from_secs(3));
        if *stop.borrow_and_update() {
            break;
        }
        tokio::select! {
            _=stop.changed()=>break,
            _=tokio::time::timeout_at(next, changed(&mut rx, room, None))=>()
        }
        result = refresh(&app, &i).await?;
    }
    Ok(Json(result).into_response())
}

/// 文章与房间回执共用事务。只提交用户核准的文字，不自动发布原始对话。
async fn publish(c: &mut Ctx, i: &Input, member: &str, archived: bool) -> Result<V> {
    let b = &i.body;
    let room = i.params.s("room_id");
    let key = b.s("operation_id");
    let hash = digest(b.to_string());
    let target = b["document_id"].as_str();
    c.require(if target.is_some() {
        "doc:update"
    } else {
        "doc:create"
    })?;
    if let Some(old) = optional!(
        c,
        "SELECT id,publish_hash FROM room_messages WHERE author_id=? AND operation_id=?",
        member,
        key
    ) {
        check(old["publish_hash"] == hash, 409, "该操作标识已用于其他内容")?;
        return Ok(one!(
            c,
            &format!("{MESSAGES} AND x.id=?"),
            room,
            old.s("id")
        ));
    }
    check(!archived, 409, "协作室已归档")?;
    let positions = b["positions"].to_string();
    valid(
        !b.s("content").trim().is_empty()
            && count!(
                c,
                "SELECT count(*) FROM room_messages WHERE room_id=? AND document_id IS NULL AND position IN (SELECT value FROM json_each(?))",
                room,
                &positions
            ) == b.list("positions").len() as i64,
    )?;
    let mut numbers: Vec<_> = b.list("positions").iter().filter_map(V::as_i64).collect();
    numbers.sort_unstable();
    let csv = numbers
        .iter()
        .map(i64::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let mut body = b.s("content").trim().to_owned();
    for key in b.list("image_ids") {
        let image = images::copy(c, i, key.as_str().context("image")?, Some(&positions)).await?;
        body.push_str(&format!("\n\n![协作室图片]({})", image.s("url")));
    }
    let content = format!(
        "{}\n\n> 来源：[协作室讨论 · 消息 {}](/#/rooms/{}?positions={})",
        body, csv, room, csv
    );
    let mut payload = json!({"content":content,"change_summary":"整理协作室讨论"});
    let doc = if let Some(id) = target {
        valid(
            b.get("folder_id").is_none()
                && b.get("title").is_none()
                && b.get("base_revision_id").is_some(),
        )?;
        let d = c.doc(id, "editor").await?;
        check(d["project_id"] == i.id, 404, "文章不在当前项目")?;
        let old = c.revision(id, d.s("current_revision_id")).await?;
        payload["title"] = old["title"].clone();
        payload["content"] = json!(format!("{}\n\n{}", old.s("content"), content));
        payload["base_revision_id"] = b["base_revision_id"].clone();
        d
    } else {
        valid(b.get("base_revision_id").is_none())?;
        payload["title"] = b["title"].clone();
        payload["folder_id"] = b["folder_id"].clone();
        knowledge::new_doc(c, &i.id).await?
    };
    api::validate("Save", &payload)?;
    let result = knowledge::save_as(c, doc, &payload, None, Some("room_published")).await?;
    let id = uid();
    let text = format!(
        "已整理为《{}》R{} · 来源消息 {}",
        result.s("title"),
        result["revision_number"],
        positions
    );
    exec!(c,"INSERT INTO room_messages(id,room_id,position,author_id,operation_id,content,mentions,document_id,revision_id,publish_hash,created_at)
        SELECT ?,?,coalesce(max(position),0)+1,?,?,?,'[]',?,?,?,? FROM room_messages WHERE room_id=?",
        &id,room,member,key,text,result.s("id"),result.s("current_revision_id"),hash,now(),room);
    Ok(one!(c, &format!("{MESSAGES} AND x.id=?"), room, id))
}
