use super::*;
fn grant(c: &Api, mut b: V) -> (V, Api) {
    b["name"] = json!("测试工具");
    let t = decode(status(c.send("POST", "tokens", b), 201));
    assert!(t.get("token_hash").is_none());
    let api = c.bearer(&t);
    (t, api)
}

#[test]
fn token_lifecycle() {
    let (s, c, w, p) = owner();
    c.error("GET", "tokens/current", V::Null, 401);
    c.error("POST", "tokens", json!({"name":"a","project_ids":[w]}), 403);
    c.error(
        "POST",
        "tokens",
        json!({"name":"a","project_ids":[p],"expires_at":"2020-01-01T00:00:00Z"}),
        422,
    );
    let (t, h) = grant(&c, json!({"project_ids":[p]}));
    assert!(t["expires_at"].is_string());
    assert_eq!(t["scopes"], json!(["read"]));
    assert_eq!(h.get("tokens/current")["projects"][0]["id"], p);
    h.error(
        "POST",
        format!("projects/{p}/documents"),
        json!({"title":"X"}),
        403,
    );
    for url in [
        "tokens",
        "users",
        "system/audit",
        &format!("projects/{p}/export"),
        &format!("projects/{p}/attachments?draft=true"),
        &format!("projects/{p}/documents?trash=true"),
    ] {
        h.error("GET", url, V::Null, 403);
    }
    let listed = c.get("tokens");
    let secret = t["token"].as_str().unwrap();
    assert!(!listed.to_string().contains(secret) && !listed.to_string().contains("token_hash"));
    assert!(listed["tokens"][0]["last_used_at"].is_string());
    let mut z = zip(c.send("POST", "system/export", V::Null));
    assert!(
        !String::from_utf8(member(&mut z, "records.jsonl"))
            .unwrap()
            .contains("[\"access_tokens\",")
    );
    database(&s.backup(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM access_tokens")
                .fetch_one(db)
                .await
                .unwrap(),
            0
        )
    });
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT token_hash FROM access_tokens WHERE id=?")
                .bind(id(&t))
                .fetch_one(&mut *db)
                .await
                .unwrap(),
            digest(secret)
        );
        sqlx::query("UPDATE access_tokens SET expires_at='2000-01-01' WHERE id=?")
            .bind(id(&t))
            .execute(db)
            .await
            .unwrap();
    });
    h.error("GET", "tokens/current", V::Null, 401);
    let (t, h) = grant(&c, json!({"project_ids":[p],"expires_at":null}));
    assert!(t["expires_at"].is_null());
    c.delete(format!("tokens/{}", id(&t)));
    h.error("GET", "tokens/current", V::Null, 401);
    assert!(
        !c.get("system/audit")
            .to_string()
            .contains(t["token"].as_str().unwrap())
    );
}

#[test]
fn project_scope_and_drafts() {
    let (_s, c, w, p) = owner();
    let other = c.project(&w);
    let outside = c.project(&w);
    let (t, h) = grant(
        &c,
        json!({"project_ids":[p,other],"scopes":["doc:update","memo:manage"]}),
    );
    assert_eq!(list(&h.get("tokens/current")["projects"]).len(), 2);
    let d = c.doc(&p, json!({"title":"隔离测试"}));
    let url = path(&d);
    for pid in [&other, &outside] {
        c.doc(
            pid,
            json!({"title":"隔离测试","content":format!("[目标](/#/doc/{})",id(&d))}),
        );
    }
    h.error("GET", format!("projects/{outside}/documents"), V::Null, 404);
    status(
        h.request("GET", &url)
            .header("X-KnowTrace-Project", &other)
            .send()
            .unwrap(),
        404,
    );
    let results = h.get("search?q=隔离测试");
    assert_eq!(list(&results).len(), 2);
    for k in [&p, &other] {
        find(&results, "project_id", k);
    }
    c.put(
        format!("{url}/draft"),
        json!({"base_revision_id":revision(&d),"title":"私密"}),
    );
    let info = h.get(&url);
    assert!(info["draft"].is_null());
    assert_eq!(list(&info["backlinks"]).len(), 1);
    h.patch(
        &url,
        json!({"title":"新版","base_revision_id":revision(&d)}),
    );
    assert_eq!(c.get(&url)["draft"]["title"], "私密");
    let memo = h.post(
        format!("projects/{p}/memos"),
        json!({"title":"备忘","content":"资料"}),
    );
    h.error(
        "POST",
        format!("memos/{}/convert", id(&memo)),
        json!({}),
        403,
    );
    assert!(
        c.get("system/audit?action=document_updated")
            .to_string()
            .contains(&id(&t))
    );
}

#[test]
fn token_live_role_and_disable() {
    let (s, c, w, p) = owner();
    let name = "reader";
    let uid = c.user(name);
    let assign = |role| c.assign(&w, name, role);
    assign("editor");
    let (_, h) = grant(
        &s.login(name),
        json!({"project_ids":[p],"scopes":["doc:create"]}),
    );
    assign("viewer");
    h.error(
        "POST",
        format!("projects/{p}/documents"),
        json!({"title":"受限"}),
        403,
    );
    assign("remove");
    assert_eq!(h.get("tokens/current")["projects"], json!([]));
    for active in [false, true] {
        c.patch(format!("users/{uid}"), json!({"is_active":active}));
    }
    h.error("GET", "tokens/current", V::Null, 401);
    assert_eq!(c.get("auth/me/activity?action=token_revoked"), json!([]));
    assert_eq!(list(&c.get("system/audit?action=token_revoked")).len(), 1);
    assign("editor");
    let (t, h) = grant(&s.login(name), json!({"project_ids":[p]}));
    let plan = c.get(format!("users/{uid}/deletion"));
    status(
        c.send(
            "DELETE",
            format!("users/{uid}"),
            json!({"username":name,"token":plan["token"]}),
        ),
        200,
    );
    h.error("GET", "tokens/current", V::Null, 401);
    database(&s.root(), async |db| {
        assert!(
            sqlx::query_scalar::<_, String>("SELECT revoked_at FROM access_tokens WHERE id=?")
                .bind(id(&t))
                .fetch_one(db)
                .await
                .is_ok()
        )
    });
}

#[test]
fn provisioning_scopes() {
    let (_s, c, w, p) = owner();
    c.error("POST", "tokens", json!({"name":"empty"}), 422);
    c.error(
        "POST",
        "tokens",
        json!({"name":"empty","scopes":["project:create"]}),
        422,
    );
    let (_, read) = grant(&c, json!({"project_ids":[p]}));
    read.error("POST", "workspaces", json!({"name":"no"}), 403);
    let (_, space) = grant(&c, json!({"scopes":["workspace:create"]}));
    let new = space.workspace();
    let url = format!("workspaces/{new}/projects");
    space.error("POST", &url, json!({"name":"no"}), 403);
    let (_, project) = grant(&c, json!({"scopes":["project:create"],"workspace_ids":[w]}));
    project.error("POST", url, json!({"name":"no"}), 404);
    project.error("POST", "workspaces", json!({"name":"no"}), 403);
    project.error("GET", format!("projects/{p}/documents"), V::Null, 404);
    let pid = project.project(&w);
    let info = project.get("tokens/current");
    assert_eq!(list(&info["projects"]).len(), 1);
    assert_eq!(info["projects"][0]["id"], pid);
    project.error(
        "POST",
        format!("projects/{pid}/documents"),
        json!({"title":"no"}),
        403,
    );
}

#[test]
fn token_retention_across_accounts_requires_cleanup() {
    use std::collections::BTreeSet;
    let (s, c, _, p) = owner();
    c.user("other");
    let other = s.login("other");
    let [active, revoked, expired, recent, old, both] =
        [0; 6].map(|_| id(&grant(&c, json!({"project_ids":[p], "expires_at":null})).0));
    for token in [&revoked, &old, &both] {
        c.delete(format!("tokens/{token}"));
    }
    let cutoff = chrono::Utc::now() - chrono::TimeDelta::days(30);
    database(&s.root(), async |db| {
        sqlx::query("UPDATE access_tokens SET revoked_at=? WHERE id=?")
            .bind(cutoff.to_rfc3339())
            .bind(&old)
            .execute(&mut *db)
            .await
            .unwrap();
        // A later revocation must not restart the retention period after expiry.
        for (token, hours) in [(&expired, -1), (&both, -1), (&recent, 1)] {
            sqlx::query("UPDATE access_tokens SET expires_at=? WHERE id=?")
                .bind((cutoff + chrono::TimeDelta::hours(hours)).to_rfc3339())
                .bind(token)
                .execute(&mut *db)
                .await
                .unwrap();
        }
    });
    let ids = || {
        list(&c.get("tokens")["tokens"])
            .iter()
            .map(id)
            .collect::<BTreeSet<_>>()
    };
    other.error(
        "POST",
        "tokens",
        json!({"name":"拒绝","project_ids":[p]}),
        403,
    );
    assert_eq!(ids().len(), 6);
    grant(&other, json!({"scopes":["workspace:create"]}));
    assert_eq!(ids().len(), 6);
    let preview = c.get("system/cleanup");
    assert_eq!(preview["pending"]["tokens"], 3);
    c.post(
        "system/cleanup/run",
        json!({"confirmation":preview["confirmation"]}),
    );
    assert_eq!(ids(), BTreeSet::from([active, revoked, recent]));
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT action FROM audit_logs WHERE target_id=? ORDER BY action"
            )
            .bind(old)
            .fetch_all(db)
            .await
            .unwrap(),
            ["token_created", "token_revoked"]
        );
    });
}

/// 编辑者可追加指定项目或授权整个空间，但不能获得建项目权限。
#[test]
fn edit_dynamic_grants() {
    let (s, c, w, a) = owner();
    c.user("editor");
    c.assign(&w, "editor", "editor");
    let editor = s.login("editor");
    let (t, h) = grant(&editor, json!({"project_ids":[a]}));
    let path = format!("tokens/{}", id(&t));
    let b = c.project(&w);
    let url = format!("projects/{b}/documents");
    h.error("GET", &url, V::Null, 404);
    let mut body = json!({"name":"编辑助手","version":1,"project_ids":[a,b],"workspace_ids":[],"access_workspace_ids":[],"scopes":["read"]});
    h.error("PATCH", &path, body.clone(), 403);
    c.error("PATCH", &path, body.clone(), 404);
    let updated = editor.patch(&path, body.clone());
    assert_eq!(updated["version"], 2);
    assert_eq!(updated["expires_at"], t["expires_at"]);
    assert!(updated.get("token").is_none() && updated.get("token_hash").is_none());
    editor.error("PATCH", &path, body.clone(), 409);
    h.get(&url);
    let outside = c.workspace();
    body["version"] = json!(2);
    body["project_ids"] = json!([a]);
    body["access_workspace_ids"] = json!([outside]);
    editor.error("PATCH", &path, body.clone(), 403);
    body["access_workspace_ids"] = json!([w]);
    body["scopes"] = json!(["doc:create"]);
    editor.patch(&path, body.clone());
    let future = c.project(&w);
    let other = c.project(&outside);
    c.assign(&outside, "editor", "editor");
    for pid in [&future, &other] {
        c.doc(pid, json!({"title":"动态授权测试"}));
    }
    assert_eq!(list(&h.get("tokens/current")["projects"]).len(), 3);
    assert_eq!(list(&h.get("search?q=动态授权测试")).len(), 1);
    status(
        h.request("GET", &url)
            .header("X-KnowTrace-Project", &other)
            .send()
            .unwrap(),
        404,
    );
    status(
        h.request("GET", &url)
            .header("X-KnowTrace-Project", &future)
            .send()
            .unwrap(),
        404,
    );
    h.error(
        "POST",
        format!("workspaces/{w}/projects"),
        json!({"name":"越权"}),
        403,
    );
    h.post(&url, json!({"title":"编辑者"}));
    c.assign(&w, "editor", "viewer");
    h.error("POST", &url, json!({"title":"受限"}), 403);
    body["version"] = json!(3);
    body["access_workspace_ids"] = json!([]);
    editor.patch(&path, body.clone());
    h.error("GET", &url, V::Null, 404);
    assert_eq!(list(&h.get("tokens/current")["projects"]).len(), 1);
    let (_, dynamic) = grant(&editor, json!({"access_workspace_ids":[w]}));
    dynamic.get(&url);
    c.assign(&w, "editor", "remove");
    assert_eq!(dynamic.get("tokens/current")["projects"], json!([]));
    let audit = c.get("system/audit?action=token_updated");
    assert_eq!(list(&audit).len(), 3);
    assert!(audit.to_string().contains(&w));
    assert!(!audit.to_string().contains(t["token"].as_str().unwrap()));
    c.assign(&w, "editor", "editor");
    editor.delete(&path);
    editor.error("PATCH", &path, body, 404);
}

/// 自动授权会让旧表单过期，过期令牌不可通过编辑恢复。
#[test]
fn automatic_grant_version_and_expiry() {
    let (s, c, w, p) = owner();
    let (t, h) = grant(&c, json!({"workspace_ids":[w],"scopes":["project:create"]}));
    let path = format!("tokens/{}", id(&t));
    let b = json!({"name":"更新","version":1,"project_ids":[p],"workspace_ids":[],"access_workspace_ids":[],"scopes":["read"]});
    h.project(&w);
    c.error("PATCH", &path, b.clone(), 409);
    database(&s.root(), async |db| {
        sqlx::query("UPDATE access_tokens SET expires_at='2000'")
            .execute(&mut *db)
            .await
            .unwrap();
    });
    c.error("PATCH", &path, b, 404);
}

/// 描述只随已授权项目按需返回，令牌不能修改描述或借创建权限读取空间信息。
#[test]
fn descriptions_follow_read_grants() {
    let (server, c, w, p) = owner();
    let project = format!("projects/{p}");
    let space = format!("workspaces/{w}");
    c.patch(&space, json!({"name":"实践","description":"跨项目经验"}));
    c.patch(&project, json!({"name":"工程","description":"日志规范"}));
    let other = c.project(&w);
    let hidden = c.post(
        format!("{space}/projects"),
        json!({"name":"内部","description":"隐藏项目描述"}),
    );
    let outside = c.post(
        "workspaces",
        json!({"name":"另一空间","description":"隐藏空间描述"}),
    );
    let (token, api) = grant(
        &c,
        json!({"project_ids":[p,other],"workspace_ids":[id(&outside)],"scopes":["project:create"]}),
    );
    let compact = api.get("tokens/current");
    assert!(!compact.to_string().contains("description"));
    let single = api.get(format!("tokens/current?description_project={p}"));
    assert_eq!(
        find(&single["projects"], "id", &p)["workspace_description"],
        "跨项目经验"
    );
    assert_eq!(
        find(&single["projects"], "id", &p)["description"],
        "日志规范"
    );
    assert!(
        find(&single["projects"], "id", &other)
            .get("description")
            .is_none()
    );
    let url = "tokens/current?include_descriptions=true";
    let all = api.get(url);
    assert_eq!(list(&all["projects"]).len(), 2);
    assert_eq!(find(&all["projects"], "id", &other)["description"], "");
    assert!(!all.to_string().contains("隐藏"));
    assert!(
        !api.get(format!(
            "tokens/current?description_project={}",
            id(&hidden)
        ))
        .to_string()
        .contains("description")
    );
    api.error(
        "PATCH",
        &project,
        json!({"name":"工程","description":"绕过编辑"}),
        403,
    );
    api.error(
        "POST",
        format!("workspaces/{}/projects", id(&outside)),
        json!({"name":"新项目","description":"绕过创建"}),
        403,
    );
    assert!(
        !api.get(format!("{project}/context"))
            .to_string()
            .contains("日志规范")
    );
    c.user("reader");
    c.assign(&w, "reader", "editor");
    let editor = server.login("reader");
    editor.error(
        "PATCH",
        &space,
        json!({"name":"实践","description":"编辑"}),
        403,
    );
    editor.error(
        "PATCH",
        &project,
        json!({"name":"工程","description":"编辑"}),
        403,
    );
    let (_, delegated) = grant(&editor, json!({"access_workspace_ids":[w]}));
    assert!(delegated.get(url).to_string().contains("日志规范"));
    c.assign(&w, "reader", "remove");
    assert_eq!(delegated.get(url)["projects"], json!([]));
    c.delete(format!("tokens/{}", id(&token)));
    api.error("GET", url, V::Null, 401);
}
