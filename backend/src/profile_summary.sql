-- 与贡献主页共用已发布文章视图，引用的来源和目标均须可见。
WITH visible AS (
    SELECT p.id FROM projects p
    JOIN effective_members a ON a.workspace_id=p.workspace_id AND a.user_id=?1
    JOIN effective_members b ON b.workspace_id=p.workspace_id AND b.user_id=?2
    WHERE p.deleted_at IS NULL
), documents_in_scope AS (
    SELECT d.id,d.creator FROM published_documents d JOIN visible v ON v.id=d.project_id
)
SELECT count(*) FILTER (WHERE r.revision_number=1) created,
       count(*) revisions,
       (SELECT count(DISTINCT c.source_id) FROM document_citations c
        JOIN documents_in_scope src ON src.id=c.source_id
        JOIN documents_in_scope dst ON dst.id=c.target_id
        WHERE dst.creator=?1) cited
FROM document_revisions r JOIN documents_in_scope d ON d.id=r.document_id
WHERE r.created_by=?1
