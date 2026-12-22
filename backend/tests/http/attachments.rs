use super::*;
use uuid::Uuid;

#[test]
fn draft_attachments() {
    let (s, c, w, p) = owner();
    let batch = Uuid::new_v4();
    let files = format!("projects/{p}/attachments");
    let finish = format!("projects/{p}/draft-attachments/{batch}");
    let upload = |name, batch| {
        id(&decode(c.upload(
            format!("{files}?draft_id={batch}"),
            name,
            b"demo",
        )))
    };
    let used = upload("pending-one.txt", batch);
    let removed = upload("pending-two.txt", batch);
    let other = upload("pending-other.txt", Uuid::new_v4());
    let permanent = id(&c.file(&p, "published.txt"));
    assert!(s.file(&removed).exists());
    assert_eq!(c.get("search?q=pending-one"), json!([]));
    assert!(!has(&c.get(&files), &used));
    let drafts = format!("{files}?draft=true");
    let pending = c.get(&drafts);
    for key in [&used, &removed, &other] {
        assert!(has(&pending, key));
    }
    c.user("contributor");
    c.assign(&w, "contributor", "editor");
    let editor = s.login("contributor");
    assert_eq!(editor.get(drafts), json!([]));
    let url = format!("attachments/{used}/content");
    editor.error("GET", &url, V::Null, 404);
    editor.error("DELETE", format!("attachments/{permanent}"), V::Null, 403);
    editor.delete(&finish);
    assert!(s.file(&removed).exists());
    let target = format!("projects/{p}/documents?draft_id={batch}");
    c.error("POST", &target, json!({"title":""}), 422);
    assert!(s.file(&removed).exists());
    c.post(
        target,
        json!({"title":"草稿上传测试","content":format!("[附件](/api/v1/{url})")}),
    );
    assert_eq!(editor.send("GET", url, V::Null).bytes().unwrap(), "demo");
    assert!(!s.file(&removed).exists());
    assert_eq!(c.get("search?q=pending-one&kind=attachment")[0]["id"], used);
    c.delete(finish);
    for key in [&used, &other, &permanent] {
        assert!(s.file(key).exists());
    }
    c.error("DELETE", format!("attachments/{used}"), V::Null, 409);
    c.delete(format!("attachments/{other}"));
    assert!(!s.file(&other).exists());
}

#[test]
fn discard_only_unused_uploads() {
    let (s, c, _, p) = owner();
    let batch = Uuid::new_v4();
    let root = format!("projects/{p}");
    let f = [0; 3].map(|_| {
        decode(c.upload(
            format!("{root}/attachments?draft_id={batch}"),
            "图片.txt",
            b"test",
        ))
    });
    let d = c.doc(&p, json!({"title":"个人草稿"}));
    c.put(
        format!("{}/draft", path(&d)),
        json!({"base_revision_id":revision(&d),"title":"草稿","content":f[0]["url"]}),
    );
    c.post(
        format!("{root}/memos"),
        json!({"title":"引用测试","content":f[1]["url"]}),
    );
    c.delete(format!("{root}/draft-attachments/{batch}"));
    assert_eq!(
        f.each_ref().map(|a| s.file(&id(a)).exists()),
        [true, true, false]
    );
    assert!(has(
        &c.get(format!("{root}/attachments?draft=true")),
        &id(&f[0])
    ));
    c.error("DELETE", format!("attachments/{}", id(&f[0])), V::Null, 409);
}

fn article(c: &Api, p: &str, files: &[V]) -> String {
    let content = files
        .iter()
        .map(|a| format!("[附件]({})", a["url"].as_str().unwrap()))
        .collect::<Vec<_>>()
        .join("\n");
    path(&c.doc(p, json!({"title":"待删除知识","content":content})))
}

fn trash(c: &Api, p: &str, url: &str) -> V {
    c.delete(url);
    find(
        &c.get(format!("projects/{p}/documents?trash=true")),
        "id",
        url.strip_prefix("documents/").unwrap(),
    )["deleted_at"]
        .clone()
}

#[test]
fn purge_rechecks_references_and_deletes_history() {
    let (s, c, _, p) = owner();
    let files = ["history", "shared", "pending", "memo", "race", "unrelated"]
        .map(|name| c.file(&p, &format!("{name}.txt")));
    let url = article(&c, &p, &files[..5]);
    let endpoint = format!("{url}/purge");
    c.error("GET", &endpoint, V::Null, 409);
    c.patch(&url,json!({"title":"当前版本","content":files[4]["url"],"base_revision_id":revision(&c.get(&url))}));
    let other = article(&c, &p, &files[1..2]);
    c.put(
        format!("{other}/draft"),
        json!({"base_revision_id":revision(&c.get(&other)),"title":"私人草稿","content":files[2]["url"]}),
    );
    trash(&c, &p, &other);
    c.post(
        format!("projects/{p}/memos"),
        json!({"title":"备忘","content":files[3]["url"]}),
    );
    let stamp = trash(&c, &p, &url);
    let preview = c.get(&endpoint);
    assert_eq!(list(&preview).len(), 2);
    for i in [0, 4] {
        assert!(has(&preview, &id(&files[i])));
    }
    c.error("POST", &endpoint, json!({"deleted_at":"stale"}), 409);
    article(&c, &p, &files[4..5]);
    assert_eq!(
        c.post(
            &endpoint,
            json!({"deleted_at":stamp,"attachment_ids":files.each_ref().map(id)})
        ),
        json!({"deleted_attachments":[files[0]["id"]]})
    );
    for (i, a) in files.iter().enumerate() {
        assert_eq!(s.file(&id(a)).exists(), i != 0);
    }
    for route in [url, endpoint] {
        c.error("GET", route, V::Null, 404);
    }
}

#[test]
fn editor_deletion_permissions_and_default_retention() {
    let (s, c, w, p) = owner();
    let foreign = c.file(&p, "foreign.txt");
    let url = article(&c, &p, std::slice::from_ref(&foreign));
    c.user("editor");
    let role = |r| c.assign(&w, "editor", r);
    role("editor");
    let e = s.login("editor");
    e.patch(
        &url,
        json!({"title":"他人的文章","content":"修改","base_revision_id":revision(&e.get(&url))}),
    );
    let stamp = trash(&e, &p, &url);
    e.error(
        "POST",
        format!("{url}/purge"),
        json!({"deleted_at":stamp}),
        403,
    );
    let own = e.file(&p, "own.txt");
    let file = format!("attachments/{}", id(&own));
    let url = article(&e, &p, &[own.clone(), foreign.clone()]);
    e.error("DELETE", &file, V::Null, 409);
    let stamp = trash(&e, &p, &url);
    let purge = format!("{url}/purge");
    assert_eq!(e.get(&purge), json!([{"id":own["id"],"name":"own.txt"}]));
    assert_eq!(
        e.post(purge, json!({"deleted_at":stamp})),
        json!({"deleted_attachments":[]})
    );
    role("viewer");
    e.error("DELETE", &file, V::Null, 403);
    role("editor");
    e.delete(file);
    e.error(
        "DELETE",
        format!("attachments/{}", id(&foreign)),
        V::Null,
        403,
    );
}

#[test]
fn configurable_extensions_only_gate_new_uploads() {
    let (_s, c, _, p) = owner();
    let path = format!("projects/{p}/attachments");
    let body = b"<html><body>report</body></html>";
    for name in [
        "report.exe",
        "report.DLL",
        "report.svg",
        "report.PNG",
        "report.html.exe",
    ] {
        status(c.upload(&path, name, body), 400);
    }
    let report = decode(c.upload(&path, "report.HTML", body));
    let mut settings = c.get("system/info");
    assert_eq!(
        settings["attachment_extensions"],
        settings["default_attachment_extensions"]
    );
    for invalid in [
        json!([]),
        json!(["."]),
        json!(["*"]),
        json!(["../../png"]),
        json!(["a.b"]),
        json!([".html", null]),
    ] {
        settings["attachment_extensions"] = invalid;
        c.error("PUT", "system/settings", settings.clone(), 422);
    }
    settings["attachment_extensions"] = json!(["SVG", " .svg ", "7Z"]);
    let result = c.put("system/settings", settings);
    assert_eq!(result["attachment_extensions"], json!([".svg", ".7z"]));
    status(c.upload(&path, "new.html", body), 400);
    let custom = c.file(&p, "diagram.SvG");
    for a in [&report, &custom] {
        let r = success(c.send("GET", format!("attachments/{}/content", id(a)), V::Null));
        assert_eq!(r.headers()["content-type"], "application/octet-stream");
        assert!(
            r.headers()["content-disposition"]
                .to_str()
                .unwrap()
                .starts_with("attachment;")
        );
        assert_eq!(r.headers()["x-content-type-options"], "nosniff");
        assert!(
            r.headers()["content-security-policy"]
                .to_str()
                .unwrap()
                .contains("sandbox")
        );
    }
    let changed = c.put(
        "system/settings",
        json!({"max_upload_size_mb":25,"session_expire_hours":8}),
    );
    assert_eq!(
        changed["attachment_extensions"],
        result["attachment_extensions"]
    );
}

/// 并发同名和异名上传只写一个项目原件，文件名、权限与删除仍以逻辑 ID 为准。
#[test]
fn project_blob_lifecycle() {
    let (s, c, w, p) = owner();
    let copies = std::thread::scope(|scope| {
        let jobs: Vec<_> = (0..8)
            .map(|i| {
                let c = &c;
                let p = &p;
                scope.spawn(move || c.file(p, if i % 2 == 0 { "a.txt" } else { "b.txt" }))
            })
            .collect();
        jobs.into_iter()
            .map(|job| job.join().unwrap())
            .collect::<Vec<_>>()
    });
    let ids: std::collections::HashSet<_> = copies.iter().map(id).collect();
    assert_eq!(ids.len(), copies.len());
    let original = s.file(&id(&copies[0]));
    for a in &copies {
        assert!(a.get("blob_id").is_none());
        assert_eq!(s.file(&id(a)), original);
    }
    database(&s.root(), async |db| {
        let info:(i64,String,i64,String)=sqlx::query_as("SELECT count(*),typeof(sha256),length(sha256),lower(hex(sha256)) FROM attachment_blobs").fetch_one(db).await.unwrap();
        assert_eq!(info, (1, "blob".into(), 32, digest("content")));
    });
    let different = decode(c.upload(format!("projects/{p}/attachments"), "a.txt", b"changed"));
    assert_ne!(s.file(&id(&different)), original);
    let foreign = c.file(&c.project(&w), "a.txt");
    assert_ne!(s.file(&id(&foreign)), original);
    for a in &copies[..7] {
        c.delete(format!("attachments/{}", id(a)));
        c.error(
            "GET",
            format!("attachments/{}/content", id(a)),
            V::Null,
            404,
        );
        assert!(original.exists());
    }
    let last = id(&copies[7]);
    assert_eq!(
        success(c.send("GET", format!("attachments/{last}/content"), V::Null))
            .bytes()
            .unwrap(),
        "content"
    );
    c.delete(format!("attachments/{last}"));
    assert!(!original.exists());
    assert_eq!(fs::read(s.file(&id(&foreign))).unwrap(), b"content");
    assert_eq!(fs::read(s.file(&id(&different))).unwrap(), b"changed");
}

/// 最后一条关联删除与同内容重新上传交错，旧事务的文件清理不能误删新原件。
#[test]
fn blob_upload_races_last_delete() {
    let (s, c, _, p) = owner();
    let mut current = c.file(&p, "first.txt");
    for _ in 0..5 {
        let old = s.file(&id(&current));
        let url = format!("attachments/{}", id(&current));
        current = std::thread::scope(|scope| {
            scope.spawn(|| c.delete(url));
            c.file(&p, "next.txt")
        });
        let new = s.file(&id(&current));
        assert_eq!(fs::read(&new).unwrap(), b"content");
        assert!(old == new || !old.exists());
    }
}

/// 模拟已经写入磁盘、尚未完成逻辑记录插入时的数据库失败。
#[test]
fn failed_upload_keeps_shared_blob_and_discards_new_file() {
    let (s, c, _, p) = owner();
    let original = s.file(&id(&c.file(&p, "keep.txt")));
    database(&s.root(), async |db| {
        sqlx::query("CREATE TRIGGER fail_attachment BEFORE INSERT ON attachments BEGIN SELECT RAISE(ABORT,'test rollback'); END").execute(db).await.unwrap();
    });
    for content in ["content", "new"] {
        status(
            c.upload(format!("projects/{p}/attachments"), "fail.txt", content),
            500,
        );
    }
    assert_eq!(fs::read(&original).unwrap(), b"content");
    let files: Vec<_> = fs::read_dir(s.root().join("blobs"))
        .unwrap()
        .flat_map(|dir| fs::read_dir(dir.unwrap().path()).unwrap())
        .map(|f| f.unwrap().path())
        .collect();
    assert_eq!(files, [original]);
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM attachment_blobs")
                .fetch_one(db)
                .await
                .unwrap(),
            1
        );
    });
}
