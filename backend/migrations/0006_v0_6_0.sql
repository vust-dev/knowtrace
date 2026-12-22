-- 只有已获得的勋章可以佩戴，精选展示顺序与佩戴状态相互独立。
ALTER TABLE user_badges ADD COLUMN worn INTEGER CHECK (worn = 1);
CREATE UNIQUE INDEX user_badges_one_frame ON user_badges(user_id) WHERE worn = 1;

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

-- 贡献仅来自文章修订。来源由服务端在转换事务中写入，不依赖备忘原文。
DROP VIEW contribution_events;
ALTER TABLE document_revisions ADD COLUMN from_memo BOOLEAN NOT NULL DEFAULT FALSE;
CREATE VIEW contribution_events AS
SELECT r.created_by actor,r.created_at at_time,d.project_id,d.id document_id,
       r.revision_number revision,d.creator,r.title,r.from_memo
FROM document_revisions r JOIN published_documents d ON d.id=r.document_id;

-- 已转为文章的记录不再保留，不推断历史修订来源。
DELETE FROM search_index WHERE kind='memo' AND resource IN
    (SELECT id FROM memos WHERE status='processed');
CREATE TABLE pending_memos (
    id VARCHAR PRIMARY KEY NOT NULL,
    project_id VARCHAR NOT NULL REFERENCES projects(id),
    created_by VARCHAR NOT NULL REFERENCES users(id),
    title VARCHAR NOT NULL,
    content VARCHAR NOT NULL,
    status VARCHAR NOT NULL CHECK(status IN ('inbox','archived')),
    created_at VARCHAR NOT NULL,
    updated_at VARCHAR NOT NULL
);
INSERT INTO pending_memos
SELECT id,project_id,created_by,title,content,status,created_at,updated_at
FROM memos WHERE status IN ('inbox','archived');
DROP TABLE memos;
ALTER TABLE pending_memos RENAME TO memos;
CREATE INDEX ix_memos_project_id ON memos(project_id);
CREATE INDEX ix_memos_author ON memos(created_by);
