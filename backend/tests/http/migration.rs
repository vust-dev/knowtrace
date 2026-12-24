use super::*;
use std::io::Write;
#[test]
fn backup() {
    let (s, c, _, p) = owner();
    let doc = c.doc(&p, json!({"title":"备份文章","content":"原文"}));
    c.post(
        format!("{}/annotations", path(&doc)),
        json!({"revision_id":revision(&doc),"content":"恢复想法"}),
    );
    c.post(format!("projects/{p}/context/entries"),json!({"document_id":id(&doc),"base_revision_id":revision(&doc),"strategy":"always","base_version":0}));
    let key = id(&c.file(&p, "报告.md"));
    let duplicate = id(&c.file(&p, "副本.md"));
    let archive = s.backup();
    let dst = s.dir.path().join("restored");
    snapshot("restore", &dst, &archive);
    assert_eq!(fs::read(attachment_path(&dst, &key)).unwrap(), b"content");
    assert_eq!(
        attachment_path(&dst, &key),
        attachment_path(&dst, &duplicate)
    );
    database(&dst, async |db| {
        for sql in [
            "SELECT count(*)=1 FROM annotations WHERE content='恢复想法'",
            "SELECT count(*)=1 FROM context_entries",
            "SELECT count(*)=0 FROM sessions",
            "SELECT count(*)>0 FROM users",
            "SELECT count(*)=1 FROM audit_logs WHERE action='restore'",
            "SELECT count(*)=1 FROM audit_logs WHERE action='document_created' AND source_kind='session' AND revision_id IS NOT NULL",
        ] {
            assert!(
                sqlx::query_scalar::<_, bool>(sql)
                    .fetch_one(&mut *db)
                    .await
                    .unwrap()
            );
        }
    });
}

fn baseline(s: &Server) -> Vec<(i64, Vec<u8>)> {
    database(&s.root(), async |db| {
        sqlx::query_as("SELECT version,checksum FROM _sqlx_migrations ORDER BY version")
            .fetch_all(db)
            .await
            .unwrap()
    })
}

#[test]
fn portable_instance() {
    let (s, c, w, p) = owner();
    c.patch(
        format!("workspaces/{w}"),
        json!({"name":"测试空间","description":"空间用途"}),
    );
    c.patch(
        format!("projects/{p}"),
        json!({"name":"测试项目","description":"知识范围"}),
    );
    let cleanup = json!({"enabled": false,"run_time":"23:10","token_days":10,"share_days":45});
    c.put("system/cleanup", cleanup.clone());
    let appearance = json!({"enabled":true,"motion":"always","dismissed":"christmas:2026"});
    c.put("auth/me/appearance", appearance.clone());
    c.put(
        "system/settings",
        json!({"festivals_enabled":false,"share_branding_enabled":false}),
    );
    let uid = c.user("migration-user");
    c.put("auth/me/avatar", json!({"avatar":"panda"}));
    c.post(
        "roles",
        json!({"name":"迁移角色","grants":{(&w):"editor"},"user_ids":[uid]}),
    );
    let editor = s.login("migration-user");
    editor.error("POST", "system/export", V::Null, 403);
    editor.put(format!("workspaces/{w}/default"), json!({"enabled":true}));
    editor.put(
        format!("workspaces/{w}/default-project"),
        json!({"project_id":p,"enabled":true}),
    );
    let a = c.file(&p, "transfer.txt");
    let duplicate = c.file(&p, "duplicate.txt");
    let mut policy = c.get("system/info");
    policy["attachment_extensions"] = json!([".html", ".custom"]);
    c.put("system/settings", policy);
    let d = c.doc(
        &p,
        json!({"title":"迁移测试文章","content":a["url"],"tags":["迁移标签"]}),
    );
    c.put(
        format!("{}/draft", path(&d)),
        json!({"base_revision_id":revision(&d),"title":"个人草稿","content":"未完成"}),
    );
    let context = format!("projects/{p}/context");
    c.post(format!("{context}/entries"),json!({"document_id":id(&d),"base_revision_id":revision(&d),"strategy":"always","base_version":0}));
    let baseline_context = c.get(&context);
    assert!(!baseline_context.to_string().contains("未完成"));
    let notes = format!("{}/annotations", path(&d));
    s.login("migration-user").post(
        &notes,
        json!({"revision_id":revision(&d),"content":"仅本人可见"}),
    );
    let feedback = format!("{}/feedback", path(&d));
    s.login("migration-user").put(
        &feedback,
        json!({"vote":"helpful","revision_id":revision(&d)}),
    );
    c.put("auth/me/badges", json!({"badges":["first"]}));
    c.put("auth/me/avatar-frame", json!({"avatar_frame":"first"}));
    let former = "迁移历史用户";
    let old = format!("users/{}", c.user(former));
    let plan = c.get(format!("{old}/deletion"));
    success(c.send(
        "DELETE",
        &old,
        json!({"username":former,"token":plan["token"]}),
    ));
    let replacement = c.user(former);
    c.put(format!("workspaces/{w}/sharing"), json!({"enabled":true}));
    let share = c.post(
        format!("{}/shares", path(&d)),
        json!({"revision_id":revision(&d),"hours":1,"password":"abcde"}),
    );
    c.error(
        "POST",
        "public/read",
        json!({"token":share["token"],"password":"wrong"}),
        403,
    );
    let audit = c.get("system/audit?action=share_failed");
    assert_eq!(audit[0]["context"]["title"], "迁移测试文章");
    let room = id(&c.post(format!("projects/{p}/rooms"), json!({"name":"迁移联调"})));
    let room_path = format!("projects/{p}/rooms/{room}");
    c.post(format!("{room_path}/join"), json!({}));
    c.post(
        format!("{room_path}/messages"),
        json!({"content":"迁移讨论","article_refs":[{"document_id":id(&d),"start":0,"end":4}],"operation_id":uuid::Uuid::new_v4().to_string()}),
    );
    let token = c.post(
        "tokens",
        json!({"name":"迁移工具","project_ids":[p],"scopes":["doc:create"]}),
    );
    c.bearer(&token).doc(&p, json!({"title":"令牌操作快照"}));
    let snapshot = c.get("auth/me/activity?scope=agent");
    assert_eq!(snapshot[0]["token_name"], "迁移工具");
    let mut z = zip(c.send("POST", "system/export", V::Null));
    let records = String::from_utf8(member(&mut z, "records.jsonl")).unwrap();
    assert!(!records.contains("blob_id"));
    assert!(!records.contains("_sqlx_migrations") && !records.contains("[\"sessions\","));
    let mut bad = zip::ZipWriter::new(Cursor::new(vec![]));
    for i in 0..z.len() {
        let mut item = z.by_index(i).unwrap();
        bad.start_file(
            item.name(),
            zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored),
        )
        .unwrap();
        if item.name().ends_with(&id(&a)) {
            bad.write_all(b"corrupted").unwrap();
        } else {
            std::io::copy(&mut item, &mut bad).unwrap();
        }
    }
    let package = z.into_inner().into_inner();
    let damaged = bad.finish().unwrap().into_inner();
    let dst = Server::start();
    let target = dst.client();
    let migrations = baseline(&dst);
    let restore = |bytes| target.upload("system/restore", "knowtrace.zip", bytes);
    status(restore(b"not a zip".to_vec()), 400);
    assert!(
        status(restore(damaged), 400)
            .text()
            .unwrap()
            .contains("校验")
    );
    assert!(!dst.file(&id(&a)).exists());
    assert_eq!(target.get("auth/status")["initialized"], false);
    status(restore(package), 200);
    assert_eq!(dst.file(&id(&a)), dst.file(&id(&duplicate)));
    // 已初始化的实例应在解析上传内容前拒绝还原，避免提前响应与客户端上传竞速。
    let rejected = target.error("POST", "system/restore", V::Null, 409);
    assert_eq!(rejected["message"], "仅未初始化的实例可以还原");
    assert_eq!(baseline(&dst), migrations);
    database(&dst.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions")
                .fetch_one(db)
                .await
                .unwrap(),
            0
        )
    });
    let user = dst.login("migration-user");
    assert_eq!(find(&user.get("workspaces"), "id", &w)["is_default"], true);
    assert_eq!(
        find(&user.get(format!("workspaces/{w}/projects")), "id", &p)["is_default"],
        true
    );
    assert_eq!(
        find(&user.get("workspaces"), "id", &w)["description"],
        "空间用途"
    );
    assert_eq!(
        find(&user.get(format!("workspaces/{w}/projects")), "id", &p)["description"],
        "知识范围"
    );
    user.error("GET", "system/audit", V::Null, 403);
    assert_eq!(find(&user.get("workspaces"), "id", &w)["role"], "editor");
    assert_eq!(
        user.send("GET", format!("attachments/{}/content", id(&a)), V::Null)
            .bytes()
            .unwrap(),
        "content"
    );
    assert_eq!(user.get("search?q=迁移标签")[0]["id"], d["id"]);
    let admin = dst.login("admin");
    assert_eq!(admin.get("auth/me/activity?scope=agent"), snapshot);
    assert_eq!(
        admin.get(format!("{room_path}/messages"))["items"][0]["content"],
        "迁移讨论"
    );
    assert_eq!(
        admin.get(format!("{room_path}/messages"))["items"][0]["article_refs"][0]["revision_id"],
        revision(&d)
    );
    let restored_context = admin.get(&context);
    assert_eq!(restored_context["entries"], baseline_context["entries"]);
    assert_eq!(restored_context["memory_version"], 1);
    admin.error(
        "GET",
        format!(
            "{context}/changes?cursor={}",
            baseline_context["next_cursor"].as_str().unwrap()
        ),
        V::Null,
        410,
    );
    assert_eq!(user.get(&notes)[0]["content"], "仅本人可见");
    assert_eq!(admin.get(&notes), json!([]));
    assert_eq!(admin.get("system/audit?action=share_failed"), audit);
    assert_eq!(admin.get("system/cleanup")["policy"], cleanup);
    assert_eq!(admin.get("auth/me")["avatar"], "panda");
    assert_eq!(admin.get("auth/me")["avatar_frame"], "first");
    assert_eq!(admin.get("auth/me")["appearance"], appearance);
    assert_eq!(admin.get("auth/status")["festivals_enabled"], false);
    assert_eq!(admin.get("auth/status")["share_branding_enabled"], false);
    assert_eq!(
        admin.get("system/info")["attachment_extensions"],
        json!([".html", ".custom"])
    );
    admin.file(&p, "report.CUSTOM");
    status(
        admin.upload(format!("projects/{p}/attachments"), "new.txt", b"test"),
        400,
    );
    assert_eq!(admin.get("auth/me/badges")[0]["featured"], 1);
    assert_eq!(user.get(feedback)["mine"], "helpful");
    assert_eq!(admin.get(path(&d))["draft"]["content"], "未完成");
    assert_eq!(
        list(&admin.get("users"))
            .iter()
            .filter(|u| u["username"] == former)
            .map(id)
            .collect::<Vec<_>>(),
        [replacement]
    );
    admin.error("PATCH", old, json!({"is_active":true}), 404);
}

/// 旧布局中即使只有一个副本损坏也必须停止，修复后可重试；重启清理未提交的孤儿。
#[test]
fn legacy_blobs_recover_and_sweep() {
    let (s, c, _, p) = owner();
    let first = id(&c.file(&p, "a.txt"));
    let second = id(&c.file(&p, "b.txt"));
    let root = s.backup();
    let legacy = |id: &str| root.join("attachments").join(&id[..2]).join(id);
    let migrate = || {
        Command::new(BIN)
            .current_dir(s.dir.path())
            .env_clear()
            .env("KNOWTRACE_DATA", &root)
            .env("TOKIO_WORKER_THREADS", "2")
            .arg("migrate")
            .output()
            .unwrap()
            .status
            .success()
    };
    fs::write(legacy(&second), "damaged").unwrap();
    assert!(!migrate());
    assert_eq!(fs::read(legacy(&first)).unwrap(), b"content");
    assert!(legacy(&second).exists());
    database(&root, async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM attachment_blobs")
                .fetch_one(db)
                .await
                .unwrap(),
            0
        );
    });
    fs::write(legacy(&second), "content").unwrap();
    assert!(migrate());
    let original = attachment_path(&root, &first);
    assert_eq!(original, attachment_path(&root, &second));
    assert!(!legacy(&first).exists() && !legacy(&second).exists());
    let orphan = uuid::Uuid::new_v4().to_string();
    let dir = root.join("blobs").join(&orphan[..2]);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(&orphan), "orphan").unwrap();
    fs::write(dir.join("other"), "untouched").unwrap();
    assert!(migrate());
    assert!(!dir.join(orphan).exists());
    assert!(dir.join("other").exists());
    assert_eq!(fs::read(original).unwrap(), b"content");
}
