//! 异地备份权限与配置校验。
use super::*;

/// 远端凭证和备份操作仅开放给管理员会话，非法地址在发起连接前拒绝。
#[test]
fn backup_admin_and_destination_checks() {
    let (s, c, _, p) = owner();
    let path = "system/backup";
    let state = c.get(path);
    assert_eq!(state["configured"], false);
    assert!(state["settings"].get("password").is_none());
    assert_eq!(c.get("system/backup/history?offset=0")["total"], 0);
    c.error("POST", "system/backup/run", V::Null, 409);
    c.user("member");
    let member = s.login("member");
    let token = c.bearer(&c.post("tokens", json!({"name":"备份测试","project_ids":[p]})));
    let mut cfg = state["settings"].clone();
    cfg["username"] = json!("user");
    cfg["password"] = json!("mock-password");
    for user in [&member, &token] {
        for (method, route, body) in [
            ("GET", path, V::Null),
            ("GET", "system/backup/history", V::Null),
            ("POST", "system/backup/run", V::Null),
            ("PUT", path, cfg.clone()),
            ("POST", "system/backup/test", cfg.clone()),
        ] {
            user.error(method, route, body, 403);
        }
    }
    for url in [
        "https://127.0.0.1/",
        "http://10.1.1.1/",
        "https://[::1]/",
        "https://a:b@example.org/",
        "https://example.org/?key=x",
        "file:///tmp",
    ] {
        cfg["url"] = json!(url);
        c.error("POST", "system/backup/test", cfg.clone(), 422);
    }
    assert_eq!(state, c.get(path));
}
