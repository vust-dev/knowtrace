-- 旧令牌只保留原有项目授权，不自动覆盖未来项目。
ALTER TABLE access_tokens ADD COLUMN access_workspace_ids JSON NOT NULL DEFAULT '[]';
ALTER TABLE access_tokens ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
