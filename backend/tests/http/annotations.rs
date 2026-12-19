//! 验证批注与原文的授权、修订及清理边界。
use super::*;

/// 阅读者可以独立记录，管理员和项目令牌不能代读或操作。
#[test]
fn private_annotations() {
    let (s, c, w, p) = owner();
    c.user("reader");
    c.assign(&w, "reader", "viewer");
    let reader = s.login("reader");
    let d = c.doc(&p, json!({"title":"保密标题","content":"甲😀 **乙丙** 丁"}));
    let url = path(&d);
    let notes = format!("{url}/annotations");
    let original = c.get(&url);
    let mut b = json!({"id":uuid::Uuid::new_v4().to_string(),"revision_id":revision(&d),"content":"私人想法","quote":"乙丙","start_offset":1,"anchor_format":1});
    reader.error("POST", &notes, b.clone(), 422);
    b["start_offset"] = json!(2);
    let a = reader.post(&notes, b.clone());
    assert_eq!(reader.post(&notes, b), a);
    assert_eq!(a["prefix"], "甲😀");
    let item = format!("annotations/{}", id(&a));
    assert_eq!(reader.get("annotations?summary=true")["pending"], 1);
    assert_eq!(reader.get("annotations?q=乙丙")["total"], 1);
    assert_eq!(c.get(&notes), json!([]));
    c.error("GET", &item, V::Null, 404);
    c.error("DELETE", &item, json!({"version":1}), 404);
    let token = c.post("tokens", json!({"name":"reader","project_ids":[p]}));
    c.bearer(&token).error("GET", "annotations", V::Null, 403);
    reader.patch(&item, json!({"version":1,"status":"resolved"}));
    reader.error("PATCH", &item, json!({"version":1,"content":"冲突"}), 409);
    assert_eq!(reader.get("annotations?status=pending")["total"], 0);
    assert_eq!(original, c.get(&url));
    c.delete(&url);
    assert_eq!(reader.get("annotations?q=乙丙")["total"], 0);
    let hidden = reader.get(&item);
    assert_eq!(hidden["source"], "hidden");
    for field in [
        "quote",
        "title",
        "project_id",
        "document_id",
        "revision_id",
        "prefix",
        "suffix",
        "workspace_name",
    ] {
        assert!(hidden[field].is_null());
    }
    c.post(format!("{url}/recover"), V::Null);
    assert_eq!(reader.get(&item)["quote"], "乙丙");
    c.delete(&url);
    let trash = c.get(format!("projects/{p}/documents?trash=true"));
    c.post(
        format!("{url}/purge"),
        json!({"deleted_at":trash[0]["deleted_at"]}),
    );
    let detached = reader.patch(&item, json!({"version":2,"status":"pending"}));
    assert_eq!(detached["source"], "deleted");
    assert_eq!(detached["content"], "私人想法");
    reader.error("DELETE", &item, json!({"version":2}), 409);
    success(reader.send("DELETE", &item, json!({"version":3})));
    assert_eq!(reader.get("annotations")["total"], 0);
}

/// 项目转移后撤回所有来源信息，重新授权才恢复。注销后同名用户不能继承。
#[test]
fn annotation_access_changes() {
    let (s, c, w, p) = owner();
    let dest = id(&c.post("workspaces", json!({"name":"目标"})));
    let user = c.user("former");
    c.assign(&w, "former", "viewer");
    let reader = s.login("former");
    let d = c.doc(&p, json!({"title":"撤权测试","content":"敏感摘录"}));
    let url = format!("{}/annotations", path(&d));
    let body = json!({"id":uuid::Uuid::new_v4().to_string(),"revision_id":revision(&d),"content":"独立想法","quote":"敏感摘录","anchor_format":1,"start_offset":0});
    let n = reader.post(&url, body.clone());
    let mine = c.post(&url, body);
    assert_ne!(mine["owner_id"], n["owner_id"]);
    c.post(format!("projects/{p}/transfer"),json!({"source_workspace_id":w,"target_workspace_id":dest,"confirm_name":"测试空间/测试项目"}));
    reader.error("GET", &url, V::Null, 403);
    let inbox = reader.get("annotations");
    assert_eq!(inbox["sources"], json!([]));
    assert_eq!(inbox["items"][0]["source"], "hidden");
    assert_eq!(
        reader.get(format!("annotations?project_id={p}"))["total"],
        0
    );
    assert_eq!(reader.get("annotations?q=敏感")["total"], 0);
    reader.patch(
        format!("annotations/{}", id(&n)),
        json!({"version":1,"content":"可继续整理"}),
    );
    c.assign(&dest, "former", "viewer");
    assert_eq!(reader.get(&url)[0]["quote"], "敏感摘录");
    let plan = c.get(format!("users/{user}/deletion"));
    success(c.send(
        "DELETE",
        format!("users/{user}"),
        json!({"username":"former","token":plan["token"]}),
    ));
    c.user("former");
    assert_eq!(s.login("former").get("annotations")["total"], 0);
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM annotations")
                .fetch_one(db)
                .await
                .unwrap(),
            1
        );
    });
}

/// 批注汇总跨项目分页，私有文字不会混入知识搜索、分享或项目导出。
#[test]
fn annotation_inbox_and_exports() {
    let (s, c, w, p) = owner();
    let other = id(&c.post(
        format!("workspaces/{w}/projects"),
        json!({"name":"另一个项目"}),
    ));
    let first = c.doc(&p, json!({"title":"文章一","content":"正文"}));
    let second = c.doc(&other, json!({"title":"文章二","content":"正文"}));
    for index in 0..21 {
        let d = if index == 0 { &first } else { &second };
        c.post(
            format!("{}/annotations", path(d)),
            json!({"revision_id":revision(d),"content":format!("隐私文字{index}")}),
        );
    }
    let page = c.get("annotations?status=pending&page=2");
    assert_eq!(page["total"], 21);
    assert_eq!(list(&page["items"]).len(), 1);
    assert_eq!(list(&page["sources"]).len(), 2);
    assert_eq!(
        c.get(format!("annotations?workspace_id={w}&project_id={other}"))["total"],
        20
    );
    assert_eq!(
        c.get(format!("annotations?document_id={}", id(&first)))["total"],
        1
    );
    assert_eq!(c.get("search?q=隐私文字"), json!([]));
    c.put(format!("workspaces/{w}/sharing"), json!({"enabled":true}));
    let share = c.post(
        format!("{}/shares", path(&first)),
        json!({"revision_id":revision(&first),"hours":1}),
    );
    let public = s
        .client()
        .post("public/read", json!({"token":share["token"]}));
    assert!(!public.to_string().contains("隐私文字"));
    assert!(public.get("annotations").is_none());
    let mut archive = zip(c.send("GET", format!("projects/{p}/export?history=true"), V::Null));
    for i in 0..archive.len() {
        let mut data = Vec::new();
        archive.by_index(i).unwrap().read_to_end(&mut data).unwrap();
        assert!(!String::from_utf8_lossy(&data).contains("隐私文字"));
    }
}

/// 令牌投影、筛选项、计数、详情与写入必须同时受范围和权限限制。
#[test]
fn annotation_token_boundaries() {
    let (_s, c, w, p) = owner();
    let other = id(&c.post(
        format!("workspaces/{w}/projects"),
        json!({"name":"其他项目"}),
    ));
    let add = |project: &str, title: &str| {
        let d = c.doc(project, json!({"title":title,"content":"内容"}));
        let n = c.post(
            format!("{}/annotations", path(&d)),
            json!({"revision_id":revision(&d),"content":title}),
        );
        (d, format!("annotations/{}", id(&n)))
    };
    let (doc, first) = add(&p, "甲");
    let (_, second) = add(&other, "乙");
    c.error(
        "POST",
        "tokens",
        json!({"name":"缺少读取","project_ids":[p],"scopes":["annotation:manage"]}),
        422,
    );
    let token = c.post("tokens", json!({"name":"测试批注","project_ids":[p]}));
    let a = c.bearer(&token);
    a.error("GET", "annotations", V::Null, 403);
    let grant = |v: i32, scopes: V| {
        c.patch(format!("tokens/{}",id(&token)),json!({"name":"测试批注","version":v,"project_ids":[p],"workspace_ids":[],"access_workspace_ids":[],"scopes":scopes}));
    };
    grant(1, json!(["annotation:read"]));
    assert_eq!(a.get(&first)["content"], "甲");
    let page = a.get("annotations");
    assert_eq!(page["total"], 1);
    assert_eq!(list(&page["sources"]).len(), 1);
    assert_eq!(a.get("annotations?summary=true")["pending"], 1);
    assert_eq!(a.get("annotations?q=乙")["total"], 0);
    a.error("GET", &second, V::Null, 404);
    a.error("PATCH", &first, json!({"version":1,"content":"越权"}), 403);
    grant(2, json!(["annotation:read", "annotation:manage"]));
    a.error("GET", "annotations/changes", V::Null, 403);
    a.error("DELETE", &second, json!({"version":1}), 404);
    let edit =
        json!({"version":1,"content":"新想法","operation_id":uuid::Uuid::new_v4().to_string()});
    a.patch(&first, edit.clone());
    c.delete(path(&doc));
    assert_eq!(a.get("annotations")["total"], 0);
    assert_eq!(a.get("annotations?summary=true")["pending"], 0);
    a.error("PATCH", &first, edit, 404);
    a.error("GET", &first, V::Null, 404);
    c.post(format!("{}/recover", path(&doc)), V::Null);
    grant(3, json!(["read"]));
    a.error("GET", &first, V::Null, 403);
}

/// 按游标分批拉取，验证并发写入、操作去重、来源屏蔽、删除和跨账号重建。
#[test]
fn annotation_sync() {
    let (s, c, w, p) = owner();
    let d = c.doc(&p, json!({"title":"同步","content":"不要泄露"}));
    let notes = format!("{}/annotations", path(&d));
    let pull = |last: &V| {
        format!(
            "annotations/changes?limit=1&cursor={}",
            last["next_cursor"].as_str().unwrap()
        )
    };
    let op = || uuid::Uuid::new_v4().to_string();
    let create = json!({"revision_id":revision(&d),"content":"第一条","operation_id":op(),"quote":"不要泄露","start_offset":0,"anchor_format":1});
    let first = c.post(&notes, create.clone());
    assert_eq!(c.post(&notes, create.clone()), first);
    let mut changed = create.clone();
    changed["content"] = json!("重用操作");
    c.error("POST", &notes, changed, 409);
    let item = format!("annotations/{}", id(&first));
    let second = c.post(
        &notes,
        json!({"revision_id":revision(&d),"content":"第二条"}),
    );
    let page = c.get("annotations/changes?limit=1");
    assert_eq!(page["has_more"], true);
    assert_eq!(page["events"][0]["annotation"], first);
    let edit = json!({"version":1,"operation_id":op(),"content":"新版本"});
    assert_eq!(c.patch(&item, edit.clone())["version"], 2);
    assert_eq!(c.patch(&item, edit)["version"], 2);
    let next = c.get(pull(&page));
    assert_eq!(next["events"][0]["annotation"], second);
    assert_eq!(next["has_more"], true);
    let delta = c.get(pull(&next));
    assert_eq!(delta["events"][0]["annotation"]["version"], 2);
    assert_eq!(c.get(pull(&delta))["events"], json!([]));
    c.delete(path(&d));
    let hidden = c.get(pull(&delta));
    assert_eq!(hidden["events"][0]["annotation"]["source"], "hidden");
    assert!(!hidden.to_string().contains("不要泄露"));
    c.post(format!("{}/recover", path(&d)), V::Null);
    let recovered = c.get(format!(
        "annotations/changes?cursor={}",
        delta["next_cursor"].as_str().unwrap()
    ));
    assert_eq!(list(&recovered["events"]).len(), 2);
    assert_eq!(recovered["events"][0]["annotation"]["source"], "visible");
    let delete = json!({"version":2,"operation_id":op()});
    success(c.send("DELETE", &item, delete.clone()));
    success(c.send("DELETE", &item, delete));
    c.error("POST", &notes, create, 404);
    let removed = c.get(pull(&recovered));
    assert_eq!(
        removed["events"],
        json!([{"kind":"delete","id":id(&first)}])
    );
    assert_eq!(
        c.error("GET", "annotations/changes?cursor=broken", V::Null, 410)["code"],
        "SYNC_RESET"
    );
    c.user("sync-user");
    let reader = s.login("sync-user");
    reader.error("GET", pull(&page), V::Null, 410);
    let before = reader.get("annotations/changes");
    c.assign(&w, "sync-user", "viewer");
    reader.error("GET", pull(&before), V::Null, 410);
    let archive = s.backup();
    let dest = tempfile::tempdir().unwrap();
    snapshot("restore", &dest.path().join("data"), &archive);
    let (restored, mut stdout) = Server::start_in(dest, "");
    std::thread::spawn(move || std::io::copy(&mut stdout, &mut std::io::sink()));
    let login = restored.login("admin");
    login.error("GET", pull(&removed), V::Null, 410);
    assert_eq!(login.get("annotations")["total"], 1);
}

/// 用实际 HTTP 响应校验移动端依赖的模型，避免只验证请求或生成的类型。
#[test]
fn mobile_contract() {
    let (_server, c, w, p) = owner();
    let spec = c.get("openapi.json");
    let validate = |route: &str, body: V| {
        let schema = &spec["paths"][format!("/api/v1/{route}")]["get"]["responses"]["200"]["content"]
            ["application/json"]["schema"];
        assert!(schema.as_object().is_some_and(|s| !s.is_empty()), "{route}");
        let root = json!({"components":spec["components"],"allOf":[schema]});
        if let Err(err) = jsonschema::validator_for(&root).unwrap().validate(&body) {
            panic!("{route} {} {err}", err.instance_path());
        }
    };
    let d = c.doc(&p, json!({"title":"移动测试","content":"甲😀乙丙"}));
    let url = path(&d);
    let a = c.post(format!("{url}/annotations"),json!({"revision_id":revision(&d),"content":"私人想法","quote":"乙丙","start_offset":2,"anchor_format":1}));
    c.file(&p, "sample.txt");
    c.post(
        format!("projects/{p}/memos"),
        json!({"title":"移动备忘","content":"记录"}),
    );
    for name in [
        "capabilities",
        "health",
        "auth/status",
        "auth/me",
        "workspaces",
        "annotations",
        "annotations/changes",
    ] {
        validate(name, c.get(name));
    }
    validate(
        "workspaces/{id}/projects",
        c.get(format!("workspaces/{w}/projects")),
    );
    for resource in ["documents", "memos", "folders", "attachments"] {
        validate(
            &format!("projects/{{id}}/{resource}"),
            c.get(format!("projects/{p}/{resource}")),
        );
    }
    validate("search", c.get(format!("search?project_id={p}&q=移动")));
    validate("documents/{id}", c.get(&url));
    validate(
        "documents/{id}/revisions",
        c.get(format!("{url}/revisions")),
    );
    validate(
        "documents/{id}/revisions/{revision_id}",
        c.get(format!("{url}/revisions/{}", revision(&d))),
    );
    validate(
        "documents/{id}/annotations",
        c.get(format!("{url}/annotations")),
    );
    validate("annotations", c.get("annotations?summary=true"));
    let item = format!("annotations/{}", id(&a));
    validate("annotations/{id}", c.get(&item));
    c.delete(&url);
    validate("annotations/{id}", c.get(&item));
    validate("annotations/changes", c.get("annotations/changes"));
    c.send("DELETE", &item, json!({"version":1}))
        .error_for_status()
        .unwrap();
    validate("annotations/changes", c.get("annotations/changes"));
}
