use super::*;

pub fn origin(value: &str) -> Result<String> {
    if value.trim().is_empty() {
        return Ok(String::new());
    }
    let u = url::Url::parse(value.trim()).map_err(|_| error(422, "访问地址格式无效"))?;
    valid(
        matches!(u.scheme(), "http" | "https")
            && u.username().is_empty()
            && u.password().is_none()
            && u.path() == "/"
            && u.query().is_none()
            && u.fragment().is_none(),
    )?;
    Ok(u.origin().ascii_serialization())
}

pub async fn limits(c: &mut Ctx) -> Result<V> {
    let mut settings = optional!(
        c,
        "SELECT attachment_extensions,max_upload_size_mb,session_expire_hours,public_url,max_share_days,reference_new_tab,share_branding_enabled,festivals_enabled,profiles_enabled,badges_enabled,feedback_enabled,min_password_length,reject_weak_passwords
        FROM system_config
        WHERE id='limits'"
    )
    .unwrap_or_else(|| {
        json!({
            "max_upload_size_mb": c.cfg.max_upload_size_mb,
            "session_expire_hours": c.cfg.session_expire_hours,
            "public_url": "",
            "max_share_days": 30,
            "min_password_length":5,"reject_weak_passwords":true,
            "reference_new_tab": true,"share_branding_enabled":true,"festivals_enabled":true, "profiles_enabled":true,"badges_enabled":true,"feedback_enabled":true
        })
    });
    if settings["attachment_extensions"].is_null() {
        settings["attachment_extensions"] = json!(files::DEFAULT_EXTENSIONS);
    }
    Ok(settings)
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    if i.op == Op::SystemInfo {
        let mut v = limits(c).await?;
        v["default_attachment_extensions"] = json!(files::DEFAULT_EXTENSIONS);
        v["version"] = json!(env!("CARGO_PKG_VERSION"));
        v["default_public_url"] = json!(c.cfg.public_url);
        v["secure_cookie"] = json!(c.cfg.secure_cookie);
        return Ok(v);
    }
    c.admin()?;
    if i.op == Op::AuditLogs {
        let p = &i.params;
        let q = p.s("q");
        let action = p.s("action");
        let condition = "WHERE (?1='' OR a.action=?1) AND (
            ?2='' OR instr(lower(a.actor),lower(?2)) OR a.actor_id=?2 OR a.id=?2
            OR instr(lower(a.client_ip),lower(?2)) OR a.request_id=?2
            OR instr(lower(a.target_id),lower(?2))
            OR (a.action NOT IN ('login_failed','share_failed') AND instr(lower(a.target),lower(?2)))
            OR (a.actor_id IS NULL AND a.actor='-' AND instr('匿名访客',?2))
            OR (a.action='cleanup_auto' AND instr('系统',?2))
            OR (a.context IS NOT NULL AND EXISTS (
                SELECT 1 FROM json_each(a.context) WHERE instr(lower(value),lower(?2))
            ))
        )";
        let total = count!(
            c,
            &format!("SELECT count(*) FROM audit_logs a {condition}"),
            action,
            q
        );
        c.headers
            .insert("x-total-count", total.to_string().parse()?);
        let mut list = rows!(
            c,
            &format!(
                "SELECT a.id,a.actor,a.actor_id,a.action,a.target,a.target_id,a.client_ip,a.request_id,a.context,a.created_at,u.deleted_at IS NOT NULL actor_deleted
                    FROM audit_logs a
                    LEFT JOIN users u ON u.id=a.actor_id {condition}
                    ORDER BY a.created_at DESC,a.id DESC
                    LIMIT ?3 OFFSET ?4"
            ),
            action,
            q,
            p["limit"].as_i64().unwrap_or(200),
            p["offset"].as_i64().unwrap_or(0)
        );
        for row in &mut list {
            match row.s("action") {
                "login_failed" => row["target"] = json!("用户名或密码验证失败"),
                "share_failed" => {
                    let snapshot = &row["context"];
                    row["target"] = match (
                        snapshot["title"].as_str(),
                        snapshot["revision_number"].as_i64(),
                    ) {
                        (Some(title), Some(version)) => json!(format!("{title} R{version}")),
                        _ => json!("分享密码验证失败"),
                    };
                }
                "backup" | "restore" if row["target"] == "instance" => {
                    row["target"] = json!("系统实例")
                }
                _ => {}
            }
        }
        return Ok(V::Array(list));
    }
    let old = limits(c).await?;
    let mut settings = old.clone();
    let mut supplied = false;
    for (key, value) in settings.as_object_mut().unwrap() {
        if let Some(update) = i.body.get(key) {
            *value = update.clone();
            supplied = true;
        }
    }
    valid(supplied)?;
    let b = &settings;
    let mb = b["max_upload_size_mb"].as_i64().unwrap_or_default();
    let hours = b["session_expire_hours"].as_i64().unwrap_or_default();
    let days = b["max_share_days"].as_i64().unwrap_or(30);
    let extensions = files::normalize_extensions(&b["attachment_extensions"])?;
    let changes = if json!(extensions) == old["attachment_extensions"] {
        String::new()
    } else {
        format!("，附件格式 {}", extensions.join("、"))
    };
    let target = b["reference_new_tab"].as_bool().unwrap_or(true);
    let enabled = |key: &str| b[key].as_bool().unwrap_or(old[key] == true);
    let branding = enabled("share_branding_enabled");
    let festivals = enabled("festivals_enabled");
    let profiles = enabled("profiles_enabled");
    let badges = enabled("badges_enabled");
    let min = b["min_password_length"]
        .as_i64()
        .unwrap_or(old["min_password_length"].as_i64().unwrap_or(5));
    let reject = enabled("reject_weak_passwords");
    let feedback = enabled("feedback_enabled");
    let url = origin(b.s("public_url"))?;
    valid(
        (1..=1024.max(c.cfg.max_upload_size_mb)).contains(&mb)
            && (1..=8760.max(c.cfg.session_expire_hours)).contains(&hours),
    )?;
    exec!(
        c,
        "INSERT OR REPLACE INTO system_config(id,created_at,max_upload_size_mb,session_expire_hours,max_share_days,public_url,reference_new_tab,share_branding_enabled,festivals_enabled,profiles_enabled,badges_enabled,feedback_enabled,min_password_length,reject_weak_passwords,attachment_extensions) VALUES('limits',?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        now(),
        mb,
        hours,
        days,
        &url,
        target,
        branding,
        festivals,
        profiles,
        badges,
        feedback,
        min,
        reject,
        serde_json::to_string(&extensions)?
    );
    let switch = |on: bool| if on { "开" } else { "关" };
    c.audit(
        "system_settings",
        &format!(
            "文章引用{}打开，附件 {} → {mb} MB，登录 {} → {hours} 小时，分享上限 {days} 天，外部地址 {}，分享页面品牌推广 {}，节日氛围 {}，个人主页 {}，勋章 {}，反馈 {}，密码最少 {min} 个字符，弱密码检查 {}{changes}",
            if target { "新标签页" } else { "当前页" }, old["max_upload_size_mb"],old["session_expire_hours"],if url.is_empty(){"自动"}else{&url},switch(branding),switch(festivals),switch(profiles),switch(badges),switch(feedback),switch(reject)
        ),
        "",
    )
    .await?;
    limits(c).await
}
