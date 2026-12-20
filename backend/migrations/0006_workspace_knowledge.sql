-- 一行代表一个原始资源。空的指定名单不会退化成全空间。
CREATE TABLE knowledge_rules(
 id TEXT PRIMARY KEY, created_at TEXT NOT NULL,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 source_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('public','project','folder','document','entry','memory')),
 resource_id TEXT,
 audience TEXT NOT NULL CHECK(audience IN ('all','selected')),
 project_ids JSON NOT NULL CHECK(json_type(project_ids)='array'),
 strategy TEXT NOT NULL CHECK(strategy IN ('always','on_demand')),
 priority INTEGER NOT NULL,sort_order INTEGER NOT NULL,summary TEXT NOT NULL,
 reviewed_revision_id TEXT,conflict_id TEXT,version INTEGER NOT NULL,
 actor_id TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE INDEX ix_knowledge_rules ON knowledge_rules(workspace_id,source_id);
-- 项目转移时删除来源配置，并从旧空间适用名单中剔除，防止转回后恢复旧关联。
CREATE TRIGGER detach_knowledge AFTER UPDATE OF workspace_id ON projects WHEN OLD.workspace_id<>NEW.workspace_id BEGIN
 DELETE FROM knowledge_rules WHERE source_id=OLD.id;
 UPDATE knowledge_rules SET project_ids=(SELECT json_group_array(value) FROM json_each(project_ids) WHERE value<>OLD.id),version=version+1
 WHERE workspace_id=OLD.workspace_id AND EXISTS(SELECT 1 FROM json_each(project_ids) WHERE value=OLD.id);
END;
CREATE TRIGGER remove_shared_entry AFTER DELETE ON context_entries BEGIN
 DELETE FROM knowledge_rules WHERE kind='entry' AND resource_id=OLD.document_id;
END;
CREATE TRIGGER remove_shared_document AFTER DELETE ON documents BEGIN
 DELETE FROM knowledge_rules WHERE kind IN ('memory','entry','document') AND resource_id=OLD.id;
 UPDATE knowledge_rules SET conflict_id=NULL,version=version+1 WHERE conflict_id=OLD.id;
END;
CREATE TRIGGER remove_shared_folder AFTER DELETE ON knowledge_folders BEGIN
 DELETE FROM knowledge_rules WHERE kind='folder' AND resource_id=OLD.id;
END;
-- 仅保留条目摘要的指纹，不复制正文。每个授权范围独立签发，丢失时全量重建。
CREATE TABLE shared_snapshots(cursor TEXT PRIMARY KEY,scope TEXT NOT NULL,fingerprints TEXT NOT NULL,issued INTEGER NOT NULL);
CREATE INDEX ix_shared_issued ON shared_snapshots(issued);
