use super::*;

#[test]
fn role_lifecycle() {
    let (s, c, w, p) = owner();
    let uid = c.user("tester");
    let second = c.workspace();
    let q = c.project(&second);
    let docs = format!("projects/{p}/documents");
    c.doc(&p, json!({"title":"角色检索范围"}));
    let mut role = c.post(
        "roles",
        json!({"name":"测试组","grants":{(&w):"viewer",(&second):"editor"},"user_ids":[uid]}),
    );
    let rid = id(&role);
    let r = s.login("tester");
    for url in ["system/audit", "users", "roles"] {
        r.error("GET", url, V::Null, 403);
    }
    r.error(
        "PUT",
        "system/settings",
        json!({"session_expire_hours":24,"max_upload_size_mb":1}),
        403,
    );
    r.error("POST", "roles", role.clone(), 403);
    let spaces = r.get("workspaces");
    assert_eq!(list(&spaces).len(), 2);
    for k in [&w, &second] {
        assert_eq!(find(&spaces, "id", k)["role"], role["grants"][k]);
    }
    let restricted = |allowed| {
        for url in [
            format!("{docs}?trash=true"),
            format!("projects/{p}/export"),
            format!("projects/{p}/export?history=true"),
        ] {
            status(r.send("GET", url, V::Null), if allowed { 200 } else { 403 });
        }
    };
    r.error("POST", &docs, json!({"title":"禁止编辑"}), 403);
    restricted(false);
    r.doc(&q, json!({"title":"允许编辑"}));
    let private = r.workspace();
    role["grants"] = json!({(&private):"owner"});
    c.error("PUT", format!("roles/{rid}"), role.clone(), 403);
    let search = "search?q=角色检索范围";
    assert_eq!(list(&r.get(search)).len(), 1);
    let extra = c.post("roles", json!({"name":"额外授权","grants":{(&w):"editor"}}));
    let key = id(&extra);
    let change = json!({"changes":{(&key):extra["version"]},"selected":[key]});
    let url = format!("users/{uid}/roles");
    c.put(&url, change.clone());
    c.error("PUT", url, change, 409);
    r.doc(&p, json!({"title":"多角色编辑"}));
    restricted(true);
    assert_eq!(list(&r.get(search)).len(), 1);
    let members = c.get(format!("workspaces/{w}/members"));
    assert_eq!(list(&find(&members, "user_id", &uid)["sources"]).len(), 2);
    c.delete(format!("roles/{key}?version=2"));
    restricted(false);
    r.error("POST", &docs, json!({"title":"禁止编辑"}), 403);
    c.assign(&w, "tester", "editor");
    let users = c.get("users");
    let account = find(&users, "id", &uid);
    assert_eq!(account["direct_grants"], json!({(&w):"editor"}));
    assert_eq!(account["grants"][&w], "editor");
    assert!(account["grants"].get(&private).is_none());
    role["grants"] = json!({(&second):"viewer"});
    let changed = c.put(format!("roles/{rid}"), role);
    r.doc(&p, json!({"title":"直接授权"}));
    c.assign(&w, "tester", "remove");
    r.error("GET", &docs, V::Null, 403);
    assert_eq!(r.get(search), json!([]));
    c.delete(format!("roles/{rid}?version={}", changed["version"]));
    r.error("GET", format!("projects/{q}/documents"), V::Null, 403);
    let logs = c.get("system/audit?action=role_created&q=测试组");
    assert_eq!(list(&logs).len(), 1);
    assert!(logs[0]["target"].as_str().unwrap().contains("tester"));
    let target = format!("users/{uid}");
    c.error("PATCH", &target, json!({"is_active":false}), 409);
    c.user("接任者");
    r.assign(&private, "接任者", "owner");
    for active in [false, true] {
        c.patch(&target, json!({"is_active":active}));
        r.error("GET", "auth/me", V::Null, 401);
    }
    assert!(
        find(&c.get("users"), "id", &uid)["grants"]
            .get(private)
            .is_none()
    );
}

#[test]
fn configuration() {
    let (_s, c, _, p) = owner();
    let old = c.get("system/info");
    c.put(
        "system/settings",
        json!({"session_expire_hours":24,"max_upload_size_mb":1}),
    );
    c.put(
        "system/settings",
        json!({"public_url":"https://example.org","reference_new_tab":false,"max_share_days":7}),
    );
    c.put("system/settings", json!({"badges_enabled":false}));
    c.error("PUT", "system/settings", json!({}), 422);
    let saved = c.get("system/info");
    assert_eq!(saved["session_expire_hours"], 24);
    assert_eq!(saved["public_url"], "https://example.org");
    assert_eq!(saved["reference_new_tab"], false);
    assert_eq!(saved["max_share_days"], 7);
    assert_eq!(saved["badges_enabled"], false);
    status(
        c.upload(
            format!("projects/{p}/attachments"),
            "big.txt",
            vec![0; 1048577],
        ),
        413,
    );
    c.put("system/settings", old);
}

#[test]
fn owner_can_revoke_one_space() {
    let (s, c, w, _) = owner();
    let other = c.workspace();
    let role = c.post(
        "roles",
        json!({"name":"跨空间权限","grants":{(&w):"viewer",(&other):"editor"}}),
    );
    let rid = id(&role);
    let mut user = credentials("local-owner");
    user["role_versions"] = json!({(&rid):1});
    status(c.send("POST", "users", user), 201);
    c.assign(&w, "local-owner", "owner");
    let u = s.login("local-owner");
    let grants = u.get(format!("workspaces/{w}/roles"));
    let suffix = format!(
        "roles/{rid}?version={}",
        find(&grants, "id", &rid)["version"]
    );
    u.error(
        "DELETE",
        format!("workspaces/{other}/{suffix}"),
        V::Null,
        403,
    );
    u.delete(format!("workspaces/{w}/{suffix}"));
    assert_eq!(
        find(&c.get("roles"), "id", &rid)["grants"],
        json!({(&other):"editor"})
    );
}

#[test]
fn purge_project_and_empty_workspace() {
    let (s, c, w, p) = owner();
    let other = c.workspace();
    let keep = c.project(&other);
    let preserved = c.file(&keep, "keep.txt");
    let uid = c.user("editor");
    let role = c.post(
        "roles",
        json!({"name":"协作","grants":{(&w):"editor",(&other):"viewer"},"user_ids":[uid]}),
    );
    let editor = s.login("editor");
    let token=c.post("tokens",json!({"name":"集成","access_workspace_ids":[w],"workspace_ids":[w,other],"project_ids":[p,keep],"scopes":["project:create"]}));
    let api = c.bearer(&token);
    let project = format!("projects/{p}");
    let purge = format!("{project}/purge");
    let space = format!("workspaces/{w}/purge");
    let confirm = json!({"confirm_name":"测试空间"});
    c.error("POST", &space, confirm.clone(), 409);
    c.error("GET", &purge, V::Null, 409);
    let folder = c.post(format!("{project}/folders"), json!({"name":"资料"}));
    let doc = c.doc(
        &p,
        json!({"title":"待清理","folder_id":id(&folder),"content":"历史正文"}),
    );
    c.patch(
        path(&doc),
        json!({"title":"待清理","content":"修订正文","base_revision_id":revision(&doc)}),
    );
    c.put(
        format!("{}/draft", path(&doc)),
        json!({"title":"草稿","content":"草稿正文"}),
    );
    let link = format!("[项目引用](/#/doc/{})", id(&doc));
    let src = c.doc(&keep, json!({"title":"保留文章","content":link}));
    let trash = c.doc(&p, json!({"title":"回收站文章"}));
    c.delete(path(&trash));
    c.post(
        format!("{project}/memos"),
        json!({"title":"备忘","content":"备忘内容"}),
    );
    let file = c.file(&p, "report.txt");
    let disk = s.file(&id(&file));
    c.delete(&project);
    c.error("POST", &space, confirm.clone(), 409);
    editor.error("GET", &purge, V::Null, 403);
    api.error("GET", &purge, V::Null, 403);
    let preview = c.get(&purge);
    assert_eq!(preview["documents"], 2);
    assert_eq!(preview["history"], 1);
    assert_eq!(preview["folders"], 1);
    assert_eq!(preview["attachments"], 1);
    assert_eq!(preview["attachment_bytes"], 7);
    assert_eq!(preview["memos"], 1);
    let mut body = json!({"confirm_name":"测试项目","deleted_at":preview["deleted_at"]});
    editor.error("POST", &purge, body.clone(), 403);
    api.error("POST", &purge, body.clone(), 403);
    c.error(
        "POST",
        &purge,
        json!({"confirm_name":" 测试项目","deleted_at":preview["deleted_at"]}),
        409,
    );
    c.post(format!("{project}/recover"), V::Null);
    c.error("POST", &purge, body.clone(), 409);
    c.delete(&project);
    c.error("POST", &purge, body.clone(), 409);
    assert!(disk.exists());
    body["deleted_at"] = c.get(&purge)["deleted_at"].clone();
    c.post(&purge, body);
    assert!(!disk.exists());
    assert!(s.file(&id(&preserved)).exists());
    assert_eq!(c.get(path(&src))["content"], link);
    c.error("GET", &purge, V::Null, 404);
    assert_eq!(c.get("tokens")["tokens"][0]["project_ids"], json!([keep]));
    editor.error("POST", &space, confirm.clone(), 403);
    api.error("POST", &space, confirm.clone(), 403);
    c.error("POST", &space, json!({"confirm_name":"错误"}), 409);
    c.post(&space, confirm);
    assert!(!has(&c.get("workspaces"), &w));
    assert!(has(&editor.get("workspaces"), &other));
    let roles = c.get("roles");
    let updated = find(&roles, "id", &id(&role));
    assert_eq!(updated["grants"], json!({(&other):"viewer"}));
    assert_ne!(updated["version"], role["version"]);
    assert_eq!(
        c.get("tokens")["tokens"][0]["workspace_ids"],
        json!([other])
    );
    let current = c.get("tokens")["tokens"][0].clone();
    assert_eq!(current["access_workspace_ids"], json!([]));
    assert_eq!(current["version"], 3);
    assert_eq!(api.get("tokens/current")["projects"][0]["id"], keep);
    for action in ["workspace_purged", "project_purged", "project_deleted"] {
        assert!(
            list(&c.get(format!("system/audit?action={action}")))
                .iter()
                .any(|a| a["action"] == action)
        );
    }
    database(&s.root(), async |db| {
        for key in [id(&doc), revision(&doc).to_string(), id(&trash), id(&file)] {
            let count: i64 =
                sqlx::query_scalar("SELECT count(*) FROM search_index WHERE resource=?")
                    .bind(&key)
                    .fetch_one(&mut *db)
                    .await
                    .unwrap();
            assert_eq!(count, 0);
        }
        assert!(
            sqlx::query("PRAGMA foreign_key_check")
                .fetch_all(&mut *db)
                .await
                .unwrap()
                .is_empty()
        );
    });
}

#[test]
fn purge_rollback_preserves_project_files_and_records() {
    let (s, c, w, p) = owner();
    let d = c.doc(&p, json!({"title":"回滚验证"}));
    c.user("reviewer");
    c.assign(&w, "reviewer", "viewer");
    let viewer = s.login("reviewer");
    viewer.put(
        format!("{}/feedback", path(&d)),
        json!({"revision_id":revision(&d),"vote":"helpful"}),
    );
    c.put(format!("workspaces/{w}/sharing"), json!({"enabled":true}));
    c.post(
        format!("{}/shares", path(&d)),
        json!({"revision_id":revision(&d),"hours":1}),
    );
    let file = decode(c.upload(
        format!("projects/{p}/attachments?draft_id={}", uuid::Uuid::new_v4()),
        "draft.txt",
        b"draft",
    ));
    let pending = s.file(&id(&file));
    let url = format!("projects/{p}/purge");
    c.delete(format!("projects/{p}"));
    viewer.error("GET", &url, V::Null, 403);
    let before = c.get(&url);
    assert_eq!(before["attachment_bytes"], 5);
    let body = json!({"confirm_name":before["name"],"deleted_at":before["deleted_at"]});
    database(&s.root(), async |db| {
        sqlx::query("CREATE TRIGGER stop_purge BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT,'test rollback'); END").execute(db).await.unwrap();
    });
    c.error("POST", &url, body.clone(), 500);
    assert_eq!(c.get(&url), before);
    assert!(pending.exists());
    database(&s.root(), async |db| {
        sqlx::query("DROP TRIGGER stop_purge")
            .execute(db)
            .await
            .unwrap();
    });
    c.post(&url, body);
    assert!(!pending.exists());
    database(&s.root(), async |db| {
        let remaining:i64=sqlx::query_scalar("SELECT (SELECT count(*) FROM document_shares)+(SELECT count(*) FROM document_feedback)").fetch_one(&mut *db).await.unwrap();
        assert_eq!(remaining, 0);
        let badges: i64 =
            sqlx::query_scalar("SELECT count(*) FROM user_badges WHERE badge='first'")
                .fetch_one(db)
                .await
                .unwrap();
        assert_eq!(badges, 1);
    });
}
