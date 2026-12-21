use super::*;

/// 空间偏好只跟随登录账号，撤权后不可见，清空或删除默认空间不影响其他空间。
#[test]
fn personal_default_workspace() {
    let (s, admin, w, p) = owner();
    let another = admin.post("workspaces", json!({"name":"另一个空间"}));
    let second = id(&another);
    let path = format!("workspaces/{w}/default");
    let other = format!("workspaces/{second}/default");
    let enable = json!({"enabled":true});
    let disable = json!({"enabled":false});
    let chosen = |api: &Api| {
        list(&api.get("workspaces"))
            .iter()
            .filter(|space| space["is_default"] == true)
            .map(id)
            .collect::<Vec<_>>()
    };
    assert!(chosen(&admin).is_empty());
    let uid = admin.user("member");
    let member = s.login("member");
    member.error("PUT", &path, enable.clone(), 403);
    admin.assign(&w, "member", "viewer");
    member.put(&path, enable.clone());
    assert_eq!(chosen(&s.login("member")), [w.as_str()]);
    assert!(chosen(&admin).is_empty());
    admin.put(&path, enable.clone());
    admin.put(&other, json!({"enabled":true,"user_id":uid}));
    admin.put(&path, disable.clone());
    assert_eq!(chosen(&admin), [second.as_str()]);
    assert_eq!(chosen(&member), [w.as_str()]);
    admin.assign(&w, "member", "remove");
    assert!(chosen(&member).is_empty());
    member.error("PUT", &path, disable.clone(), 403);
    admin.put(&other, disable);
    assert!(chosen(&admin).is_empty());
    admin.error("PUT", &path, json!({}), 422);
    let token = admin.post("tokens", json!({"name":"读取","project_ids":[p]}));
    admin
        .bearer(&token)
        .error("PUT", &path, enable.clone(), 403);
    admin.put(&other, enable);
    admin.post(
        format!("workspaces/{second}/purge"),
        json!({"confirm_name":"另一个空间"}),
    );
    assert!(chosen(&admin).is_empty());
}

/// 同一空间的角色只读成员和所有者各自选择，任何成员都不能代写他人的默认项目。
#[test]
fn personal_default_project() {
    let (s, owner, w, p) = owner();
    let q = owner.project(&w);
    let other = owner.workspace();
    let elsewhere = owner.project(&other);
    let setting = format!("workspaces/{w}/default-project");
    let projects = format!("workspaces/{w}/projects");
    let select = |project: &str, enabled: bool| json!({"project_id":project,"enabled":enabled});
    let chosen = |api: &Api| {
        list(&api.get(&projects))
            .iter()
            .filter(|project| project["is_default"] == true)
            .map(id)
            .collect::<Vec<_>>()
    };
    let uid = owner.user("reader");
    let reader = s.login("reader");
    reader.error("PUT", &setting, select(&q, true), 403);
    let role = owner.post(
        "roles",
        json!({"name":"成员","grants":{(&w):"viewer"},"user_ids":[uid]}),
    );
    assert!(chosen(&reader).is_empty());
    owner.put(&setting, select(&p, true));
    reader.put(&setting, select(&q, true));
    assert_eq!(chosen(&owner), [p.as_str()]);
    assert_eq!(chosen(&s.login("reader")), [q.as_str()]);
    owner.put(&setting, select(&q, true));
    owner.put(&setting, select(&p, false));
    assert_eq!(chosen(&owner), [q.as_str()]);
    owner.put(&setting, select(&q, false));
    assert!(chosen(&owner).is_empty());
    owner.error("PUT", &setting, select(&elsewhere, true), 404);
    // 额外字段按通用请求规则忽略，不能改变偏好归属。
    owner.put(
        &setting,
        json!({"project_id":p,"enabled":true,"user_id":uid}),
    );
    assert_eq!(chosen(&owner), [p.as_str()]);
    assert_eq!(chosen(&reader), [q.as_str()]);
    owner.error("PUT", &setting, json!({"enabled":true}), 422);
    let token = owner.post("tokens", json!({"name":"读取","project_ids":[p]}));
    owner
        .bearer(&token)
        .error("PUT", &setting, select(&p, true), 403);
    assert_eq!(chosen(&reader), [q.as_str()]);
    owner.delete(format!("projects/{q}"));
    reader.error("PUT", &setting, select(&q, true), 404);
    owner.post(format!("projects/{q}/recover"), json!({}));
    assert!(chosen(&reader).is_empty());
    owner.put(&setting, select(&p, true));
    owner.put(
        format!("workspaces/{other}/default-project"),
        select(&elsewhere, true),
    );
    owner.post(
        format!("projects/{p}/transfer"),
        json!({
            "source_workspace_id":w,"target_workspace_id":other,"confirm_name":"测试空间/测试项目"
        }),
    );
    assert!(chosen(&owner).is_empty());
    let target = owner.get(format!("workspaces/{other}/projects"));
    assert_eq!(find(&target, "id", &p)["is_default"], false);
    assert_eq!(find(&target, "id", &elsewhere)["is_default"], true);
    owner.delete(format!("roles/{}?version={}", id(&role), role["version"]));
    reader.error("PUT", &setting, select(&q, true), 403);
    reader.error("GET", &projects, V::Null, 403);
}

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
        status(
            r.send("GET", format!("{docs}?trash=true"), V::Null),
            if allowed { 200 } else { 403 },
        );
        for url in [
            format!("projects/{p}/export"),
            format!("projects/{p}/export?history=false"),
            format!("projects/{p}/export?history=true"),
        ] {
            status(r.send("GET", url, V::Null), 403);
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
        json!({"base_revision_id":revision(&c.get(path(&doc))),"title":"草稿","content":"草稿正文"}),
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

/// 项目转移保留内容及历史，按新空间重新判定成员、令牌和分享权限。
#[test]
fn transfer_project_access_and_rollback() {
    let (s, c, a, p) = owner();
    let b = id(&c.post("workspaces", json!({"name":"目标"})));
    let keep = c.project(&a);
    let url = format!("projects/{p}/transfer");
    let body =
        json!({"source_workspace_id":a,"target_workspace_id":b,"confirm_name":"测试空间/测试项目"});
    for (user, space) in [("source", &a), ("target", &b)] {
        c.user(user);
        c.assign(space, user, "viewer");
    }
    let source = s.login("source");
    let target = s.login("target");
    let folder = c.post(format!("projects/{p}/folders"), json!({"name":"转移目录"}));
    let file = c.file(&p, "transfer.txt");
    let memo = c.post(
        format!("projects/{p}/memos"),
        json!({"title":"转移备忘","content":"备忘内容"}),
    );
    let trash = c.doc(&p, json!({"title":"已删除"}));
    c.delete(path(&trash));
    let member_token = source.post("tokens", json!({"name":"成员助手","project_ids":[p]}));
    let d = c.doc(&p, json!({"title":"原始文章","content":"原文"}));
    let doc = path(&d);
    let context = format!("projects/{p}/context");
    c.post(format!("{context}/entries"),json!({"document_id":id(&d),"base_revision_id":revision(&d),"base_version":0,"strategy":"always"}));
    let cursor = c.get(&context)["next_cursor"].as_str().unwrap().to_owned();
    source.get(&doc);
    target.error("GET", &doc, V::Null, 403);
    for w in [&a, &b] {
        c.put(format!("workspaces/{w}/sharing"), json!({"enabled":true}));
    }
    let share = c.post(
        format!("{doc}/shares"),
        json!({"revision_id":revision(&d),"hours":1}),
    );
    let public = json!({"token":share["token"]});
    c.patch(
        &doc,
        json!({"title":"最新文章","base_revision_id":revision(&d)}),
    );
    let grant = |projects: V, spaces: V| {
        c.post(
            "tokens",
            json!({"name":"助手","project_ids":projects,"access_workspace_ids":spaces}),
        )
    };
    let explicit = grant(json!([p, keep]), json!([]));
    let mixed = grant(json!([p]), json!([b]));
    let old = c.bearer(&grant(json!([]), json!([a])));
    let new = c.bearer(&grant(json!([]), json!([b])));
    old.get(&doc);
    new.error("GET", &doc, V::Null, 404);
    c.bearer(&explicit).error("POST", &url, body.clone(), 403);
    // 命名冲突必须发生在撤销分享、令牌授权及记忆变更之前。
    let occupied = c.post(
        format!("workspaces/{b}/projects"),
        json!({"name":"测试项目"}),
    );
    assert_eq!(
        c.error("POST", &url, body.clone(), 409)["code"],
        "NAME_CONFLICT"
    );
    source.get(&doc);
    s.client().post("public/read", public.clone());
    c.bearer(&explicit).get(&doc);
    c.get(format!("{context}/changes?cursor={cursor}"));
    assert_eq!(c.get("system/audit?action=project_transferred"), json!([]));
    c.patch(
        format!("projects/{}", id(&occupied)),
        json!({"name":"新名称"}),
    );
    database(&s.root(), async |db| {
        sqlx::query("CREATE TRIGGER stop_transfer BEFORE INSERT ON audit_logs WHEN NEW.action='project_transferred' BEGIN SELECT RAISE(ABORT,'rollback'); END").execute(db).await.unwrap();
    });
    c.error("POST", &url, body.clone(), 500);
    source.get(&doc);
    s.client().post("public/read", public.clone());
    c.bearer(&explicit).get(&doc);
    database(&s.root(), async |db| {
        sqlx::query("DROP TRIGGER stop_transfer")
            .execute(db)
            .await
            .unwrap();
    });
    let result = c.post(&url, body.clone());
    c.error(
        "GET",
        format!("{context}/changes?cursor={cursor}"),
        V::Null,
        410,
    );
    source.error("GET", &context, V::Null, 403);
    assert_eq!(target.get(&context)["entries"][0]["title"], "最新文章");
    assert_eq!(result["revoked_shares"], 1);
    assert_eq!(result["updated_tokens"], 3);
    let member_grants = source.get("tokens");
    assert_eq!(
        find(&member_grants["tokens"], "id", &id(&member_token))["project_ids"],
        json!([])
    );
    find(
        &target.get(format!("projects/{p}/folders")),
        "id",
        &id(&folder),
    );
    find(
        &c.get(format!("projects/{p}/documents?trash=true")),
        "id",
        &id(&trash),
    );
    assert_eq!(
        find(&target.get(format!("projects/{p}/memos")), "id", &id(&memo))["content"],
        "备忘内容"
    );
    let download = format!("attachments/{}/content", id(&file));
    source.error("GET", &download, V::Null, 403);
    assert_eq!(
        target.send("GET", &download, V::Null).bytes().unwrap(),
        "content"
    );
    assert_eq!(source.get("search?q=最新文章"), json!([]));
    assert_eq!(target.get("search?q=最新文章")[0]["id"], d["id"]);
    assert_eq!(result["target_workspace_id"], b);
    assert_eq!(
        c.get("system/audit?action=project_transferred")[0]["context"],
        result
    );
    c.error("POST", &url, body, 409);
    source.error("GET", &doc, V::Null, 403);
    assert_eq!(target.get(&doc)["title"], "最新文章");
    assert_eq!(
        target.get(format!("{doc}/revisions/{}", revision(&d)))["content"],
        "原文"
    );
    s.client().error("POST", "public/read", public, 404);
    old.error("GET", &doc, V::Null, 404);
    new.get(&doc);
    status(
        new.request("GET", &doc)
            .header("X-KnowTrace-Project", &p)
            .header("X-KnowTrace-Workspace", &a)
            .send()
            .unwrap(),
        409,
    );
    c.bearer(&mixed).get(&doc);
    c.bearer(&explicit).error("GET", &doc, V::Null, 404);
    c.bearer(&explicit)
        .get(format!("projects/{keep}/documents"));
    let tokens = c.get("tokens");
    for t in [&mixed, &explicit] {
        let item = find(&tokens["tokens"], "id", &id(t));
        assert_eq!(item["version"], 2);
        assert!(!list(&item["project_ids"]).contains(&json!(p)));
    }
}

/// 即使是管理员，转移时也需要两端所有者权限和准确的来源确认。
#[test]
fn transfer_project_constraints() {
    let (s, c, a, p) = owner();
    let b = c.workspace();
    let url = format!("projects/{p}/transfer");
    let body =
        json!({"source_workspace_id":a,"target_workspace_id":b,"confirm_name":"测试空间/测试项目"});
    let mut invalid = body.clone();
    invalid["target_workspace_id"] = json!(a);
    c.error("POST", &url, invalid, 422);
    for (field, value) in [("confirm_name", "测试项目"), ("source_workspace_id", "old")] {
        let mut invalid = body.clone();
        invalid[field] = json!(value);
        c.error("POST", &url, invalid, 409);
    }
    c.user("member");
    let member = s.login("member");
    for (left, right) in [("owner", "editor"), ("editor", "owner")] {
        c.assign(&a, "member", left);
        c.assign(&b, "member", right);
        member.error("POST", &url, body.clone(), 403);
    }
    let outside = member.workspace();
    let mut blocked = body.clone();
    blocked["target_workspace_id"] = json!(outside);
    c.error("POST", &url, blocked, 403);
    c.delete(format!("projects/{p}"));
    c.error("POST", &url, body, 404);
}
