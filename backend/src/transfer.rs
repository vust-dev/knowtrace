use super::*;
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
};
use tempfile::NamedTempFile;
use zip::{ZipArchive, ZipWriter};

const TABLES: &[&str] = &[
    "users",
    "appearance_preferences",
    "user_avatars",
    "user_badges",
    "workspaces",
    "user_default_workspaces",
    "members",
    "projects",
    "workspace_default_projects",
    "knowledge_folders",
    "documents",
    "document_revisions",
    "document_activity",
    "context_entries",
    "context_history",
    "knowledge_rules",
    "rooms",
    "room_members",
    "room_messages",
    "room_images",
    "annotations",
    "document_feedback",
    "attachments",
    "memos",
    "drafts",
    "roles",
    "role_grants",
    "role_users",
    "system_config",
    "cleanup_policies",
    "audit_logs",
];
const FORMAT: &str = "knowtrace-instance-v1";
const MAX_ROW: u64 = 64 * 1024 * 1024;

/// 旧快照和协作室图片使用逻辑路径，项目原件通过内部物理键读取。
fn original(data: &Path, a: &V) -> Result<PathBuf> {
    match a["blob_id"].as_str() {
        Some(id) => files::blobs::path(data, id),
        None => files::path(data, a.s("id")),
    }
}

fn checked_copy(mut reader: impl Read, mut out: impl Write, a: &V) -> Result<Vec<u8>> {
    let mut buf = [0; 65536];
    let mut sha = Sha256::new();
    let mut size = 0;
    let mut head = Vec::new();
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        head.extend(buf[..n].iter().take(12 - head.len()));
        out.write_all(&buf[..n])?;
        sha.update(&buf[..n]);
        size += n;
    }
    check(
        a["size"] == size && a["sha256"] == format!("{:x}", sha.finalize()),
        400,
        "附件大小或校验和不匹配",
    )?;
    Ok(head)
}

pub async fn snapshot(cfg: &Config, path: &Path, restore: bool) -> Result<()> {
    snapshot_inner(cfg, path, restore, false).await
}

/// 在线异地备份沿用附件校验，但保留令牌与授权关系。
pub async fn webdav_snapshot(cfg: &Config, path: &Path) -> Result<()> {
    snapshot_inner(cfg, path, false, true).await
}

/// 在同一写锁内生成数据库与附件的一致副本。
async fn snapshot_inner(cfg: &Config, path: &Path, restore: bool, webdav: bool) -> Result<()> {
    let (src, dest) = if restore {
        (path, cfg.data.as_path())
    } else {
        (cfg.data.as_path(), path)
    };
    let src = fs::canonicalize(src)?;
    let dest = std::env::current_dir()?.join(dest);
    let parent = dest.parent().context("目标目录无效")?;
    anyhow::ensure!(
        src.join("knowtrace.db").is_file() && !dest.exists(),
        "需要已有数据库与尚不存在的目标目录"
    );
    fs::create_dir_all(parent)?;
    anyhow::ensure!(
        webdav || !fs::canonicalize(parent)?.starts_with(&src),
        "备份目录必须独立"
    );
    let temp = tempfile::tempdir_in(parent)?;
    let stage = temp.path().join("snapshot");
    fs::create_dir(&stage)?;
    #[cfg(unix)]
    fs::set_permissions(&stage, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    let pool = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(src.join("knowtrace.db"))
            .busy_timeout(Duration::from_millis(cfg.busy_timeout_ms)),
    )
    .await?;
    let mut lock = pool.begin_with("BEGIN IMMEDIATE").await?;
    let target = stage.join("knowtrace.db");
    sqlx::query("VACUUM INTO ?")
        .bind(target.to_str().context("path")?)
        .execute(&pool)
        .await?;
    let copy = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(&target)
            .collation("kt_name", names::compare),
    )
    .await?;
    anyhow::ensure!(
        sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
            .fetch_one(&copy)
            .await?
            == "ok"
            && sqlx::query("PRAGMA foreign_key_check")
                .fetch_optional(&copy)
                .await?
                .is_none(),
        "数据库完整性检查失败"
    );
    let has_images = sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='room_images'",
    )
    .fetch_one(&copy)
    .await?
        > 0;
    // 离线快照仍按逻辑 ID 展开，支持旧库和未完成原件迁移的库。
    let has_blobs = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='attachment_blobs')",
    )
    .fetch_one(&copy)
    .await?;
    let mut files_sql = if has_blobs {
        "SELECT id,size,sha256,blob_id FROM attachments"
    } else {
        "SELECT id,size,sha256,NULL AS blob_id FROM attachments"
    }
    .to_owned();
    if has_images {
        files_sql.push_str(" UNION ALL SELECT id,size,sha256,NULL FROM room_images");
    }
    for row in sqlx::query(&files_sql).fetch_all(&copy).await? {
        let a = db::row_json(row)?;
        let key = a.s("id");
        let dst = files::path(&stage, key)?;
        fs::create_dir_all(dst.parent().unwrap())?;
        checked_copy(File::open(original(&src, &a)?)?, File::create_new(dst)?, &a)?;
    }
    if has_blobs {
        sqlx::raw_sql("UPDATE attachments SET blob_id=NULL; DELETE FROM attachment_blobs; DELETE FROM attachment_legacy_cleanup;")
            .execute(&copy)
            .await?;
        if restore {
            files::blobs::initialize(&copy, &stage).await?;
        }
    }
    if src.join("share.key").is_file() {
        fs::copy(src.join("share.key"), stage.join("share.key"))?;
    }
    let mut conn = copy.acquire().await?;
    sqlx::query("PRAGMA secure_delete=ON")
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM sessions")
        .execute(&mut *conn)
        .await?;
    // 快照成为独立实例后，原设备必须丢弃旧游标并重新获取本人数据。
    if sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='annotation_streams'",
    )
    .fetch_one(&mut *conn)
    .await?
        > 0
    {
        sqlx::query("UPDATE annotation_streams SET epoch=lower(hex(randomblob(32)))")
            .execute(&mut *conn)
            .await?;
    }
    if sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='context_epoch'",
    )
    .fetch_one(&mut *conn)
    .await?
        > 0
    {
        sqlx::query("UPDATE context_epoch SET epoch=lower(hex(randomblob(32)))")
            .execute(&mut *conn)
            .await?;
    }
    drop(conn);
    if !webdav {
        sqlx::query("DELETE FROM access_tokens")
            .execute(&copy)
            .await?;
        let log = sqlx::query(
        "INSERT INTO audit_logs(id,created_at,actor,action,target) VALUES(?,?,'CLI',?,'instance')",
    )
    .bind(uid())
    .bind(now())
    .bind(if restore { "restore" } else { "backup" });
        if restore {
            names::inspect_existing(&copy).await;
            log.execute(&copy).await?;
        } else {
            log.execute(&mut *lock).await?;
        }
    }
    copy.close().await;
    lock.commit().await?;
    pool.close().await;
    fs::rename(stage, dest)?;
    Ok(())
}

async fn export(c: &mut Ctx) -> Result<V> {
    c.admin()?;
    let file = NamedTempFile::new_in(&c.cfg.data)?;
    let mut z = ZipWriter::new(file.reopen()?);
    let mut counts = json!({});
    let mut sha = Sha256::new();
    z.start_file("records.jsonl", files::options())?;
    for &table in TABLES {
        let mut n = 0;
        let mut cursor = 0i64;
        loop {
            let batch = rows!(
                c,
                &format!(
                    "SELECT rowid AS cursor,* FROM {table} WHERE rowid>? ORDER BY rowid LIMIT 32"
                ),
                cursor
            );
            if batch.is_empty() {
                break;
            }
            for row in batch {
                cursor = row["cursor"].as_i64().context("cursor")?;
                let mut line = serde_json::to_vec(&(table, row.without(&["cursor", "blob_id"])))?;
                line.push(b'\n');
                check(
                    line.len() <= MAX_ROW as usize,
                    400,
                    "单条记录过大，无法导出",
                )?;
                z.write_all(&line)?;
                sha.update(line);
                n += 1;
            }
        }
        counts[table] = json!(n);
    }
    for a in rows!(
        c,
        "SELECT id,size,sha256,blob_id FROM attachments UNION ALL SELECT id,size,sha256,NULL FROM room_images"
    ) {
        let key = a.s("id");
        z.start_file(format!("attachments/{key}"), files::options())?;
        checked_copy(File::open(original(&c.cfg.data, &a)?)?, &mut z, &a)?;
    }
    z.start_file("manifest.json", files::options())?;
    serde_json::to_writer(
        &mut z,
        &json!({
            "format": FORMAT,
            "counts": counts,
            "sha256": format!("{:x}",sha.finalize()),
            "created_at": now()
        }),
    )?;
    let size = z.finish()?.metadata()?.len();
    check(
        size <= (c.cfg.max_transfer_size_mb as u64) * 1024 * 1024,
        413,
        "迁移包过大",
    )?;
    c.audit("instance_export", "全站迁移包", "").await?;
    files::archive(c, file, &format!("knowtrace-{}.zip", &now()[..10]))
}

fn validate(table: &str, row: &mut V, columns: &[V]) -> Result<()> {
    let obj = row.as_object_mut().context("row")?;
    if matches!(table, "workspaces" | "projects") {
        // v0.3.0 及更早的全站迁移包没有描述字段。
        let description = obj.entry("description").or_insert(json!(""));
        valid(
            description
                .as_str()
                .is_some_and(|s| s.chars().count() <= 500),
        )?;
    }
    match table {
        "attachments" => {
            // 迁移包不得指定内部物理键，校验实际内容后重新建立项目内关联。
            valid(obj.insert("blob_id".into(), V::Null).is_none())?;
        }
        "documents" => {
            obj.entry("sort_order").or_insert(json!(0));
        }
        "knowledge_rules" => {
            api::validate("SharingRule", &V::Object(obj.clone()))?;
        }
        "room_messages" => {
            obj.entry("article_refs").or_insert(json!([]));
        }
        "document_revisions" => {
            obj.entry("from_memo").or_insert(json!(false));
        }
        "drafts" => {
            obj.entry("version").or_insert(json!(1));
        }
        "user_badges" => {
            obj.entry("worn").or_insert(V::Null);
        }
        "users" => {
            obj.entry("deleted_at").or_insert(V::Null);
        }
        "workspaces" => {
            obj.entry("sharing_enabled").or_insert(json!(false));
        }
        "audit_logs" => {
            for key in [
                "actor_id",
                "client_ip",
                "request_id",
                "context",
                "audit_only",
                "source_kind",
                "source_token_id",
                "source_token_name",
                "revision_id",
            ] {
                obj.entry(key).or_insert(V::Null);
            }
        }
        "system_config" => {
            obj.entry("attachment_extensions").or_insert(V::Null);
            obj.entry("min_password_length").or_insert(json!(5));
            obj.entry("reject_weak_passwords").or_insert(json!(true));
            obj.entry("public_url").or_insert(json!(""));
            obj.entry("max_share_days").or_insert(json!(30));
            for key in [
                "festivals_enabled",
                "share_branding_enabled",
                "profiles_enabled",
                "badges_enabled",
                "feedback_enabled",
            ] {
                obj.entry(key).or_insert(json!(true));
            }
            obj.entry("reference_new_tab").or_insert(json!(true));
        }
        _ => (),
    }
    valid(obj.len() == columns.len())?;
    for col in columns {
        let name = col.s("name");
        let v = obj.get(name).context("column")?;
        if v.is_null() && col["notnull"] == 0 {
            continue;
        }
        valid(match col.s("type") {
            "BOOLEAN" => v.is_boolean(),
            "INTEGER" => v.is_i64(),
            "JSON" if matches!(name, "body" | "context") => v.is_object(),
            "JSON" => v.is_array(),
            _ => v.is_string(),
        })?;
    }
    if table == "cleanup_policies" {
        valid(row["id"] == "global")?;
        return api::validate("CleanupPolicy", row);
    }
    if table == "system_config" {
        valid(row["id"] == "limits")?;
        system::origin(row.s("public_url"))?;
        if row["attachment_extensions"].is_null() {
            row["attachment_extensions"] = json!(files::DEFAULT_EXTENSIONS);
        }
        valid(
            row.get("max_upload_size_mb").is_some() && row.get("session_expire_hours").is_some(),
        )?;
        api::validate("Limits", row)?;
        row["attachment_extensions"] =
            json!(files::normalize_extensions(&row["attachment_extensions"])?);
        return Ok(());
    }
    valid(uuid::Uuid::parse_str(row.s("id")).is_ok_and(|id| id.to_string() == row["id"]))?;
    match table {
        "audit_logs" if !row["context"].is_null() => {
            api::validate(
                match row.s("action") {
                    "project_transferred" => "ProjectTransferDetails",
                    "token_updated" => "TokenAuditContext",
                    _ => "ShareAuditContext",
                },
                &row["context"],
            )?;
        }
        "user_badges" => valid(contributions::valid_badge(row.s("badge")))?,
        "appearance_preferences" => api::validate("Appearance", &row["body"])?,
        "user_avatars" => avatars::validate_import(row)?,
        "users" if row["deleted_at"].is_null() => valid(auth::safe_hash(row.s("password_hash")))?,
        "users" => valid(
            !row.s("deleted_at").is_empty()
                && row["is_active"] == false
                && row["is_admin"] == false
                && row["password_hash"] == "",
        )?,
        "document_revisions" => check(
            digest(row.s("content")) == row["content_hash"],
            400,
            "文章版本校验失败",
        )?,
        "documents" => {
            valid(row.list("tags").iter().all(V::is_string))?;
            for link in row.list("links") {
                api::validate("Link", link)?;
            }
        }
        "drafts" => api::validate("Save", &row["body"])?,
        "members" | "role_grants" => valid(matches!(
            row[if table == "members" { "role" } else { "level" }].as_str(),
            Some("viewer" | "editor" | "owner")
        ))?,
        _ => (),
    }
    Ok(())
}

async fn import(c: &mut Ctx, file: &NamedTempFile) -> Result<V> {
    let mut z = ZipArchive::new(file.reopen()?)?;
    let mut total = 0u64;
    let mut names = HashSet::new();
    for n in 0..z.len() {
        let f = z.by_index(n)?;
        total = total.checked_add(f.size()).context("length")?;
        valid(
            names.insert(f.name().to_owned())
                && f.size() == f.compressed_size()
                && f.compression() == zip::CompressionMethod::Stored
                && total <= c.cfg.max_transfer_size_mb as u64 * 1024 * 1024,
        )?;
    }
    let manifest: V = {
        let m = z.by_name("manifest.json")?;
        valid(m.size() <= 65536)?;
        serde_json::from_reader(m)?
    };
    valid(manifest["format"] == FORMAT)?;
    let mut manifest = manifest;
    for key in [
        "appearance_preferences",
        "user_default_workspaces",
        "workspace_default_projects",
        "user_avatars",
        "user_badges",
        "document_activity",
        "context_entries",
        "context_history",
        "knowledge_rules",
        "rooms",
        "room_members",
        "room_messages",
        "room_images",
        "annotations",
        "document_feedback",
        "cleanup_policies",
    ] {
        manifest["counts"]
            .as_object_mut()
            .context("missing counts")?
            .entry(key)
            .or_insert(json!(0));
    }
    let mut columns = HashMap::new();
    let mut counts = json!({});
    for &name in TABLES {
        columns.insert(name, rows!(c, &format!("PRAGMA table_info({name})")));
        counts[name] = json!(0);
    }
    exec!(c, "PRAGMA defer_foreign_keys=ON");
    exec!(
        c,
        "UPDATE cleanup_runs SET scheduled_from=?,last_result=NULL",
        now()
    );
    let mut sha = Sha256::new();
    {
        let mut records = BufReader::new(z.by_name("records.jsonl")?);
        loop {
            let mut line = vec![];
            let n = records
                .by_ref()
                .take(MAX_ROW + 1)
                .read_until(b'\n', &mut line)?;
            if n == 0 {
                break;
            }
            valid(n as u64 <= MAX_ROW)?;
            sha.update(&line);
            let (name, mut row): (String, V) = serde_json::from_slice(&line)?;
            validate(
                &name,
                &mut row,
                columns.get(name.as_str()).context("table")?,
            )?;
            c.insert(&name, row).await?;
            counts[&name] = json!(counts[&name].as_u64().unwrap() + 1);
        }
    }
    memory::validate_import(c).await?;
    // 迁移包中的个人默认项不能指向别的空间、回收站或已删除的账号。
    valid(count!(c, "SELECT count(*) FROM workspace_default_projects d
        JOIN projects p ON p.id=d.project_id JOIN users u ON u.id=d.user_id
        WHERE p.workspace_id<>d.workspace_id OR p.deleted_at IS NOT NULL OR u.deleted_at IS NOT NULL") == 0)?;
    check(
        manifest["counts"] == counts && manifest["sha256"] == format!("{:x}", sha.finalize()),
        400,
        "迁移包数据校验失败",
    )?;
    valid(
        count!(c, "SELECT count(*) FROM users WHERE is_admin AND is_active") > 0
            && optional!(c, "PRAGMA foreign_key_check").is_none(),
    )?;
    valid(
        count!(
            c,
            "SELECT count(*)
                FROM users u
                WHERE u.deleted_at IS NOT NULL
                AND (EXISTS (SELECT 1
                FROM user_default_workspaces
                WHERE user_id=u.id) OR EXISTS (SELECT 1
                FROM members
                WHERE user_id=u.id) OR EXISTS (SELECT 1
                FROM role_users
                WHERE user_id=u.id) OR EXISTS (SELECT 1
                FROM drafts
                WHERE created_by=u.id))"
        ) == 0,
    )?;
    valid(
        count!(
            c,
            "SELECT count(*)
                FROM documents d
                WHERE NOT EXISTS (SELECT 1
                FROM document_revisions r
                WHERE r.id=d.current_revision_id
                AND r.document_id=d.id)"
        ) == 0,
    )?;
    // 缺少稳定操作人 ID 的旧记录仅供管理员审计，不按同名账号补认。
    let attachments = rows!(
        c,
        "SELECT id,size,sha256,original_filename,content_type,project_id FROM attachments UNION ALL SELECT id,size,sha256,original_filename,content_type,NULL FROM room_images"
    );
    valid(z.len() == attachments.len() + 2)?;
    for a in attachments {
        let id = a.s("id");
        let temp = NamedTempFile::new_in(&c.cfg.data)?;
        let head = checked_copy(z.by_name(&format!("attachments/{id}"))?, temp.reopen()?, &a)?;
        valid(files::mime(a.s("original_filename"), &head)? == a["content_type"])?;
        if let Some(project) = a["project_id"].as_str() {
            let blob = files::blobs::store(
                &mut c.tx,
                &mut c.files,
                &c.cfg.data,
                project,
                a.s("sha256"),
                a["size"].as_i64().context("attachment size")?,
                temp.path(),
            )
            .await?;
            exec!(c, "UPDATE attachments SET blob_id=? WHERE id=?", blob, id);
        } else {
            let target = files::path(&c.cfg.data, id)?;
            fs::create_dir_all(target.parent().unwrap())?;
            fs::hard_link(temp.path(), &target)?;
            c.files.added.push(target);
        }
    }
    valid(
        count!(
            c,
            "SELECT count(*) FROM document_feedback f JOIN document_revisions r ON r.id=f.revision_id WHERE f.document_id<>r.document_id"
        ) == 0,
    )?;
    exec!(c, include_str!("rebuild.sql"));
    contributions::rebuild(c).await?;
    names::inspect_existing(&mut *c.tx).await;
    c.audit("instance_restore", "全站迁移包", "").await?;
    Ok(counts)
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    if i.op == Op::ExportInstance {
        return export(c).await;
    }
    check(
        count!(c, "SELECT count(*) FROM users") == 0,
        409,
        "仅未初始化的实例可以还原",
    )?;
    import(c, &i.upload.as_ref().context("missing archive")?.file)
        .await
        .map_err(|e| {
            if e.downcast_ref::<Failure>().is_some_and(|f| f.0 == 400) {
                e
            } else {
                error(400, "迁移包校验失败，请上传完整的全站迁移包")
            }
        })
}
