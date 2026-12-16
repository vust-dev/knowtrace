use super::*;

const STATUS: &str = "system/cleanup";
const RUN: &str = "system/cleanup/run";

fn confirm(status: &V) -> V {
    json!({"confirmation":status["confirmation"]})
}

#[test]
fn admin_only_and_stale_confirmation() {
    let (s, c, _, _) = owner();
    c.user("member");
    let member = s.login("member");
    let initial = c.get(STATUS);
    assert_eq!(
        initial["policy"],
        json!({"enabled":true,"run_time":"03:00","token_days":30,"share_days":30})
    );
    assert!(initial["next_run_at"].is_string());
    let mut policy = initial["policy"].clone();
    member.error("GET", STATUS, V::Null, 403);
    member.error("PUT", STATUS, policy.clone(), 403);
    member.error("POST", RUN, confirm(&initial), 403);
    c.error("POST", RUN, V::Null, 422);
    for (key, value) in [
        ("token_days", json!(0)),
        ("share_days", json!(3651)),
        ("run_time", json!("24:00")),
    ] {
        let mut bad = policy.clone();
        bad[key] = value;
        c.error("PUT", STATUS, bad, 422);
    }
    policy["enabled"] = json!(false);
    policy["token_days"] = json!(10);
    let saved = c.put(STATUS, policy.clone());
    assert!(saved["next_run_at"].is_null());
    c.error("POST", RUN, confirm(&initial), 409);
    let result = c.post(RUN, confirm(&saved));
    assert_eq!(result["automatic"], false);
    assert_eq!(result["deleted"], json!({"tokens":0,"shares":0}));
    assert_eq!(c.get(STATUS)["last"], result);
    let logs = c.get("system/audit");
    assert_eq!(find(&logs, "action", "cleanup_manual")["actor"], "admin");
    assert!(
        find(&logs, "action", "cleanup_settings")["target"]
            .as_str()
            .unwrap()
            .contains("令牌 10 天")
    );
}

#[test]
fn independent_cutoffs_and_atomic_failure() {
    let (s, c, w, p) = owner();
    let d = c.doc(&p, json!({"title":"待清理"}));
    c.put(format!("workspaces/{w}/sharing"), json!({"enabled":true}));
    c.post(
        format!("{}/shares", path(&d)),
        json!({"revision_id":revision(&d),"hours":1}),
    );
    c.post("tokens", json!({"name":"工具","project_ids":[p]}));
    let policy = json!({"enabled":false,"run_time":"04:10","token_days":5,"share_days":20});
    let old = c.put(STATUS, policy.clone());
    database(&s.root(), async |db| {
        let past = (chrono::Utc::now() - chrono::TimeDelta::days(10)).to_rfc3339();
        for table in ["access_tokens", "document_shares"] {
            sqlx::query(&format!("UPDATE {table} SET expires_at=?"))
                .bind(&past)
                .execute(&mut *db)
                .await
                .unwrap();
        }
        sqlx::query("CREATE TRIGGER stop_cleanup BEFORE DELETE ON document_shares BEGIN SELECT RAISE(ABORT,'test rollback'); END").execute(db).await.unwrap();
    });
    c.error("POST", RUN, confirm(&old), 409);
    assert_eq!(c.get(STATUS)["pending"], json!({"tokens":1,"shares":0}));
    let mut shorter = policy;
    shorter["share_days"] = json!(7);
    let preview = c.put(STATUS, shorter);
    assert_eq!(preview["pending"], json!({"tokens":1,"shares":1}));
    c.error("POST", RUN, confirm(&preview), 500);
    let failed = c.get(STATUS);
    assert_eq!(failed["last"]["success"], false);
    assert_eq!(failed["pending"], preview["pending"]);
    database(&s.root(), async |db| {
        sqlx::query("DROP TRIGGER stop_cleanup")
            .execute(db)
            .await
            .unwrap();
    });
    let result = c.post(RUN, confirm(&failed));
    assert_eq!(result["deleted"], preview["pending"]);
    assert_eq!(c.get(STATUS)["pending"], json!({"tokens":0,"shares":0}));
    c.error("POST", RUN, confirm(&preview), 409);
}

#[test]
fn manual_cleanup_logs_committed_counts() {
    let (mut server, mut output) = Server::with_output("");
    let admin = server.client();
    admin.post("auth/setup", credentials("admin"));
    admin.post(RUN, confirm(&admin.get(STATUS)));
    server.process.kill().unwrap();
    let mut log = String::new();
    output.read_to_string(&mut log).unwrap();
    assert!(
        log.contains("Cleanup started automatic=false token_days=30 share_days=30"),
        "{log}"
    );
    assert!(
        log.contains("Cleanup completed automatic=false tokens=0 shares=0 elapsed_ms="),
        "{log}"
    );
}
