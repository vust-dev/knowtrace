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
