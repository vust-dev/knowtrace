//! 单篇下载和整项目导出的权限彼此独立，验证真实响应及审计。
use super::*;

/// 调用者提供的修订只用于对照当前版本，不可任意选取历史修订。
fn selection(w: &str, p: &str, d: &V) -> V {
    json!({"workspace_id":w,"project_id":p,"revision_id":revision(d)})
}

/// 管理员不能借身份跨空间读取；普通所有者不能用项目导出替代单篇下载。
#[test]
fn permissions() {
    let (s, admin, _, _) = owner();
    admin.user("author");
    let owner = s.login("author");
    let w = owner.workspace();
    let p = owner.project(&w);
    let d = owner.doc(&p, json!({"title":"权限","content":"原文"}));
    let url = format!("{}/export", path(&d));
    let body = selection(&w, &p, &d);
    let project = |user: &Api, expected| {
        for suffix in ["", "?history=false", "?history=true"] {
            status(
                user.send("GET", format!("projects/{p}/export{suffix}"), V::Null),
                expected,
            );
        }
    };
    project(&owner, 403);
    project(&admin, 403);
    assert_eq!(admin.get("system/audit?action=export"), json!([]));
    success(owner.send("POST", &url, body.clone()));
    for role in ["viewer", "editor", "owner", "remove"] {
        owner.assign(&w, "admin", role);
        project(
            &admin,
            if matches!(role, "editor" | "owner") {
                200
            } else {
                403
            },
        );
        status(
            admin.send("POST", &url, body.clone()),
            if role == "owner" { 200 } else { 403 },
        );
    }
    let uid = admin.user("reader");
    owner.assign(&w, "reader", "editor");
    let reader = s.login("reader");
    reader.error("POST", &url, body.clone(), 403);
    owner.assign(&w, "admin", "owner");
    let role = admin.post(
        "roles",
        json!({"name":"管理","grants":{(&w):"owner"},"user_ids":[uid]}),
    );
    success(reader.send("POST", &url, body.clone()));
    project(&reader, 403);
    admin.delete(format!("roles/{}?version={}", id(&role), role["version"]));
    reader.error("POST", &url, body.clone(), 403);
    let token = admin.post("tokens", json!({"name":"只读","project_ids":[p]}));
    let agent = admin.bearer(&token);
    project(&agent, 403);
    agent.error("POST", &url, body.clone(), 403);
    s.client().error("POST", &url, body, 401);
}

/// 同为两端所有者也须刷新旧页面，转移后撤销授权对两种导出都生效。
#[test]
fn transferred_project() {
    let (s, admin, source, p) = owner();
    admin.user("recipient");
    let recipient = s.login("recipient");
    let target = recipient.workspace();
    recipient.assign(&target, "admin", "owner");
    let d = admin.doc(
        &p,
        json!({"title":"历史约定","status":"archived","content":"正文"}),
    );
    let url = format!("{}/export", path(&d));
    let before = selection(&source, &p, &d);
    let after = selection(&target, &p, &d);
    success(admin.send("POST", &url, before.clone()));
    admin.post(
        format!("projects/{p}/transfer"),
        json!({"source_workspace_id":source,"target_workspace_id":target,"confirm_name":"测试空间/测试项目"}),
    );
    admin.error("POST", &url, before, 409);
    success(admin.send("POST", &url, after.clone()));
    recipient.assign(&target, "admin", "remove");
    admin.error("POST", &url, after.clone(), 403);
    admin.error(
        "GET",
        format!("projects/{p}/export?history=true"),
        V::Null,
        403,
    );
    success(recipient.send("POST", &url, after));
}

/// 只导出当前已提交正文；拒绝过期修订、伪造归属和回收站文章。
#[test]
fn current_revision() {
    let (_s, c, w, p) = owner();
    let d = c.doc(&p, json!({"title":"规范","content":"旧稿"}));
    let doc = path(&d);
    let url = format!("{doc}/export");
    let latest = c.patch(
        &doc,
        json!({"title":"规范","content":"新稿","status":"draft","base_revision_id":revision(&d)}),
    );
    c.put(
        format!("{doc}/draft"),
        json!({"title":"个人","content":"未提交","base_revision_id":revision(&latest)}),
    );
    c.error("POST", &url, selection(&w, &p, &d), 409);
    let body = selection(&w, &p, &latest);
    c.error("POST", &url, selection(&p, &w, &latest), 409);
    c.error("POST", &url, json!({"project_id":p}), 422);
    let result = success(c.send("POST", &url, body.clone()));
    assert_eq!(
        result.headers()["content-type"],
        "text/markdown; charset=utf-8"
    );
    assert_eq!(result.headers()["cache-control"], "no-store");
    assert!(
        result.headers()["content-disposition"]
            .to_str()
            .unwrap()
            .contains("%E8%A7%84%E8%8C%83%2DR2%2Emd")
    );
    assert_eq!(result.bytes().unwrap(), "新稿");
    let log = c.get("auth/me/activity?action=document_export");
    assert_eq!(list(&log).len(), 1);
    assert_eq!(log[0]["revision_id"], revision(&latest));
    assert_eq!(log[0]["document_id"], id(&d));
    c.delete(&doc);
    c.error("POST", &url, body, 404);
    let audit = c.get("system/audit?action=document_export");
    assert_eq!(list(&audit).len(), 1);
    assert_eq!(audit[0]["id"], log[0]["id"]);
    assert!(!audit.to_string().contains("新稿"));
}

/// 引用式链接、重复图片及同名附件只替换实际目标，其他字节按原样保留。
#[test]
fn offline_bundle() {
    let (s, c, w, p) = owner();
    let a = c.file(&p, "same.txt");
    let b = c.file(&p, "same.txt");
    let ignored = c.file(&p, "ignored.txt");
    let first = a["url"].as_str().unwrap();
    let second = b["url"].as_str().unwrap();
    let literal = format!(
        "`[样例]({first})`\n\n~~~\n[文件]({second})\n~~~\n\n[外部](https://example.org{first})\n\n[另文](/#/doc/{p})\n\n[unused]: {}",
        ignored["url"].as_str().unwrap()
    );
    let markdown = |x: &str, y: &str| {
        format!("![图]({x}) ![图][pic] [{first}](<{y}> \"提示\")\n\n[pic]: {x}\n\n{literal}")
    };
    let d = c.doc(
        &p,
        json!({"title":"../说明","content":markdown(first,second)}),
    );
    let url = format!("{}/export", path(&d));
    let request = || c.send("POST", &url, selection(&w, &p, &d));
    let result = success(request());
    assert_eq!(result.headers()["content-type"], "application/zip");
    let mut z = zip(result);
    assert_eq!(z.len(), 3);
    let x = format!("attachments/{}.txt", id(&a));
    let y = format!("attachments/{}.txt", id(&b));
    assert_eq!(member(&mut z, &x), b"content");
    assert_eq!(member(&mut z, &y), b"content");
    assert_eq!(member(&mut z, "_说明-R1.md"), markdown(&x, &y).as_bytes());
    fs::write(s.file(&id(&a)), "corrupt").unwrap();
    status(request(), 409);
    fs::remove_file(s.file(&id(&a))).unwrap();
    status(request(), 409);
    let foreign = c.file(&c.project(&w), "foreign.txt");
    let other = c.doc(
        &p,
        json!({"title":"越界","content":format!("[文件]({})",foreign["url"].as_str().unwrap())}),
    );
    let err = c.error(
        "POST",
        format!("{}/export", path(&other)),
        selection(&w, &p, &other),
        409,
    );
    assert!(!err.to_string().contains(&id(&foreign)));
    assert_eq!(list(&c.get("system/audit?action=document_export")).len(), 1);
}
