//! 管理员实例统计的权限、缓存和聚合口径。
use super::*;

const URL: &str = "system/statistics";
const REFRESH: &str = "system/statistics?refresh=true";

/// 缓存命中也必须通过网页登录和管理员校验，不能借项目授权读取全站。
#[test]
fn statistics_access() {
    let (s, c, _, p) = owner();
    let initial = c.get(URL);
    assert_eq!(initial["counts"]["articles"], 0);
    assert_eq!(initial["counts"]["original_bytes"], 0);
    s.client().error("GET", URL, V::Null, 401);
    c.user("member");
    let member = s.login("member");
    member.workspace();
    let token = c.bearer(&c.post("tokens", json!({"name":"测试工具","project_ids":[p]})));
    for addr in [URL, REFRESH] {
        member.error("GET", addr, V::Null, 403);
        token.error("GET", addr, V::Null, 403);
    }
    assert_eq!(c.get(URL), initial);
    assert_eq!(c.get(REFRESH)["counts"]["users"], 2);
    c.error("GET", "system/statistics?refresh=abc", V::Null, 422);
}

/// 相同内容在项目内复用原件，跨项目独立；软删除仅影响当前文章数。
#[test]
fn statistics_inventory() {
    let (_s, c, w, p) = owner();
    let other = c.project(&w);
    for state in ["active", "draft", "archived", "deprecated"] {
        c.doc(&p, json!({"title":"不可泄露的文章","status":state}));
    }
    let doc = c.doc(&p, json!({"title":"待删除"}));
    c.patch(
        path(&doc),
        json!({"base_revision_id":revision(&doc),"title":"第二版"}),
    );
    c.delete(path(&doc));
    c.doc(&other, json!({"title":"已删除项目中的文章"}));
    c.file(&p, "private-name.txt");
    c.file(&other, "same.txt");
    decode(c.upload(
        format!("projects/{p}/attachments?draft_id={}", uuid::Uuid::new_v4()),
        "draft.txt",
        b"content",
    ));
    c.delete(format!("projects/{other}"));
    let stats = c.get(REFRESH);
    assert!(!stats.to_string().contains("private-name"));
    assert!(!stats.to_string().contains("不可泄露"));
    let counts = &stats["counts"];
    for (key, n) in [
        ("projects", 1),
        ("deleted_projects", 1),
        ("articles", 4),
        ("retained_articles", 6),
        ("trash", 1),
        ("active", 1),
        ("draft", 1),
        ("archived", 1),
        ("deprecated", 1),
        ("revisions", 7),
        ("attachments", 3),
        ("draft_attachments", 1),
        ("originals", 2),
        ("logical_bytes", 21),
        ("original_bytes", 14),
    ] {
        assert_eq!(counts[key], n, "{key}: {counts}");
    }
    let row = find(&stats["projects"], "id", &p);
    assert_eq!(row["articles"], 4);
    assert_eq!(row["revisions"], 6);
    assert_eq!(row["attachments"], 2);
    assert_eq!(row["original_bytes"], 7);
    let deleted = find(&stats["projects"], "id", &other);
    assert!(deleted["deleted_at"].is_string());
    assert_eq!(deleted["articles"], 0);
    assert_eq!(deleted["original_bytes"], 7);
    assert_eq!(stats["storage"]["blobs"], 14);
}
