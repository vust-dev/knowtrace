INSERT INTO search_index(kind,resource,body)
SELECT 'revision',id,title || char(10) || content || char(10) || change_summary || char(10) || product_version
FROM document_revisions
UNION ALL
SELECT 'document',d.id,r.title || char(10) || r.content || char(10) ||
       r.change_summary || char(10) || r.product_version ||
       coalesce((SELECT char(10) || group_concat(value,char(10)) FROM json_each(d.tags)), '')
FROM documents d JOIN document_revisions r ON r.id=d.current_revision_id
UNION ALL
SELECT 'memo',id,title || char(10) || content FROM memos
UNION ALL
SELECT 'attachment',id,original_filename FROM attachments WHERE draft_id IS NULL
