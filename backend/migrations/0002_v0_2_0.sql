-- KnowTrace v0.2.0
--
-- 1. 支持访问令牌权限编辑与工作空间动态授权。
-- 2. 新增文章操作记录，追踪修订和元数据变更。
-- 3. 支持 16 位分享短码，撤销仍在有效期内的旧格式链接。
-- 4. 新增项目记忆清单、变更历史及同步代次。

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

-- 移动端批注同步。每条批注仅记录最后一次变更位置，不复制正文和摘录。
CREATE TABLE annotation_streams (
    owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    epoch TEXT NOT NULL DEFAULT (lower(hex(randomblob(32)))),
    position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE annotation_changes (
    owner_id TEXT NOT NULL REFERENCES annotation_streams(owner_id) ON DELETE CASCADE,
    annotation_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    removed_at INTEGER,
    PRIMARY KEY(owner_id,annotation_id),
    UNIQUE(owner_id,position)
);
CREATE INDEX annotation_expiry ON annotation_changes(owner_id, removed_at) WHERE removed_at IS NOT NULL;
CREATE INDEX annotation_sources ON annotations(document_id);
CREATE TABLE annotation_operations (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    annotation_id TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY(owner_id,operation_id)
);
CREATE INDEX annotation_retries ON annotation_operations(owner_id,created_at);

CREATE TRIGGER init_annotation_stream AFTER INSERT ON users BEGIN
    INSERT INTO annotation_streams(owner_id) VALUES(NEW.id);
END;
INSERT INTO annotation_streams(owner_id) SELECT id FROM users;

-- 插入、编辑、来源变化和删除都在原写事务中推进该账号的单调序号。
CREATE TRIGGER sync_annotation_insert AFTER INSERT ON annotations BEGIN
    UPDATE annotation_streams SET position=position+1 WHERE owner_id=NEW.owner_id;
    INSERT INTO annotation_changes(owner_id,annotation_id,position)
        SELECT owner_id,NEW.id,position FROM annotation_streams WHERE owner_id=NEW.owner_id
        ON CONFLICT(owner_id,annotation_id) DO UPDATE SET position=excluded.position,removed_at=NULL;
END;
CREATE TRIGGER sync_annotation_update AFTER UPDATE ON annotations BEGIN
    UPDATE annotation_streams SET position=position+1 WHERE owner_id=NEW.owner_id;
    UPDATE annotation_changes SET position=(SELECT position FROM annotation_streams WHERE owner_id=NEW.owner_id)
        WHERE owner_id=NEW.owner_id AND annotation_id=NEW.id;
END;
CREATE TRIGGER sync_annotation_delete AFTER DELETE ON annotations BEGIN
    UPDATE annotation_streams SET position=position+1 WHERE owner_id=OLD.owner_id;
    UPDATE annotation_changes SET position=(SELECT position FROM annotation_streams WHERE owner_id=OLD.owner_id),
        removed_at=unixepoch() WHERE owner_id=OLD.owner_id AND annotation_id=OLD.id;
END;

-- 已运行早期开发版的实例可按此段初始化同步位置。
INSERT INTO annotation_changes(owner_id,annotation_id,position)
    SELECT owner_id,id,row_number() OVER (PARTITION BY owner_id ORDER BY id) FROM annotations;
UPDATE annotation_streams SET position=(SELECT count(*) FROM annotations WHERE owner_id=annotation_streams.owner_id);

-- 仅触发重新投影，不改个人文字的版本、处理状态或更新时间。
CREATE TRIGGER sync_annotation_document AFTER UPDATE OF current_revision_id,deleted_at ON documents
WHEN NEW.current_revision_id IS NOT OLD.current_revision_id OR NEW.deleted_at IS NOT OLD.deleted_at BEGIN
    UPDATE annotations SET document_id=document_id WHERE document_id=NEW.id;
END;
CREATE TRIGGER sync_annotation_project AFTER UPDATE OF workspace_id,deleted_at,name ON projects BEGIN
    UPDATE annotations SET document_id=document_id WHERE document_id IN
        (SELECT id FROM documents WHERE project_id=NEW.id);
END;
CREATE TRIGGER sync_annotation_workspace AFTER UPDATE OF name ON workspaces BEGIN
    UPDATE annotations SET document_id=document_id WHERE document_id IN
        (SELECT d.id FROM documents d JOIN projects p ON p.id=d.project_id WHERE p.workspace_id=NEW.id);
END;
CREATE TRIGGER forget_annotation_sync AFTER UPDATE OF deleted_at ON users
WHEN NEW.deleted_at IS NOT NULL BEGIN
    DELETE FROM annotation_operations WHERE owner_id=NEW.id;
    DELETE FROM annotation_streams WHERE owner_id=NEW.id;
END;

-- 跨端个人草稿。ID 区分消费前后的两份草稿，版本保护同一份草稿的并发写入。
ALTER TABLE drafts ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0);

-- 精选关系只引用文章，不复制正文。停用时保留配置和最近一次复核依据。
CREATE TABLE context_entries (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL UNIQUE REFERENCES documents(id) ON DELETE CASCADE,
    strategy TEXT NOT NULL CHECK(strategy IN ('always','on_demand')),
    summary TEXT NOT NULL CHECK(length(summary)<=500 AND (strategy='always' OR length(trim(summary))>0)),
    sort_order INTEGER NOT NULL CHECK(sort_order BETWEEN 0 AND 999999),
    enabled BOOLEAN NOT NULL CHECK(enabled IN (0,1)),
    reviewed_revision_id TEXT NOT NULL REFERENCES document_revisions(id) ON DELETE CASCADE,
    reviewed_by TEXT NOT NULL REFERENCES users(id),
    reviewed_at TEXT NOT NULL
);
CREATE INDEX context_order ON context_entries(project_id,sort_order,document_id);

-- 配置序号用于并发校验，有效上下文变化才增加 M。历史不保留正文或摘要。
CREATE TABLE context_history (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL,
    actor_id TEXT NOT NULL REFERENCES users(id),
    action TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    previous_revision_id TEXT,
    config_version INTEGER NOT NULL CHECK(config_version>0),
    memory_version INTEGER NOT NULL CHECK(memory_version>=0),
    UNIQUE(project_id,config_version)
);
CREATE INDEX context_versions ON context_history(project_id,memory_version);

-- 增量仅保留每篇文章的最终位置，独立清理，不清除操作历史。
CREATE TABLE context_changes (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    changed_at INTEGER NOT NULL DEFAULT(unixepoch()),
    PRIMARY KEY(project_id,document_id)
);
CREATE INDEX context_expiry ON context_changes(changed_at);
CREATE TABLE context_epoch (id INTEGER PRIMARY KEY CHECK(id=1),epoch TEXT NOT NULL);
INSERT INTO context_epoch VALUES(1,lower(hex(randomblob(32))));
