use super::*;
use std::io::Write;

// Exercise the standalone Skill in a disposable repository and home directory.
#[test]
#[ignore = "requires Python 3.11+ to run the standalone Skill"]
fn skill_http() {
    let (s, c, _, _) = owner();
    let t = c.post(
        "tokens",
        json!({
            "name": "Skill",
            "scopes": [
                "workspace:create", "project:create", "doc:create", "doc:update",
                "doc:delete", "memo:manage","annotation:read","annotation:manage","context:manage", "folder:manage", "attachment:upload"
            ]
        }),
    );
    let token = t["token"].as_str().unwrap();
    let home = s.dir.path();
    let git = |args: &[&str]| {
        assert!(
            Command::new("git")
                .args(args)
                .current_dir(home)
                .env("HOME", home)
                .status()
                .unwrap()
                .success()
        );
    };
    git(&["init", "-q"]);
    let cwd = home.join("src");
    fs::create_dir(&cwd).unwrap();
    let script =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills/knowtrace/scripts/knowtrace.py");
    let invoke = |args: &[&str], input: &str, fails: bool| -> V {
        let mut child = Command::new("python3")
            .arg(&script)
            .args(args)
            .arg("--json")
            .env("HOME", home)
            .env("USERPROFILE", home)
            .env("KNOWTRACE_TOKEN", token)
            .env("NO_PROXY", "127.0.0.1")
            .current_dir(&cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
        let result = child.wait_with_output().unwrap();
        for stream in [&result.stdout, &result.stderr] {
            assert!(!String::from_utf8_lossy(stream).contains(token));
        }
        assert_eq!(
            result.status.code(),
            Some(i32::from(fails)),
            "{args:?} {}",
            String::from_utf8_lossy(&result.stderr)
        );
        serde_json::from_slice(if fails {
            &result.stderr
        } else {
            &result.stdout
        })
        .unwrap()
    };
    let human = |args: &[&str]| {
        let result = Command::new("python3")
            .arg(&script)
            .args(args)
            .env("HOME", home)
            .env("USERPROFILE", home)
            .env("KNOWTRACE_TOKEN", token)
            .current_dir(&cwd)
            .output()
            .unwrap();
        assert!(result.status.success(), "{args:?}");
        let output = String::from_utf8(result.stdout).unwrap();
        assert!(!output.contains(token));
        output
    };
    let run = |args: &[&str]| invoke(args, "", false);
    let fail = |args: &[&str]| invoke(args, "", true);
    fail(&["login", "http://192.168.1.1"]);
    run(&["login", &s.base]);
    fail(&["status"]);
    assert!(human(&["status"]).contains("尚未绑定"));
    assert!(human(&["whoami"]).contains("已授权项目（0）"));
    assert_eq!(run(&["project", "list"]), json!([]));
    let w = id(&run(&["workspace", "create", "--name", "演示"]));
    assert_eq!(run(&["workspace", "list"])[0]["id"], w);
    let [p, other] = ["项目1", "项目2"].map(|name| {
        id(&run(&[
            "project",
            "create",
            "--workspace",
            &w,
            "--name",
            name,
        ]))
    });
    let greeting = human(&["login", &s.base]);
    for text in [
        "登录成功",
        "当前用户",
        "演示 / 项目1",
        "所有者",
        "更新文章",
        "尚未绑定",
    ] {
        assert!(greeting.contains(text), "{text}");
    }
    assert!(!greeting.contains(&p));
    assert!(human(&["project", "list"]).contains(&p));
    assert!(human(&["workspace", "list"]).contains(&w));
    let ignore = home.join(".gitignore");
    let binding = home.join(".knowtrace.toml");
    let first = human(&["init", "--project", &other]);
    assert!(first.contains("项目2") && first.contains("未找到 .gitignore"));
    assert!(!ignore.exists());
    fs::write(&ignore, "*.log").unwrap();
    assert!(human(&["status", "--project", &p]).contains("本次指定"));
    assert!(human(&["status"]).contains("项目2"));
    assert!(human(&["project", "use", "--project", &p]).contains("项目1"));
    assert_eq!(fs::read_to_string(&ignore).unwrap(), "*.log");
    fs::remove_file(&binding).unwrap();
    fs::write(&ignore, "*.toml\n").unwrap();
    assert!(human(&["init", "--project", &p]).contains("已有忽略规则"));
    assert_eq!(fs::read_to_string(&ignore).unwrap(), "*.toml\n");
    fs::remove_file(&binding).unwrap();
    for (original, expected) in [
        ("", ""),
        ("*.log", "*.log\n\n"),
        ("*.log\n", "*.log\n\n"),
        ("*.log\n\n", "*.log\n\n"),
    ] {
        fs::write(&ignore, original).unwrap();
        run(&["init", "--project", &p]);
        assert_eq!(
            fs::read_to_string(&ignore).unwrap(),
            format!("{expected}# KnowTrace project binding\n/.knowtrace.toml\n")
        );
        fs::remove_file(&binding).unwrap();
    }
    fs::write(&ignore, "*.log\r\n*.tmp").unwrap();
    let bound = run(&["init", "--project", &p]);
    assert_eq!(bound["git_status"], "已添加至 .gitignore");
    git(&["check-ignore", "-q", ".knowtrace.toml"]);
    run(&["init", "--project", &p]);
    assert_eq!(
        fs::read_to_string(&ignore).unwrap(),
        "*.log\r\n*.tmp\r\n\r\n# KnowTrace project binding\r\n/.knowtrace.toml\r\n"
    );
    fs::write(&ignore, "*.log\n").unwrap();
    git(&["add", ".knowtrace.toml"]);
    assert!(human(&["project", "use", "--project", &p]).contains("已被 Git 跟踪"));
    git(&["ls-files", "--error-unmatch", ".knowtrace.toml"]);
    assert_eq!(fs::read_to_string(&ignore).unwrap(), "*.log\n");
    assert!(
        !fs::read_to_string(home.join(".knowtrace.toml"))
            .unwrap()
            .contains(token)
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(home.join(".config/knowtrace/login.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o077,
            0
        );
    }
    assert_eq!(run(&["status"])["project"]["id"], p);
    let folder = id(&run(&["folder", "create", "--name", "设计"]));
    assert_eq!(run(&["folder", "tree"])[0]["id"], folder);
    fs::write(cwd.join("附件.txt"), "测试").unwrap();
    let file = run(&["attachment", "upload", "附件.txt"]);
    assert_eq!(
        file["markdown"],
        run(&["attachment", "link", &id(&file)])["markdown"]
    );
    let row = invoke(
        &[
            "doc", "create", "--folder", &folder, "--file", "-", "--title", "文章", "--tags",
            "试验",
        ],
        file["markdown"].as_str().unwrap(),
        false,
    );
    let doc = id(&row);
    let base = row["base_revision_id"].as_str().unwrap();
    let start = run(&["context"]);
    let cursor = start["next_cursor"].as_str().unwrap();
    let add = run(&[
        "context",
        "add",
        &doc,
        "--version",
        "0",
        "--revision",
        base,
        "--summary",
        "附件示例",
    ]);
    assert_eq!(add["memory_version"], 1);
    let changes = run(&["context", "--changes", "--cursor", cursor]);
    assert_eq!(changes["entries"][0]["document_id"], doc);
    assert!(
        changes["entries"][0]["url"]
            .as_str()
            .unwrap()
            .starts_with("http")
    );
    run(&[
        "context",
        "update",
        &doc,
        "--version",
        "1",
        "--revision",
        base,
        "--strategy",
        "always",
    ]);
    assert!(run(&["context", "--refresh"])["entries"][0]["content"].is_string());
    run(&[
        "context",
        "remove",
        &doc,
        "--version",
        "2",
        "--revision",
        base,
    ]);
    assert_eq!(run(&["context", "--list"])["entries"], json!([]));
    let note = invoke(
        &[
            "annotation",
            "create",
            "--document",
            &doc,
            "--revision",
            base,
            "--file",
            "-",
        ],
        "第一个想法",
        false,
    );
    let key = id(&note);
    c.post(
        format!("documents/{doc}/annotations"),
        json!({"revision_id":base,"content":"第二个想法"}),
    );
    let found = run(&[
        "annotation",
        "list",
        "--status",
        "pending",
        "--sort",
        "created",
    ]);
    assert_eq!(found["total"], 2);
    assert_eq!(found["items"][0]["content"], "第二个想法");
    assert!(
        run(&["annotation", "get", &key])["revision_url"]
            .as_str()
            .unwrap()
            .ends_with(base)
    );
    fail(&["annotation", "get", &key, "--project", &other]);
    let edit = invoke(
        &[
            "annotation",
            "update",
            &key,
            "--version",
            "1",
            "--file",
            "-",
        ],
        "补充想法",
        false,
    );
    assert_eq!(edit["version"], 2);
    run(&["annotation", "resolve", &key, "--version", "2"]);
    assert_eq!(
        run(&[
            "annotation",
            "list",
            "--status",
            "resolved",
            "--all-projects"
        ])["total"],
        1
    );
    run(&["annotation", "reopen", &key, "--version", "3"]);
    run(&["annotation", "delete", &key, "--version", "4"]);
    assert_eq!(run(&["annotation", "list", "--document", &doc])["total"], 1);

    assert_eq!(run(&["doc", "get", &doc])["content"], file["markdown"]);
    assert_eq!(run(&["search", "文章"])[0]["id"], doc);
    fail(&["doc", "get", &doc, "--project", &other]);
    let updated = run(&[
        "doc",
        "update",
        &doc,
        "--summary",
        "附加信息",
        "--product-version",
        "v2",
        "--base",
        base,
    ]);
    assert_eq!(updated["tags"], json!(["试验"]));
    assert_eq!(updated["revision_number"], 2);
    assert_eq!(
        run(&["doc", "revision", &doc, base])["content"],
        file["markdown"]
    );
    assert_eq!(list(&run(&["doc", "history", &doc])).len(), 2);
    assert_eq!(
        fail(&["doc", "delete", &doc, "--base", base])["code"],
        "DOCUMENT_REVISION_CONFLICT"
    );
    let link = run(&["doc", "link", &doc]);
    let memo = id(&invoke(
        &["memo", "create", "--title", "日志", "--file", "-"],
        link["markdown"].as_str().unwrap(),
        false,
    ));
    assert_eq!(run(&["memo", "archive", &memo])["status"], "archived");
    run(&["memo", "unarchive", &memo]);
    let src = run(&["memo", "convert", &memo]);
    assert_eq!(run(&["doc", "backlinks", &doc])[0]["id"], src["id"]);
    assert_eq!(
        run(&[
            "doc",
            "delete",
            &doc,
            "--base",
            updated["base_revision_id"].as_str().unwrap()
        ])["trashed"],
        true
    );
    let docs = run(&["doc", "list"]);
    assert_eq!(list(&docs).len(), 1);
    assert_eq!(docs[0]["id"], src["id"]);
    // 网页修改授权后，Skill 复用同一密钥读取动态范围，仓库绑定保持不变。
    let latest = c.get("tokens")["tokens"][0].clone();
    c.patch(
        format!("tokens/{}", id(&t)),
        json!({
            "name":"Skill","version":latest["version"],"scopes":["read"],
            "workspace_ids":[],"access_workspace_ids":[w],"project_ids":[]
        }),
    );
    let future = c.project(&w);
    find(&run(&["project", "list"]), "id", &future);
    assert_eq!(run(&["status"])["project"]["id"], p);
    // 没有新空间授权时不暴露目标。重新获权后仍要用户显式确认绑定。
    let target = id(&c.post("workspaces", json!({"name":"转入空间"})));
    let old_binding = fs::read(&binding).unwrap();
    c.post(
        format!("projects/{p}/transfer"),
        json!({"source_workspace_id":w,"target_workspace_id":target,"confirm_name":"演示/项目1"}),
    );
    assert!(!fail(&["status"]).to_string().contains("转入空间"));
    let latest = c.get("tokens")["tokens"][0].clone();
    c.patch(
        format!("tokens/{}", id(&t)),
        json!({
            "name":"Skill","version":latest["version"],"scopes":["read"],
            "workspace_ids":[],"access_workspace_ids":[w,target],"project_ids":[]
        }),
    );
    assert_eq!(fail(&["doc", "list"])["code"], "PROJECT_MOVED");
    assert!(human(&["status"]).contains("转入空间 / 项目1"));
    assert_eq!(fs::read(&binding).unwrap(), old_binding);
    run(&["project", "use", "--project", &p]);
    assert_eq!(run(&["status"])["project"]["workspace_id"], target);
    assert_eq!(run(&["doc", "list"])[0]["id"], src["id"]);
    assert!(human(&["logout"]).contains("已退出登录"));
    fail(&["status"]);
    run(&["logout"]);
}
