use super::*;
use std::collections::BTreeSet;
fn toggle(c: &Api, w: &str, enabled: bool) {
    c.put(
        format!("workspaces/{w}/sharing"),
        json!({"enabled":enabled}),
    );
}

fn endpoint(d: &V) -> String {
    format!("{}/shares", path(d))
}

fn link(s: &V) -> String {
    format!("shares/{}/link", id(s))
}

#[test]
fn references_and_membership() {
    let (s, c, w, p) = owner();
    let other = c.project(&c.workspace());
    let d = c.doc(&p, json!({"title":"详情"}));
    let url = path(&d);
    let reference = format!("[详情](/#/doc/{}?revision={})", id(&d), revision(&d));
    let src = c.doc(
        &other,
        json!({"title":"发布说明","content":format!("{reference} {reference}")}),
    );
    c.doc(
        &p,
        json!({"title":"示例","content":format!("`{reference}`\n\n```md\n{reference}\n```")}),
    );
    assert_eq!(
        c.get(&url)["backlinks"],
        json!([{"id":src["id"],"title":"发布说明"}])
    );
    c.error(
        "PATCH",
        &url,
        json!({"title":"自身","content":reference,"base_revision_id":revision(&d)}),
        400,
    );
    c.user("member");
    let grant = |role| c.assign(&w, "member", role);
    grant("viewer");
    let b = json!({"revision_id":revision(&d),"hours":1});
    c.error("POST", endpoint(&d), b.clone(), 403);
    toggle(&c, &w, true);
    let m = s.login("member");
    assert_eq!(m.get(&url)["backlinks"], json!([]));
    m.error("POST", endpoint(&d), b.clone(), 403);
    grant("editor");
    m.error(
        "PUT",
        format!("workspaces/{w}/sharing"),
        json!({"enabled":false}),
        403,
    );
    let owner_share = c.post(endpoint(&d), b.clone());
    m.error("POST", link(&owner_share), V::Null, 403);
    let own = m.post(endpoint(&d), b);
    for u in [&m, &c] {
        assert_eq!(u.post(link(&own), V::Null)["token"], own["token"]);
    }
    let token = json!({"token":own["token"]});
    s.client().post("public/read", token.clone());
    grant("viewer");
    m.error("POST", link(&own), V::Null, 403);
    grant("editor");
    m.error("POST", link(&own), V::Null, 409);
    s.client().error("POST", "public/read", token, 404);
}

#[test]
fn public_snapshot() {
    let (s, c, w, p) = owner();
    let q = c.project(&c.workspace());
    let image = decode(c.upload(
        format!("projects/{p}/attachments"),
        "a.png",
        b"\x89PNG\r\n\x1a\n123",
    ));
    let a = c.file(&p, "a.txt");
    let hidden = c.file(&p, "hidden.txt");
    let foreign = c.file(&q, "foreign.txt");
    let body = format!(
        "![图]({}) [文件]({}) [其他]({}) `[例子]({})`",
        image["url"].as_str().unwrap(),
        a["url"].as_str().unwrap(),
        foreign["url"].as_str().unwrap(),
        hidden["url"].as_str().unwrap()
    );
    let d = c.doc(&p, json!({"title":"发布说明","content":body}));
    toggle(&c, &w, true);
    let create = |mut b: V| {
        b["revision_id"] = json!(revision(&d));
        if b["hours"].is_null() {
            b["hours"] = json!(2);
        }
        c.send("POST", endpoint(&d), b)
    };
    status(create(json!({"hours":721})), 400);
    let locked = decode(create(json!({"password":"abcde"})));
    let open = decode(create(json!({"downloads":true})));
    let expired = decode(create(json!({})));
    database(&s.root(), async |db| {
        sqlx::query("UPDATE document_shares SET expires_at='2000-01-01' WHERE id=?")
            .bind(id(&expired))
            .execute(db)
            .await
            .unwrap();
    });
    c.patch(
        path(&d),
        json!({"title":"已更新","content":"新内容","base_revision_id":revision(&d)}),
    );
    status(create(json!({})), 409);
    let guest = s.client();
    let read = |share: &V, password: &str| {
        guest.send(
            "POST",
            "public/read",
            json!({"token":share["token"],"password":password}),
        )
    };
    let file = |share: &V, proof: &str, item: &V| {
        guest
            .request("GET", format!("public/files/{}", id(item)))
            .header("X-Share-Token", share["token"].as_str().unwrap())
            .header("X-Share-Proof", proof)
            .send()
            .unwrap()
    };
    guest.error("POST", link(&locked), V::Null, 401);
    c.error("POST", link(&expired), V::Null, 409);
    status(read(&expired, ""), 404);
    let token = locked["token"].as_str().unwrap();
    assert_eq!(token.len(), 16);
    assert!(token.bytes().all(|b| b.is_ascii_alphanumeric()));
    assert_ne!(locked["token"], open["token"]);
    for forged in [
        format!("{token}x"),
        format!("{}.{}", id(&open), "0".repeat(64)),
        format!("{}-", &token[..15]),
        "old-link".to_owned(),
    ] {
        status(read(&json!({"token":forged}), ""), 404);
    }
    assert_eq!(decode(read(&locked, "")), json!({"locked":true}));
    status(read(&locked, "wrong"), 403);
    let result = decode(read(&locked, "abcde"));
    assert_eq!(result["content"], body);
    assert!(result.get("author").is_none());
    let proof = result["proof"].as_str().unwrap();
    status(file(&locked, "bad", &image), 403);
    success(file(&locked, proof, &image));
    let original_proof = proof.to_owned();
    status(file(&locked, proof, &a), 404);
    let result = decode(read(&open, ""));
    let proof = result["proof"].as_str().unwrap();
    assert_eq!(file(&open, proof, &a).bytes().unwrap(), "content");
    for item in [&hidden, &foreign] {
        status(file(&open, proof, item), 404);
    }
    let rows = c.get(format!("workspaces/{w}/shares"));
    for secret in ["password_hash", "token_seed", "token_hash", token] {
        assert!(!rows.to_string().contains(secret));
    }
    assert_eq!(find(&rows, "id", &id(&locked))["views"], 1);
    let copy = || c.post(link(&locked), V::Null);
    assert_eq!(
        copy(),
        json!({"token":token,"expires_at":locked["expires_at"]})
    );
    assert_eq!(copy()["token"], token);
    let rotated = c.post(format!("shares/{}/rotate", id(&locked)), V::Null);
    assert_eq!(copy()["token"], rotated["token"]);
    status(read(&locked, ""), 404);
    status(file(&locked, &original_proof, &image), 404);
    status(file(&rotated, &original_proof, &image), 403);
    assert_eq!(rotated["expires_at"], locked["expires_at"]);
    assert_eq!(decode(read(&rotated, "")), json!({"locked":true}));
    let reopened = decode(read(&rotated, "abcde"));
    assert_eq!(reopened["content"], body);
    success(file(&rotated, reopened["proof"].as_str().unwrap(), &image));
    c.delete(format!("shares/{}", id(&locked)));
    c.error("POST", link(&locked), V::Null, 409);
    status(read(&rotated, ""), 404);
    c.delete(path(&d));
    c.post(format!("{}/recover", path(&d)), V::Null);
    status(read(&open, ""), 404);
    status(file(&open, proof, &a), 404);

    let audit = c.get("system/audit?action=share_failed&q=127.0.0.1");
    assert_eq!(list(&audit).len(), 1);
    let row = &audit[0];
    assert_eq!(row["client_ip"], "127.0.0.1");
    assert!(row["actor_id"].is_null());
    assert_eq!(row["target_id"], locked["id"]);
    assert_eq!(row["target"], "发布说明 R1");
    assert_eq!(
        row["context"],
        json!({
            "workspace":"测试空间","project":"测试项目","title":"发布说明","revision_number":1
        })
    );
    for secret in [
        "abcde",
        "wrong",
        token,
        "password_hash",
        "token_seed",
        "token_hash",
    ] {
        assert!(!row.to_string().contains(secret));
    }
    assert_eq!(c.get("system/audit?action=share_failed&q=发布说明"), audit);
    assert_eq!(c.get("system/audit?action=share_failed&q=匿名访客"), audit);
    assert_eq!(
        c.get("system/audit?action=share_failed&q=192.0.2.8"),
        json!([])
    );
    guest.error("GET", "system/audit", V::Null, 401);
}

#[test]
fn share_configuration_and_revocation() {
    let (_s, c, w, p) = owner();
    let mut config = c.get("system/info");
    assert_eq!(config["default_public_url"], "https://docs.example.com");
    config["public_url"] = json!("https://docs.example.com/path");
    c.error("PUT", "system/settings", config.clone(), 422);
    config["public_url"] = json!("http://192.168.1.100:8000/");
    config["max_share_days"] = json!(1);
    c.put("system/settings", config);
    assert_eq!(
        c.get("system/info")["public_url"],
        "http://192.168.1.100:8000"
    );
    toggle(&c, &w, true);
    let d = c.doc(&p, json!({"title":"公开"}));
    let params = |hours| json!({"revision_id":revision(&d),"hours":hours});
    c.error("POST", endpoint(&d), params(25), 400);
    let share = c.post(endpoint(&d), params(24));
    toggle(&c, &w, false);
    toggle(&c, &w, true);
    c.error("POST", "public/read", json!({"token":share["token"]}), 404);
}

#[test]
fn share_retention() {
    let (s, c, w, p) = owner();
    let d = c.doc(&p, json!({"title":"分享保留策略"}));
    toggle(&c, &w, true);
    let create = || id(&c.post(endpoint(&d), json!({"revision_id":revision(&d),"hours":24})));
    let [active, revoked, expired, recent, old] = [0; 5].map(|_| create());
    for k in [&revoked, &old] {
        c.delete(format!("shares/{k}"));
    }
    let cutoff = chrono::Utc::now() - chrono::TimeDelta::days(30);
    database(&s.root(), async |db| {
        sqlx::query("UPDATE document_shares SET revoked_at=? WHERE id=?")
            .bind(cutoff.to_rfc3339())
            .bind(&old)
            .execute(&mut *db)
            .await
            .unwrap();
        for (k, hours) in [(&expired, -24), (&recent, 1)] {
            sqlx::query("UPDATE document_shares SET expires_at=? WHERE id=?")
                .bind((cutoff + chrono::TimeDelta::hours(hours)).to_rfc3339())
                .bind(k)
                .execute(&mut *db)
                .await
                .unwrap();
        }
    });
    let ids = |query: &str| {
        list(&c.get(format!("workspaces/{w}/shares{query}")))
            .iter()
            .map(id)
            .collect::<BTreeSet<_>>()
    };
    assert_eq!(ids(""), BTreeSet::from([active.clone()]));
    assert_eq!(
        ids("?inactive=true"),
        BTreeSet::from([
            revoked.clone(),
            recent.clone(),
            expired.clone(),
            old.clone()
        ])
    );
    let new = create();
    assert_eq!(ids(""), BTreeSet::from([active, new]));
    assert_eq!(ids("?inactive=true").len(), 4);
    let preview = c.get("system/cleanup");
    assert_eq!(preview["pending"]["shares"], 2);
    c.post(
        "system/cleanup/run",
        json!({"confirmation":preview["confirmation"]}),
    );
    assert_eq!(
        ids(&format!("?inactive=true&document_id={}", id(&d))),
        BTreeSet::from([revoked, recent])
    );
    database(&s.root(), async |db| {
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM document_shares WHERE id IN (?,?)")
                .bind(expired)
                .bind(&old)
                .fetch_one(&mut *db)
                .await
                .unwrap(),
            0
        );
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT action FROM audit_logs WHERE target_id=? ORDER BY action"
            )
            .bind(old)
            .fetch_all(db)
            .await
            .unwrap(),
            ["share_created", "share_revoked"]
        );
    });
}

/// 重启服务后，短码仍能复制和阅读，数据库只存种子与摘要。
#[test]
fn short_link_survives_restart() {
    let (mut s, c, w, p) = owner();
    toggle(&c, &w, true);
    let d = c.doc(&p, json!({"title":"重启验证","content":"分享正文"}));
    let share = c.post(endpoint(&d), json!({"revision_id":revision(&d),"hours":2}));
    let token = share["token"].as_str().unwrap();
    database(&s.root(), async |db| {
        let (hash, seed): (String, String) =
            sqlx::query_as("SELECT token_hash,token_seed FROM document_shares WHERE id=?")
                .bind(id(&share))
                .fetch_one(db)
                .await
                .unwrap();
        assert_eq!(hash, digest(token));
        assert!(!seed.contains(token));
    });
    assert_eq!(
        fs::read(s.backup().join("share.key")).unwrap(),
        fs::read(s.root().join("share.key")).unwrap()
    );
    s.process.kill().unwrap();
    s.process.wait().unwrap();
    let dir = std::mem::replace(&mut s.dir, tempfile::tempdir().unwrap());
    let (restarted, mut stdout) = Server::start_in(dir, "");
    std::thread::spawn(move || std::io::copy(&mut stdout, &mut std::io::sink()));
    assert_eq!(
        restarted.login("admin").post(link(&share), V::Null)["token"],
        token
    );
    assert_eq!(
        restarted
            .client()
            .post("public/read", json!({"token":token}))["content"],
        "分享正文"
    );
}

/// 预览缓存只节省传输，不能跳过项目鉴权或分享撤销检查。
#[test]
fn image_preview_revalidation() {
    let (s, c, w, p) = owner();
    let pixels = image::RgbImage::from_fn(1280, 640, |x, y| {
        image::Rgb([(x * y) as u8, x as u8, y as u8])
    });
    let mut png = std::io::Cursor::new(Vec::new());
    pixels.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let original = png.into_inner();
    let a = decode(c.upload(
        format!("projects/{p}/attachments"),
        "test.png",
        original.clone(),
    ));
    let d = c.doc(
        &p,
        json!({"title":"配图","content":format!("![图]({})",a["url"].as_str().unwrap())}),
    );
    assert_eq!(c.get(path(&d))["image_sizes"][id(&a)], json!([1280, 640]));
    let url = format!("attachments/{}/content", id(&a));
    let preview = format!("{url}?preview=640");
    let r = c.request("GET", &preview).send().unwrap();
    assert_eq!(r.headers()["content-type"], "image/webp");
    assert_eq!(
        r.headers()["cache-control"],
        "private, no-cache, must-revalidate"
    );
    let tag = r.headers()["etag"].clone();
    let bytes = r.bytes().unwrap();
    assert!(bytes.len() < original.len());
    assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 640);
    let r = c.request("GET", &url).send().unwrap();
    assert_eq!(r.headers()["cache-control"], "no-store");
    assert_eq!(r.bytes().unwrap(), original);
    c.error("GET", format!("{url}?preview=999"), V::Null, 422);
    let guest = s.client();
    for (client, code) in [(&c, 304), (&guest, 401)] {
        status(
            client
                .request("GET", &preview)
                .header("If-None-Match", &tag)
                .send()
                .unwrap(),
            code,
        );
    }
    toggle(&c, &w, true);
    let share = c.post(endpoint(&d), json!({"revision_id":revision(&d),"hours":1}));
    let snapshot = guest.post("public/read", json!({"token":share["token"]}));
    assert_eq!(snapshot["image_sizes"][id(&a)], json!([1280, 640]));
    let request = || {
        guest
            .request("GET", format!("public/files/{}?preview=640", id(&a)))
            .header("X-Share-Token", share["token"].as_str().unwrap())
            .header("X-Share-Proof", snapshot["proof"].as_str().unwrap())
            .header("If-None-Match", &tag)
            .send()
            .unwrap()
    };
    status(request(), 304);
    c.delete(format!("shares/{}", id(&share)));
    status(request(), 404);
}

/// 推广开关默认开启，只允许管理员修改，且不受其他设置的局部保存影响。
#[test]
fn share_branding_settings() {
    let (s, admin, _, _) = owner();
    let guest = s.client();
    let path = "system/settings";
    let off = json!({"share_branding_enabled":false});
    assert_eq!(guest.get("auth/status")["share_branding_enabled"], true);
    admin.user("reader");
    s.login("reader").error("PUT", path, off.clone(), 403);
    admin.put(path, off);
    admin.put(path, json!({"max_share_days":7}));
    assert_eq!(admin.get("system/info")["share_branding_enabled"], false);
    assert_eq!(guest.get("auth/status")["share_branding_enabled"], false);
    admin.put(path, json!({"share_branding_enabled":true}));
    assert_eq!(guest.get("auth/status")["share_branding_enabled"], true);
}
