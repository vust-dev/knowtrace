use super::*;

#[test]
fn revisions() {
    let (_server, c, _, p) = owner();
    let mut b = json!({"title":"登录规则","content":"初始","tags":["账号"]});
    let doc = c.doc(&p, b.clone());
    let url = path(&doc);
    b["base_revision_id"] = json!(revision(&doc));
    assert_eq!(c.patch(&url, b.clone())["revision_number"], 1);
    std::thread::scope(|scope| {
        let handles = ["第一", "第二"].map(|content| {
            let mut body = b.clone();
            body["content"] = json!(content);
            scope.spawn(|| c.send("PATCH", &url, body).status().as_u16())
        });
        let mut codes = handles.map(|h| h.join().unwrap());
        codes.sort();
        assert_eq!(codes, [200, 409]);
    });
    c.error("PUT", format!("{url}/draft"), b.clone(), 409);
    let mut draft = b.clone();
    draft["base_revision_id"] = json!(revision(&c.get(&url)));
    c.put(format!("{url}/draft"), draft);
    assert_eq!(
        c.error("PATCH", &url, b, 409)["code"],
        "DOCUMENT_REVISION_CONFLICT"
    );
    let latest = c.get(&url);
    assert_eq!(latest["draft"]["content"], "初始");
    let restored = c.post(
        format!("{url}/restore"),
        json!({"revision_id":revision(&doc),"base_revision_id":revision(&latest)}),
    );
    assert_eq!(restored["content"], "初始");
    assert_eq!(restored["revision_number"], 3);
    assert_eq!(list(&c.get(format!("{url}/revisions"))).len(), 3);
    for q in ["登录", "登录规则", "账号", "初"] {
        assert_eq!(c.get(format!("search?q={q}"))[0]["id"], doc["id"]);
    }
    c.delete(&url);
    c.error(
        "GET",
        format!("locations/document/{}", id(&doc)),
        V::Null,
        404,
    );
    let search = "search?q=登录规则&kind=revision";
    assert_eq!(c.get(search), json!([]));
    c.post(format!("{url}/recover"), V::Null);
    assert_eq!(list(&c.get(search)).len(), 3);
}

#[test]
fn isolation() {
    let (s, c, w, p) = owner();
    c.user("reader");
    status(
        c.client
            .post(format!("{}/api/v1/auth/login", s.base))
            .json(&credentials("reader"))
            .send()
            .unwrap(),
        403,
    );
    let r = s.login("reader");
    let docs = format!("projects/{p}/documents");
    let d = c.doc(&p, json!({"title":"保密信息"}));
    let loc = format!("locations/document/{}", id(&d));
    for url in [&loc, &docs] {
        r.error("GET", url, V::Null, 403);
    }
    assert_eq!(r.get("search?q=保密信息"), json!([]));
    c.assign(&w, "reader", "viewer");
    assert_eq!(r.get(loc), json!({"wid":w,"pid":p}));
    r.get(&docs);
    r.error("POST", docs, json!({"title":"bad"}), 403);
    r.error("DELETE", path(&d), V::Null, 403);
    c.error(
        "GET",
        format!("workspaces/{}/projects", r.workspace()),
        V::Null,
        403,
    );
}

#[test]
fn memo_and_files() {
    let (_s, c, _, p) = owner();
    let a = c.file(&p, "notes.txt");
    let m = c.post(
        format!("projects/{p}/memos"),
        json!({"title":"备忘","content":format!("[说明]({})",a["url"].as_str().unwrap())}),
    );
    let d = c.post(format!("memos/{}/convert", id(&m)), V::Null);
    assert_eq!(d["title"], "备忘");
    assert_eq!(
        c.send("GET", format!("attachments/{}/content", id(&a)), V::Null)
            .bytes()
            .unwrap(),
        "content"
    );
    c.patch(
        path(&d),
        json!({"title":"修改","content":"new","base_revision_id":revision(&d)}),
    );
    c.error("DELETE", format!("attachments/{}", id(&a)), V::Null, 409);
    let mut z = zip(c.send("GET", format!("projects/{p}/export?history=true"), V::Null));
    assert_eq!(
        member(&mut z, &format!("attachments/{}.txt", id(&a))),
        b"content"
    );
    let name = z
        .file_names()
        .find(|n| n.starts_with(&format!("revisions/{}", id(&d))))
        .unwrap()
        .to_owned();
    assert!(
        String::from_utf8(member(&mut z, &name))
            .unwrap()
            .contains("../../attachments/")
    );
}

#[test]
fn folders() {
    let (_s, c, w, p) = owner();
    let url = format!("projects/{p}/folders");
    let a = id(&c.post(&url, json!({"name":"a"})));
    assert_eq!(
        c.get(format!("locations/folder/{a}")),
        json!({"wid":w,"pid":p})
    );
    let b = c.post(url, json!({"name":"b","parent_id":a}));
    c.error(
        "PATCH",
        format!("folders/{a}"),
        json!({"name":"a","parent_id":b["id"]}),
        400,
    );
    c.error("DELETE", format!("folders/{a}"), V::Null, 409);
}

#[test]
fn links_and_tags() {
    let (_s, c, _, p) = owner();
    let a = c.doc(&p, json!({"title":"相关知识"}));
    let b = c.doc(
        &p,
        json!({"title":"引用","links":[{"document_id":a["id"],"name":"关联"}],"tags":["版本"]}),
    );
    assert_eq!(c.get(path(&a))["backlinks"][0]["id"], b["id"]);
    assert_eq!(c.get("search?q=引用&tag=版本")[0]["id"], b["id"]);
    c.error(
        "POST",
        format!("projects/{p}/documents"),
        json!({"title":"外部资源","links":[{"name":"错误链接","url":"javascript:bad"}]}),
        422,
    );
}

#[test]
fn revision_metadata() {
    let (_s, c, _, p) = owner();
    let d = c.doc(&p, json!({"title":"版本属性","content":"保持正文"}));
    let url = path(&d);
    let save = |prev: &V, n: i32, mut body: V| {
        body["title"] = d["title"].clone();
        body["base_revision_id"] = json!(revision(prev));
        c.patch(&url, body);
        let result = c.get(&url);
        assert_eq!(result["revision_number"], n);
        assert_eq!(result["content"], "保持正文");
        result
    };
    let version = save(
        &d,
        2,
        json!({"content":"保持正文","product_version":"v2.3.0"}),
    );
    assert_eq!(version["product_version"], "v2.3.0");
    assert_eq!(
        c.get(format!("{url}/revisions/{}", revision(&d)))["product_version"],
        ""
    );
    let scheduled = save(&version, 3, json!({"effective_at":"2026-12-15T02:00:00Z"}));
    assert_eq!(scheduled["product_version"], "v2.3.0");
    assert_eq!(scheduled["effective_at"], "2026-12-15T02:00:00Z");
    let annotated = save(&scheduled, 4, json!({"change_summary":"补充上线说明"}));
    assert_eq!(annotated["change_summary"], "补充上线说明");
    save(
        &annotated,
        4,
        json!({"change_summary":"","tags":["标签"],"effective_at":"2026-12-15T10:00:00+08:00"}),
    );
    let cleared = save(
        &annotated,
        5,
        json!({"product_version":"","effective_at":null}),
    );
    assert_eq!(cleared["product_version"], "");
    assert!(cleared["effective_at"].is_null());
    let restored = c.post(
        format!("{url}/restore"),
        json!({"revision_id":revision(&scheduled),"base_revision_id":revision(&cleared)}),
    );
    assert_eq!(restored["product_version"], "v2.3.0");
    assert_eq!(restored["effective_at"], scheduled["effective_at"]);
}

#[test]
fn audit_snapshots_and_search() {
    let (_s, c, w, _) = owner();
    let pid = id(&c.post(
        format!("workspaces/{w}/projects"),
        json!({"name":"原项目名称"}),
    ));
    let url = format!("projects/{pid}");
    c.patch(&url, json!({"name":"新项目名称"}));
    c.delete(url);
    let query = format!("system/audit?q={pid}");
    let rows = c.get(&query);
    assert_eq!(
        list(&rows)
            .iter()
            .map(|r| r["target"].as_str().unwrap())
            .collect::<Vec<_>>(),
        ["新项目名称", "原项目名称 → 新项目名称", "原项目名称"]
    );
    assert!(list(&rows).iter().all(|r| r["target_id"] == pid));
    assert_eq!(list(&c.get("system/audit?q=原项目名称")).len(), 2);
    for (filter, total, expected) in [
        ("", "3", json!([rows[0]])),
        ("&action=project_created&offset=1", "1", json!([])),
        ("&action=login", "0", json!([])),
    ] {
        let r = c.send("GET", format!("{query}&limit=1{filter}"), V::Null);
        assert_eq!(r.headers()["X-Total-Count"], total);
        assert_eq!(decode(r), expected);
    }
}

/// 元数据与修订分开追踪，回收、还原及清理目标都保留可理解的记录。
#[test]
fn document_activity() {
    let (server, c, _, p) = owner();
    let target = c.doc(&p, json!({"title":"权限设计"}));
    let doc = c.doc(&p, json!({"title":"使用说明"}));
    let url = path(&doc);
    let log = format!("{url}/activity");
    let body = json!({"title":"使用说明","base_revision_id":revision(&doc),"tags":["规范"],
        "links":[{"name":"权限设计","document_id":id(&target)},{"name":"工单","url":"https://example.org/?secret=private"}]});
    let t = c.post(
        "tokens",
        json!({"name":"工具","scopes":["doc:update","read"],"project_ids":[p]}),
    );
    let api = c.bearer(&t);
    let saved = api.patch(&url, body.clone());
    assert_eq!(saved["revision_number"], 1);
    assert_eq!(c.patch(&url, body)["updated_at"], saved["updated_at"]);
    let personal = c.get("auth/me/activity?scope=agent");
    assert_eq!(list(&personal).len(), 1);
    assert_eq!(personal[0]["action"], "document_links_updated");
    assert_eq!(personal[0]["revision_id"], revision(&doc));
    assert!(!personal.to_string().contains("private"));
    assert_eq!(
        list(&c.get("auth/me/activity?action=document_links_updated")).len(),
        1
    );
    let entries = api.get(&log);
    assert_eq!(list(&entries).len(), 2);
    assert_eq!(entries[0]["created_at"], saved["updated_at"]);
    assert_eq!(entries[0]["source"], "token");
    assert_eq!(entries[1]["source"], "web");
    assert_eq!(
        entries[0]["changes"],
        json!([
            "新增知识关联《权限设计》",
            "新增外部资源关联《工单》",
            "添加标签「规范」"
        ])
    );
    assert!(!entries.to_string().contains("private"));
    let recent = c.get(format!("projects/{p}/documents"));
    assert_eq!(recent[0]["last_actor"], entries[0]["actor"]);
    assert_eq!(recent[0]["last_action"], "新增知识关联等 3 项变更");
    c.user("outsider");
    server.login("outsider").error("GET", &log, V::Null, 403);
    c.delete(&url);
    c.error("GET", &log, V::Null, 404);
    c.post(format!("{url}/recover"), V::Null);
    assert_eq!(c.get(&log)[0]["changes"][0], "从回收站恢复");
    let other = path(&target);
    c.delete(&other);
    let trash = c.get(format!("projects/{p}/documents?trash=true"));
    c.post(
        format!("{other}/purge"),
        json!({"deleted_at":trash[0]["deleted_at"]}),
    );
    assert_eq!(c.get(&log)[0]["changes"][0], "移除知识关联《权限设计》");
    assert_eq!(list(&c.get(format!("{url}/revisions"))).len(), 1);
}

/// 元数据由另一位成员修改时，文章作者和操作人的主页应分别指向各自账号。
#[test]
fn activity_actor_differs_from_revision_author() {
    let (server, c, w, p) = owner();
    let doc = c.doc(&p, json!({"title":"操作人"}));
    let editor = c.user("editor");
    c.assign(&w, "editor", "editor");
    let url = path(&doc);
    server.login("editor").patch(
        &url,
        json!({"title":"操作人","tags":["检查"],"base_revision_id":revision(&doc)}),
    );
    let row = &c.get(format!("projects/{p}/documents"))[0];
    assert_eq!(row["created_by"], doc["created_by"]);
    assert_ne!(row["created_by"], editor);
    assert_eq!(row["last_actor_id"], editor);
    assert_eq!(c.get(format!("{url}/activity"))[0]["created_by"], editor);
}

/// 双端共享一份草稿，版本变化、消费和重建均阻止旧请求写回。
#[test]
fn personal_draft_handoff() {
    let (s, web, _, p) = owner();
    let app = s.login("admin");
    let d = web.doc(
        &p,
        json!({"title":"接力","content":"正式","tags":["原标签"],"product_version":"v1"}),
    );
    let url = path(&d);
    let draft = format!("{url}/draft");
    let body = json!({"title":"接力","content":"电脑","base_revision_id":revision(&d),"tags":["保留"],"product_version":"v2"});
    let v1 = web.put(&draft, body.clone());
    assert_eq!(v1["version"], 1);
    assert_eq!(app.get(&url)["draft_meta"], v1);
    let params = |m: &V| format!("?draft_id={}&draft_version={}", id(m), m["version"]);
    let old = params(&v1);
    assert_eq!(
        app.error("PUT", &draft, body.clone(), 409)["code"],
        "DRAFT_CONFLICT"
    );
    web.error("PATCH", &url, body.clone(), 409);
    web.error(
        "PUT",
        format!("{draft}?draft_id={}", id(&v1)),
        body.clone(),
        422,
    );
    let light = json!({"title":"接力","content":"手机","base_revision_id":revision(&d),"tags":[],"product_version":"","links":[],"folder_id":null});
    let v2 = app.put(format!("{draft}{old}&text_only=true"), light.clone());
    assert_eq!(v2["version"], 2);
    let current = params(&v2);
    web.error("PUT", format!("{draft}{old}"), body.clone(), 409);
    web.error("DELETE", format!("{draft}{old}"), V::Null, 409);
    web.error("PATCH", format!("{url}{old}"), body.clone(), 409);
    let mut invalid = body.clone();
    invalid["links"] = json!([{"document_id":id(&d),"type":"related","name":"自引用"}]);
    web.error("PATCH", format!("{url}{current}"), invalid, 400);
    assert_eq!(web.get(&url)["draft"]["content"], "手机");
    let summary = web.get("drafts");
    assert_eq!(summary[0]["needs_review"], false);
    assert!(summary[0].get("content").is_none());
    let saved = app.patch(format!("{url}{current}&text_only=true"), light);
    assert_eq!(saved["content"], "手机");
    assert_eq!(saved["product_version"], "v2");
    assert_eq!(saved["tags"], json!(["保留"]));
    assert_eq!(saved["revision_number"], 2);
    assert_eq!(web.get("drafts"), json!([]));
    assert!(web.get(&url)["draft_meta"].is_null());
    let next = json!({"title":"接力","base_revision_id":revision(&saved)});
    web.error("PUT", format!("{draft}{current}"), next.clone(), 409);
    let new = web.put(&draft, next.clone());
    assert_ne!(id(&new), id(&v1));
    app.error("DELETE", format!("{draft}{old}"), V::Null, 409);
    app.delete(format!("{draft}{}", params(&new)));
    web.error("PUT", format!("{draft}{}", params(&new)), next, 409);
    assert_eq!(web.get(&url)["revision_number"], 2);
}

/// 同时首次保存只有一位写入者，撤权和令牌都不能访问草稿。
#[test]
fn personal_draft_scope() {
    let (s, owner, w, p) = owner();
    owner.user("draft-user");
    owner.assign(&w, "draft-user", "editor");
    let user = s.login("draft-user");
    let d = owner.doc(&p, json!({"title":"正式标题"}));
    let url = path(&d);
    let draft = format!("{url}/draft");
    let body = json!({"title":"个人内容","base_revision_id":revision(&d)});
    std::thread::scope(|scope| {
        let handles = [0, 1]
            .map(|_| scope.spawn(|| user.send("PUT", &draft, body.clone()).status().as_u16()));
        let mut results = handles.map(|h| h.join().unwrap());
        results.sort();
        assert_eq!(results, [200, 409]);
    });
    assert!(owner.get(&url)["draft"].is_null());
    assert_eq!(owner.get("drafts"), json!([]));
    let token = user.post(
        "tokens",
        json!({"name":"test","project_ids":[p],"scopes":["doc:update"]}),
    );
    let skill = user.bearer(&token);
    skill.error("GET", "drafts", V::Null, 403);
    skill.error("PUT", &draft, body.clone(), 403);
    let info = user.get("drafts")[0].clone();
    let q = format!("?draft_id={}&draft_version=1", id(&info));
    skill.error("DELETE", format!("{draft}{q}"), V::Null, 403);
    skill.error("PATCH", format!("{url}{q}"), body.clone(), 403);
    skill.patch(
        &url,
        json!({"title":"新正文","base_revision_id":revision(&d)}),
    );
    assert_eq!(user.get("drafts")[0]["needs_review"], true);
    assert_eq!(
        user.error("PATCH", format!("{url}{q}"), body, 409)["code"],
        "DOCUMENT_REVISION_CONFLICT"
    );
    owner.assign(&w, "draft-user", "viewer");
    assert!(user.get(&url)["draft"].is_null());
    assert_eq!(user.get("drafts"), json!([]));
    user.error("DELETE", format!("{draft}{q}"), V::Null, 403);
    owner.assign(&w, "draft-user", "editor");
    user.delete(format!("{draft}{q}"));
}

/// 同一修订允许移动，但同位置的过期请求、循环和跨项目移动都不能覆盖现状。
#[test]
fn tree_move() {
    let (_s, c, _, p) = owner();
    let folders = format!("projects/{p}/folders");
    let a = c.post(&folders, json!({"name":"目录甲"}));
    let b = c.post(&folders, json!({"name":"目录乙","parent_id":id(&a)}));
    let d = c.doc(&p, json!({"title":"移动测试"}));
    let url = format!("{}/move", path(&d));
    let body = json!({"project_id":p,"source":[id(&d)],"target":[],"parent_id":id(&b),"from_id":null,"base_revision_id":revision(&d),"index":0});
    let draft = c.put(
        format!("{}/draft", path(&d)),
        json!({"title":"个人草稿","folder_id":id(&a),"base_revision_id":revision(&d)}),
    );
    c.post(&url, body.clone());
    assert_eq!(c.get("drafts")[0]["needs_review"], true);
    let edit = format!("{}?draft_id={}&draft_version=1", path(&d), id(&draft));
    c.error(
        "PATCH",
        &edit,
        json!({"title":"个人草稿","base_revision_id":revision(&d)}),
        409,
    );
    c.delete(format!(
        "{}/draft?draft_id={}&draft_version=1",
        path(&d),
        id(&draft)
    ));
    c.error("POST", &url, body, 409);
    let moved = c.get(path(&d));
    assert_eq!(moved["folder_id"], id(&b));
    assert_eq!(revision(&moved), revision(&d));
    c.error("POST",format!("folders/{}/move",id(&a)),json!({"project_id":p,"from_id":null,"parent_id":id(&b),"source":[id(&a)],"target":[],"index":0}),400);
    c.error("PATCH",path(&d),json!({"title":"旧表单","base_revision_id":revision(&d),"base_folder_id":null,"folder_id":id(&a)}),409);
}

/// 未启用过滤的客户端沿用原范围，启用后先过滤再分页，短词与全文检索结果一致。
#[test]
fn active_document_search() {
    let (_s, c, _, p) = owner();
    for n in 0..24 {
        let status = if n % 2 == 0 { "active" } else { "deprecated" };
        c.doc(&p, json!({"title":format!("条款筛选 {n}"),"status":status}));
    }
    for q in ["条款", "条款筛选", "条款%20筛选", "条款筛%20选"] {
        let path = format!("search?project_id={p}&q={q}");
        let all = c.get(&path);
        assert_eq!(list(&all).len(), 24);
        assert_eq!(c.get(format!("{path}&active_documents_only=false")), all);
        let expected = list(&all)
            .iter()
            .filter(|hit| hit["status"] == "active")
            .collect::<Vec<_>>();
        assert_eq!(expected.len(), 12);
        let filtered = format!("{path}&scope=current&active_documents_only=true");
        assert_eq!(c.get(&filtered), json!(&expected[..10]));
        assert_eq!(
            c.get(format!("{filtered}&offset=10")),
            json!(&expected[10..])
        );
        assert_eq!(c.get(format!("{filtered}&status=deprecated")), json!([]));
    }
}

/// 备忘本身不计贡献，归档、冲突与成功转换分别验证搜索及原文的生命周期。
#[test]
fn memo_lifecycle() {
    let (_s, c, _, p) = owner();
    let profile = format!("profiles/{}", id(&c.get("auth/me")));
    let root = format!("projects/{p}/memos");
    let original = c.get(&profile);
    let mut body = json!({"title":"临时片段","content":"片段内容"});
    let m = c.post(&root, body.clone());
    let item = format!("memos/{}", id(&m));
    let convert = format!("{item}/convert");
    let search = "search?q=临时片段&kind=memo";
    assert_eq!(c.get(search)[0]["status"], "inbox");
    assert_eq!(c.get(&profile)["stats"], original["stats"]);
    body["status"] = json!("archived");
    c.patch(&item, body.clone());
    assert_eq!(c.get(&root), json!([]));
    assert_eq!(c.get(search), json!([]));
    for status in ["archived", "all"] {
        assert_eq!(c.get(format!("{root}?status={status}"))[0]["id"], m["id"]);
    }
    c.error("POST", &convert, V::Null, 409);
    body["status"] = json!("inbox");
    c.patch(&item, body.clone());
    let d = c.doc(&p, json!({"title":"目标","content":"原文"}));
    let new = c.patch(
        path(&d),
        json!({"title":"新标题","base_revision_id":revision(&d)}),
    );
    c.error(
        "POST",
        &convert,
        json!({"document_id":id(&d),"base_revision_id":revision(&d)}),
        409,
    );
    assert_eq!(c.get(&root)[0]["content"], body["content"]);
    let article = c.post(
        &convert,
        json!({"document_id":id(&d),"base_revision_id":revision(&new)}),
    );
    assert_eq!(article["content"], "原文\n\n## 临时片段\n\n片段内容");
    assert_eq!(c.get(&root), json!([]));
    assert_eq!(c.get(search), json!([]));
    assert_eq!(c.get(&profile)["stats"]["converted"], 1);
    let other = c.post(&root, body);
    assert_eq!(
        c.send("DELETE", format!("memos/{}", id(&other)), V::Null)
            .status(),
        200
    );
    assert_eq!(c.get(&root), json!([]));
    assert_eq!(c.get(search), json!([]));
}

/// 多词可分布在标题和正文，精确短语保留空格和技术标点。
#[test]
fn keyword_search() {
    let (_s, c, _, p) = owner();
    let create = |title: &str, content: &str| c.doc(&p, json!({"title":title,"content":content}));
    let body = create(
        "容量统计",
        &format!("附件{}原件去重后保留附件编号", "样例".repeat(100)),
    );
    let partial = create("附件管理", "支持去重 base_revision_id v0.5.0");
    let all = create("项目内附件内容去重与原件回收设计", "设计");
    let exact = create("附件去重", "设计");
    create("附件管理手册", "无关");
    let hits = c.get("search?q=附件%20去重");
    assert_eq!(
        list(&hits).iter().map(id).collect::<Vec<_>>(),
        [id(&exact), id(&all), id(&partial), id(&body)]
    );
    assert!(
        hits[3]["excerpt"]
            .as_str()
            .unwrap()
            .contains("原件去重后保留附件")
    );
    assert_eq!(list(&c.get("search?q=原件%20去重%20附件")).len(), 2);
    assert_eq!(
        c.get("search?q=附件%20base_revision_id%20v0.5.0")[0]["id"],
        id(&partial)
    );
    assert_eq!(c.get("search?q=%22附件去重%22")[0]["id"], id(&exact));
    assert_eq!(c.get("search?q=%22附件%20去重%22"), json!([]));
    assert_eq!(c.get("search?q=%22%22"), json!([]));
    let spaced = create("附件 去重", "标题中的空格");
    assert_eq!(c.get("search?q=附件%20去重")[0]["id"], id(&spaced));
    assert_eq!(list(&c.get("search?q=%22附件%20去重%22")).len(), 1);
    assert_eq!(
        c.get("search?q=%22去重%20base_revision_id%22%20附件")[0]["id"],
        id(&partial)
    );
}
