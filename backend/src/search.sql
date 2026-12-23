SELECT s.kind,s.resource AS id,p.id AS project_id,p.name AS project,p.workspace_id,
 coalesce(r.title,m.title,a.original_filename) AS title,d.id AS document_id,
 r.product_version,d.folder_id,coalesce(d.status,m.status) AS status,r.revision_number,s.body AS excerpt
 FROM search_index s
 LEFT JOIN document_revisions h ON s.kind='revision' AND h.id=s.resource
 LEFT JOIN documents d ON d.id=coalesce(h.document_id,CASE WHEN s.kind='document' THEN s.resource END)
 LEFT JOIN document_revisions r ON r.id=coalesce(h.id,d.current_revision_id)
 LEFT JOIN memos m ON s.kind='memo' AND m.id=s.resource
 LEFT JOIN attachments a ON s.kind='attachment' AND a.id=s.resource
 JOIN projects p ON p.id=coalesce(d.project_id,m.project_id,a.project_id)
 JOIN effective_members b ON b.workspace_id=p.workspace_id AND b.user_id=?2
 WHERE (s.kind!='memo' OR m.status='inbox') AND {condition} AND p.deleted_at IS NULL AND d.deleted_at IS NULL
 AND (?3 IS NULL OR p.id IN (SELECT value FROM json_each(?3)))
 AND (?4 IS NULL OR p.workspace_id=?4) AND (?5 IS NULL OR p.id=?5)
 AND ((?6 IS NULL AND s.kind!='revision') OR s.kind=?6)
 AND (?7 IS NULL OR d.status=?7)
 AND (NOT ?14 OR s.kind IN ('memo','attachment') OR d.status='active')
 AND (?8 IS NULL OR EXISTS (SELECT 1 FROM json_each(d.tags) WHERE value=?8))
 AND (?11 IS NULL OR (p.id=?12 OR (s.kind='document' AND d.id IN (SELECT value FROM json_each(?11)))))
 AND NOT EXISTS (SELECT 1 FROM json_each(?16) word WHERE instr(lower(s.body),word.value)=0)
 ORDER BY lower(coalesce(r.title,m.title,a.original_filename))=lower(?17) DESC,
          lower(coalesce(r.title,m.title,a.original_filename))=lower(?1) DESC,
          instr(lower(coalesce(r.title,m.title,a.original_filename)),lower(?17))>0 DESC,
          instr(lower(coalesce(r.title,m.title,a.original_filename)),lower(?1))>0 DESC,
          (SELECT count(*) FROM json_each(?15) word
           WHERE instr(lower(coalesce(r.title,m.title,a.original_filename)),lower(word.value))>0) DESC,
          instr(lower(s.body),lower(?1))>0 DESC,
          {rank},p.id,s.kind,s.resource
 LIMIT ?13 OFFSET ?9
