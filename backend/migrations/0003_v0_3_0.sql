-- 协作室。身份、引用和消息顺序归属于单个房间，在线状态不入库。
CREATE TABLE rooms (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    archived_at TEXT,
    UNIQUE(project_id,name)
);

-- 空名称保留给本人，智能体必须提供名称。退出后保留历史署名和已读位置。
CREATE TABLE room_members (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL CHECK(length(name)<=60),
    duty TEXT NOT NULL CHECK(length(duty)<=200),
    created_at TEXT NOT NULL,
    left_at TEXT,
    last_read INTEGER NOT NULL DEFAULT 0 CHECK(last_read>=0),
    UNIQUE(room_id,user_id,name),
    UNIQUE(room_id,id)
);

CREATE TABLE room_messages (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK(position>0),
    author_id TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    content TEXT NOT NULL CHECK(length(trim(content)) BETWEEN 1 AND 8000),
    mentions JSON NOT NULL CHECK(json_valid(mentions) AND json_type(mentions)='array'),
    reply_to TEXT,
    document_id TEXT,
    revision_id TEXT,
    publish_hash TEXT,
    created_at TEXT NOT NULL,
    -- 普通消息引用发送时的文章修订，独立于整理回执。
    article_refs JSON NOT NULL DEFAULT '[]'
        CHECK (json_valid(article_refs) AND json_type(article_refs) = 'array'),
    UNIQUE(room_id,id),
    UNIQUE(room_id,position),
    UNIQUE(author_id,operation_id),
    FOREIGN KEY(room_id,author_id) REFERENCES room_members(room_id,id) ON DELETE CASCADE,
    FOREIGN KEY(room_id,reply_to) REFERENCES room_messages(room_id,id) DEFERRABLE INITIALLY DEFERRED
);

-- 保留历史署名，按项目当前所属空间重新判断可提及的成员。
CREATE VIEW active_room_members AS
SELECT m.id, m.room_id FROM room_members m
JOIN rooms r ON r.id=m.room_id
JOIN projects p ON p.id=r.project_id
JOIN effective_members e ON e.workspace_id=p.workspace_id AND e.user_id=m.user_id
JOIN users u ON u.id=m.user_id
WHERE m.left_at IS NULL AND u.is_active AND u.deleted_at IS NULL;

-- 个人操作记录按操作人分页。保留来源令牌快照，旧事件不根据目标文本推断来源。
ALTER TABLE audit_logs ADD COLUMN audit_only INTEGER;
ALTER TABLE audit_logs ADD COLUMN source_kind TEXT;
ALTER TABLE audit_logs ADD COLUMN source_token_id TEXT;
ALTER TABLE audit_logs ADD COLUMN source_token_name TEXT;
ALTER TABLE audit_logs ADD COLUMN revision_id TEXT;
CREATE INDEX ix_audit_actor_time ON audit_logs(actor_id, created_at DESC, id DESC);
