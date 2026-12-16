SELECT s.id FROM document_shares s
JOIN document_revisions r ON r.id=s.revision_id
JOIN documents d ON d.id=r.document_id
JOIN projects p ON p.id=d.project_id
JOIN workspaces w ON w.id=p.workspace_id
JOIN users u ON u.id=s.created_by
JOIN effective_members m ON m.workspace_id=w.id AND m.user_id=u.id
WHERE w.sharing_enabled AND u.is_active AND u.deleted_at IS NULL
AND m.role IN ('owner','editor') AND d.deleted_at IS NULL
AND d.status != 'draft' AND p.deleted_at IS NULL
