//! 字段上限按 Unicode 码点计算，历史字段的兼容性必须经过真实写入验证。
use super::*;

/// 直接调用 API 不能绕过限制，超限字段必须给出具体反馈。
#[test]
fn field_boundaries() {
    let (_s, c, w, p) = owner();
    let spaces = "workspaces";
    for n in [63, 64] {
        let name = "🤖".repeat(n);
        assert_eq!(
            c.post(spaces, json!({"name":format!(" {name} ")}))["name"],
            name
        );
    }
    for (path, label, max) in [
        (spaces.to_string(), "工作空间名称", 64),
        (format!("workspaces/{w}/projects"), "项目名称", 64),
        (format!("projects/{p}/folders"), "目录名称", 64),
        (format!("projects/{p}/rooms"), "协作室名称", 80),
    ] {
        for name in [
            "　 ".to_string(),
            "中\n间".into(),
            "a\0b".into(),
            "🤖".repeat(max + 1),
        ] {
            let e = c.error("POST", &path, json!({"name":name}), 422);
            assert!(e["message"].as_str().unwrap().contains(label), "{e}");
        }
    }
    c.error("POST", "users", credentials(&"张".repeat(33)), 422);
    c.user(&"张".repeat(32));
    let title = "🌙".repeat(180);
    let d = c.doc(
        &p,
        json!({
            "title":title,
            "tags":["字".repeat(32)],
            "change_summary":"字".repeat(500),
            "product_version":"字".repeat(64)
        }),
    );
    for (key, bad, label) in [
        ("title", json!("🌙".repeat(181)), "文章标题"),
        ("title", json!("标题\n"), "文章标题"),
        ("product_version", json!("字".repeat(65)), "产品版本号"),
        ("change_summary", json!("字".repeat(501)), "变更摘要"),
        ("tags", json!(["字".repeat(33)]), "标签"),
        ("tags", json!(["  "]), "标签"),
        (
            "links",
            json!([{"name":"字".repeat(181),"url":"https://example.org"}]),
            "资源名称",
        ),
    ] {
        let mut value = json!({"title":title,"base_revision_id":revision(&d)});
        value[key] = bad;
        let err = c.error("PATCH", path(&d), value.clone(), 422);
        assert!(err["message"].as_str().unwrap().contains(label), "{err}");
        c.error("PUT", format!("{}/draft", path(&d)), value, 422);
    }
    let res = c.get(path(&d));
    assert_eq!(res["revision_number"], 1);
    assert!(res["draft"].is_null());
}

/// 登录、授权与改名复用创建时的限制，直接请求也不能绕过。
#[test]
fn field_update_limits() {
    let (_s, c, w, p) = owner();
    let long = "字".repeat(33);
    c.error("POST", "auth/login", credentials(&long), 422);
    c.error(
        "PUT",
        format!("workspaces/{w}/members"),
        json!({"username":long,"role":"editor"}),
        422,
    );
    let folder = id(&c.post(format!("projects/{p}/folders"), json!({"name":"原名"})));
    for url in [
        format!("workspaces/{w}"),
        format!("projects/{p}"),
        format!("folders/{folder}"),
    ] {
        c.error("PATCH", &url, json!({"name":"字".repeat(65)}), 422);
        c.patch(&url, json!({"name":"字".repeat(64)}));
    }
}
