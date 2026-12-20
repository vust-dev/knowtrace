use super::*;

/// 同名令牌的归属由快照区分，撤权后搜索和计数不能暴露原项目。
#[test]
fn personal_activity() {
    let (s, c, w, p) = owner();
    c.user("editor");
    c.assign(&w, "editor", "editor");
    let u = s.login("editor");
    let path = "auth/me/activity";
    s.client().error("GET", path, V::Null, 401);
    u.error("GET", "system/audit", V::Null, 403);
    for q in [
        "actor_id=foo",
        "username=editor",
        "scope=bad",
        "action=login_failed",
        "page_size=101",
        "from=bad",
    ] {
        u.error("GET", format!("{path}?{q}"), V::Null, 422);
    }
    let login = u.get(format!("{path}?scope=login"));
    assert_eq!(list(&login).len(), 1);
    assert_eq!(login[0]["client_ip"], "127.0.0.1");
    u.doc(&p, json!({"title":"会话文章"}));
    let mut ids = vec![];
    for title in ["私人项目甲", "私人项目乙"] {
        let token = u.post(
            "tokens",
            json!({"name":"同名","project_ids":[p],"scopes":["doc:create"]}),
        );
        let agent = u.bearer(&token);
        agent.error("GET", path, V::Null, 403);
        let doc = agent.doc(&p, json!({"title":title,"content":"正文不应出现"}));
        let tid = id(&token);
        u.delete(format!("tokens/{tid}"));
        let rows = u.get(format!("{path}?scope=agent&token_id={tid}"));
        assert_eq!(list(&rows).len(), 1);
        let row = &rows[0];
        assert_eq!(row["target"], title);
        assert_eq!(row["token_name"], "同名");
        assert_eq!(row["document_id"], id(&doc));
        assert!(row["revision_id"].is_string());
        assert!(row["client_ip"].is_null() && row.get("context").is_none());
        assert!(!rows.to_string().contains("正文不应出现"));
        assert_eq!(
            c.get(format!("system/audit?q={}", id(row)))[0]["id"],
            row["id"]
        );
        ids.push(tid);
    }
    assert_ne!(ids[0], ids[1]);
    assert_eq!(
        list(&u.get(format!("{path}?action=document_created"))).len(),
        3
    );
    assert_eq!(
        list(&u.get(format!("{path}?scope=agent&page_size=1&page=2"))).len(),
        1
    );
    assert_eq!(c.get(format!("{path}?scope=agent")), json!([]));
    c.assign(&w, "editor", "remove");
    let redacted = u.get(format!("{path}?scope=agent"));
    assert_eq!(list(&redacted).len(), 2);
    for row in list(&redacted) {
        for k in [
            "target",
            "project_name",
            "project_id",
            "revision_id",
            "document_id",
        ] {
            assert!(row[k].is_null());
        }
    }
    for q in ["q=私人项目".to_string(), format!("project_id={p}")] {
        let result = u.send("GET", format!("{path}?{q}"), V::Null);
        assert_eq!(result.headers()["x-total-count"], "0");
    }
}

/// 旧记录不按用户名或文本补认身份，时间筛选采用左闭右开区间。
#[test]
fn personal_history() {
    let (s, c, _, _) = owner();
    let user = id(&c.get("auth/me"));
    database(&s.root(), async |db| {
        sqlx::query(
            "INSERT INTO audit_logs(id,created_at,actor,actor_id,action,target)
 VALUES('old','2020-01-01T00:00:00.000000+00:00','admin',?,'login','旧令牌'),
 ('missing','2020-01-01T00:00:00.000000+00:00','admin',NULL,'login','未知操作人')",
        )
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    });
    let rows = c.get("auth/me/activity?from=2020-01-01T00:00:00Z&to=2020-01-02T00:00:00Z");
    assert_eq!(list(&rows).len(), 1);
    assert_eq!(rows[0]["source"], "unknown");
    assert_eq!(rows[0]["id"], "old");
    assert_eq!(c.get("auth/me/activity?to=2020-01-01T00:00:00Z"), json!([]));
    assert_eq!(c.get("auth/me/activity?scope=agent"), json!([]));
}
