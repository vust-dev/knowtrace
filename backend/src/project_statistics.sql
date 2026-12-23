-- 各集合按项目汇总后再连接，避免文章修订、附件及共享原件彼此放大计数。
WITH docs AS (
    SELECT project_id, count(*) FILTER (WHERE deleted_at IS NULL) AS articles
    FROM documents GROUP BY project_id
), revisions AS (
    SELECT d.project_id, count(*) AS n FROM document_revisions r
    JOIN documents d ON d.id=r.document_id GROUP BY d.project_id
), files AS (
    SELECT project_id, count(*) AS n FROM attachments GROUP BY project_id
), originals AS (
    SELECT project_id, sum(size) AS bytes FROM attachment_blobs GROUP BY project_id
)
SELECT p.id, w.name AS workspace, p.name AS project, p.deleted_at,
       CASE WHEN p.deleted_at IS NULL THEN coalesce(d.articles,0) ELSE 0 END AS articles,
       coalesce(r.n,0) AS revisions, coalesce(f.n,0) AS attachments,
       coalesce(o.bytes,0) AS original_bytes
FROM projects p JOIN workspaces w ON w.id=p.workspace_id
LEFT JOIN docs d ON d.project_id=p.id
LEFT JOIN revisions r ON r.project_id=p.id
LEFT JOIN files f ON f.project_id=p.id
LEFT JOIN originals o ON o.project_id=p.id
ORDER BY original_bytes DESC,w.name,p.name,p.id
