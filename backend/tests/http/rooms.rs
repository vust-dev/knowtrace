//! 验证不同身份共用一个项目时的隔离、消息补读与实时等待。
use super::*;

/// 同账号两个智能体与用户分别读取，重发、引用及归档不得破坏历史。
#[test]
fn rooms_collaboration() {
    let (_s, c, w, p) = owner();
    let root = format!("projects/{p}/rooms");
    let grant = |scopes: V| {
        c.bearer(&c.post(
            "tokens",
            json!({"name":"协作","project_ids":[p],"scopes":scopes}),
        ))
    };
    let agent = grant(json!(["room:read", "room:send"]));
    let reader = grant(json!(["room:read"]));
    grant(json!([])).error("GET", &root, V::Null, 403);
    agent.error("POST", &root, json!({"name":"联调"}), 403);
    let id1 = id(&c.post(&root, json!({"name":"联调"})));
    let r = format!("{root}/{id1}");
    let join = format!("{r}/join");
    let url = format!("{r}/messages");
    let user = id(&c.post(&join, json!({})));
    let a = id(&agent.post(&join, json!({"name":"SDK","duty":"适配"})));
    let b = id(&agent.post(&join, json!({"name":"Web"})));
    let preview = &c.get(&root)[0]["member_preview"];
    assert_eq!(preview["count"], 3);
    assert_eq!(preview["avatars"].as_array().unwrap().len(), 3);
    let avatars = preview["avatars"].as_array().unwrap();
    assert_eq!(avatars.iter().filter(|m| m["agent"] == true).count(), 2);
    assert!(agent.get(&root)[0]["member_preview"].is_null());
    assert_eq!(
        agent.get(format!("{root}?name=Web"))[0]["member_preview"]["count"],
        3
    );
    assert_ne!(a, b);
    assert_eq!(id(&agent.post(&join, json!({"name":"Web"}))), b);
    let body = json!({"member_id":a,"content":"契约更新","mentions":[b],"operation_id":uuid::Uuid::new_v4().to_string()});
    reader.error("POST", &url, body.clone(), 403);
    let m = agent.post(&url, body.clone());
    assert_eq!(agent.post(&url, body.clone()), m);
    let mut changed = body.clone();
    changed["content"] = json!("变更");
    agent.error("POST", &url, changed, 409);
    assert_eq!(agent.get(format!("{root}?name=Web"))[0]["mentions"], 1);
    assert_eq!(
        agent.get(format!("{root}?name=Web"))[0]["latest_mention"],
        1
    );
    assert_eq!(c.get(&root)[0]["latest_mention"], 0);
    agent.error("GET", format!("projects/{p}/room-events"), V::Null, 403);
    assert_eq!(agent.get(format!("{root}?name=SDK"))[0]["unread"], 0);
    assert_eq!(c.get(&root)[0]["unread"], 1);
    agent.error("GET", format!("{url}?member_id={user}"), V::Null, 403);
    let q = format!("{url}?member_id={b}");
    let page = agent.get(&q);
    assert_eq!(page["items"][0], m);
    agent.post(format!("{r}/read"), json!({"member_id":b,"position":1}));
    assert_eq!(agent.get(&q)["items"], json!([]));
    assert_eq!(
        agent.get(format!("{root}?name=Web"))[0]["latest_mention"],
        0
    );
    assert_eq!(c.get(&root)[0]["unread"], 1);
    let mut reply =
        json!({"content":"收到","reply_to":id(&m),"operation_id":uuid::Uuid::new_v4().to_string()});
    let room2 = id(&c.post(&root, json!({"name":"其他"})));
    c.post(format!("{root}/{room2}/join"), json!({}));
    c.error(
        "POST",
        format!("{root}/{room2}/messages"),
        reply.clone(),
        422,
    );
    let other = id(&c.post(format!("workspaces/{w}/projects"), json!({"name":"其他"})));
    c.error(
        "GET",
        format!("projects/{other}/rooms/{id1}/members"),
        V::Null,
        404,
    );
    let client = agent.clone();
    let poll = format!("{q}&wait=5");
    let waiting = std::thread::spawn(move || client.get(poll));
    for _ in 0..50 {
        if find(&c.get(format!("{r}/members")), "id", &b)["waiting"] == true {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(
        find(&c.get(format!("{r}/members")), "id", &b)["waiting"],
        true
    );
    let response = c.post(&url, reply.clone());
    assert_eq!(response["reply_content"], "契约更新");
    assert_eq!(
        c.get(format!("{url}?positions=2"))["items"][0]["reply_content"],
        V::Null
    );
    assert_eq!(waiting.join().unwrap()["items"][0], response);
    agent.post(format!("{r}/leave"), json!({"member_id":b}));
    agent.error("GET", &q, V::Null, 403);
    c.post(format!("{r}/archive"), V::Null);
    reply["operation_id"] = json!(uuid::Uuid::new_v4().to_string());
    c.error("POST", &url, reply, 409);
    assert_eq!(
        c.get(format!("{url}?after=0"))["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

/// 审核后保存与回执原子提交，冲突后保留已有文章和原有记忆清单。
#[test]
fn rooms_knowledge() {
    let (_s, c, _, p) = owner();
    let root = format!("projects/{p}/rooms");
    let room = id(&c.post(&root, json!({"name":"设计"})));
    let base = format!("{root}/{room}");
    c.post(format!("{base}/join"), json!({}));
    let key = || uuid::Uuid::new_v4().to_string();
    c.post(
        format!("{base}/messages"),
        json!({"content":"已整理为《模拟》R1 · 来源消息 [1]","operation_id":key()}),
    );
    let url = format!("{base}/knowledge");
    let b = json!({"positions":[1],"operation_id":key(),"title":"定稿","content":"已确认"});
    let receipt = c.post(&url, b.clone());
    assert_eq!(receipt, c.post(&url, b));
    assert_eq!(receipt["kind"], "receipt");
    assert_eq!(c.get(format!("locations/room/{room}"))["pid"], p);
    c.error(
        "POST",
        format!("{base}/messages"),
        json!({"content":"引用","operation_id":key(),"reply_to":receipt["id"]}),
        422,
    );
    c.error(
        "POST",
        &url,
        json!({"positions":[1,2],"operation_id":key(),"title":"混选","content":"不允许"}),
        422,
    );
    c.error("GET", format!("{base}/messages?positions=2"), V::Null, 422);
    let source = format!("> 来源：[协作室讨论 · 消息 1](/#/rooms/{room}?positions=1)");
    let doc = receipt["document_id"].as_str().unwrap();
    let update = json!({"positions":[1],"operation_id":key(),"document_id":doc,"base_revision_id":receipt["revision_id"],"content":"补充"});
    c.post(&url, update.clone());
    let mut stale = update;
    stale["operation_id"] = json!(key());
    c.error("POST", &url, stale, 409);
    assert_eq!(
        c.get(format!("documents/{doc}"))["content"],
        format!("已确认\n\n{source}\n\n补充\n\n{source}")
    );
    assert_eq!(c.get(format!("{base}/messages"))["next_cursor"], 3);
    let delete = format!("{base}/delete");
    let body = json!({"name":"设计"});
    c.error("POST", &delete, body.clone(), 409);
    c.post(format!("{base}/archive"), V::Null);
    c.error("POST", &delete, json!({"name":"错误"}), 422);
    let token = c.bearer(&c.post(
        "tokens",
        json!({"name":"管理","scopes":["room:read","room:manage"],"project_ids":[p]}),
    ));
    token.error("POST", &delete, body.clone(), 403);
    token.post(format!("{base}/unarchive"), V::Null);
    c.post(
        format!("{base}/messages"),
        json!({"content":"恢复讨论","operation_id":key()}),
    );
    c.post(format!("{base}/archive"), V::Null);
    c.post(&delete, body);
    assert_eq!(c.get(&root), json!([]));
    assert_eq!(
        c.get(format!("documents/{doc}"))["content"],
        format!("已确认\n\n{source}\n\n补充\n\n{source}")
    );
    assert_eq!(c.get(format!("projects/{p}/context"))["entries"], json!([]));
}

/// 分页和等待期间的撤权都以服务端新快照为准。
#[test]
fn rooms_resume_and_revoke() {
    let (_s, c, _, p) = owner();
    let room = id(&c.post(format!("projects/{p}/rooms"), json!({"name":"分页联调"})));
    let path = format!("projects/{p}/rooms/{room}");
    c.post(format!("{path}/join"), json!({}));
    let t = c.post(
        "tokens",
        json!({"name":"临时","scopes":["room:read"],"project_ids":[p]}),
    );
    let client = c.bearer(&t);
    let m = id(&client.post(format!("{path}/join"), json!({"name":"测试"})));
    let post = |n| {
        c.post(
            format!("{path}/messages"),
            json!({"content":format!("第 {n} 条"),"operation_id":uuid::Uuid::new_v4().to_string()}),
        )
    };
    for n in 1..=52 {
        post(n);
    }
    let url = format!("{path}/messages?member_id={m}");
    let selected = client.get(format!("{url}&positions=52,1,3"));
    assert_eq!(
        selected["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x["position"].clone())
            .collect::<Vec<_>>(),
        vec![json!(1), json!(3), json!(52)]
    );
    let page = client.get(&url);
    assert_eq!(page["has_more"], true);
    assert_eq!(page["next_cursor"], 50);
    assert_eq!(
        client.get(format!("{url}&after=50"))["items"][0]["position"],
        51
    );
    assert_eq!(
        client.get(format!("{url}&before=3"))["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    for pos in [52, 40] {
        client.post(
            format!("{path}/read"),
            json!({"member_id":m,"position":pos}),
        );
    }
    assert_eq!(client.get(&url)["items"], json!([]));
    let pending =
        std::thread::spawn(move || client.error("GET", format!("{url}&wait=10"), V::Null, 401));
    for _ in 0..60 {
        if find(&c.get(format!("{path}/members")), "id", &m)["waiting"] == true {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(
        find(&c.get(format!("{path}/members")), "id", &m)["waiting"],
        true
    );
    c.delete(format!("tokens/{}", id(&t)));
    post(53);
    pending.join().unwrap();
}

/// 成员只能用自己的身份收发；查看者可阅读但不能发言或管理。
#[test]
fn rooms_multiple_accounts() {
    let (s, c, w, p) = owner();
    let root = format!("projects/{p}/rooms");
    let r = id(&c.post(&root, json!({"name":"跨账号"})));
    let url = format!("{root}/{r}");
    let user = id(&c.post(format!("{url}/join"), json!({})));
    let post = json!({"operation_id":uuid::Uuid::new_v4().to_string(),"content":"联调"});
    for role in ["editor", "viewer"] {
        c.user(role);
        c.assign(&w, role, role);
        let other = s.login(role);
        assert!(
            other
                .get(&root)
                .as_array()
                .unwrap()
                .iter()
                .all(|room| room["member_preview"].is_null())
        );
        other.error("GET", format!("{url}/messages"), V::Null, 403);
        let mid = id(&other.post(format!("{url}/join"), json!({})));
        let mut forged = post.clone();
        forged["member_id"] = json!(user);
        other.error("POST", format!("{url}/messages"), forged, 403);
        other.error("POST", format!("{url}/archive"), V::Null, 403);
        if role == "viewer" {
            other.error("POST", format!("{url}/messages"), post.clone(), 403);
            assert_eq!(
                other.get(format!("{url}/messages"))["items"][0]["content"],
                "联调"
            );
        } else {
            assert_eq!(
                other.post(format!("{url}/messages"), post.clone())["author_id"],
                mid
            );
        }
        if role == "editor" {
            let owned = id(&other.post(&root, json!({"name":"编辑者创建"})));
            let path = format!("{root}/{owned}");
            other.post(format!("{path}/join"), json!({}));
            other.post(format!("{path}/leave"), json!({}));
            other.post(format!("{path}/archive"), V::Null);
            other.error(
                "POST",
                format!("{path}/delete"),
                json!({"name":"编辑者创建"}),
                403,
            );
            other.post(format!("{path}/unarchive"), V::Null);
        }
        c.assign(&w, role, "remove");
        other.error("GET", format!("{url}/messages"), V::Null, 403);
        let members = c.get(format!("{url}/members"));
        let former = members
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["id"] == mid)
            .unwrap();
        assert_eq!(former["active"], false);
        let mut mention = post.clone();
        mention["mentions"] = json!([mid]);
        c.error("POST", format!("{url}/messages"), mention, 422);
    }
}

/// 最新版按发送事务锁定，指定修订、表情区间及超时重试互不干扰。
#[test]
fn rooms_article_references() {
    let (_s, c, w, p) = owner();
    let root = format!("projects/{p}/rooms");
    let r = id(&c.post(&root, json!({"name":"引用"})));
    c.post(format!("{root}/{r}/join"), json!({}));
    let url = format!("{root}/{r}/messages");
    let first = c.doc(&p, json!({"title":"设计","content":"原始"}));
    let second = c.patch(
        path(&first),
        json!({"title":"设计更新","content":"更新","base_revision_id":revision(&first)}),
    );
    let key = || uuid::Uuid::new_v4().to_string();
    let b = json!({"operation_id":key(),"content":"😀#新 #旧","article_refs":[{"document_id":id(&first),"start":2,"end":4},{"document_id":id(&first),"revision_id":revision(&first),"start":5,"end":7}]});
    let posted = c.post(&url, b.clone());
    assert_eq!(posted["kind"], "message");
    assert_eq!(posted["article_refs"][0]["revision_id"], revision(&second));
    assert_eq!(posted["article_refs"][1]["revision_number"], 1);
    c.patch(
        path(&first),
        json!({"title":"再次更新","content":"第三版","base_revision_id":revision(&second)}),
    );
    assert_eq!(c.post(&url, b.clone()), posted);
    let mut changed = b.clone();
    changed["article_refs"][0]["revision_id"] = json!(revision(&second));
    c.error("POST", &url, changed, 409);
    let other = id(&c.post(format!("workspaces/{w}/projects"), json!({"name":"范围外"})));
    let foreign = c.doc(&other, json!({"title":"其他","content":"其他"}));
    for invalid in [
        json!({"document_id":id(&foreign),"start":2,"end":4}),
        json!({"document_id":id(&first),"revision_id":revision(&foreign),"start":2,"end":4}),
        json!({"document_id":id(&first),"start":1,"end":4}),
        json!({"document_id":id(&first),"start":3,"end":6}),
    ] {
        let mut body = b.clone();
        body["operation_id"] = json!(key());
        body["article_refs"][0] = invalid;
        c.error("POST", &url, body, 422);
    }
    assert_eq!(c.get(format!("{url}?positions=1"))["items"][0], posted);
}

/// 原图不通过普通附件暴露；同一操作重放只发送一次，转存后独立保留。
#[test]
fn room_image_lifecycle() {
    let (_s, c, _, p) = owner();
    let root = format!("projects/{p}/rooms");
    let r = format!("{root}/{}", id(&c.post(&root, json!({"name":"图片"}))));
    c.post(format!("{r}/join"), json!({}));
    let imgs = format!("{r}/images");
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(16, 10)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let raw = bytes.into_inner();
    let a = decode(c.upload(&imgs, "screen.png", raw.clone()));
    let file = format!("{imgs}/{}", id(&a));
    c.error("GET", &file, V::Null, 404);
    let body =
        json!({"operation_id":uuid::Uuid::new_v4().to_string(),"content":"","image_ids":[id(&a)]});
    let sent = c.post(format!("{r}/messages"), body.clone());
    assert_eq!(c.post(format!("{r}/messages"), body), sent);
    assert_eq!(sent["image_ids"][0], id(&a));
    assert_eq!(c.get(&imgs)[0]["width"], 16);
    assert_eq!(
        c.request("GET", &file)
            .send()
            .unwrap()
            .bytes()
            .unwrap()
            .as_ref(),
        raw
    );
    assert_eq!(c.get(format!("projects/{p}/attachments")), json!([]));
    let saved = c.post(format!("{file}/attachment"), V::Null);
    c.post(format!("{r}/archive"), V::Null);
    c.post(format!("{r}/delete"), json!({"name":"图片"}));
    assert_eq!(
        c.request("GET", format!("attachments/{}/content", id(&saved)))
            .send()
            .unwrap()
            .bytes()
            .unwrap()
            .as_ref(),
        raw
    );
}

/// 列表只截断头像，不截断成员总数。退出后立即收回成员摘要。
#[test]
fn rooms_preview_limit() {
    let (_s, c, _, p) = owner();
    let root = format!("projects/{p}/rooms");
    let room = id(&c.post(&root, json!({"name":"多人联调"})));
    let path = format!("{root}/{room}");
    c.post(format!("{path}/join"), json!({}));
    let agent = c.bearer(&c.post(
        "tokens",
        json!({"name":"联调","project_ids":[p],"scopes":["room:read"]}),
    ));
    for n in 1..=10 {
        agent.post(format!("{path}/join"), json!({"name":format!("测试{n}")}));
    }
    let preview = &c.get(&root)[0]["member_preview"];
    assert_eq!(preview["count"], 11);
    assert_eq!(preview["avatars"].as_array().unwrap().len(), 9);
    c.post(format!("{path}/leave"), json!({}));
    assert!(c.get(&root)[0]["member_preview"].is_null());
    assert_eq!(
        agent.get(format!("{root}?name=测试1"))[0]["member_preview"]["count"],
        10
    );
}
