-- 只按稳定账号 ID 选取白名单事件。原始 target、context 和请求信息不进入个人视图。
WITH mine AS (
    SELECT a.id,a.created_at,a.action,a.target_id,a.revision_id,
           coalesce(a.source_kind,'unknown') AS source,
           CASE WHEN a.source_kind='token' THEN a.source_token_id END AS token_id,
           CASE WHEN a.source_kind='token' THEN a.source_token_name END AS token_name,
           CASE WHEN a.action='login' THEN a.client_ip END AS client_ip,
           types.value AS kind
    FROM audit_logs a JOIN json_each(?2) types ON types.key=a.action
    WHERE a.actor_id=?1 AND coalesce(a.audit_only,0)=0
      AND (?3='' OR a.action=?3)
      AND (?4='' OR coalesce(a.source_kind,'unknown')=?4)
      AND (?5='' OR (a.source_kind='token' AND a.source_token_id=?5))
      AND (?6='' OR a.created_at>=?6) AND (?7='' OR a.created_at<?7)
      AND (?8='all' OR (?8='login' AND a.action='login') OR (?8='agent' AND a.source_kind='token'))
), resolved AS (
    SELECT m.id,m.created_at,m.action,m.source,m.token_id,m.token_name,m.client_ip,m.kind,
           CASE WHEN m.kind='account' THEN '本人账号'
                WHEN m.kind='token' THEN t.name
                WHEN e.user_id IS NOT NULL THEN
                  CASE m.kind WHEN 'workspace' THEN w.name WHEN 'project' THEN p.name
                       WHEN 'folder' THEN f.name WHEN 'memo' THEN b.title WHEN 'room' THEN r.name
                       WHEN 'attachment' THEN a.original_filename ELSE title.title END
           END AS target,
           CASE WHEN e.user_id IS NOT NULL THEN p.id END AS project_id,
           CASE WHEN e.user_id IS NOT NULL THEN p.name END AS project_name,
           CASE WHEN e.user_id IS NOT NULL THEN d.id END AS document_id,
           CASE WHEN e.user_id IS NOT NULL THEN fixed.id END AS revision_id
      FROM mine m
      LEFT JOIN access_tokens t ON m.kind='token' AND t.id=m.target_id AND t.user_id=?1
      LEFT JOIN knowledge_folders f ON m.kind='folder' AND f.id=m.target_id
      LEFT JOIN memos b ON m.kind='memo' AND b.id=m.target_id
      LEFT JOIN rooms r ON m.kind='room' AND r.id=m.target_id
      LEFT JOIN attachments a ON m.kind='attachment' AND a.id=m.target_id AND a.draft_id IS NULL
      LEFT JOIN document_shares s ON m.kind='share' AND s.id=m.target_id
      LEFT JOIN document_revisions ref ON ref.id=CASE m.kind WHEN 'share' THEN s.revision_id WHEN 'revision' THEN m.target_id END
      LEFT JOIN documents d ON d.id=CASE WHEN m.kind='document' THEN m.target_id ELSE ref.document_id END AND d.deleted_at IS NULL
      LEFT JOIN document_revisions title ON title.id=d.current_revision_id AND title.document_id=d.id
      LEFT JOIN document_revisions fixed ON fixed.id=coalesce(ref.id,m.revision_id) AND fixed.document_id=d.id
      LEFT JOIN projects p ON p.id=CASE WHEN m.kind='project' THEN m.target_id
           ELSE coalesce(d.project_id,f.project_id,b.project_id,r.project_id,a.project_id) END AND p.deleted_at IS NULL
      LEFT JOIN workspaces w ON w.id=CASE WHEN m.kind='workspace'
           THEN substr(m.target_id,1,instr(m.target_id||'/','/')-1) ELSE p.workspace_id END
      LEFT JOIN effective_members e ON e.workspace_id=w.id AND e.user_id=?1
)
SELECT * FROM resolved
 WHERE (?9='' OR project_id=?9) AND (?10='' OR instr(lower(target),lower(?10))>0)
