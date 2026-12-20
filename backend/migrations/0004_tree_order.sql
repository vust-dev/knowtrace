-- 初次升级保留每个目录内原来的最近更新顺序，此后编辑正文不再重排。
ALTER TABLE documents ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY project_id,folder_id ORDER BY updated_at DESC,rowid) AS pos
  FROM documents
)
UPDATE documents SET sort_order=(SELECT pos FROM ranked WHERE ranked.id=documents.id);
CREATE INDEX ix_document_siblings ON documents(project_id,folder_id,sort_order);
CREATE INDEX ix_folder_siblings ON knowledge_folders(project_id,parent_id,sort_order);
