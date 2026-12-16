CREATE VIRTUAL TABLE search_index USING fts5(kind UNINDEXED, resource UNINDEXED, body, tokenize='trigram');

CREATE TABLE audit_logs (
	actor VARCHAR NOT NULL,
	action VARCHAR NOT NULL,
	target VARCHAR NOT NULL,
	target_id VARCHAR,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	actor_id VARCHAR,
	client_ip TEXT,
	request_id TEXT,
	context JSON,
	PRIMARY KEY (id)
);

CREATE TABLE users (
	username VARCHAR NOT NULL,
	password_hash VARCHAR NOT NULL,
	is_admin BOOLEAN NOT NULL,
	is_active BOOLEAN NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	deleted_at VARCHAR,
	PRIMARY KEY (id)
);

CREATE UNIQUE INDEX uq_live_username ON users (username) WHERE deleted_at IS NULL;

CREATE TABLE workspaces (
	name VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	sharing_enabled BOOLEAN DEFAULT 0 NOT NULL,
	PRIMARY KEY (id)
);

CREATE TABLE members (
	workspace_id VARCHAR NOT NULL,
	user_id VARCHAR NOT NULL,
	role VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id),
	FOREIGN KEY(workspace_id) REFERENCES workspaces (id),
	UNIQUE (workspace_id, user_id)
);

CREATE TABLE projects (
	workspace_id VARCHAR NOT NULL,
	name VARCHAR NOT NULL,
	deleted_at VARCHAR,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(workspace_id) REFERENCES workspaces (id)
);

CREATE INDEX ix_projects_workspace_id ON projects (workspace_id);

CREATE TABLE access_tokens (
	user_id VARCHAR NOT NULL,
	name VARCHAR NOT NULL,
	token_hash VARCHAR NOT NULL,
	workspace_ids JSON NOT NULL,
	project_ids JSON NOT NULL,
	scopes JSON NOT NULL,
	expires_at VARCHAR,
	last_used_at VARCHAR,
	revoked_at VARCHAR,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id),
	UNIQUE (token_hash)
);

CREATE INDEX ix_access_tokens_user_id ON access_tokens (user_id);

CREATE TABLE sessions (
	user_id VARCHAR NOT NULL,
	expires DOUBLE NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE TABLE attachments (
	original_filename VARCHAR NOT NULL,
	content_type VARCHAR NOT NULL,
	size INTEGER NOT NULL,
	sha256 VARCHAR NOT NULL,
	project_id VARCHAR NOT NULL,
	created_by VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	draft_id VARCHAR,
	PRIMARY KEY (id),
	FOREIGN KEY(created_by) REFERENCES users (id),
	FOREIGN KEY(project_id) REFERENCES projects (id)
);

CREATE INDEX ix_attachments_project_id ON attachments (project_id);

CREATE TABLE knowledge_folders (
	name VARCHAR NOT NULL,
	parent_id VARCHAR,
	sort_order INTEGER NOT NULL,
	project_id VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(parent_id) REFERENCES knowledge_folders (id),
	FOREIGN KEY(project_id) REFERENCES projects (id)
);

CREATE INDEX ix_knowledge_folders_project_id ON knowledge_folders (project_id);

CREATE TABLE documents (
	folder_id VARCHAR,
	current_revision_id VARCHAR,
	status VARCHAR NOT NULL,
	tags JSON NOT NULL,
	links JSON NOT NULL,
	updated_at VARCHAR NOT NULL,
	deleted_at VARCHAR,
	project_id VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(folder_id) REFERENCES knowledge_folders (id),
	FOREIGN KEY(project_id) REFERENCES projects (id)
);

CREATE INDEX ix_documents_project_id ON documents (project_id);

CREATE TABLE document_revisions (
	document_id VARCHAR NOT NULL,
	revision_number INTEGER NOT NULL,
	title VARCHAR NOT NULL,
	content VARCHAR NOT NULL,
	content_hash VARCHAR NOT NULL,
	product_version VARCHAR NOT NULL,
	change_summary VARCHAR NOT NULL,
	effective_at VARCHAR,
	restored_from_revision_id VARCHAR,
	created_by VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(created_by) REFERENCES users (id),
	FOREIGN KEY(document_id) REFERENCES documents (id),
	FOREIGN KEY(restored_from_revision_id) REFERENCES document_revisions (id),
	UNIQUE (document_id, revision_number)
);

CREATE TABLE document_shares (
	revision_id VARCHAR NOT NULL,
	token_hash VARCHAR NOT NULL,
	password_hash VARCHAR,
	downloads BOOLEAN NOT NULL,
	expires_at VARCHAR NOT NULL,
	revoked_at VARCHAR,
	views INTEGER NOT NULL,
	created_by VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(created_by) REFERENCES users (id),
	FOREIGN KEY(revision_id) REFERENCES document_revisions (id) ON DELETE CASCADE,
	UNIQUE (token_hash)
);

CREATE INDEX ix_document_shares_revision_id ON document_shares (revision_id);

CREATE TABLE drafts (
	document_id VARCHAR NOT NULL,
	body JSON NOT NULL,
	updated_at VARCHAR NOT NULL,
	created_by VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(created_by) REFERENCES users (id),
	FOREIGN KEY(document_id) REFERENCES documents (id),
	UNIQUE (document_id, created_by)
);

CREATE TABLE memos (
	title VARCHAR NOT NULL,
	content VARCHAR NOT NULL,
	status VARCHAR NOT NULL,
	document_id VARCHAR,
	updated_at VARCHAR NOT NULL,
	resolved_at VARCHAR,
	converted_by VARCHAR REFERENCES users(id),
	project_id VARCHAR NOT NULL,
	created_by VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(created_by) REFERENCES users (id),
	FOREIGN KEY(document_id) REFERENCES documents (id),
	FOREIGN KEY(project_id) REFERENCES projects (id)
);

CREATE INDEX ix_memos_project_id ON memos (project_id);

CREATE TABLE roles (
	name VARCHAR NOT NULL,
	version INTEGER NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	UNIQUE (name)
);

CREATE TABLE role_grants (
	role_id VARCHAR NOT NULL,
	workspace_id VARCHAR NOT NULL,
	level VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(role_id) REFERENCES roles (id) ON DELETE CASCADE,
	FOREIGN KEY(workspace_id) REFERENCES workspaces (id),
	UNIQUE (role_id, workspace_id)
);

CREATE INDEX ix_role_grants_workspace_id ON role_grants (workspace_id);

CREATE TABLE role_users (
	role_id VARCHAR NOT NULL,
	user_id VARCHAR NOT NULL,
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	PRIMARY KEY (id),
	FOREIGN KEY(role_id) REFERENCES roles (id) ON DELETE CASCADE,
	FOREIGN KEY(user_id) REFERENCES users (id),
	UNIQUE (role_id, user_id)
);

CREATE INDEX ix_role_users_user_id ON role_users (user_id);

CREATE TABLE system_config (
	id VARCHAR NOT NULL,
	created_at VARCHAR NOT NULL,
	max_upload_size_mb INTEGER NOT NULL,
	session_expire_hours INTEGER NOT NULL,
	public_url VARCHAR DEFAULT '' NOT NULL,
	reference_new_tab BOOLEAN DEFAULT 1 NOT NULL,
	profiles_enabled BOOLEAN DEFAULT 1 NOT NULL,
	badges_enabled BOOLEAN DEFAULT 1 NOT NULL,
	feedback_enabled BOOLEAN DEFAULT 1 NOT NULL,
	max_share_days INTEGER DEFAULT '30' NOT NULL,
	min_password_length INTEGER NOT NULL DEFAULT 5 CHECK(min_password_length BETWEEN 5 AND 128),
	reject_weak_passwords BOOLEAN NOT NULL DEFAULT 1,
	attachment_extensions JSON,
	festivals_enabled BOOLEAN NOT NULL DEFAULT 1,
	PRIMARY KEY (id)
);

CREATE VIEW effective_members AS
        SELECT workspace_id, user_id,
            CASE MAX(CASE level WHEN 'owner' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END)
                WHEN 3 THEN 'owner' WHEN 2 THEN 'editor' ELSE 'viewer' END AS role
        FROM (
            SELECT workspace_id, user_id, role AS level FROM members
            UNION ALL
            SELECT g.workspace_id, u.user_id, g.level
            FROM role_grants g JOIN role_users u ON g.role_id = u.role_id
        )
        GROUP BY workspace_id, user_id;

CREATE TABLE appearance_preferences (
    id VARCHAR PRIMARY KEY NOT NULL,
    user_id VARCHAR NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    created_at VARCHAR NOT NULL,
    body JSON NOT NULL
);

CREATE TABLE user_avatars (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    preset TEXT,
    image TEXT,
    CHECK ((preset IS NULL) <> (image IS NULL))
);

-- Keep image bytes out of user, document and revision lists.
CREATE VIEW users_with_avatar AS
SELECT u.*, coalesce(a.preset, a.id) AS avatar
FROM users u LEFT JOIN user_avatars a ON a.user_id = u.id;

CREATE TABLE user_badges (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    badge TEXT NOT NULL,
    created_at TEXT NOT NULL,
    featured INTEGER CHECK(featured BETWEEN 1 AND 3),
    seen INTEGER NOT NULL DEFAULT 0 CHECK(seen IN (0,1)),
    UNIQUE(user_id,badge), UNIQUE(user_id,featured)
);
CREATE TABLE document_feedback (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    revision_id TEXT NOT NULL REFERENCES document_revisions(id) ON DELETE CASCADE,
    vote TEXT NOT NULL CHECK(vote IN ('helpful','improve')),
    created_at TEXT NOT NULL,
    UNIQUE(document_id,user_id)
);
CREATE INDEX ix_revisions_author ON document_revisions(created_by,document_id);
CREATE INDEX ix_memos_author ON memos(created_by);

-- Derived from the current Markdown and linked documents. Rebuilt after import.
CREATE TABLE document_citations (
    source_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    target_id TEXT NOT NULL,
    PRIMARY KEY(source_id,target_id)
);
CREATE INDEX ix_citations_target ON document_citations(target_id);

CREATE VIEW published_documents AS
SELECT d.id,d.project_id,d.current_revision_id,r.created_by creator
FROM documents d JOIN document_revisions r ON r.document_id=d.id AND r.revision_number=1
WHERE d.deleted_at IS NULL AND d.status <> 'draft';

CREATE VIEW contribution_events AS
SELECT r.created_by actor,r.created_at at_time,d.project_id,d.id document_id,NULL memo_id,
       r.revision_number revision,d.creator,r.title
FROM document_revisions r JOIN published_documents d ON d.id=r.document_id
UNION ALL
SELECT created_by,created_at,project_id,NULL,id,NULL,NULL,title FROM memos;

-- Short-lived counters are separate from permanent audit records.
CREATE TABLE login_failures (
    source TEXT NOT NULL,
    account TEXT NOT NULL,
    failed_at INTEGER NOT NULL,
    blocked_until INTEGER NOT NULL
);
CREATE INDEX ix_login_source ON login_failures(source, failed_at);
CREATE INDEX ix_login_account ON login_failures(account, failed_at);
CREATE INDEX ix_login_expiry ON login_failures(failed_at);

CREATE TABLE cleanup_policies (
    id TEXT PRIMARY KEY NOT NULL CHECK (id = 'global'),
    created_at TEXT NOT NULL,
    enabled BOOLEAN NOT NULL,
    run_time TEXT NOT NULL,
    token_days INTEGER NOT NULL CHECK (token_days BETWEEN 1 AND 3650),
    share_days INTEGER NOT NULL CHECK (share_days BETWEEN 1 AND 3650)
);

-- Execution state belongs to this instance, not to a portable export.
CREATE TABLE cleanup_runs (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    scheduled_from TEXT NOT NULL,
    last_result TEXT
);
INSERT INTO cleanup_runs (id, scheduled_from)
VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
