-- KnowTrace v0.2.0
--
-- 1. 支持访问令牌权限编辑与工作空间动态授权。
-- 2. 新增文章操作记录，追踪修订和元数据变更。
-- 3. 支持 16 位分享短码，撤销仍在有效期内的旧格式链接。

-- 旧令牌只保留原有项目授权，不自动覆盖未来项目。
ALTER TABLE access_tokens ADD COLUMN access_workspace_ids JSON NOT NULL DEFAULT '[]';
ALTER TABLE access_tokens ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

-- 关联等元数据独立于修订。旧文章不回填无法核实的操作。
CREATE TABLE document_activity (
    id TEXT PRIMARY KEY NOT NULL,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('web','token')),
    summary TEXT NOT NULL,
    changes JSON NOT NULL CHECK (json_valid(changes) AND json_type(changes)='array')
);
CREATE INDEX document_activity_latest ON document_activity(document_id, created_at DESC);

-- 旧链接无法还原为短码。保留失效记录，撤销仍在有效期内的分享。
ALTER TABLE document_shares ADD COLUMN token_seed TEXT;
UPDATE document_shares
SET revoked_at = strftime('%Y-%m-%dT%H:%M:%f000+00:00', 'now')
WHERE revoked_at IS NULL AND julianday(expires_at) > julianday('now');

-- 个人批注。来源权限随项目实时变化，清除文章时仅保留本人输入的文字。
CREATE UNIQUE INDEX revision_document_pair ON document_revisions(document_id, id);
CREATE TABLE annotations (
    id TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id TEXT REFERENCES documents(id),
    revision_id TEXT,
    quote TEXT,
    prefix TEXT,
    suffix TEXT,
    start_offset INTEGER,
    end_offset INTEGER,
    anchor_format INTEGER,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved')),
    resolved_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (owner_id,id),
    CHECK ((document_id IS NULL) = (revision_id IS NULL)),
    FOREIGN KEY (document_id,revision_id) REFERENCES document_revisions(document_id,id)
        DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX annotations_inbox ON annotations(owner_id,status,updated_at DESC,id DESC);
CREATE INDEX annotations_document ON annotations(owner_id,document_id);

CREATE TRIGGER detach_annotations BEFORE DELETE ON documents BEGIN
    UPDATE annotations SET document_id=NULL,revision_id=NULL,quote=NULL,prefix=NULL,suffix=NULL,
        start_offset=NULL,end_offset=NULL,anchor_format=NULL WHERE document_id=OLD.id;
END;
CREATE TRIGGER erase_annotations AFTER UPDATE OF deleted_at ON users
WHEN NEW.deleted_at IS NOT NULL BEGIN
    DELETE FROM annotations WHERE owner_id=NEW.id;
END;

-- 搜索、筛选与详情共用授权后的投影，避免通过命中数推断不可见原文。
CREATE VIEW personal_annotations AS
SELECT a.id,a.owner_id,a.content,a.status,a.created_at,a.updated_at,a.resolved_at,a.version,
    CASE WHEN a.document_id IS NULL THEN 'deleted' WHEN p.id IS NULL THEN 'hidden' ELSE 'visible' END AS source,
    w.id AS workspace_id,w.name AS workspace_name,p.id AS project_id,p.name AS project_name,
    CASE WHEN p.id IS NOT NULL THEN a.document_id END AS document_id,r.id AS revision_id,r.revision_number,cur.title,
    CASE WHEN p.id IS NOT NULL THEN a.quote END AS quote,
    CASE WHEN p.id IS NOT NULL THEN a.prefix END AS prefix,
    CASE WHEN p.id IS NOT NULL THEN a.suffix END AS suffix,
    CASE WHEN p.id IS NOT NULL THEN a.start_offset END AS start_offset,
    CASE WHEN p.id IS NOT NULL THEN a.end_offset END AS end_offset,
    CASE WHEN p.id IS NOT NULL THEN a.anchor_format END AS anchor_format
FROM annotations a
LEFT JOIN documents d ON d.id=a.document_id AND d.deleted_at IS NULL
LEFT JOIN projects p ON p.id=d.project_id AND p.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM effective_members m WHERE m.workspace_id=p.workspace_id AND m.user_id=a.owner_id)
LEFT JOIN workspaces w ON w.id=p.workspace_id
LEFT JOIN document_revisions r ON p.id IS NOT NULL AND r.id=a.revision_id
LEFT JOIN document_revisions cur ON p.id IS NOT NULL AND cur.id=d.current_revision_id;
