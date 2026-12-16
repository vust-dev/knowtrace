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
