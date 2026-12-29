use super::*;
use sqlx::{Column, Row, TypeInfo, ValueRef, sqlite::SqliteRow};

pub fn row_json(row: SqliteRow) -> Result<V> {
    let mut value = json!({});
    for (i, col) in row.columns().iter().enumerate() {
        let name = col.name();
        let raw = row.try_get_raw(i)?;
        value[name] = if raw.is_null() {
            V::Null
        } else if matches!(
            name,
            "attachment_extensions"
                | "changes"
                | "tags"
                | "mentions"
                | "member_preview"
                | "image_ids"
                | "article_refs"
                | "links"
                | "body"
                | "context"
                | "scopes"
                | "project_ids"
                | "workspace_ids"
                | "access_workspace_ids"
                | "sources"
                | "grants"
                | "direct_grants"
                | "user_ids"
        ) {
            serde_json::from_str(row.try_get::<&str, _>(i)?)?
        } else if matches!(
            name,
            "is_active"
                | "is_default"
                | "from_memo"
                | "is_admin"
                | "downloads"
                | "enabled"
                | "sharing_enabled"
                | "reference_new_tab"
                | "share_branding_enabled"
                | "festivals_enabled"
                | "profiles_enabled"
                | "badges_enabled"
                | "feedback_enabled"
                | "reject_weak_passwords"
                | "protected"
                | "actor_deleted"
        ) {
            json!(row.try_get::<bool, _>(i)?)
        } else {
            match raw.type_info().name() {
                "INTEGER" | "INT" | "BOOLEAN" => json!(row.try_get_unchecked::<i64, _>(i)?),
                "REAL" => json!(row.try_get::<f64, _>(i)?),
                _ => json!(row.try_get::<String, _>(i)?),
            }
        };
    }
    Ok(value)
}
// Bind every value independently. Only application-owned SQL and identifiers
// are interpolated into the query text.
macro_rules! exec {
    ($c:expr, $sql:expr $(, $arg:expr)* $(,)?) => {
        sqlx::query($sql)$(.bind($arg))*
            .execute(&mut *$c.tx).await?
    };
}

macro_rules! count {
    ($c:expr, $sql:expr $(, $arg:expr)* $(,)?) => {
        sqlx::query_scalar::<_, i64>($sql)$(.bind($arg))*
            .fetch_one(&mut *$c.tx).await?
    };
}

macro_rules! rows {
    ($c:expr, $sql:expr $(, $arg:expr)* $(,)?) => {
        sqlx::query($sql)$(.bind($arg))*
            .fetch_all(&mut *$c.tx).await?
            .into_iter().map(crate::db::row_json)
            .collect::<anyhow::Result<Vec<V>>>()?
    };
}

macro_rules! optional {
    ($c:expr, $sql:expr $(, $arg:expr)* $(,)?) => {
        sqlx::query($sql)$(.bind($arg))*
            .fetch_optional(&mut *$c.tx).await?
            .map(crate::db::row_json).transpose()?
    };
}

macro_rules! one {
    ($c:expr, $sql:expr $(, $arg:expr)* $(,)?) => {
        optional!($c, $sql $(, $arg)*).ok_or_else(|| error(404, "资源不存在"))?
    };
}

impl Ctx {
    // Callers supply the column names, including an exact schema check on imports.
    pub async fn insert(&mut self, table: &str, mut data: V) -> Result<V> {
        let obj = data.as_object_mut().context("missing row")?;
        obj.entry("id").or_insert_with(|| json!(uid()));
        obj.entry("created_at").or_insert_with(|| json!(now()));
        let names = obj.keys().cloned().collect::<Vec<_>>().join(",");
        let sql = format!(
            "INSERT INTO {table} ({names}) VALUES ({})",
            vec!["?"; obj.len()].join(",")
        );
        let mut q = sqlx::query(&sql);
        for v in obj.values() {
            q = match v {
                V::Null => q.bind(None::<String>),
                V::Bool(b) => q.bind(*b),
                V::Number(n) => q.bind(n.as_i64().context("integer")?),
                V::String(s) => q.bind(s.as_str()),
                _ => q.bind(v.to_string()),
            }
        }
        q.execute(&mut *self.tx).await?;
        Ok(data)
    }
    pub async fn audit(&mut self, action: &str, target: &str, id: &str) -> Result<()> {
        self.audit_with_context(action, target, id, None).await
    }

    pub async fn audit_with_context(
        &mut self,
        action: &str,
        target: &str,
        id: &str,
        context: Option<V>,
    ) -> Result<()> {
        self.write_audit(action, target, id, context, false).await
    }

    /// 复合操作的附带事件仍供全站审计核查，个人页只展示主操作。
    pub async fn audit_only(&mut self, action: &str, target: &str, id: &str) -> Result<()> {
        self.write_audit(action, target, id, None, true).await
    }

    /// 来源直接取自认证上下文，不解析展示文本或请求参数。
    async fn write_audit(
        &mut self,
        action: &str,
        target: &str,
        id: &str,
        context: Option<V>,
        audit_only: bool,
    ) -> Result<()> {
        let mut label = target.to_owned();
        if self.token.is_object() {
            label += &format!(" · 令牌 {} ({})", self.token.s("name"), self.token.s("id"));
        }
        let actor = self.me["username"].as_str().unwrap_or("-");
        exec!(
            self,
            "INSERT INTO audit_logs(id,created_at,actor,actor_id,action,target,target_id,client_ip,request_id,context,
             audit_only,source_kind,source_token_id,source_token_name,revision_id)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,(SELECT current_revision_id FROM documents WHERE id=? AND ? IN ('document_created','document_updated','document_export','document_links_updated','room_published','memo_published','memory_updated','memory_removed')))",
            uid(),
            now(),
            actor,
            self.me["id"].as_str(),
            action,
            label,
            (!id.is_empty()).then_some(id),
            self.source.as_ref().map(|s| &s.client_ip),
            self.source.as_ref().map(|s| &s.request_id),
            context.map(|v| v.to_string()),
            audit_only,
            if self.token.is_object() { Some("token") } else {self.me["id"].as_str().map(|_| "session")},
            self.token["id"].as_str(),
            self.token["name"].as_str(),
            id, action
        );
        Ok(())
    }
    pub async fn account(&mut self, id: &str) -> Result<V> {
        Ok(one!(
            self,
            "SELECT * FROM users WHERE id=? AND deleted_at IS NULL",
            id
        ))
    }
    pub async fn access(&mut self, w: &str, level: &str) -> Result<String> {
        let role = sqlx::query_scalar::<_, String>(
            "SELECT role FROM effective_members WHERE workspace_id=? AND user_id=?",
        )
        .bind(w)
        .bind(self.me.s("id"))
        .fetch_optional(&mut *self.tx)
        .await?
        .unwrap_or_default();
        check(
            role == "owner"
                || role == "editor" && level != "owner"
                || role == "viewer" && level == "viewer",
            403,
            "没有工作空间操作权限",
        )?;
        Ok(role)
    }
    pub async fn project(&mut self, id: &str, level: &str, trash: bool) -> Result<V> {
        check(self.allowed(id), 404, "项目不可用")?;
        let p = one!(self, "SELECT * FROM projects WHERE id=?", id);
        self.access(p.s("workspace_id"), level).await?;
        check(trash || p["deleted_at"].is_null(), 404, "项目已删除")?;
        Ok(p)
    }
    pub async fn resource(&mut self, table: &str, id: &str, level: &str) -> Result<V> {
        let r = one!(self, &format!("SELECT * FROM {table} WHERE id=?"), id);
        self.project(r.s("project_id"), level, false).await?;
        Ok(r)
    }
    pub async fn doc(&mut self, id: &str, level: &str) -> Result<V> {
        let d = self.resource("documents", id, level).await?;
        check(d["deleted_at"].is_null(), 404, "文档已删除")?;
        Ok(d)
    }
    pub async fn revision(&mut self, id: &str, rid: &str) -> Result<V> {
        Ok(one!(
            self,
            "SELECT * FROM document_revisions WHERE id=? AND document_id=?",
            rid,
            id
        ))
    }
    pub async fn index(&mut self, kind: &str, id: &str, body: &str) -> Result<()> {
        if matches!(kind, "document" | "memo") {
            exec!(self, "DELETE FROM search_index WHERE resource=?", id);
        }
        exec!(
            self,
            "INSERT INTO search_index VALUES(?,?,?)",
            kind,
            id,
            body
        );
        Ok(())
    }
}
