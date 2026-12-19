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
