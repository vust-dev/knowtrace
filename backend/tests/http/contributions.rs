use super::*;

#[test]
fn profiles_require_shared_access_and_count_both_ends_of_citations() {
    let (s, c, w, p) = owner();
    let author = id(&c.get("auth/me"));
    let profile = format!("profiles/{author}");
    let summary = format!("{profile}/summary");
    let reader = c.user("reader");
    let r = s.login("reader");
    r.error("GET", &profile, V::Null, 404);
    r.error("GET", &summary, V::Null, 404);
    c.error("GET", format!("profiles/{reader}"), V::Null, 404);
    c.assign(&w, "reader", "viewer");
    let token = c.post(
        "tokens",
        json!({"name":"Skill","project_ids":[p],"scopes":["doc:create"]}),
    );
    let ai = c.bearer(&token);
    let d = ai.doc(&p, json!({"title":"共同文章","content":"初稿"}));
    ai.error("GET", &profile, V::Null, 403);
    ai.error("GET", &summary, V::Null, 403);
    c.patch(
        path(&d),
        json!({"title":"共同文章","content":"新版","base_revision_id":revision(&d)}),
    );
    let link = format!("[参考](/#/doc/{})", id(&d));
    let private = c.project(&c.workspace());
    c.doc(&private, json!({"title":"隐藏文章","content":link}));
    let source = c.doc(
        &p,
        json!({"title":"引用","content":format!("{link} {link}"),"links":[{"document_id":id(&d),"name":"关联"}]}),
    );
    let own = c.get(&profile);
    assert_eq!(own["stats"]["created"], 3);
    assert_eq!(own["stats"]["cited"], 2);
    assert_eq!(own["progress"]["hub"]["current"], 0);
    assert!(own["stats"].get("cited_by_others").is_none());
    let visible = r.get(&profile);
    for (client, full) in [(&c, &own), (&r, &visible)] {
        let card = client.get(&summary);
        assert_eq!(
            card["stats"],
            json!({"created":full["stats"]["created"],"revisions":full["stats"]["revisions"],"cited":full["stats"]["cited"]})
        );
        assert!(card.get("progress").is_none());
        assert!(card["badges"].is_array());
    }
    assert_eq!(visible["stats"]["created"], 2);
    assert_eq!(visible["stats"]["revisions"], 3);
    assert_eq!(visible["stats"]["cited"], 1);
    assert_eq!(
        visible["stats"]["heatmap"][visible["stats"]["today"].as_str().unwrap()],
        2
    );
    assert!(visible.get("progress").is_none() && !visible.to_string().contains("隐藏文章"));
    assert!(
        find(&visible["badges"], "badge", "first")
            .get("created_at")
            .is_none()
    );
    c.delete(path(&source));
    assert_eq!(r.get(&profile)["stats"]["cited"], 0);
    assert_eq!(r.get(&summary)["stats"]["cited"], 0);
    c.assign(&w, "reader", "remove");
    r.error("GET", &summary, V::Null, 404);
    r.error("GET", &profile, V::Null, 404);
}

#[test]
fn one_vote_per_reader_and_feature_switches() {
    let (s, c, w, p) = owner();
    c.user("reviewer");
    let r = s.login("reviewer");
    let profile = format!("profiles/{}", id(&c.get("auth/me")));
    let d = c.doc(&p, json!({"title":"被评价的文章"}));
    let url = format!("{}/feedback", path(&d));
    let mut vote = json!({"revision_id":revision(&d),"vote":"helpful"});
    c.error("PUT", &url, vote.clone(), 403);
    s.client().error("GET", &url, V::Null, 401);
    r.error("GET", &url, V::Null, 403);
    c.assign(&w, "reviewer", "viewer");
    for _ in 0..2 {
        assert_eq!(r.put(&url, vote.clone())["helpful"], 1);
    }
    assert_eq!(c.get(&profile)["progress"]["appreciated"]["current"], 1);
    vote["vote"] = json!("improve");
    assert_eq!(r.put(&url, vote.clone())["helpful"], 0);
    assert_eq!(c.get(&profile)["progress"]["appreciated"]["current"], 0);
    let updated = c.patch(
        path(&d),
        json!({"title":"新版本","base_revision_id":revision(&d)}),
    );
    assert_eq!(c.get(&url)["improve"], 1);
    r.error("PUT", &url, vote, 409);
    let old = c.get("system/info");
    let mut config = old.clone();
    for key in ["profiles_enabled", "badges_enabled", "feedback_enabled"] {
        config[key] = json!(false);
    }
    c.put("system/settings", config.clone());
    c.error("GET", format!("{profile}/summary"), V::Null, 404);
    for endpoint in [profile.as_str(), "auth/me/badges", &url] {
        c.error("GET", endpoint, V::Null, 404);
    }
    c.error("PUT", "auth/me/badges", json!({"badges":["first"]}), 404);
    config["profiles_enabled"] = json!(true);
    c.put("system/settings", config);
    assert!(c.get(&profile).get("badges").is_none());
    assert!(c.get(format!("{profile}/summary")).get("badges").is_none());
    c.put("system/settings", old);
    assert_eq!(r.get(&url)["mine"], "improve");
    assert_eq!(
        r.put(&url, json!({"revision_id":revision(&updated),"vote":null}))["improve"],
        0
    );
}

#[test]
fn permanent_badges_and_limited_showcase() {
    let (s, c, _, p) = owner();
    let profile = format!("profiles/{}", id(&c.get("auth/me")));
    let url = "auth/me/badges";
    let d = c.doc(&p, json!({"title":"首篇"}));
    let earned = c.get(url)[0]["created_at"].clone();
    c.put(url, json!({"badges":["first"]}));
    c.error(
        "PUT",
        url,
        json!({"badges":["first","writer","builder","partner"]}),
        422,
    );
    c.error("PUT", url, json!({"badges":["partner"]}), 422);
    c.error("PUT", url, json!({"badges":["first","first"]}), 422);
    c.delete(path(&d));
    let after = c.get(&profile);
    assert_eq!(after["stats"]["created"], 0);
    assert_eq!(after["badges"][0]["featured"], 1);
    assert_eq!(after["badges"][0]["created_at"], earned);
    c.put("auth/me/badges/seen", json!({"badges":["first"]}));
    assert_eq!(c.get(url)[0]["seen"], 1);
    database(&s.root(), async |db| {
        sqlx::query("UPDATE users SET created_at='2020-01-01'")
            .execute(db)
            .await
            .unwrap();
    });
    let other = s.login("admin");
    assert_eq!(list(&other.get(url)).len(), 2);
}

#[test]
fn fifteen_badges_include_collaboration_history_and_memo_conversions() {
    let (s, c, w, p) = owner();
    c.user("partner");
    c.assign(&w, "partner", "editor");
    let other = s.login("partner");
    let author = id(&c.get("auth/me"));
    let target = c.doc(&p, json!({"title":"来源"}));
    let mut links = String::new();
    for n in 1..100 {
        let link = if n <= 10 {
            format!("[链接](/#/doc/{})", id(&target))
        } else {
            String::new()
        };
        let d = c.doc(&p, json!({"title":format!("文章{n}"),"content":link}));
        if n <= 10 {
            links.push_str(&format!("[参考](/#/doc/{}) ", id(&d)));
        }
        if (16..=35).contains(&n) {
            other.put(
                format!("{}/feedback", path(&d)),
                json!({"revision_id":revision(&d),"vote":"helpful"}),
            );
        }
        if n <= 15 {
            c.patch(
                path(&d),
                json!({"title":"维护","base_revision_id":revision(&d)}),
            );
        }
    }
    assert_eq!(
        c.get(format!("profiles/{author}"))["progress"]["connector"]["current"],
        1
    );
    c.doc(&p, json!({"title":"引用汇总","content":links}));
    let profile = format!("profiles/{author}");
    let check_hub = |expected: i64| {
        let me = c.get(&profile);
        assert_eq!(me["stats"]["cited"], 11 + expected);
        assert_eq!(me["progress"]["hub"]["current"], expected);
        assert_eq!(
            list(&me["badges"]).iter().any(|b| b["badge"] == "hub"),
            expected >= 10
        );
    };
    check_hub(0);
    for n in 0..20 {
        // Each source counts once even when it cites ten works by the same author.
        let content = if n < 10 { links.as_str() } else { "" };
        let d = other.doc(&p, json!({"title":format!("阅读{n}"),"content":content}));
        if n == 8 || n == 9 {
            check_hub(n + 1);
        }
        c.put(
            format!("{}/feedback", path(&d)),
            json!({"revision_id":revision(&d),"vote":"improve"}),
        );
    }
    let earned = c.get("auth/me/badges");
    for key in ["reader", "appreciated", "library", "connector"] {
        assert_eq!(find(&earned, "badge", key)["badge"], key);
    }
    for n in 0..5 {
        let d = other.doc(&p, json!({"title":format!("协作{n}")}));
        c.patch(
            path(&d),
            json!({"title":"共同维护","base_revision_id":revision(&d)}),
        );
    }
    for n in 0..10 {
        let m = other.post(
            format!("projects/{p}/memos"),
            json!({"title":format!("备忘{n}"),"content":"内容"}),
        );
        c.post(format!("memos/{}/convert", id(&m)), V::Null);
    }
    database(&s.root(), async |db| {
        sqlx::query("UPDATE users SET created_at='2020-01-01' WHERE username='admin'")
            .execute(&mut *db)
            .await
            .unwrap();
        sqlx::query("UPDATE document_revisions SET created_at=date('now','-100 days','-'||rowid||' days') WHERE revision_number=1").execute(db).await.unwrap();
    });
    let me = s.login("admin").get(&profile);
    assert_eq!(me["stats"]["converted"], 10);
    assert_eq!(me["stats"]["collaborated"], 5);
    assert_eq!(me["stats"]["maintained"], 20);
    assert_eq!(me["stats"]["cited"], 21);
    assert_eq!(list(&me["badges"]).len(), 15, "{me}");
    c.put(
        "auth/me/badges",
        json!({"badges":["first","hub","partner"]}),
    );
    c.put("auth/me/avatar-frame", json!({"avatar_frame":"first"}));
    c.put(
        "auth/me/avatar-frame",
        json!({"avatar_frame":"anniversary"}),
    );
    let public = other.get(&profile);
    assert_eq!(public["avatar_frame"], "anniversary");
    assert_eq!(public["badges"][2]["badge"], "partner");
    assert_eq!(public["badges"][2]["featured"], 3);
    assert_eq!(
        other.get(format!("profiles/{}", id(&other.get("auth/me"))))["stats"]["converted"],
        0
    );
}

/// 用真实会话核对移动端摘要契约，确保字段省略、空值及不可见响应保持一致。
#[test]
fn profile_summary_contract() {
    let (server, admin, workspace, project) = owner();
    let spec = admin.get("openapi.json");
    let responses = &spec["paths"]["/api/v1/profiles/{id}/summary"]["get"]["responses"];
    let validate = |status: &str, body: &V| {
        let schema = &responses[status]["content"]["application/json"]["schema"];
        assert!(schema["$ref"].is_string());
        let root = json!({"components":spec["components"],"allOf":[schema]});
        jsonschema::validator_for(&root)
            .unwrap()
            .validate(body)
            .unwrap();
    };
    validate(
        "200",
        &responses["200"]["content"]["application/json"]["example"],
    );
    let uid = admin.user("author");
    let url = format!("profiles/{uid}/summary");
    let reject = |client: &Api, status: u16, code: &str| {
        let body = client.error("GET", &url, V::Null, status);
        validate(&status.to_string(), &body);
        assert_eq!(body["code"], code);
    };
    reject(&server.client(), 401, "UNAUTHORIZED");
    reject(&admin, 404, "NOT_FOUND");
    let token = admin.post(
        "tokens",
        json!({"name":"reader","project_ids":[project],"scopes":["read"]}),
    );
    reject(&admin.bearer(&token), 403, "REQUEST_ERROR");
    let author = server.login("author");
    let own = author.get(&url);
    validate("200", &own);
    assert_eq!(own["badges"], json!([]));
    assert_eq!(own["avatar"], V::Null);
    chrono::DateTime::parse_from_rfc3339(own["created_at"].as_str().unwrap()).unwrap();
    admin.assign(&workspace, "author", "editor");
    author.doc(&project, json!({"title":"文章作者卡片"}));
    let card = admin.get(&url);
    validate("200", &card);
    assert_eq!(card["badges"][0], json!({"badge":"first","featured":null}));
    author.put("auth/me/badges", json!({"badges":["first"]}));
    let card = admin.get(&url);
    validate("200", &card);
    assert_eq!(card["badges"][0]["featured"], 1);
    let mut config = admin.get("system/info");
    assert_eq!(config["profiles_enabled"], true);
    assert_eq!(config["badges_enabled"], true);
    config["badges_enabled"] = json!(false);
    admin.put("system/settings", config.clone());
    let card = admin.get(&url);
    validate("200", &card);
    assert!(card.get("badges").is_none());
    config["profiles_enabled"] = json!(false);
    admin.put("system/settings", config.clone());
    reject(&admin, 404, "NOT_FOUND");
    config["profiles_enabled"] = json!(true);
    admin.put("system/settings", config);
    let plan = admin.get(format!("users/{uid}/deletion"));
    success(admin.send(
        "DELETE",
        format!("users/{uid}"),
        json!({"username":"author","token":plan["token"]}),
    ));
    reject(&admin, 404, "NOT_FOUND");
}

/// 佩戴独立于精选顺序，开关关闭后保留原选择，拒绝越权和无效切换。
#[test]
fn avatar_frame_requires_owned_badge_and_visible_profile() {
    let (s, c, w, p) = owner();
    let profile = format!("profiles/{}", id(&c.get("auth/me")));
    let url = "auth/me/avatar-frame";
    let wear = json!({"avatar_frame":"first"});
    let clear = json!({"avatar_frame":null});
    c.error("PUT", url, wear.clone(), 422);
    c.doc(&p, json!({"title":"解锁初墨"}));
    assert_eq!(c.put(url, wear.clone()), wear);
    c.put("auth/me/badges", json!({"badges":["first"]}));
    c.error("PUT", url, json!({"avatar_frame":"builder"}), 422);
    c.error("PUT", url, json!({}), 422);
    assert_eq!(c.get("auth/me")["avatar_frame"], "first");
    c.user("visitor");
    let r = s.login("visitor");
    r.error("GET", format!("{profile}/summary"), V::Null, 404);
    c.assign(&w, "visitor", "viewer");
    r.error("PUT", url, wear.clone(), 422);
    assert_eq!(r.get(&profile)["avatar_frame"], "first");
    assert_eq!(r.get(format!("{profile}/summary"))["avatar_frame"], "first");
    c.put("system/settings", json!({"badges_enabled":false}));
    c.error("PUT", url, clear.clone(), 404);
    assert!(c.get("auth/me").get("avatar_frame").is_none());
    assert!(r.get(&profile).get("avatar_frame").is_none());
    assert!(
        r.get(format!("{profile}/summary"))
            .get("avatar_frame")
            .is_none()
    );
    c.put("system/settings", json!({"badges_enabled":true}));
    assert_eq!(c.get("auth/me")["avatar_frame"], "first");
    c.put(url, clear);
    assert_eq!(c.get("auth/me")["avatar_frame"], V::Null);
    assert_eq!(r.get(&profile)["badges"][0]["featured"], 1);
}
