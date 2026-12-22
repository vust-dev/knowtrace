use super::*;

const BADGES: [(&str, &str, i64); 15] = [
    ("first", "created", 1),
    ("writer", "created", 10),
    ("builder", "created", 50),
    ("library", "created", 100),
    ("maintainer", "maintained", 20),
    ("evergreen", "maintained_days", 90),
    ("partner", "collaborated", 5),
    ("connector", "referenced", 10),
    ("hub", "cited_by_others", 10),
    ("appreciated", "helpful", 20),
    ("reader", "reviewed", 20),
    ("organizer", "converted", 10),
    ("regular", "active_days", 30),
    ("dedicated", "active_days", 100),
    ("anniversary", "years", 1),
];

pub fn valid_badge(key: &str) -> bool {
    BADGES.iter().any(|b| b.0 == key)
}

/// 仅在调用方确认勋章和账号可见后读取佩戴选择。
pub async fn avatar_frame(c: &mut Ctx, user: &str) -> Result<V> {
    Ok(optional!(
        c,
        "SELECT badge FROM user_badges WHERE user_id=? AND worn=1",
        user
    )
    .map(|row| row["badge"].clone())
    .unwrap_or(V::Null))
}

async fn stats(c: &mut Ctx, user: &str, viewer: &str) -> Result<V> {
    let mut data = one!(c, include_str!("contributions.sql"), user, viewer);
    for key in ["recent", "heatmap"] {
        data[key] = serde_json::from_str(data.s(key))?;
    }
    Ok(data)
}

async fn grant(c: &mut Ctx, user: &str) -> Result<()> {
    let Some(account) = optional!(
        c,
        "SELECT date(created_at,'+8 hours','+1 year','floor')<=date('now','+8 hours') anniversary FROM users WHERE id=? AND deleted_at IS NULL",
        user
    ) else {
        return Ok(());
    };
    let mut data = stats(c, user, user).await?;
    data["years"] = account["anniversary"].clone();
    for (key, metric, goal) in BADGES {
        if data[metric].as_i64().unwrap_or(0) >= goal {
            exec!(
                c,
                "INSERT OR IGNORE INTO user_badges(id,user_id,badge,created_at) VALUES(?,?,?,?)",
                uid(),
                user,
                key,
                now()
            );
        }
    }
    Ok(())
}

pub async fn grant_actor(c: &mut Ctx) -> Result<()> {
    let user = c.me.s("id").to_owned();
    grant(c, &user).await
}

async fn index(c: &mut Ctx, d: &V) -> Result<()> {
    let id = d.s("id");
    exec!(c, "DELETE FROM document_citations WHERE source_id=?", id);
    let targets = knowledge::references(d.s("content"))
        .chain(
            d.list("links")
                .iter()
                .filter_map(|l| l["document_id"].as_str().map(str::to_owned)),
        )
        .collect::<HashSet<_>>();
    for target in targets {
        if target != id {
            exec!(
                c,
                "INSERT INTO document_citations(source_id,target_id) VALUES(?,?)",
                id,
                target
            );
        }
    }
    Ok(())
}

pub async fn saved(c: &mut Ctx, d: &V) -> Result<()> {
    index(c, d).await?;
    let affected = rows!(
        c,
        "SELECT DISTINCT creator FROM published_documents WHERE id IN
        (SELECT target_id FROM document_citations WHERE source_id=?1)
        UNION SELECT created_by FROM document_revisions WHERE document_id=?1",
        d.s("id")
    );
    for a in affected {
        grant(c, a.s("creator")).await?;
    }
    Ok(())
}

// Reconstruct the reference index and infer pre-migration memo conversions
// only where the saved revision can be identified.
pub async fn rebuild(c: &mut Ctx) -> Result<()> {
    exec!(
        c,
        "UPDATE memos SET converted_by=(SELECT r.created_by FROM document_revisions r
        WHERE r.document_id=memos.document_id AND r.change_summary='来自备忘：'||memos.title
        AND abs(julianday(r.created_at)-julianday(memos.resolved_at))*86400<5
        ORDER BY r.revision_number LIMIT 1) WHERE document_id IS NOT NULL AND converted_by IS NULL"
    );
    let mut cursor = 0;
    loop {
        let docs = rows!(
            c,
            "SELECT d.rowid cursor,d.id,d.links,r.content FROM documents d
             JOIN document_revisions r ON r.id=d.current_revision_id
             WHERE d.rowid>? ORDER BY d.rowid LIMIT 16",
            cursor
        );
        if docs.is_empty() {
            break;
        }
        for doc in docs {
            cursor = doc["cursor"].as_i64().context("document rowid")?;
            index(c, &doc).await?;
        }
    }
    for user in rows!(c, "SELECT id FROM users WHERE deleted_at IS NULL") {
        grant(c, user.s("id")).await?;
    }
    Ok(())
}

// Long-running sessions should not need a new edit or sign-in on their anniversary.
pub async fn check_anniversaries(app: App) {
    let mut monitor = logging::Monitor::default();
    loop {
        match monitor.change(grant_anniversaries(&app).await) {
            Some(Err(reason)) => tracing::warn!("Anniversary badge update failed: {reason}"),
            Some(Ok(())) => tracing::info!("Anniversary badge update recovered"),
            None => {}
        }
        let local_seconds = (Utc::now().timestamp() + 8 * 3600).rem_euclid(86400);
        tokio::time::sleep(Duration::from_secs((86400 - local_seconds) as u64)).await;
    }
}

async fn grant_anniversaries(app: &App) -> Result<()> {
    let mut c = api::context(app, true).await?;
    let users = rows!(
        c,
        "SELECT id FROM users u WHERE deleted_at IS NULL
        AND date(created_at,'+8 hours','+1 year','floor')<=date('now','+8 hours')
        AND NOT EXISTS(SELECT 1 FROM user_badges WHERE user_id=u.id AND badge='anniversary')"
    );
    for user in users {
        exec!(
            c,
            "INSERT INTO user_badges(id,user_id,badge,created_at) VALUES(?,?,'anniversary',?)",
            uid(),
            user.s("id"),
            now()
        );
    }
    c.tx.commit().await?;
    Ok(())
}

async fn badges(c: &mut Ctx, user: &str, own: bool) -> Result<V> {
    let fields = if own {
        "badge,featured,created_at,seen"
    } else {
        "badge,featured"
    };
    Ok(V::Array(rows!(
        c,
        &format!(
            "SELECT {fields} FROM user_badges WHERE user_id=? ORDER BY featured IS NULL,featured,created_at"
        ),
        user
    )))
}

/// 主页与摘要共享用户可见性检查，摘要只计算卡片展示的指标。
async fn profile(c: &mut Ctx, id: &str, config: &V, summary: bool) -> Result<V> {
    let viewer = c.me.s("id").to_owned();
    let own = id == viewer;
    check(
        config["profiles_enabled"] == true
            && (own
                || count!(
                    c,
                    "SELECT count(*) FROM effective_members a
        JOIN effective_members b USING(workspace_id) WHERE a.user_id=? AND b.user_id=?",
                    id,
                    &viewer
                ) > 0),
        404,
        "个人主页不可用",
    )?;
    let mut user = one!(
        c,
        "SELECT id,username,avatar,created_at FROM users_with_avatar WHERE id=? AND deleted_at IS NULL",
        id
    );
    if config["badges_enabled"] == true {
        user["avatar_frame"] = avatar_frame(c, id).await?;
        user["badges"] = badges(c, id, own && !summary).await?;
    }
    if summary {
        user["stats"] = one!(c, include_str!("profile_summary.sql"), id, &viewer);
        return Ok(user);
    }
    let mut data = stats(c, id, &viewer).await?;
    data["today"] = json!((Utc::now() + TimeDelta::hours(8)).date_naive().to_string());
    if config["badges_enabled"] == true && own {
        let mut progress = json!({});
        for (key, metric, goal) in BADGES {
            let current = if metric == "years" {
                i64::from(user.list("badges").iter().any(|b| b["badge"] == key))
            } else {
                data[metric].as_i64().unwrap_or_default()
            };
            progress[key] = json!({"current":current,"goal":goal});
        }
        user["progress"] = progress;
    }
    // Keep feedback activity and badge progress private.
    for key in ["reviewed", "helpful", "referenced", "cited_by_others"] {
        data.as_object_mut().unwrap().remove(key);
    }
    user["stats"] = data;
    Ok(user)
}

async fn feedback(c: &mut Ctx, i: &Input) -> Result<V> {
    let id = &i.id;
    let doc = c.doc(id, "viewer").await?;
    check(doc["status"] != "draft", 404, "文章不可用")?;
    let user = c.me.s("id").to_owned();
    let current = doc.s("current_revision_id");
    let can_vote = count!(
        c,
        "SELECT count(*) FROM document_revisions WHERE document_id=? AND (revision_number=1 OR id=?) AND created_by=?",
        id,
        current,
        &user
    ) == 0;
    if i.op == Op::Vote {
        check(
            i.body["revision_id"] == current,
            409,
            "文章已有新版本，请刷新后再反馈",
        )?;
        let vote = i.body["vote"].as_str();
        check(can_vote || vote.is_none(), 403, "不能评价自己的文章")?;
        exec!(
            c,
            "DELETE FROM document_feedback WHERE document_id=? AND user_id=?",
            id,
            &user
        );
        if let Some(vote) = vote {
            c.insert(
                "document_feedback",
                json!({"document_id":id,"revision_id":current,"user_id":user,"vote":vote}),
            )
            .await?;
            grant(c, &user).await?;
            if vote == "helpful" {
                let source = one!(c, "SELECT creator FROM published_documents WHERE id=?", id);
                grant(c, source.s("creator")).await?;
            }
        }
    }
    let mut result = one!(
        c,
        "SELECT count(*) FILTER(WHERE vote='helpful') helpful,
        count(*) FILTER(WHERE vote='improve') improve,max(CASE WHEN user_id=? THEN vote END) mine
        FROM document_feedback WHERE document_id=?",
        &user,
        id
    );
    result["can_vote"] = json!(can_vote);
    Ok(result)
}

pub async fn handle(c: &mut Ctx, i: &Input) -> Result<V> {
    let config = system::limits(c).await?;
    let user = c.me.s("id").to_owned();
    match i.op {
        Op::ContributionProfile | Op::ProfileSummary => {
            return profile(c, &i.id, &config, i.op == Op::ProfileSummary).await;
        }
        Op::ReadFeedback | Op::Vote => {
            check(config["feedback_enabled"] == true, 404, "文章反馈未开启")?;
            return feedback(c, i).await;
        }
        _ => check(config["badges_enabled"] == true, 404, "成就勋章未开启")?,
    }
    if i.op == Op::SetAvatarFrame {
        // 同一请求事务中切换，未获得目标勋章时回滚原选择。
        exec!(
            c,
            "UPDATE user_badges SET worn=NULL WHERE user_id=? AND worn=1",
            &user
        );
        if let Some(key) = i.body["avatar_frame"].as_str() {
            let result = exec!(
                c,
                "UPDATE user_badges SET worn=1 WHERE user_id=? AND badge=?",
                &user,
                key
            );
            check(
                result.rows_affected() == 1,
                422,
                "只能佩戴已获得勋章的头像框",
            )?;
        }
        return Ok(i.body.clone());
    }
    if i.op == Op::FeatureBadges {
        exec!(
            c,
            "UPDATE user_badges SET featured=NULL WHERE user_id=?",
            &user
        );
    }
    for (pos, b) in i.body.list("badges").iter().enumerate() {
        let key = b.as_str().context("badge")?;
        let result = if i.op == Op::FeatureBadges {
            exec!(
                c,
                "UPDATE user_badges SET featured=? WHERE user_id=? AND badge=?",
                pos as i64 + 1,
                &user,
                key
            )
        } else {
            exec!(
                c,
                "UPDATE user_badges SET seen=1 WHERE user_id=? AND badge=?",
                &user,
                key
            )
        };
        check(result.rows_affected() == 1, 422, "只能选择已获得的勋章")?;
    }
    badges(c, &user, true).await
}
