-- 内容索引仅在项目内有效，物理键独立生成，删除后再上传不会复用旧路径。
CREATE TABLE attachment_blobs (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id),
    sha256 BLOB NOT NULL CHECK(typeof(sha256) = 'blob' AND length(sha256) = 32),
    size INTEGER NOT NULL CHECK(size >= 0),
    created_at TEXT NOT NULL,
    UNIQUE(project_id, sha256, size)
);

-- 升级和还原时先校验旧原件，再在同一写事务中补齐所有关联。
ALTER TABLE attachments ADD COLUMN blob_id TEXT REFERENCES attachment_blobs(id);
CREATE INDEX ix_attachments_blob ON attachments(blob_id);

-- 升级提交和删除旧文件之间中断时，下次启动继续回收已核验的旧路径。
CREATE TABLE attachment_legacy_cleanup (id TEXT PRIMARY KEY NOT NULL);
