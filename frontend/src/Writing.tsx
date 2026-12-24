import { Input, DatePicker, Select, NativeTextArea } from "./Fields";
import { KnowledgeTags } from "./KnowledgeTags";
import {
  attachmentLink,
  useAttachmentUpload,
  UploadStatus,
  type AttachmentUpload,
} from "./AttachmentUpload";
import { fieldError, fieldCount, points, limits } from "./fieldLimits";
import { MemoryHint } from "./ProjectMemory";
import { draftParams } from "./Drafts";
import { SearchReading, supportsHighlights } from "./SearchHighlight";
import { editorKey } from "./editorKeys";
import { DATE_MINUTE } from "./datetime";
import { Author } from "./Contributions";
import { useState, useRef, useEffect, useId } from "react";
import { useBlocker } from "react-router";
import {
  Typography,
  Dropdown,
  Button,
  Tag,
  Popconfirm,
  Modal,
  Alert,
  Segmented,
  Tabs,
  Timeline,
  Switch,
  Spin,
  message,
} from "antd";
import { PaperClipOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useEditorScroll } from "./useEditorScroll";
import { Preview } from "./Preview";
export { Preview } from "./Preview";
import { ReferencePicker, type Source } from "./ReferencePicker";
import { diffLines } from "diff";
import { RevisionOverview } from "./RevisionOverview";
import {
  date,
  statuses,
  folderOptions,
  act,
  request,
  query,
  ApiError,
  isUnavailable,
  report,
  useData,
  useDataQuery,
  useAttachmentRules,
  type Doc,
  type FileInfo,
  type Save,
  type Revision,
} from "./api";
import { onUploadRemoved, stripUpload } from "./localDrafts";
import type { Context } from "./Workspace";
import { linkTypes, linkLabel } from "./linkTypes";
/** 历史对比和编辑冲突共用快照，只有历史对比提供逐处导航。 */
function Diff({
  a,
  b,
  metadata = false,
}: {
  a: Save;
  b: Save;
  metadata?: boolean;
}) {
  /** 仅展示有差异的元数据，避免正文前出现重复信息。 */
  function snapshot(r: Save) {
    const lines = [r.title];
    if (a.product_version !== b.product_version)
      lines.push("产品版本：" + (r.product_version || "未填写"));
    if (a.effective_at !== b.effective_at)
      lines.push(
        "生效时间：" + (r.effective_at ? date(r.effective_at) : "未设置"),
      );
    if (a.change_summary !== b.change_summary)
      lines.push("变更摘要：" + (r.change_summary || "未填写"));
    if (metadata) {
      for (const [key, name] of [
        ["folder_id", "目录"],
        ["status", "状态"],
        ["tags", "标签"],
        ["links", "关联"],
      ] as const) {
        if (JSON.stringify(a[key]) !== JSON.stringify(b[key]))
          lines.push(name + "：" + JSON.stringify(r[key] ?? null));
      }
    }
    return [...lines, r.content].join("\n");
  }
  const parts = diffLines(snapshot(a), snapshot(b));
  const content = (
    <pre className="diff">
      {parts.map((s, i) => (
        <span
          key={i}
          className={s.added ? "added" : s.removed ? "removed" : ""}
        >
          <span className="diff-marker">
            {s.added ? "+" : s.removed ? "−" : ""}
          </span>
          <span>{s.value}</span>
        </span>
      ))}
    </pre>
  );
  return metadata ? (
    content
  ) : (
    <RevisionOverview parts={parts}>{content}</RevisionOverview>
  );
}
type EditProps = Context & { id: string; folder?: string };
export function Editor(props: EditProps) {
  const article = useDataQuery<Doc>(props.id ? "documents/" + props.id : "");
  if (props.id && article.isError)
    return <Alert type="error" title="无法读取文章及最新草稿" />;
  if (props.id && (!article.data || !article.isFetchedAfterMount))
    return <Spin />;
  return <Writing {...props} d={article.data} />;
}

/** 轻量编辑器可能只保存正文，其他未编辑的字段仍取自正式文章。 */
function initialForm(d: Doc, draft = d.draft): Save {
  return {
    title: d.title,
    content: d.content,
    status: d.status,
    folder_id: d.folder_id,
    base_folder_id: d.folder_id,
    tags: d.tags,
    links: d.links,
    product_version: d.product_version,
    effective_at: d.effective_at,
    change_summary: "",
    base_revision_id: d.current_revision_id,
    ...draft,
  };
}

/** 目录变化不会增加正文修订，需要独立核对草稿中已有的目录选择。 */
function staleDraft(doc: Doc) {
  const draft = doc.draft;
  return (
    draft &&
    (draft.base_revision_id !== doc.current_revision_id ||
      (draft.base_folder_id !== undefined &&
        draft.base_folder_id !== doc.folder_id))
  );
}

/** Chromium 会将主机名中的空格保留为 %20，服务端不接受这种主机名。 */
function validResourceUrl(value: string) {
  if (!/^https?:\/\/[^/\\\s]/i.test(value)) return false;
  try {
    const { hostname } = new URL(value);
    return hostname.length > 0 && !hostname.includes("%");
  } catch {
    return false;
  }
}

function Writing({
  space,
  d,
  go,
  id,
  docs,
  folders,
  folder,
  root,
  userId,
}: EditProps & { d?: Doc }) {
  const url = "documents/" + id;
  const draftKey = "knowtrace:" + userId + ":" + root + (folder || "");
  const uploadKey = draftKey + ":uploads";
  const [uploadId, setUploadId] = useState(() =>
    id ? null : sessionStorage.getItem(uploadKey),
  );
  const uploads = useAttachmentUpload(root, draftUploadId);
  const { uploading } = uploads;
  const [leaving, setLeaving] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [v, set] = useState<Save>(() =>
    d
      ? initialForm(d)
      : JSON.parse(sessionStorage.getItem(draftKey) || "null") || {
          title: "",
          content: "",
          status: "active",
          folder_id: folder || null,
          tags: [],
          links: [],
          product_version: "",
          change_summary: "",
          effective_at: null,
          base_revision_id: null,
        },
  );
  const meta = useRef(d?.draft_meta);
  const blocked = useRef(false);
  const lastSaved = useRef<Save | null>(null);
  const currentInput = useRef<Save | null>(null);
  const changed = useRef(new Set<string>());
  /** 只回传本次编辑涉及的元数据，避免正文编辑回滚其他端独立修改的关联。 */
  function payload(value: Save) {
    if (!id) return value;
    return Object.fromEntries(
      Object.entries(value).filter(
        ([key]) =>
          ["title", "content", "base_revision_id"].includes(key) ||
          changed.current.has(key) ||
          (key === "base_folder_id" && changed.current.has("folder_id")),
      ),
    );
  }

  useEffect(() => {
    if (id) return;
    return onUploadRemoved(userId, (project, upload) => {
      if (project === root)
        set((old) => ({ ...old, content: stripUpload(old.content, upload) }));
    });
  }, [id, root, userId]);

  const [note, noteSet] = useState(d?.draft ? "已载入个人草稿" : "");
  const [dirty, mark] = useState(false);
  const [saving, busy] = useState(false);
  const [latest, compare] = useState<Doc | undefined>(
    d && staleDraft(d) ? d : undefined,
  );
  /** 同一会话中的后续排队写入也要暂停，避免读取冲突后再次覆盖。 */
  async function handleFailure(error: unknown) {
    if (error instanceof ApiError && error.status === 409) {
      blocked.current = true;
      noteSet("有并发修改，已暂停自动保存");
      try {
        compare(await request<Doc>(url));
      } catch (e) {
        report(e);
        noteSet("重新读取失败，请保留本机内容后重试");
        blocked.current = false;
      }
    } else {
      noteSet("保存失败，请保留本机内容");
      report(error);
    }
  }

  const timer = useRef<number>(0);
  const pending = useRef(Promise.resolve());
  const urlErrorId = useId();
  const [urlError, setUrlError] = useState(false);
  const [link, setLink] = useState({
    name: "",
    url: "",
    type: "related",
    document_id: "",
  });
  const titleError = fieldError("文章标题", v.title);
  const tagError = v.tags.map((tag) => fieldError("标签", tag)).find(Boolean);
  const versionError = fieldError("产品版本号", v.product_version);
  const summaryError = fieldError("变更摘要", v.change_summary);
  const invalid = titleError || tagError || versionError || summaryError;
  const resourceError =
    !link.document_id && link.name && fieldError("资源名称", link.name);
  function update(delta: Partial<Save>) {
    Object.keys(delta).forEach((key) => changed.current.add(key));
    set((old) => ({ ...old, ...delta }));
    mark(true);
    noteSet("未保存");
  }
  /** 串行发送同一编辑器的快照，只有最新输入成功保存后才显示已保存。 */
  function flushDraft() {
    const body = payload(v);
    pending.current = pending.current
      .then(async () => {
        if (blocked.current || lastSaved.current === v) return;
        const saved = await request<NonNullable<Doc["draft_meta"]>>(
          url + "/draft" + draftParams(meta.current),
          "PUT",
          body,
        );
        meta.current = saved;
        lastSaved.current = v;
        query.setQueryData<Doc>([url], (old) =>
          old ? { ...old, draft: v, draft_meta: saved } : old,
        );
        if (currentInput.current === v) {
          mark(false);
          noteSet("个人草稿已保存");
        }
      })
      .catch(handleFailure);
    return pending.current;
  }
  /** 返回或进入目录前立即保存防抖期间的输入，失败时保留编辑器。 */
  async function saveBeforeLeaving() {
    if (!dirty) return true;
    if (invalid) {
      message.warning(invalid);
      return false;
    }
    if (latest || blocked.current) {
      message.warning("请先核对冲突并填写标题，当前修改尚未保存");
      return false;
    }
    clearTimeout(timer.current);
    busy(true);
    try {
      await flushDraft();
      return lastSaved.current === v && currentInput.current === v;
    } finally {
      busy(false);
    }
  }
  const catalog = useBlocker(
    ({ nextLocation }) =>
      uploading ||
      (nextLocation.pathname === "/catalog" &&
        (dirty ||
          saving ||
          (!id && !!(uploadId || sessionStorage.getItem(draftKey))))),
  );
  // 新建时沿用保留/放弃选择，已有文章则等待最新快照写入后再继续原导航。
  useEffect(() => {
    if (catalog.state !== "blocked") return;
    if (saving || uploading) {
      message.warning("请等待当前操作完成");
      catalog.reset();
    } else if (id) {
      void saveBeforeLeaving().then((saved) => {
        if (saved) catalog.proceed();
        else catalog.reset();
      });
    }
  }, [catalog]);
  /** 无论从哪个入口离开，都可在草稿对话框中取消导航。 */
  function keepEditing() {
    if (catalog.state === "blocked") catalog.reset();
    setLeaving(false);
  }
  /** 保留或放弃新建草稿后，回到发起操作时选择的页面。 */
  function leaveNewDraft() {
    if (catalog.state === "blocked") catalog.proceed();
    else go("library");
  }
  useEffect(() => {
    currentInput.current = v;
    if (!dirty || latest || saving || blocked.current) return;
    if (!id) {
      try {
        sessionStorage.setItem(draftKey, JSON.stringify(v));
        noteSet("草稿已保存在此标签页");
      } catch {
        noteSet("本地草稿保存失败");
      }
      return;
    }
    if (invalid) return;
    timer.current = window.setTimeout(() => void flushDraft(), 650);
    return () => clearTimeout(timer.current);
  }, [dirty, id, v, url, draftKey, latest, saving, invalid]);
  function clearLocalDraft() {
    sessionStorage.removeItem(draftKey);
    sessionStorage.removeItem(uploadKey);
  }
  async function discardDraft() {
    setDiscarding(true);
    try {
      if (uploadId)
        await request(root + "draft-attachments/" + uploadId, "DELETE");
      clearLocalDraft();
      void query.invalidateQueries();
      leaveNewDraft();
    } catch (error) {
      report(error);
    } finally {
      setDiscarding(false);
    }
  }
  /** 新建文章的所有批次复用同一草稿，编辑已有文章则直接归入项目。 */
  function draftUploadId() {
    let batch = uploadId;
    if (!id && !batch) {
      // getRandomValues also works on HTTP deployments in a private network.
      batch = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
      sessionStorage.setItem(uploadKey, batch);
      setUploadId(batch);
    }
    return batch;
  }
  async function save() {
    clearTimeout(timer.current);
    busy(true);
    try {
      await pending.current;
      if (blocked.current) return;
      const result = await request<Doc>(
        id
          ? url + draftParams(meta.current)
          : root + "documents" + (uploadId ? "?draft_id=" + uploadId : ""),
        id ? "PATCH" : "POST",
        payload(v),
      );
      mark(false);
      if (!id) clearLocalDraft();
      query.setQueryData(["documents/" + result.id], {
        ...result,
        backlinks: [],
      });
      go("doc/" + result.id);
      void query.invalidateQueries();
    } catch (e) {
      await handleFailure(e);
    } finally {
      busy(false);
    }
  }
  return (
    <>
      <div className="row wrap">
        <small>
          {id ? "编辑知识" : "新建知识"} · {note}
        </small>
        <div className="actions">
          <Button
            disabled={saving || uploading}
            onClick={async () => {
              if (
                !id &&
                (dirty || uploadId || sessionStorage.getItem(draftKey))
              )
                setLeaving(true);
              else if (id) {
                if (await saveBeforeLeaving()) go("doc/" + id);
              } else go("library");
            }}
          >
            返回
          </Button>
          <Modal
            title="保留这份草稿吗？"
            open={leaving || (!id && catalog.state === "blocked")}
            onCancel={keepEditing}
            closable={!discarding}
            keyboard={!discarding}
            mask={{ closable: !discarding }}
            footer={
              <div className="actions draft-actions">
                <Button danger loading={discarding} onClick={discardDraft}>
                  放弃草稿
                </Button>
                <Button disabled={discarding} onClick={keepEditing}>
                  继续编辑
                </Button>
                <Button
                  type="primary"
                  disabled={discarding || !sessionStorage.getItem(draftKey)}
                  onClick={leaveNewDraft}
                >
                  保留草稿
                </Button>
              </div>
            }
          >
            <p>保留后，可在当前标签页从同一目录继续编辑。</p>
            <p>放弃将清除草稿和本次上传且未被引用的附件，无法撤销。</p>
          </Modal>
          <Button
            type="primary"
            disabled={uploading || !!invalid || !!latest}
            loading={saving}
            onClick={save}
          >
            保存版本
          </Button>
        </div>
      </div>
      {id && <MemoryHint root={root} id={id} editing />}
      {latest && (
        <>
          <Alert
            type="warning"
            data-ui="draft-conflict"
            title={
              v.base_folder_id !== undefined &&
              latest.folder_id !== v.base_folder_id
                ? "文章已移动，请核对目录选择。确认后仍可调整目标目录。"
                : latest.current_revision_id !== v.base_revision_id
                  ? "文档已更新，请核对最新正文与本机内容。"
                  : "个人草稿已在其他设备更新、提交或放弃，请核对差异。"
            }
          />
          <Diff metadata a={initialForm(latest, null)} b={v} />
          {latest.draft && (
            <>
              <strong>服务器草稿与本机内容</strong>
              <Diff metadata a={initialForm(latest)} b={v} />
            </>
          )}
          <Button
            onClick={() => {
              meta.current = latest.draft_meta;
              blocked.current = false;
              changed.current.clear();
              set(initialForm(latest));
              mark(false);
              noteSet(latest.draft ? "已载入个人草稿" : "已载入最新正文");
              compare(staleDraft(latest) ? latest : undefined);
            }}
          >
            采用服务器内容
          </Button>
          <Button
            onClick={() => {
              meta.current = latest.draft_meta;
              blocked.current = false;
              // 未在本机修改的元数据沿用另一端的选择，不把过期关联带回新修订。
              const remote = initialForm(latest);
              if (
                remote.base_folder_id !== latest.folder_id ||
                changed.current.has("folder_id")
              ) {
                changed.current.add("folder_id");
              }
              const merged = {
                ...remote,
                ...payload(v),
                base_revision_id: latest.current_revision_id,
                base_folder_id: latest.folder_id,
              };
              set(merged);
              mark(true);
              noteSet("未保存");
              compare(undefined);
            }}
          >
            已核对，基于 R{latest.revision_number} 继续编辑
          </Button>
        </>
      )}
      <Input
        status={titleError && v.title ? "error" : undefined}
        className="title"
        variant="borderless"
        placeholder="输入知识标题"
        value={v.title}
        onChange={(e) => update({ title: e.target.value })}
      />
      {titleError && v.title ? (
        <Typography.Text type="danger" role="alert">
          {titleError}
        </Typography.Text>
      ) : (
        points(v.title.trim()) >= limits.文章标题 * 0.8 && (
          <small>
            {points(v.title.trim())}/{limits.文章标题}
          </small>
        )
      )}
      <div className="actions">
        <Select
          aria-label="知识目录"
          value={v.folder_id ?? ""}
          options={folderOptions(folders)}
          onChange={(x) => update({ folder_id: x || null })}
        />
        <Select
          value={v.status}
          options={Object.entries(statuses).map(([value, label]) => ({
            value,
            label,
          }))}
          onChange={(status) => update({ status })}
        />
        <KnowledgeTags
          docs={docs}
          invalid={!!tagError}
          value={v.tags}
          onChange={(tags) => update({ tags })}
        />
      </div>
      {tagError && (
        <Typography.Text type="danger" role="alert">
          {tagError}
        </Typography.Text>
      )}
      <KnowledgeEditor
        source={{ wid: space?.id || "", pid: root.split("/")[1], id }}
        value={v.content}
        onChange={(content) => update({ content })}
        uploads={uploads}
        saving={saving}
      />
      <div className="fields">
        <Input
          count={fieldCount("变更摘要")}
          status={summaryError ? "error" : undefined}
          placeholder="本次变更摘要（选填）"
          value={v.change_summary}
          onChange={(e) => update({ change_summary: e.target.value })}
        />
        <Input
          count={fieldCount("产品版本号")}
          status={versionError ? "error" : undefined}
          placeholder="产品版本"
          value={v.product_version}
          onChange={(e) => update({ product_version: e.target.value })}
        />
        <DatePicker
          aria-label="生效时间"
          placeholder="请选择生效时间"
          showTime={{ format: "HH:mm" }}
          format={DATE_MINUTE}
          value={v.effective_at ? dayjs(v.effective_at) : null}
          onChange={(time) =>
            update({
              effective_at: time?.startOf("minute").toISOString() ?? null,
            })
          }
        />
      </div>
      {(versionError || summaryError) && (
        <Typography.Text type="danger" role="alert">
          {summaryError || versionError}
        </Typography.Text>
      )}
      <details>
        <summary>知识与外部资源关联（{v.links.length}）</summary>
        {v.links.map((l, i) => (
          <p key={i}>
            {linkLabel(l.type)} · {l.name}
            <Button
              type="link"
              onClick={() =>
                update({ links: v.links.filter((_, j) => i !== j) })
              }
            >
              移除
            </Button>
          </p>
        ))}
        <div className="fields" style={{ alignItems: "flex-start" }}>
          <Select
            aria-label="关联类型"
            options={linkTypes}
            value={link.type}
            onChange={(type) => setLink({ ...link, type })}
          />
          <Select
            placeholder="选择知识"
            allowClear
            options={docs
              .filter((x) => x.id !== id)
              .map((x) => ({ value: x.id, label: x.title }))}
            value={link.document_id || undefined}
            onChange={(x) => {
              setUrlError(false);
              setLink({
                ...link,
                document_id: x || "",
                name: docs.find((d) => d.id === x)?.title || "",
              });
            }}
          />
          {!link.document_id && (
            <>
              <Input
                count={fieldCount("资源名称")}
                status={resourceError ? "error" : undefined}
                placeholder="资源名称"
                value={link.name}
                onChange={(e) => setLink({ ...link, name: e.target.value })}
              />
              {resourceError && (
                <Typography.Text type="danger" role="alert">
                  {resourceError}
                </Typography.Text>
              )}
              <div data-ui="resource-url">
                <Input
                  placeholder="https://"
                  value={link.url}
                  status={urlError ? "error" : undefined}
                  aria-invalid={urlError}
                  aria-describedby={urlError ? urlErrorId : undefined}
                  onChange={(e) => {
                    setUrlError(false);
                    setLink({ ...link, url: e.target.value });
                  }}
                />
                {urlError && (
                  <Typography.Text type="danger" role="alert" id={urlErrorId}>
                    请输入有效的 HTTP(S) 地址
                  </Typography.Text>
                )}
              </div>
            </>
          )}
          <Button
            disabled={
              !!resourceError ||
              !link.name.trim() ||
              (!link.url && !link.document_id)
            }
            onClick={() => {
              // 仅在校验通过后更新文章，避免错误地址进入自动保存的草稿。
              const url = link.url.trim();
              if (!link.document_id && !validResourceUrl(url)) {
                setUrlError(true);
                return;
              }
              update({
                links: [
                  ...v.links,
                  {
                    ...link,
                    name: link.name.trim(),
                    url: link.document_id ? null : url,
                    document_id: link.document_id || null,
                  },
                ],
              });
              setLink({ ...link, name: "", url: "", document_id: "" });
            }}
          >
            添加关联
          </Button>
        </div>
      </details>
    </>
  );
}
type HistoryProps = EditProps & { selected: string; searchTerm: string };

type Activity = {
  id: string;
  created_at: string;
  actor: string;
  created_by: string;
  avatar?: string | null;
  source: "web" | "token";
  changes: string[];
};

/** 按提交展示当时的关联名称，避免重新解析已删除的目标。 */
function ActivityLog({ id }: { id: string }) {
  const { data, error } = useDataQuery<Activity[]>(
    "documents/" + id + "/activity",
  );
  if (isUnavailable(error))
    return <Alert type="error" title="资源不存在或无权访问" />;
  if (error) return <Alert type="error" title="操作记录加载失败，请刷新重试" />;
  if (!data) return <Spin />;
  if (!data.length) return <p>暂无操作记录，后续变更将在这里显示。</p>;
  return (
    <section
      data-ui="activity-log"
      style={{ overflowWrap: "anywhere", paddingBlock: 16 }}
    >
      <Timeline
        items={data.map((row) => ({
          key: row.id,
          content: (
            <div data-slot="activity">
              <strong>
                <Author
                  name={row.actor}
                  id={row.created_by}
                  avatar={row.avatar}
                />
              </strong>{" "}
              <small>
                {date(row.created_at)} ·{" "}
                {row.source === "web" ? "网页" : "访问令牌（含 Skill）"}
              </small>
              {row.changes.map((change, index) => (
                <div key={index}>{change}</div>
              ))}
            </div>
          ),
        }))}
      />
    </section>
  );
}

/** 版本对比与操作记录独立加载，切换页签保留对比选项。 */
export function History(props: HistoryProps) {
  return (
    <section data-page="document-history">
      <Button onClick={() => props.go("doc/" + props.id)}>返回文档</Button>
      <h1>文章历史</h1>
      <Tabs
        key={props.id + props.selected}
        items={[
          {
            key: "versions",
            label: "版本历史",
            children: <Versions {...props} />,
          },
          {
            key: "activity",
            label: "操作记录",
            children: <ActivityLog id={props.id} />,
          },
        ]}
      />
    </section>
  );
}

/** 对比指定修订，保留原有的搜索定位与恢复入口。 */
function Versions({ searchTerm, id, selected, go, canEdit }: HistoryProps) {
  const heading = useRef<HTMLSpanElement>(null);
  const url = "documents/" + id;
  const { data: rows = [], error } = useDataQuery<Revision[]>(
    url + "/revisions",
  );
  const [left, setLeft] = useState(selected);
  const [right, setRight] = useState("");
  const a = left || rows[1]?.id || rows[0]?.id,
    b = right || rows[0]?.id;
  const first = useData<Revision>(a ? url + "/revisions/" + a : "");
  const last = useData<Revision>(b ? url + "/revisions/" + b : "");
  if (error)
    return (
      <Alert
        type="error"
        title={
          isUnavailable(error)
            ? "资源不存在或无权访问"
            : "版本历史加载失败，请刷新重试"
        }
      />
    );
  const choices = rows.map((r) => ({
    label: "R" + r.revision_number + " · " + r.title,
    value: r.id,
  }));
  return (
    <>
      <div className="actions revision-compare">
        <Select options={choices} value={a} onChange={setLeft} /> 对比{" "}
        <Select options={choices} value={b} onChange={setRight} />
      </div>
      {first && last && (
        <>
          <Diff key={first.id + ":" + last.id} a={first} b={last} />
          <details open={!!selected}>
            <summary>
              查看 R{first.revision_number} 正文
              {searchTerm && supportsHighlights() && (
                <>
                  {" "}
                  · <span ref={heading}>{first.title}</span>
                </>
              )}
            </summary>
            <SearchReading
              key={a + ":" + searchTerm}
              term={searchTerm}
              title={heading}
            >
              <Preview text={first.content} />
            </SearchReading>
          </details>
        </>
      )}
      <div className="revision-list">
        <table aria-label="历史版本列表">
          <thead>
            <tr>
              <th>版本与标题</th>
              <th>变更摘要</th>
              <th>产品版本</th>
              <th>提交人 / 时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="entryRow">
                <td>
                  <button onClick={() => setLeft(r.id)}>
                    R{r.revision_number} · {r.title}
                  </button>
                </td>
                <td data-label="变更摘要">{r.change_summary || "—"}</td>
                <td data-label="产品版本">{r.product_version || "—"}</td>
                <td>
                  <Author id={r.created_by} name={r.author} avatar={r.avatar} />
                  <br />
                  <small>{date(r.created_at)}</small>
                </td>
                <td>
                  {r.id === rows[0].id && <Tag color="green">当前版本</Tag>}
                  {canEdit && r.id !== rows[0].id && (
                    <Popconfirm
                      title="将此版本恢复为新版本？"
                      onConfirm={() =>
                        act(
                          url + "/restore",
                          "POST",
                          { revision_id: r.id, base_revision_id: rows[0].id },
                          () => go("doc/" + id),
                        )
                      }
                    >
                      <Button>恢复版本</Button>
                    </Popconfirm>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const diagrams = [
  {
    key: "flow",
    label: "流程图",
    source:
      "flowchart LR\n  A[提交申请] --> B{审核通过？}\n  B -->|是| C[完成]\n  B -->|否| A",
  },
  {
    key: "swim",
    label: "泳道图",
    source: `swimlane-beta TB
  subgraph 产品
    A[提出需求]
  end
  subgraph 开发
    B[实现功能]
  end
  subgraph 测试
    C[验证功能]
  end
  A --> B --> C`,
  },
  {
    key: "sequence",
    label: "时序图",
    source:
      "sequenceDiagram\n  用户->>系统: 提交申请\n  系统-->>用户: 返回结果",
  },
];

/** 按选择顺序拼接引用，跳过尚未成功的文件。 */
function attachmentLinks(files: (FileInfo | undefined)[]) {
  return files
    .flatMap((file) => (file ? [attachmentLink(file)] : []))
    .join("\n");
}

export function KnowledgeEditor({
  source,
  value,
  onChange,
  uploads,
  saving,
}: {
  source: Source;
  value: string;
  onChange: (markdown: string) => void;
  uploads: AttachmentUpload;
  saving: boolean;
}) {
  const rules = useAttachmentRules();
  const [mode, modeSet] = useState("编辑");
  const [sync, setSync] = useState(true);
  const releaseTab = useRef(false);
  const editor = useEditorScroll(value, mode, sync);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [range, setRange] = useState<{ start: number; end: number }>();
  function pick(
    start = ref.current?.selectionStart ?? value.length,
    end = ref.current?.selectionEnd ?? start,
  ) {
    if (mode === "预览") modeSet("分屏");
    setRange({ start, end });
  }
  function insertReference(markdown: string) {
    if (!range) return;
    onChange(value.slice(0, range.start) + markdown + value.slice(range.end));
    setRange(undefined);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(
        range.start + markdown.length,
        range.start + markdown.length,
      );
    });
  }
  function insert(before: string, after = "") {
    const el = ref.current;
    const a = el?.selectionStart ?? value.length,
      b = el?.selectionEnd ?? a;
    const current = el?.value ?? value;
    onChange(
      current.slice(0, a) +
        before +
        current.slice(a, b) +
        after +
        current.slice(b),
    );
    el?.focus();
    requestAnimationFrame(() =>
      el?.setSelectionRange(a + before.length, b + before.length),
    );
  }
  const latestText = useRef(value);
  useEffect(() => {
    latestText.current = value;
  }, [value]);
  /** 在上传结束时读取实时正文，避免覆盖等待期间的输入。仅在原引用块完整时按原序补齐失败项。 */
  async function upload(files?: File[]) {
    if (saving || uploads.uploading) {
      message.warning("请等待当前操作完成");
      return;
    }
    try {
      const result = await uploads.start(files);
      if (!result) return;
      const el = ref.current;
      const current = el?.value ?? latestText.current;
      const old = attachmentLinks(result.before);
      const at = old ? current.indexOf(old) : -1;
      if (at >= 0 && current.lastIndexOf(old) === at) {
        const links = attachmentLinks(result.results);
        onChange(current.slice(0, at) + links + current.slice(at + old.length));
        return;
      }
      const cursor = el?.selectionStart ?? current.length;
      const left = current.slice(0, cursor),
        right = current.slice(cursor);
      const block =
        (left && !left.endsWith("\n") ? "\n" : "") +
        attachmentLinks(result.added) +
        (right && !right.startsWith("\n") ? "\n" : "");
      onChange(left + block + right);
      const end = cursor + block.length;
      requestAnimationFrame(() => el?.setSelectionRange(end, end));
    } catch (error) {
      report(error);
    }
  }
  return (
    <>
      <UploadStatus
        batch={uploads}
        retry={() => void upload()}
        disabled={saving}
      />
      <div className="row toolbar wrap">
        <div className="actions">
          {[
            ["标题", "## ", ""],
            ["B", "**", "**"],
            ["斜体", "*", "*"],
            ["列表", "- ", ""],
            ["代码", "`", "`"],
            ["链接", "[", "](https://)"],
          ].map(([label, a, b]) => (
            <Button type="text" key={label} onClick={() => insert(a, b)}>
              {label}
            </Button>
          ))}
          <Button
            type="text"
            title="引用文章（输入 [[）"
            onClick={() => pick()}
          >
            引用
          </Button>
          {range && (
            <ReferencePicker
              source={source}
              selection={value.slice(range.start, range.end)}
              close={() => setRange(undefined)}
              insert={insertReference}
            />
          )}
          <Dropdown
            trigger={["click"]}
            menu={{
              items: diagrams.map(({ key, label, source }) => ({
                key,
                label,
                onClick: () => {
                  if (mode === "预览") modeSet("分屏");
                  insert("\n\n```mermaid\n" + source + "\n```\n", "");
                },
              })),
            }}
          >
            <Button type="text" title="插入 Mermaid 图表">
              图表 ▾
            </Button>
          </Dropdown>
          <label className="upload" title={rules?.hint}>
            <PaperClipOutlined /> 附件
            <input
              type="file"
              multiple
              data-ui="editor-attachment-input"
              disabled={uploads.uploading || saving}
              accept={rules?.accept}
              hidden
              onChange={(e) => {
                void upload(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </label>
        </div>
        <div className="actions">
          {mode === "分屏" && (
            <label className="scroll-toggle">
              <Switch
                size="small"
                aria-label="同步滚动"
                checked={sync}
                onChange={setSync}
              />
              同步滚动
            </label>
          )}
          <Segmented
            options={["编辑", "分屏", "预览"]}
            value={mode}
            onChange={modeSet}
          />
        </div>
      </div>
      <div className="editor" ref={editor}>
        {mode !== "预览" && (
          <NativeTextArea
            ref={ref}
            placeholder="使用 Markdown 记录知识，支持粘贴截图…"
            value={value}
            aria-description="Tab 缩进，Shift + Tab 减少缩进。按 Esc 后可用 Tab 离开编辑区。"
            onBlur={() => {
              releaseTab.current = false;
            }}
            onKeyDown={(e) => {
              if (
                e.nativeEvent.isComposing ||
                e.keyCode === 229 ||
                e.altKey ||
                e.ctrlKey ||
                e.metaKey
              )
                return;
              if (e.key === "Shift") return;
              const release = releaseTab.current;
              releaseTab.current = e.key === "Escape";
              if (e.key === "Tab" && release) return;
              const el = e.currentTarget;
              const { selectionStart, selectionEnd, selectionDirection } = el;
              const edit = editorKey(
                el.value,
                selectionStart,
                selectionEnd,
                e.key,
                e.shiftKey,
              );
              if (!edit && e.key !== "Tab") return;
              e.preventDefault();
              if (!edit) return;
              el.setSelectionRange(edit.from, edit.to);
              // Native editing keeps the change in the browser's undo stack.
              const command = edit.text ? "insertText" : "delete";
              if (!document.execCommand?.(command, false, edit.text)) {
                el.setRangeText(edit.text, edit.from, edit.to, "end");
                onChange(el.value);
              }
              el.setSelectionRange(edit.start, edit.end, selectionDirection);
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                void upload(files);
              }
            }}
            onChange={(e) => {
              const { value: next, selectionStart: end } = e.target;
              if (
                next.length === value.length + 1 &&
                next.slice(end - 2, end) === "[[" &&
                (e.nativeEvent as InputEvent).data === "["
              ) {
                onChange(next.slice(0, end - 2) + next.slice(end));
                pick(end - 2, end - 2);
              } else onChange(next);
            }}
          />
        )}
        {mode !== "编辑" && <Preview text={value} editor />}
      </div>
    </>
  );
}
