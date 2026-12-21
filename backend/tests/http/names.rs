//! 用真实写事务覆盖命名范围、权限边界、历史重名及并发请求。
use super::*;

/// 区分命名冲突和修订、拖动基准等其他 409。
fn conflict(c: &Api, method: &str, path: &str, data: V) -> V {
    let err = c.error(method, path, data, 409);
    assert_eq!(err["code"], "NAME_CONFLICT", "{err}");
    assert_eq!(err.as_object().unwrap().len(), 2);
    err
}

/// 不改变显示文本、文章命名和不同范围，不能用不同大小写或两端空白规避。
#[test]
fn unicode_and_scope() {
    let (_s, c, w, p) = owner();
    let projects = format!("workspaces/{w}/projects");
    let folders = format!("projects/{p}/folders");
    for url in ["workspaces", &projects, &folders] {
        for (name, variant) in [
            ("vust", "Vust"),
            ("Straße", "STRASSE"),
            ("Μάϊος", "ΜΆΪΟΣ"),
            ("设计🦊", "设计🦊"),
        ] {
            let created = c.post(url, json!({"name":format!("　{name} ")}));
            assert_eq!(created["name"], name);
            for duplicate in [name, variant] {
                conflict(&c, "POST", url, json!({"name":format!(" {duplicate}　")}));
            }
        }
        for name in ["Ａ", "A", "A B", "A  B", "é", "e\u{301}"] {
            c.post(url, json!({"name":name}));
        }
    }
    for (url, name) in [
        (format!("workspaces/{w}"), "测试空间"),
        (format!("projects/{p}"), "测试项目"),
    ] {
        conflict(
            &c,
            "PATCH",
            &url,
            json!({"name":"vUsT","description":"未保存"}),
        );
        assert_eq!(c.patch(&url, json!({"name":name}))["description"], "");
        c.patch(&url, json!({"name":"sample"}));
        assert_eq!(c.patch(&url, json!({"name":"Sample"}))["name"], "Sample");
    }
    let other = c.workspace();
    c.post(
        format!("workspaces/{other}/projects"),
        json!({"name":"VUST"}),
    );
    for _ in 0..2 {
        c.doc(&p, json!({"title":"vust"}));
    }
}

/// 检查每位直接所有者，角色、普通成员与禁用状态均不改变直接授权的语义。
#[test]
fn owners_and_handover() {
    let (s, c, w, _) = owner();
    let uid = c.user("other");
    let other = s.login("other");
    let a = id(&other.post("workspaces", json!({"name":"测试空间"})));
    let b = id(&other.post("workspaces", json!({"name":"另一空间"})));
    let members = format!("workspaces/{w}/members");
    c.assign(&w, "other", "viewer");
    let promote = json!({"username":"other","role":"owner"});
    conflict(&c, "PUT", &members, promote.clone());
    assert_eq!(
        find(&c.get(&members), "user_id", &uid)["direct_role"],
        "viewer"
    );
    let admin = id(&c.get("auth/me"));
    let handover = format!("users/{uid}/handover");
    let body = json!({"successors":{(&a):admin,(&b):admin}});
    conflict(&c, "POST", &handover, body);
    assert_eq!(list(&c.get("workspaces")).len(), 1);
    for wid in [&a, &b] {
        assert_eq!(find(&other.get("workspaces"), "id", wid)["role"], "owner");
    }
    other.patch(format!("workspaces/{a}"), json!({"name":"Legacy"}));
    c.put(&members, promote);
    let ws = format!("workspaces/{w}");
    conflict(&c, "PATCH", &ws, json!({"name":"legacy"}));
    c.user("third");
    other.assign(&a, "third", "owner");
    other.assign(&b, "admin", "owner");
    c.patch(format!("users/{uid}"), json!({"is_active":false}));
    conflict(&c, "PATCH", &ws, json!({"name":"legacy"}));
    c.patch(format!("users/{uid}"), json!({"is_active":true}));
    let other = s.login("other");
    c.assign(&w, "other", "viewer");
    c.patch(&ws, json!({"name":"legacy"}));
    c.post(
        "roles",
        json!({"name":"管理授权","grants":{(&w):"owner"},"user_ids":[uid]}),
    );
    assert_eq!(find(&other.get("workspaces"), "id", &w)["role"], "owner");
    c.patch(&ws, json!({"name":"other"}));
    c.patch(&ws, json!({"name":"Legacy"}));
}

/// 模拟升级前已有重名，验证数据库备份和全站迁移包均按 ID 保留存量。
#[test]
fn historical_conflicts_survive_restore() {
    let (s, c, w, p) = owner();
    let second = c.workspace();
    let q = c.project(&w);
    let folders = format!("projects/{p}/folders");
    let a = id(&c.post(&folders, json!({"name":"API"})));
    let b = id(&c.post(&folders, json!({"name":"临时目录"})));
    let article = c.doc(&p, json!({"title":"契约","folder_id":b,"content":"原文"}));
    database(&s.root(), async |db| {
        sqlx::query("UPDATE workspaces SET name='测试空间' WHERE id=?")
            .bind(&second)
            .execute(&mut *db)
            .await
            .unwrap();
        sqlx::query("UPDATE projects SET name='测试项目' WHERE id=?")
            .bind(&q)
            .execute(&mut *db)
            .await
            .unwrap();
        sqlx::query("UPDATE knowledge_folders SET name='api' WHERE id=?")
            .bind(&b)
            .execute(db)
            .await
            .unwrap();
    });
    let dir = tempfile::tempdir().unwrap();
    snapshot("restore", &dir.path().join("data"), &s.backup());
    let (restored, mut output) = Server::start_in(dir, "");
    std::thread::spawn(move || std::io::copy(&mut output, &mut std::io::sink()));
    let imported = Server::start();
    let package = success(c.send("POST", "system/export", V::Null))
        .bytes()
        .unwrap();
    success(
        imported
            .client()
            .upload("system/restore", "old.zip", package.to_vec()),
    );
    for instance in [&restored, &imported] {
        let api = instance.login("admin");
        assert_eq!(revision(&api.get(path(&article))), revision(&article));
        assert_eq!(api.get(path(&article))["folder_id"], b);
        for (url, name, id) in [
            ("workspaces".to_owned(), "测试空间", &second),
            (format!("workspaces/{w}/projects"), "测试项目", &q),
        ] {
            conflict(&api, "POST", &url, json!({"name":name}));
            let path = if id == &second {
                format!("workspaces/{id}")
            } else {
                format!("projects/{id}")
            };
            assert_eq!(
                api.patch(&path, json!({"name":name,"description":"补充描述"}))["description"],
                "补充描述"
            );
            api.patch(path, json!({"name":"修正名称"}));
        }
        conflict(&api, "POST", &folders, json!({"name":"Api"}));
        api.post(format!("folders/{b}/move"),json!({"project_id":p,"from_id":null,"parent_id":null,"source":[a,b],"target":[a,b],"index":0}));
        assert_eq!(api.get(&folders)[0]["id"], b);
        api.patch(format!("folders/{b}"), json!({"name":"新名称"}));
        assert_eq!(api.get(path(&article))["folder_id"], b);
    }
}

/// 删除释放名称，恢复冲突不移出回收站。令牌只能得到通用提示，不能绕过不可见的冲突。
#[test]
fn recovery_and_token() {
    let (s, c, w, p) = owner();
    let url = format!("workspaces/{w}/projects");
    let project = format!("projects/{p}");
    c.delete(&project);
    let taken = id(&c.post(&url, json!({"name":"测试项目"})));
    let recover = format!("{project}/recover");
    conflict(&c, "POST", &recover, V::Null);
    assert_eq!(id(&c.get(format!("{url}?trash=true"))[0]), p);
    let t = c.post(
        "tokens",
        json!({"name":"有限授权","workspace_ids":[w],"scopes":["project:create"]}),
    );
    let agent = c.bearer(&t);
    let before = agent.get("tokens/current");
    let err = conflict(&agent, "POST", &url, json!({"name":"测试项目"}));
    assert_eq!(err["message"], "该名称不可用，请更换名称");
    assert_eq!(agent.get("tokens/current")["projects"], before["projects"]);
    c.user("viewer");
    c.assign(&w, "viewer", "viewer");
    s.login("viewer")
        .error("POST", &url, json!({"name":"测试项目"}), 403);
    c.patch(format!("projects/{taken}"), json!({"name":"另一项目"}));
    assert_eq!(id(&c.post(&recover, V::Null)), p);
}

/// 编辑和拖动共用最终父级，失败不改变路径、子树或顺序。
#[test]
fn folder_moves() {
    let (_s, c, _, p) = owner();
    let url = format!("projects/{p}/folders");
    let a = id(&c.post(&url, json!({"name":"Web"})));
    let b = id(&c.post(&url, json!({"name":"App"})));
    let root = id(&c.post(&url, json!({"name":"API"})));
    let x = id(&c.post(&url, json!({"name":"api","parent_id":a})));
    let y = id(&c.post(&url, json!({"name":"Api","parent_id":b})));
    c.post(&url, json!({"name":"嵌套","parent_id":x}));
    let before = c.get(&url);
    let path = format!("folders/{x}");
    for (dest, target) in [(json!(b), json!([y])), (V::Null, json!([a, b, root]))] {
        conflict(
            &c,
            "PATCH",
            &path,
            json!({"name":"API","parent_id":dest,"sort_order":18}),
        );
        conflict(
            &c,
            "POST",
            &format!("{path}/move"),
            json!({"project_id":p,"from_id":a,"parent_id":dest,"source":[x],"target":target,"index":0}),
        );
        assert_eq!(c.get(&url), before);
    }
    conflict(&c, "PATCH", &format!("folders/{a}"), json!({"name":"app"}));
    c.patch(&path, json!({"name":"API","parent_id":a}));
    c.patch(&path, json!({"name":"其他","parent_id":b}));
}

/// 同时出发的请求中只有一个能在相同范围占用该名称。
#[test]
fn concurrent_names() {
    let (_s, c, w, p) = owner();
    for url in [
        "workspaces".to_owned(),
        format!("workspaces/{w}/projects"),
        format!("projects/{p}/folders"),
    ] {
        let gate = std::sync::Barrier::new(2);
        std::thread::scope(|scope| {
            let requests = ["Vust", " vUST "].map(|name| {
                let (gate, c, url) = (&gate, &c, &url);
                scope.spawn(move || {
                    gate.wait();
                    c.send("POST", url, json!({"name":name}))
                })
            });
            let mut codes = requests.map(|r| {
                let response = r.join().unwrap();
                let code = response.status().as_u16();
                if code == 409 {
                    assert_eq!(response.json::<V>().unwrap()["code"], "NAME_CONFLICT");
                }
                code
            });
            codes.sort();
            assert_eq!(codes, [201, 409]);
        });
    }
}
