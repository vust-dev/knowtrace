-- ?1 is the contributor, ?2 is the viewer. Both must still have access.
WITH visible AS (
    SELECT p.id FROM projects p
    JOIN effective_members a ON a.workspace_id=p.workspace_id AND a.user_id=?1
    JOIN effective_members b ON b.workspace_id=p.workspace_id AND b.user_id=?2
    WHERE p.deleted_at IS NULL
), events AS (
    SELECT e.*,date(at_time,'+8 hours') day FROM contribution_events e
    JOIN visible v ON v.id=e.project_id WHERE actor=?1
), days AS (
    SELECT day,count(DISTINCT document_id)+count(memo_id) n FROM events GROUP BY day
), citing_documents AS (
    SELECT DISTINCT src.id,src.creator FROM document_citations c
    JOIN published_documents src ON src.id=c.source_id
    JOIN published_documents dst ON dst.id=c.target_id
    WHERE dst.creator=?1 AND src.project_id IN visible AND dst.project_id IN visible
), recent AS (
    SELECT * FROM events ORDER BY at_time DESC LIMIT 10
)
SELECT count(*) FILTER(WHERE revision=1) created,
       count(revision) revisions,
       count(DISTINCT document_id) FILTER(WHERE revision>1) maintained,
       count(DISTINCT document_id) FILTER(WHERE creator<>?1) collaborated,
       (SELECT count(*) FROM days) active_days,
       (SELECT coalesce(max(duration),0) FROM (
          SELECT cast(julianday(max(at_time))-julianday(min(at_time)) AS INTEGER) duration
          FROM events WHERE document_id IS NOT NULL GROUP BY document_id
       )) maintained_days,
       (SELECT count(*) FROM memos m JOIN visible v ON m.project_id=v.id
          JOIN published_documents d ON m.document_id=d.id WHERE m.converted_by=?1) converted,
       (SELECT count(*) FROM citing_documents) cited,
       (SELECT count(*) FROM citing_documents WHERE creator<>?1) cited_by_others,
       (SELECT count(DISTINCT dst.id) FROM document_citations c
          JOIN published_documents src ON src.id=c.source_id
          JOIN published_documents dst ON dst.id=c.target_id
          WHERE src.creator=?1 AND src.project_id IN visible AND dst.project_id IN visible) referenced,
       (SELECT count(*) FROM document_feedback f JOIN published_documents d ON d.id=f.document_id
          WHERE f.user_id=?1 AND d.project_id IN visible) reviewed,
       (SELECT count(*) FROM document_feedback f JOIN published_documents d ON d.id=f.document_id
          WHERE d.creator=?1 AND f.vote='helpful' AND d.project_id IN visible) helpful,
       (SELECT json_group_object(day,n) FROM days WHERE day BETWEEN date('now','+8 hours','-364 days')
          AND date('now','+8 hours')) heatmap,
       (SELECT json_group_array(json_object('title',title,'at',at_time,'revision',revision,
          'document_id',document_id,'memo_id',memo_id)) FROM recent) recent
FROM events
