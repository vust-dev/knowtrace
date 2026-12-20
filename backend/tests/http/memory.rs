//! 验证旧客户端与智能体在同一项目使用各自的修订和游标。
use super::*;

/// 检查两次独立增量读取、配置并发和文章撤回。
#[test]
fn memory_lifecycle() {
    let (s, c, w, p) = owner();
    let url = format!("projects/{p}/context");
    let entries = format!("{url}/entries");
    let d = c.doc(&p, json!({"title":"规则","content":"第一版"}));
    let id = id(&d);
    let initial = c.get(&url);
    assert_eq!(initial["memory_version"], 0);
    let changes = format!(
        "{url}/changes?cursor={}",
        initial["next_cursor"].as_str().unwrap()
    );
    let entry = format!("{entries}/{id}");
    let add = json!({"base_version":0,"base_revision_id":revision(&d),"document_id":id,"summary":"规则说明"});
    c.user("editor");
    c.assign(&w, "editor", "editor");
    let e = s.login("editor");
    e.error("POST", &entries, add.clone(), 403);
    e.error("GET", format!("{url}?mode=manage"), V::Null, 403);
    e.error("GET", &changes, V::Null, 410);
    let token = c.post(
        "tokens",
        json!({"name":"只读","project_ids":[p],"scopes":["read"]}),
    );
    c.bearer(&token).error("POST", &entries, add.clone(), 403);
    assert_eq!(c.post(&entries, add.clone())["memory_version"], 1);
    c.error("POST", &entries, add, 409);
    let list = c.get(&changes);
    assert_eq!(list["entries"][0]["summary"], "规则说明");
    assert!(list["entries"][0].get("content").is_none());
    let edit = json!({"base_revision_id":revision(&d),"base_version":1,"strategy":"always"});
    assert_eq!(c.patch(&entry, edit.clone())["memory_version"], 2);
    c.error("PATCH", &entry, edit, 409);
    let meta = c.get(format!("{url}?mode=list"));
    assert!(meta["entries"][0].get("content").is_none() && meta.get("next_cursor").is_none());
    assert_eq!(
        c.bearer(&token).get(&url)["entries"][0]["content"],
        "第一版"
    );
    let updated = e.patch(
        path(&d),
        json!({"base_revision_id":revision(&d),"title":"规则","content":"第二版"}),
    );
    let delta = c.get(&changes);
    assert_eq!(delta["memory_version"], 3);
    assert_eq!(delta["entries"][0]["content"], "第二版");
    assert_eq!(delta["entries"][0]["needs_review"], true);
    let review = json!({"base_revision_id":revision(&updated),"base_version":3,"review":true});
    assert_eq!(c.patch(&entry, review)["memory_version"], 4);
    assert_eq!(
        c.patch(
            &entry,
            json!({"base_revision_id":revision(&updated),"base_version":4,"review":true})
        )["memory_version"],
        4
    );
    assert_eq!(c.get(&url)["entries"][0]["needs_review"], false);
    success(c.send("DELETE", path(&d), V::Null));
    assert_eq!(c.get(&changes)["removed"], json!([id]));
    assert_eq!(
        c.get(format!("{url}?mode=manage"))["entries"][0]["enabled"],
        false
    );
    let history = c.get(format!("{url}/history"));
    assert_eq!(history[0]["memory_version"], 5);
    assert_eq!(history[2]["actor"], "editor");
    c.post(format!("{}/recover", path(&d)), V::Null);
    assert_eq!(c.get(&url)["entries"], json!([]));
    c.delete(path(&d));
    let trash = c.get(format!("projects/{p}/documents?trash=true"));
    c.post(
        format!("{}/purge", path(&d)),
        json!({"deleted_at":trash[0]["deleted_at"],"attachment_ids":[]}),
    );
    assert_eq!(c.get(format!("{url}?mode=manage"))["entries"], json!([]));
    assert_eq!(c.get(&url)["memory_version"], 5);
    let spec = c.get("openapi.json");
    let root =
        json!({"components":spec["components"],"$ref":"#/components/schemas/ProjectContext"});
    let validator = jsonschema::validator_for(&root).unwrap();
    for data in [initial, delta, list, meta, c.get(&url)] {
        validator.validate(&data).unwrap()
    }
}

/// 超限不阻止普通编辑，客户端不得把缺少正文的结果用作下一轮同步基线。
#[test]
fn memory_budget_and_isolation() {
    let (_s, c, _w, p) = owner();
    let other = c.project(&c.workspace());
    let url = format!("projects/{p}/context");
    let d = c.doc(&p, json!({"title":"约束","content":"字".repeat(50000)}));
    let add = json!({"base_version":0,"base_revision_id":revision(&d),"document_id":id(&d),"strategy":"always"});
    c.error(
        "POST",
        format!("projects/{other}/context/entries"),
        add.clone(),
        404,
    );
    c.post(format!("{url}/entries"), add);
    let cursor = c.get(&url)["next_cursor"].as_str().unwrap().to_owned();
    c.error(
        "GET",
        format!("projects/{other}/context/changes?cursor={cursor}"),
        V::Null,
        410,
    );
    c.patch(
        path(&d),
        json!({"title":"约束","content":"字".repeat(50001),"base_revision_id":revision(&d)}),
    );
    let card = c.get(format!("{url}/changes?cursor={cursor}"));
    assert_eq!(card["complete"], false);
    assert_eq!(card["omitted"], json!([id(&d)]));
    assert!(card.get("next_cursor").is_none() && card["entries"][0].get("content").is_none());
}

/// 达到上限后仍可调整既有条目，变更记录翻页与增量撤回互不依赖。
#[test]
fn memory_limits_and_history() {
    let (_s, c, _w, p) = owner();
    let url = format!("projects/{p}/context");
    let entries = format!("{url}/entries");
    let mut first = V::Null;
    for n in 0..=200 {
        let d = c.doc(
            &p,
            json!({"title":format!("约定 {n}"),"content":"约定内容"}),
        );
        if n == 0 {
            first = d.clone()
        }
        let mut add = json!({"base_version":n,"document_id":id(&d),"base_revision_id":revision(&d),"summary":"按需核对"});
        if n == 0 {
            let mut bad = add.clone();
            bad["summary"] = json!("字".repeat(501));
            c.error("POST", &entries, bad, 422);
        }
        if n < 20 {
            add["strategy"] = json!("always")
        }
        if n == 20 {
            let mut excess = add.clone();
            excess["strategy"] = json!("always");
            c.error("POST", &entries, excess, 422);
        }
        if n == 200 {
            c.error("POST", &entries, add, 422);
        } else {
            assert_eq!(c.post(&entries, add)["memory_version"], n + 1);
        }
    }
    let full = c.get(&url);
    assert_eq!(list(&full["entries"]).len(), 200);
    assert_eq!(
        list(&full["entries"])
            .iter()
            .filter(|e| e["content"].is_string())
            .count(),
        20
    );
    let endpoint = format!("{entries}/{}", id(&first));
    let patch = json!({"base_version":200,"base_revision_id":revision(&first),"enabled":false});
    assert_eq!(c.patch(&endpoint, patch)["memory_version"], 201);
    let adjusted = c.patch(
        &endpoint,
        json!({"base_version":201,"base_revision_id":revision(&first),"sort_order":1}),
    );
    assert_eq!(adjusted, json!({"config_version":202,"memory_version":201}));
    let history = c.get(format!("{url}/history"));
    assert_eq!(list(&history).len(), 50);
    assert_eq!(
        c.get(format!("{url}/history?before=153"))[0]["config_version"],
        152
    );
    let changes = c.get(format!(
        "{url}/changes?cursor={}",
        full["next_cursor"].as_str().unwrap()
    ));
    assert_eq!(changes["removed"], json!([id(&first)]));
    assert_eq!(changes["entries"], json!([]));
}

/// 工作空间规则只缩小授权范围，测试绑定项目、重复路径、修订和最后一条规则移除。
#[test]
fn shared_knowledge_lifecycle() {
    let (_s, c, w, p) = owner();
    let src = id(&c.post(
        format!("workspaces/{w}/projects"),
        json!({"name":"公共契约"}),
    ));
    let folder = c.post(format!("projects/{src}/folders"), json!({"name":"协议"}));
    let d = c.doc(
        &src,
        json!({"title":"标准协议","content":"跨项目示例","folder_id":id(&folder)}),
    );
    let rule = format!("projects/{p}/knowledge-sharing");
    let search = format!("search?q=标准协议&project_id={p}&scope=related");
    let context = format!("projects/{p}/context");
    let make = |kind: &str, res: &str| json!({"kind":kind,"project_ids":[p],"source_id":src,"resource_id":res,"audience":"selected","strategy":"always","priority":100,"sort_order":0,"summary":"需核对","reviewed_revision_id":revision(&d)});
    assert_eq!(c.get(&search), json!([]));
    let f = c.post(&rule, make("folder", &id(&folder)));
    assert_eq!(c.get(&search)[0]["folder_path"], "协议");
    let m = c.post(&rule, make("memory", &id(&d)));
    assert_eq!(list(&c.get(&search)).len(), 1);
    assert_eq!(list(&c.get(&search)[0]["sources"]).len(), 2);
    let restricted = c.bearer(&c.post(
        "tokens",
        json!({"name":"受限","project_ids":[p],"scopes":["read"]}),
    ));
    assert_eq!(restricted.get(&search), json!([]));
    assert_eq!(restricted.get(&context)["entries"], json!([]));
    let impacts = c.get(path(&d))["sharing_impact"].clone();
    assert_eq!(list(&impacts).len(), 2);
    assert_eq!(impacts[0]["kind"], "linked");
    assert_eq!(impacts[1]["kind"], "memory");
    let full = c.get(&context);
    assert_eq!(full["entries"][0]["content"], "跨项目示例");
    let delta = |v: &V| {
        c.get(format!(
            "{context}/changes?cursor={}",
            v["next_cursor"].as_str().unwrap()
        ))
    };
    assert_eq!(delta(&full)["entries"], json!([]));
    c.patch(path(&d),json!({"base_revision_id":revision(&d),"title":"标准协议","content":"第二版","folder_id":null}));
    let changed = delta(&full);
    assert_eq!(changed["entries"][0]["content"], "第二版");
    assert_eq!(changed["entries"][0]["needs_review"], true);
    assert_eq!(changed["entries"][0]["summary"], "");
    assert_eq!(list(&c.get(&rule)["notices"]).len(), 1);
    c.post(&rule, json!({"id":id(&m),"remove":true,"version":1}));
    assert_eq!(delta(&changed)["removed"], json!([id(&d)]));
    assert_eq!(c.get(&search), json!([]));
    c.post(&rule, json!({"id":id(&f),"remove":true,"version":1}));
}

/// 引用方本身没有修订也要提示复核；确认后不改变文章，固定链接仍指向原修订。
#[test]
fn shared_contract_review() {
    let (_s, c, w, p) = owner();
    let src = id(&c.post(format!("workspaces/{w}/projects"), json!({"name":"契约库"})));
    let d = c.doc(&src, json!({"title":"跨项目契约","content":"第一版"}));
    let target = id(&d);
    let a=c.doc(&p,json!({"title":"SDK 约束","content":format!("[最新](/#/doc/{target}) [旧版](/#/doc/{target}?revision={})",revision(&d))}));
    let entry = format!("projects/{p}/context/entries");
    c.post(&entry,json!({"base_version":0,"document_id":id(&a),"base_revision_id":revision(&a),"summary":"旧约定"}));
    let rule = format!("projects/{p}/knowledge-sharing");
    c.post(&rule,json!({"source_id":src,"kind":"public","audience":"all","project_ids":[src],"priority":20,"sort_order":1,"strategy":"on_demand"}));
    let new_project = id(&c.post(format!("workspaces/{w}/projects"), json!({"name":"后创建"})));
    assert_eq!(
        c.get(format!(
            "search?q=跨项目契约&scope=public&project_id={new_project}"
        ))[0]["id"],
        target
    );
    assert_eq!(
        c.get(format!("search?q=跨项目契约&scope=public&project_id={src}")),
        json!([])
    );
    let ctx = format!("projects/{p}/context");
    let before = c.get(&ctx);
    c.patch(
        path(&d),
        json!({"title":"跨项目契约","content":"第二版","base_revision_id":revision(&d)}),
    );
    let impact = c.get(path(&d))["reference_impact"][0].clone();
    assert_eq!(impact["latest"], true);
    assert_eq!(impact["fixed_numbers"][revision(&d)], 1);
    assert_eq!(impact["fixed_revisions"], json!([revision(&d)]));
    let change = c.get(format!(
        "{ctx}/changes?cursor={}",
        before["next_cursor"].as_str().unwrap()
    ));
    assert_eq!(change["entries"][0]["dependency_changed"], true);
    assert_eq!(change["entries"][0]["summary"], "");
    assert_eq!(
        c.get(format!("{ctx}?mode=manage"))["entries"][0]["needs_review"],
        true
    );
    c.patch(
        format!("{entry}/{}", id(&a)),
        json!({"base_version":1,"base_revision_id":revision(&a),"review":true}),
    );
    assert_eq!(c.get(&ctx)["entries"][0]["needs_review"], false);
    assert_eq!(c.get(&ctx)["entries"][0]["summary"], "旧约定");
}

/// 预算先按优先级分配。同文多条配置只占一次，不静默丢弃策略差异。
#[test]
fn shared_context_budget() {
    let (_s, c, w, p) = owner();
    let src = id(&c.post(
        format!("workspaces/{w}/projects"),
        json!({"name":"公共规范"}),
    ));
    let a = c.doc(
        &src,
        json!({"title":"通用约定","content":"内".repeat(15000)}),
    );
    let b = c.doc(&src, json!({"title":"其他约定","content":"外"}));
    for (d, priority, strategy) in [
        (&a, 60, "on_demand"),
        (&a, 100, "always"),
        (&b, 90, "always"),
    ] {
        c.post(format!("projects/{p}/knowledge-sharing"),json!({"source_id":src,"kind":"memory","resource_id":id(d),"reviewed_revision_id":revision(d),"priority":priority,"sort_order":1,"strategy":strategy,"summary":"测试","audience":"selected","project_ids":[p]}));
    }
    let full = c.get(format!("projects/{p}/context"));
    assert_eq!(list(&full["entries"]).len(), 2);
    assert_eq!(full["entries"][0]["document_id"], id(&a));
    assert_eq!(full["entries"][0]["strategy_conflict"], true);
    assert_eq!(full["omitted"], json!([id(&b)]));
    assert_eq!(full["complete"], false);
    assert!(full["entries"][1].get("content").is_none());
}

/// 关联目录按当前树解析。拖动文章或整棵子树后，检索与绑定项目读取应同步生效。
#[test]
fn shared_folder_follows_tree_moves() {
    let (_s, c, w, p) = owner();
    let src = id(&c.post(
        format!("workspaces/{w}/projects"),
        json!({"name":"接口源项目"}),
    ));
    let folders = format!("projects/{src}/folders");
    let root = id(&c.post(&folders, json!({"name":"共享区"})));
    let child = id(&c.post(&folders, json!({"name":"接口组","parent_id":root})));
    let d = c.doc(&src, json!({"title":"拖动共享范围测试","folder_id":child}));
    let doc = id(&d);
    c.post(
        format!("projects/{p}/knowledge-sharing"),
        json!({
            "source_id":src,"kind":"folder","resource_id":root,"project_ids":[p],
            "audience":"selected","strategy":"on_demand","priority":20,"sort_order":1
        }),
    );
    let search = format!("search?q=拖动共享范围测试&project_id={p}&scope=related");
    let read = format!("projects/{p}/shared/{doc}");
    assert_eq!(c.get(&search)[0]["folder_path"], "共享区 / 接口组");
    c.post(
        format!("folders/{child}/move"),
        json!({"project_id":src,
        "from_id":root,"parent_id":null,"source":[child],"target":[root],"index":1}),
    );
    assert_eq!(c.get(&search), json!([]));
    c.error("GET", &read, V::Null, 404);
    let article = format!("documents/{doc}/move");
    c.post(
        &article,
        json!({"project_id":src,"base_revision_id":revision(&d),
        "from_id":child,"parent_id":root,"source":[doc],"target":[],"index":0}),
    );
    assert_eq!(c.get(&search)[0]["folder_path"], "共享区");
    assert_eq!(revision(&c.get(&read)), revision(&d));
    c.post(
        &article,
        json!({"project_id":src,"base_revision_id":revision(&d),
        "from_id":root,"parent_id":null,"source":[doc],"target":[],"index":0}),
    );
    assert_eq!(c.get(&search), json!([]));
    c.error("GET", &read, V::Null, 404);
}
