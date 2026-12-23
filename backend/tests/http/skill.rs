use super::*;
use std::io::Write;

/// 在临时目录中验证对话中的项目选择、仓库绑定和各项令牌操作。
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
                "doc:delete", "memo:manage","memo:delete","annotation:read","annotation:manage","context:manage","room:read","room:send","room:manage", "folder:manage", "attachment:upload", "doc:image"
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
    let cwd = home.join("src");
    fs::create_dir(&cwd).unwrap();
    let script =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills/knowtrace/scripts/knowtrace.py");
    let invoke_at = |directory: &Path, args: &[&str], input: &str, fails: bool| -> V {
        let mut child = Command::new("python3")
            .arg(&script)
            .args(args)
            .arg("--json")
            .env("HOME", home)
            .env("USERPROFILE", home)
            .env("KNOWTRACE_TOKEN", token)
            .env("NO_PROXY", "127.0.0.1")
            .current_dir(directory)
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
    let invoke = |args: &[&str], input: &str, fails: bool| invoke_at(&cwd, args, input, fails);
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
    // 离线查询不依赖登录、当前目录或仓库绑定。
    let version = env!("CARGO_PKG_VERSION");
    assert_eq!(
        human(&["--version"]).trim(),
        format!("KnowTrace Skill {version}")
    );
    assert_eq!(run(&["--version"]), json!({"skill_version":version}));
    fail(&["login", "http://192.168.1.1"]);
    run(&["login", &s.base]);
    let status = run(&["status"]);
    assert_eq!(status["authenticated"], true);
    assert_eq!(status["skill_version"], version);
    assert_eq!(status["server_version"], version);
    assert_eq!(status["repository"], false);
    assert_eq!(status["has_binding"], false);
    assert_eq!(status["available_project_count"], 0);
    assert!(status["project"].is_null());
    let summary = human(&["status"]);
    assert!(summary.starts_with(&format!(
        "KnowTrace Skill  v{version}\n\n  登录状态    已登录\n"
    )));
    assert!(summary.contains(&format!("  服务版本    v{version}\n")));
    assert!(summary.contains("\n\n  选择方式    未选择\n"));
    assert!(!summary.contains('\x1b'));
    assert!(summary.contains("在对话中选择项目无需绑定"));
    assert_eq!(fail(&["doc", "list"])["code"], "PROJECT_REQUIRED");
    assert!(human(&["whoami"]).contains("已授权项目（0）"));
    assert_eq!(run(&["project", "list"]), json!([]));
    for name in ["🤖".repeat(65), "空\n间".to_owned(), "　".to_owned()] {
        let result = fail(&["workspace", "create", "--name", &name]);
        assert_eq!(result["code"], "INVALID_INPUT");
    }
    let w = id(&run(&["workspace", "create", "--name", "演示"]));
    assert_eq!(
        fail(&["workspace", "create", "--name", " 演示 "])["code"],
        "NAME_CONFLICT"
    );
    assert_eq!(run(&["workspace", "list"])[0]["id"], w);
    let create_project = |name: &str| {
        id(&run(&[
            "project",
            "create",
            "--workspace",
            &w,
            "--name",
            name,
        ]))
    };
    let p = create_project("项目1");
    assert_eq!(
        fail(&["project", "create", "--workspace", &w, "--name", "项目1"])["code"],
        "NAME_CONFLICT"
    );
    c.patch(
        format!("workspaces/{w}"),
        json!({"name":"演示","description":"技能总结"}),
    );
    c.patch(
        format!("projects/{p}"),
        json!({"name":"项目1","description":"工程实践"}),
    );
    assert!(run(&["project", "list"])[0].get("description").is_none());
    assert_eq!(
        run(&["project", "list", "--descriptions"])[0]["description"],
        "工程实践"
    );
    assert!(human(&["project", "list", "--descriptions"]).contains("技能总结"));
    assert_eq!(
        run(&["status", "--project", &p])["project"]["workspace_description"],
        "技能总结"
    );
    let selected = human(&["status", "--project", &p]);
    assert!(selected.ends_with(concat!(
        "  工作空间    演示\n",
        "  空间描述    技能总结\n",
        "  当前项目    项目1\n",
        "  项目描述    工程实践\n",
        "  项目角色    所有者\n",
        "  选择方式    本次指定\n"
    )));
    assert_eq!(run(&["status"])["available_project_count"], 1);
    assert_eq!(run(&["status", "--project", &p])["project"]["id"], p);
    assert!(run(&["--project", &p, "doc", "list"]).is_array());
    assert_eq!(run(&["annotation", "list", "--all-projects"])["total"], 0);
    fail(&["init", "--project", &p]);
    assert!(!home.join(".git").exists());
    assert!(!cwd.join(".knowtrace.toml").exists());
    git(&["init", "-q"]);
    let other = create_project("项目2");
    let unbound = run(&["status"]);
    assert_eq!(unbound["repository"], true);
    assert_eq!(unbound["has_binding"], false);
    assert_eq!(unbound["available_project_count"], 2);
    assert!(unbound["project"].is_null());
    assert!(human(&["status"]).contains("尚未绑定"));
    assert_eq!(fail(&["doc", "list"])["code"], "PROJECT_REQUIRED");
    assert!(run(&["--project", &other, "doc", "list"]).is_array());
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
    assert!(!binding.exists());
    fs::write(&binding, "broken").unwrap();
    fail(&["status"]);
    let broken = human(&["status"]);
    assert!(broken.contains("选择方式    未选择") && broken.contains("当前绑定不可用"));
    fs::remove_file(&binding).unwrap();
    c.patch(
        format!("projects/{other}"),
        json!({"name":"项目2","description":"仓库用途\n第二行"}),
    );
    let first = human(&["init", "--project", &other]);
    assert_eq!(
        run(&["status"])["project"]["description"],
        "仓库用途\n第二行"
    );
    let bound = human(&["status"]);
    assert!(bound.contains("  项目描述    仓库用途\n              第二行\n"));
    assert!(bound.ends_with("  选择方式    仓库绑定\n"));
    assert!(first.contains("项目2") && first.contains("未找到 .gitignore"));
    assert!(!ignore.exists());
    fs::write(&ignore, "*.log").unwrap();
    assert!(human(&["status", "--project", &p]).contains("本次指定"));
    assert_eq!(run(&["status"])["has_binding"], true);
    assert_eq!(run(&["status", "--project", &p])["project"]["id"], p);
    assert_eq!(run(&["status"])["project"]["id"], other);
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
    // 附属仓库临时加入主项目，所有操作完成后仍沿用本地项目。
    let original = fs::read(&binding).unwrap();
    let web_project = create_project("前端工程");
    let master = home.join("main-repo");
    let frontend = home.join("web-repo");
    for (repo, project) in [(&master, &other), (&frontend, &web_project)] {
        git(&["init", "-q", repo.to_str().unwrap()]);
        invoke_at(repo, &["init", "--project", project], "", false);
    }
    let room = |repo: &Path, args: &[&str]| {
        invoke_at(
            repo,
            &[&["--project", other.as_str(), "room"][..], args].concat(),
            "",
            false,
        )
    };
    let room_id = id(&room(&master, &["create", "--name", "多仓库联调"]));
    room(&master, &["join", &room_id, "--name", "主工程"]);
    let sdk = id(&room(
        &cwd,
        &["join", &room_id, "--name", "SDK", "--duty", "检查契约"],
    ));
    let web = id(&room(&frontend, &["join", &room_id, "--name", "前端"]));
    let key = uuid::Uuid::new_v4().to_string();
    let article = c.doc(&other, json!({"title":"联调依据","content":"确认"}));
    let sent = invoke(
        &[
            "--project",
            &other,
            "room",
            "send",
            &room_id,
            "--member",
            &sdk,
            "--mention",
            &web,
            "--reference",
            &id(&article),
            "--reference",
            &format!("{}:{}", id(&article), revision(&article)),
            "--file",
            "-",
            "--operation-id",
            &key,
        ],
        "请验证😀",
        false,
    );
    assert_eq!(sent["article_refs"][0]["start"], 6);
    assert_eq!(sent["article_refs"][1]["fixed"], true);
    assert_eq!(
        room(&frontend, &["list", "--name", "前端"])[0]["mentions"],
        1
    );
    assert_eq!(
        room(
            &frontend,
            &["wait", &room_id, "--member", &web, "--timeout", "1"]
        )["items"][0],
        sent
    );
    room(
        &frontend,
        &["ack", &room_id, "--member", &web, "--position", "1"],
    );
    assert_eq!(
        room(
            &frontend,
            &["wait", &room_id, "--member", &web, "--timeout", "1"]
        )["timed_out"],
        true
    );
    assert_eq!(run(&["status"])["project"]["id"], p);
    assert_eq!(fs::read(&binding).unwrap(), original);
    assert_eq!(
        room(
            &frontend,
            &["read", &room_id, "--member", &web, "--positions", "1"]
        )["items"][0],
        sent
    );
    // 消息列表和统计命令不下发图片内容，只能按明确的位置和序号逐张保存原图。
    let input = home.join("单张图片.png");
    let output = home.join("下载图片.png");
    image::DynamicImage::new_rgb8(16, 10).save(&input).unwrap();
    let sent_image = room(
        &cwd,
        &[
            "send",
            &room_id,
            "--member",
            &sdk,
            "--operation-id",
            &uuid::Uuid::new_v4().to_string(),
            "--image",
            input.to_str().unwrap(),
        ],
    );
    assert!(sent_image.get("image_ids").is_none());
    let stats = room(&frontend, &["images", &room_id, "--member", &web]);
    assert_eq!(stats["count"], 1);
    assert_eq!(stats["pixels"], 160);
    assert!(!output.exists());
    let pos = sent_image["position"].to_string();
    let download = [
        "image",
        &room_id,
        "--member",
        &web,
        "--position",
        &pos,
        "--number",
        "1",
        "--output",
        output.to_str().unwrap(),
        "--snapshot",
    ];
    invoke_at(
        &frontend,
        &[
            &["--project", other.as_str(), "room"][..],
            &download,
            &["room-changed"],
        ]
        .concat(),
        "",
        true,
    );
    assert!(!output.exists());
    room(
        &frontend,
        &[&download[..], &[stats["snapshot"].as_str().unwrap()]].concat(),
    );
    assert_eq!(fs::read(&input).unwrap(), fs::read(&output).unwrap());
    room(&master, &["archive", &room_id]);
    room(&master, &["unarchive", &room_id]);
    for (repo, project) in [(&master, &other), (&frontend, &web_project), (&cwd, &p)] {
        assert_eq!(
            invoke_at(repo, &["status"], "", false)["project"]["id"],
            *project
        );
        assert_eq!(
            invoke_at(repo, &["context"], "", false)["project_id"],
            *project
        );
    }
    let folder = id(&run(&["folder", "create", "--name", "设计"]));
    assert_eq!(
        fail(&["folder", "create", "--name", "设计"])["code"],
        "NAME_CONFLICT"
    );
    assert_eq!(run(&["folder", "tree"])[0]["id"], folder);
    fs::write(cwd.join("附件.txt"), "测试").unwrap();
    let pic = run(&["attachment", "upload", input.to_str().unwrap()]);
    let example = invoke(
        &["doc", "create", "--file", "-", "--title", "图片示例"],
        pic["markdown"].as_str().unwrap(),
        false,
    );
    let article = id(&example);
    let index = run(&["doc", "images", &article]);
    assert_eq!(index["count"], 1);
    assert_eq!(index["items"][0]["dimensions"], json!([16, 10]));
    let temporary = run(&[
        "doc",
        "image",
        &article,
        "--position",
        "1",
        "--revision",
        revision(&example),
    ]);
    let saved = temporary["path"].as_str().unwrap();
    assert_eq!(fs::read(saved).unwrap(), fs::read(&input).unwrap());
    fs::remove_file(saved).unwrap();
    let selection = [
        "doc",
        "image",
        &article,
        "--position",
        "1",
        "--original",
        "--output",
        "原件.png",
    ];
    run(&selection);
    fail(&selection);
    assert_eq!(
        fs::read(cwd.join("原件.png")).unwrap(),
        fs::read(&input).unwrap()
    );
    run(&["doc", "delete", &article, "--base", revision(&example)]);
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
    assert_eq!(run(&["memo", "list"]), json!([]));
    assert_eq!(
        run(&["memo", "list", "--status", "archived"])[0]["id"],
        memo
    );
    run(&["memo", "unarchive", &memo]);
    let src = run(&["memo", "convert", &memo]);
    assert_eq!(run(&["memo", "list", "--status", "all"]), json!([]));
    let discard = id(&invoke(
        &["memo", "create", "--title", "临时", "--file", "-"],
        "删除测试",
        false,
    ));
    assert_eq!(run(&["memo", "delete", &discard])["deleted"], true);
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
    // 使用绑定项目实际调用自动检索和关联读取，撤回后原文不可再经绑定访问。
    let contract = c.doc(
        &future,
        json!({"title":"跨库查询示例","content":"关联原文"}),
    );
    let sharing = format!("projects/{p}/knowledge-sharing");
    let public=c.post(&sharing,json!({"source_id":future,"kind":"public","audience":"all","project_ids":[],"priority":20,"sort_order":1,"strategy":"on_demand"}));
    c.doc(
        &future,
        json!({"title":"跨库查询示例旧版","status":"deprecated"}),
    );
    for scope in ["auto", "workspace", "public", "related"] {
        let results = run(&["search", "跨库查询示例", "--scope", scope]);
        assert_eq!(list(&results).len(), 1);
        assert_eq!(results[0]["id"], id(&contract));
    }
    assert_eq!(
        list(&run(&[
            "search",
            "跨库查询示例",
            "--scope",
            "workspace",
            "--status",
            "all"
        ]))
        .len(),
        2
    );
    assert_eq!(
        list(&run(&[
            "search",
            "跨库查询示例",
            "--scope",
            "public",
            "--status",
            "all"
        ]))
        .len(),
        1
    );
    assert_eq!(
        run(&["search", "跨库查询示例", "--scope", "current"]),
        json!([])
    );
    assert_eq!(
        run(&["doc", "get", &id(&contract), "--shared"])["content"],
        "关联原文"
    );
    c.post(
        &sharing,
        json!({"id":id(&public),"version":1,"remove":true}),
    );
    fail(&["doc", "get", &id(&contract), "--shared"]);
    assert_eq!(run(&["search", "跨库查询示例"]), json!([]));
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
    // 使用独立关键词，验证 Skill 默认只排除非有效文章，混合搜索仍保留备忘和附件。
    let keyword = "检索状态示例";
    let active = c.doc(&p, json!({"title":keyword}));
    let memo = c.post(
        format!("projects/{p}/memos"),
        json!({"title":keyword,"content":keyword}),
    );
    let file = c.file(&p, "检索状态示例.txt");
    for state in ["deprecated", "archived", "draft"] {
        let d = c.doc(
            &p,
            json!({"title":format!("{keyword}-{state}"),"status":state}),
        );
        let filtered = run(&["search", keyword, "--status", state]);
        assert_eq!(list(&filtered).len(), 1);
        assert_eq!(filtered[0]["id"], id(&d));
        assert_eq!(filtered[0]["status"], state);
        assert!(run(&["doc", "get", &id(&d)])["warning"].is_string());
    }
    let hits = run(&["search", keyword]);
    let combined = run(&["search", "检索 示例 状态"]);
    assert_eq!(list(&combined).len(), 3);
    for item in [&active, &memo, &file] {
        find(&combined, "id", &id(item));
    }
    assert_eq!(run(&["search", r#""检索 示例""#]), json!([]));
    assert_eq!(list(&hits).len(), 3);
    for item in [&active, &memo, &file] {
        find(&hits, "id", &id(item));
    }
    let articles = run(&["search", keyword, "--kind", "document"]);
    assert_eq!(list(&articles).len(), 1);
    assert_eq!(articles[0]["id"], id(&active));
    assert_eq!(run(&["search", keyword, "--status", "active"]), articles);
    assert_eq!(list(&run(&["search", keyword, "--status", "all"])).len(), 6);
    assert_eq!(
        list(&run(&["search", keyword, "--kind", "revision"])).len(),
        1
    );
    assert_eq!(
        list(&run(&[
            "search", keyword, "--kind", "revision", "--status", "all"
        ]))
        .len(),
        4
    );
    assert!(human(&["logout"]).contains("已退出登录"));
    fail(&["status"]);
    run(&["logout"]);
}
