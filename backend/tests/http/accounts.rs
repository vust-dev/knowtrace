use super::*;
#[test]
fn five_character_setup() {
    let s = Server::start();
    let c = s.client();
    status(
        c.send(
            "POST",
            "auth/setup",
            json!({"username":"owner","password":"a7B!x"}),
        ),
        201,
    );
    assert_eq!(c.get("system/info")["min_password_length"], 5);
}

#[test]
fn password_length() {
    let (s, c, _, _) = owner();
    let mut data = json!({"username":"short-pass","password":"1234"});
    c.error("POST", "users", data.clone(), 422);
    data["password"] = json!("12345");
    c.error("POST", "users", data.clone(), 422);
    let mut settings = c.get("system/info");
    assert_eq!(settings["min_password_length"], 5);
    assert_eq!(settings["reject_weak_passwords"], true);
    status(
        c.send(
            "POST",
            "users",
            json!({"username":"five","password":"a7B!x"}),
        ),
        201,
    );
    settings["reject_weak_passwords"] = json!(false);
    c.put("system/settings", settings.clone());
    status(c.send("POST", "users", data.clone()), 201);
    let u = s.client();
    u.post("auth/login", data.clone());
    u.error(
        "PATCH",
        "auth/me",
        json!({"old_password":"12345","password":"abcd"}),
        422,
    );
    u.patch(
        "auth/me",
        json!({"old_password":"12345","password":"abcde"}),
    );
    data["password"] = json!("abcde");
    settings["min_password_length"] = json!(15);
    settings["reject_weak_passwords"] = json!(true);
    c.put("system/settings", settings.clone());
    u.post("auth/login", data);
    u.error(
        "PATCH",
        "auth/me",
        json!({"old_password":"abcde","password":"test-password"}),
        422,
    );
    u.error(
        "PATCH",
        "auth/me",
        json!({"old_password":"abcde","password":"111111111111111"}),
        422,
    );
    u.patch(
        "auth/me",
        json!({"old_password":"abcde","password":"valid-long-password"}),
    );
    for n in [4, 129] {
        settings["min_password_length"] = json!(n);
        c.error("PUT", "system/settings", settings.clone(), 422);
    }
}

#[test]
fn account_deletion() {
    let (s, c, w, p) = owner();
    let name = "离职成员";
    let uid = c.user(name);
    let profile = format!("users/{uid}");
    let preview = || c.get(format!("{profile}/deletion"));
    let remove = |plan: &V, name: &str| {
        c.send(
            "DELETE",
            &profile,
            json!({"username":name,"token":plan["token"]}),
        )
    };
    let admin = id(&c.get("auth/me"));
    c.error("GET", format!("users/{admin}/deletion"), V::Null, 403);
    c.error(
        "DELETE",
        format!("users/{admin}"),
        json!({"username":"admin","token":""}),
        403,
    );
    let role = c.post(
        "roles",
        json!({"name":"交接测试","grants":{(&w):"editor"},"user_ids":[uid]}),
    );
    c.assign(&w, name, "viewer");
    let u = s.login(name);
    u.error("GET", format!("{profile}/deletion"), V::Null, 403);
    u.error("DELETE", &profile, json!({"username":name,"token":""}), 403);
    let private = id(&u.post("workspaces", json!({"name":"交接空间"})));
    let plan = preview();
    assert_eq!(
        plan["blocked_spaces"],
        json!([{"id":private,"name":"交接空间"}])
    );
    status(remove(&plan, name), 409);
    c.error("PATCH", &profile, json!({"is_active":false}), 409);
    u.assign(&private, "admin", "owner");
    let upload = |draft| {
        let q = if draft {
            format!("?draft_id={}", uuid::Uuid::new_v4())
        } else {
            String::new()
        };
        decode(u.upload(format!("projects/{p}/attachments{q}"), "交接.txt", b"abc"))
    };
    let public = upload(false);
    let disposable = upload(true);
    let shared = upload(true);
    let url = path(&u.doc(&p, json!({"title":"保留历史作者","content":public["url"]})));
    let memos = format!("projects/{p}/memos");
    u.post(&memos, json!({"title":"共享备忘","content":shared["url"]}));
    let stale = preview();
    u.put(
        format!("{url}/draft"),
        json!({"base_revision_id":revision(&u.get(&url)),"title":"草稿","content":disposable["url"]}),
    );
    status(remove(&stale, name), 409);
    let plan = preview();
    assert_eq!(plan["blocked_spaces"], json!([]));
    assert_eq!(plan["memberships"], 2);
    for key in [
        "roles",
        "drafts",
        "draft_files",
        "documents",
        "revisions",
        "attachments",
        "memos",
    ] {
        assert_eq!(plan[key], 1);
    }
    status(remove(&plan, "错误用户名"), 400);
    u.get("auth/me");
    success(remove(&plan, name));
    u.error("GET", "auth/me", V::Null, 401);
    u.error("POST", "auth/login", credentials(name), 401);
    status(remove(&plan, name), 404);
    c.error("PATCH", &profile, json!({"is_active":true}), 404);
    assert!(!has(&c.get("users"), &uid));
    assert!(
        list(&c.get(format!("workspaces/{w}/members")))
            .iter()
            .all(|m| m["user_id"] != uid)
    );
    let mut changed = find(&c.get("roles"), "id", &id(&role)).clone();
    assert_eq!(changed["user_ids"], json!([]));
    assert_eq!(changed["version"], role["version"].as_i64().unwrap() + 1);
    changed["user_ids"] = json!([uid]);
    c.error("PUT", format!("roles/{}", id(&role)), changed, 404);
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM drafts WHERE created_by=?")
                .bind(&uid)
                .fetch_one(&mut *db)
                .await
                .unwrap(),
            0
        );
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT password_hash FROM users WHERE id=?")
                .bind(&uid)
                .fetch_one(db)
                .await
                .unwrap(),
            ""
        );
    });
    assert!(!s.file(&id(&disposable)).exists());
    assert!(s.file(&id(&shared)).exists());
    assert_eq!(
        c.send(
            "GET",
            format!("attachments/{}/content", id(&public)),
            V::Null
        )
        .bytes()
        .unwrap(),
        "abc"
    );
    assert_eq!(c.get(memos)[0]["created_by"], uid);
    assert_ne!(c.user(name), uid);
    u.post("auth/login", credentials(name));
    assert_eq!(u.get("workspaces"), json!([]));
    assert_eq!(c.get(&url)["author"], "离职成员（已删除）");
    assert_eq!(
        c.get(format!("{url}/revisions"))[0]["author"],
        "离职成员（已删除）"
    );
    let logs = c.get(format!("system/audit?q={uid}"));
    assert!(
        list(&logs)
            .iter()
            .any(|r| r["actor_id"] == uid && r["actor_deleted"] == true)
    );
    assert_eq!(find(&logs, "action", "user_deleted")["actor_id"], admin);
}

#[test]
fn admin_handover_is_atomic_and_scoped() {
    let (s, c, w, _) = owner();
    let uid = c.user("原所有者");
    let next = c.user("接手人");
    let inactive = c.user("已停用接手人");
    c.patch(format!("users/{inactive}"), json!({"is_active":false}));
    let url = format!("users/{uid}/handover");
    let u = s.login("原所有者");
    let a = u.workspace();
    let b = u.workspace();
    u.assign(&a, "接手人", "viewer");
    let valid = json!({"successors":{(&a):next,(&b):next}});
    u.error("POST", &url, valid.clone(), 403);
    for (choices, code) in [
        (json!({(&a):next}), 409),
        (json!({(&a):next,(&b):next,(&w):next}), 409),
        (json!({(&a):next,(&b):uid}), 400),
        (json!({(&a):next,(&b):inactive}), 400),
    ] {
        c.error("POST", &url, json!({"successors":choices}), code);
    }
    let both = |client: &Api| {
        let rows = client.get("workspaces");
        assert_eq!(list(&rows).len(), 2);
        for k in [&a, &b] {
            assert_eq!(find(&rows, "id", k)["role"], "owner");
        }
    };
    both(&u);
    c.post(&url, valid.clone());
    c.error("POST", &url, valid, 409);
    assert_eq!(u.get("workspaces"), json!([]));
    u.get("auth/me");
    c.error("GET", format!("workspaces/{a}/projects"), V::Null, 403);
    c.error("GET", format!("workspaces/{b}/members"), V::Null, 403);
    both(&s.login("接手人"));
    let logs = c.get("system/audit?action=workspace_transferred&q=接手人");
    assert_eq!(list(&logs).len(), 2);
    for space in [a, b] {
        assert_eq!(
            find(&logs, "target_id", &format!("{space}/{uid}/{next}"))["actor"],
            "admin"
        );
    }
}

#[test]
fn avatar_is_personal_and_replaced_atomically() {
    let (s, c, w, p) = owner();
    let url = "auth/me/avatar";
    c.user("colleague");
    let colleague = s.login("colleague");
    colleague.put(url, json!({"avatar":"owl"}));
    c.put(url, json!({"avatar":"fox"}));
    for invalid in ["https://invalid.test/", "data:image/jpeg;base64,AAAA"] {
        c.error("PUT", url, json!({"avatar":invalid}), 422);
    }
    assert_eq!(c.get("auth/me")["avatar"], "fox");
    assert_eq!(colleague.get("auth/me")["avatar"], "owl");
    assert_eq!(
        find(&c.get("users"), "username", "colleague")["avatar"],
        "owl"
    );
    assert_eq!(c.get(format!("workspaces/{w}/members"))[0]["avatar"], "fox");
    let d = c.doc(&p, json!({"title":"头像测试","content":"正文"}));
    assert_eq!(c.get(path(&d))["avatar"], "fox");
    c.put(url, json!({"avatar":null}));
    assert!(c.get(path(&d))["avatar"].is_null());
}

#[test]
fn trusted_proxy_login_limits_are_isolated_and_expire() {
    let s = Server::with_proxies("127.0.0.1");
    let c = s.client();
    c.error(
        "POST",
        "auth/setup",
        json!({"username":"admin","password":"four"}),
        422,
    );
    c.error(
        "POST",
        "auth/setup",
        json!({"username":"admin","password":"123456789012"}),
        422,
    );
    c.post("auth/setup", credentials("admin"));
    let attempt = |source: &str, name: &str| {
        c.request("POST", "auth/login")
            .header("X-Forwarded-For", source)
            .json(&credentials(name))
            .send()
            .unwrap()
    };
    for n in 0..10 {
        status(attempt("192.0.2.3", &format!("unknown-{n}")), 401);
    }
    let res = status(attempt("192.0.2.3", "admin"), 429);
    assert!(
        res.headers()["retry-after"]
            .to_str()
            .unwrap()
            .parse::<u64>()
            .unwrap()
            > 800
    );
    success(attempt("192.0.2.4", "admin"));
    database(&s.root(), async |db| {
        sqlx::query("UPDATE login_failures SET failed_at=0,blocked_until=0")
            .execute(db)
            .await
            .unwrap();
    });
    success(attempt("192.0.2.3", "admin"));
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM login_failures")
                .fetch_one(db)
                .await
                .unwrap(),
            0
        );
    });
}

#[test]
fn login_limits_reset_only_the_successful_pair() {
    let (s, c, _, _) = owner();
    let bad = json!({"username":"admin","password":"invalid-pass"});
    c.error("POST", "auth/login", bad.clone(), 401);
    c.post("auth/login", credentials("admin"));
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM login_failures")
                .fetch_one(&mut *db)
                .await
                .unwrap(),
            0
        );
        for _ in 0..5 {
            sqlx::query("INSERT INTO login_failures VALUES(?,?,unixepoch()*1000,0)")
                .bind(digest("127.0.0.1"))
                .bind(digest("admin"))
                .execute(&mut *db)
                .await
                .unwrap();
        }
    });
    status(
        c.request("POST", "auth/login")
            .header("X-Forwarded-For", "192.0.2.123")
            .json(&bad)
            .send()
            .unwrap(),
        429,
    );
    database(&s.root(), async |db| {
        sqlx::query("UPDATE login_failures SET source=hex(randomblob(8))")
            .execute(&mut *db)
            .await
            .unwrap();
        for _ in 0..5 {
            sqlx::query("INSERT INTO login_failures VALUES('other',?,unixepoch()*1000,0)")
                .bind(digest("admin"))
                .execute(&mut *db)
                .await
                .unwrap();
        }
    });
    c.error("POST", "auth/login", credentials("admin"), 429);
    c.error("POST", "auth/login", credentials("different"), 401);
}

#[test]
fn appearance_is_private_and_independent_of_the_global_switch() {
    let (s, admin, _, _) = owner();
    let guest = s.client();
    let status = guest.get("auth/status");
    assert_eq!(status["festivals_enabled"], true);
    assert!(chrono::DateTime::parse_from_rfc3339(status["server_time"].as_str().unwrap()).is_ok());
    let path = "auth/me/appearance";
    let defaults = json!({"enabled":true,"motion":true,"dismissed":null});
    let saved = json!({"enabled":true,"motion":false,"dismissed":"spring:2027"});
    guest.error("PUT", path, defaults.clone(), 401);
    admin.user("reader");
    let reader = s.login("reader");
    reader.error(
        "PUT",
        "system/settings",
        json!({"festivals_enabled":false}),
        403,
    );
    reader.error(
        "PUT",
        path,
        json!({"enabled":true,"motion":false,"dismissed":"spring"}),
        422,
    );
    let always = json!({"enabled":true,"motion":"always","dismissed":null});
    assert_eq!(reader.put(path, always.clone()), always);
    assert_eq!(s.login("reader").get("auth/me")["appearance"], always);
    reader.error(
        "PUT",
        path,
        json!({"enabled":true,"motion":"invalid","dismissed":null}),
        422,
    );
    assert_eq!(reader.put(path, saved.clone()), saved);
    admin.put("system/settings", json!({"festivals_enabled":false}));
    admin.put("system/settings", json!({"max_share_days":7}));
    assert_eq!(guest.get("auth/status")["festivals_enabled"], false);
    assert_eq!(admin.get("auth/me")["appearance"], defaults);
    assert_eq!(s.login("reader").get("auth/me")["appearance"], saved);
    reader.put(path, defaults.clone());
    assert_eq!(reader.get("auth/me")["appearance"], defaults);
}
