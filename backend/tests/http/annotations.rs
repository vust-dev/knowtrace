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
