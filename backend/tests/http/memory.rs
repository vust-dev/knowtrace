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
