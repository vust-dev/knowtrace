import { Input, Select } from "./Fields";
import {
  attachmentLink,
  useAttachmentUpload,
  UploadStatus,
} from "./AttachmentUpload";
import { useSearchParams } from "react-router";
import { fieldRule, fieldCount } from "./fieldLimits";
import { useResultHighlights } from "./SearchHighlight";
import { copyReference } from "./clipboard";
import { FileOutlined } from "@ant-design/icons";
import { useState, useRef, type ComponentRef } from "react";
import {
  Button,
  Form,
  Image,
  Segmented,
  Tag,
  Empty,
  Popconfirm,
  Modal,
  message,
} from "antd";
import {
  api,
  act,
  date,
  useData,
  useSharedQuery,
  useAttachmentRules,
  statuses,
  type Doc,
  type FileInfo,
  type Memo,
} from "./api";
import { localDrafts, removeDraftUpload } from "./localDrafts";
import type { Context } from "./Workspace";

type PanelProps = Context & { heading: React.ReactNode };
/** 分开呈现待整理和已归档的项目备忘，转换成功后跳转到目标文章。 */
export function Memos({ root, canEdit, docs, go, heading }: PanelProps) {
  const [status, setStatus] = useState<Memo["status"]>("inbox");
  const all = useData<Memo[]>(root + "memos?status=all") || [];
  const rows = all.filter((item) => item.status === status);
  const archived = all.filter((item) => item.status === "archived").length;
  const [memo, setMemo] = useState<Partial<Memo>>();
  const [target, setTarget] = useState<string>();
  const [convert, setConvert] = useState<Memo>();
  return (
    <div data-page="memos">
      <div className="row wrap">
        {heading}
        {canEdit && (
          <Button type="primary" onClick={() => setMemo({})}>
            新建备忘
          </Button>
        )}
      </div>
      <div className="actions" data-ui="memo-filter">
        <Segmented<Memo["status"]>
          value={status}
          onChange={setStatus}
          options={[
            { value: "inbox", label: `待整理 ${all.length - archived}` },
            { value: "archived", label: `已归档 ${archived}` },
          ]}
        />
      </div>
      {!rows.length && (
        <Empty
          description={
            status === "inbox" ? "没有待整理的备忘" : "还没有已归档的备忘"
          }
        />
      )}
      {rows.map((m) => (
        <section className="entryRow" data-ui="memo-entry" key={m.id}>
          <div className="row">
            <h3>{m.title}</h3>
            <small>{date(m.updated_at)}</small>
          </div>
          <p className="plain">{m.content}</p>
          {canEdit && (
            <div className="actions" data-slot="memo-actions">
              <Button onClick={() => setMemo(m)}>编辑</Button>
              {m.status === "inbox" && (
                <Button
                  onClick={() => {
                    setConvert(m);
                    setTarget(undefined);
                  }}
                >
                  转为文章
                </Button>
              )}
              <Button
                onClick={() =>
                  act("memos/" + m.id, "PATCH", {
                    title: m.title,
                    content: m.content,
                    status: m.status === "archived" ? "inbox" : "archived",
                  })
                }
              >
                {m.status === "archived" ? "恢复待整理" : "归档"}
              </Button>
              <Popconfirm
                title="彻底删除这条备忘？"
                description="项目成员将无法再查看这条备忘，删除后无法恢复。"
                okText="彻底删除"
                okButtonProps={{ danger: true }}
                onConfirm={() => act("memos/" + m.id, "DELETE")}
              >
                <Button danger>删除</Button>
              </Popconfirm>
            </div>
          )}
        </section>
      ))}
      <Modal
        open={!!memo}
        destroyOnHidden
        title={memo?.id ? "编辑备忘" : "新建备忘"}
        footer={null}
        onCancel={() => setMemo(undefined)}
      >
        <Form
          initialValues={memo}
          onFinish={(v) =>
            act(
              memo?.id ? "memos/" + memo.id : root + "memos",
              memo?.id ? "PATCH" : "POST",
              { ...v, status: memo?.status ?? "inbox" },
              () => {
                if (!memo?.id) setStatus("inbox");
                setMemo(undefined);
              },
            )
          }
        >
          <Form.Item name="title" rules={[fieldRule("备忘标题")]}>
            <Input count={fieldCount("备忘标题")} placeholder="备忘标题" />
          </Form.Item>
          <Form.Item name="content" rules={[{ required: true }]}>
            <Input.TextArea rows={7} placeholder="记录想法…" />
          </Form.Item>
          <Button htmlType="submit" type="primary">
            保存备忘
          </Button>
        </Form>
      </Modal>
      <Modal
        title="转为文章"
        open={!!convert}
        onCancel={() => setConvert(undefined)}
        onOk={() =>
          act<Doc>(
            "memos/" + convert?.id + "/convert",
            "POST",
            {
              document_id: target,
              base_revision_id: docs.find((d) => d.id === target)
                ?.current_revision_id,
            },
            (d) => go("doc/" + d.id),
          )
        }
      >
        <p>
          默认创建新文章，也可以追加到已有文章末尾。保存成功后将自动删除原备忘。
        </p>
        <Select
          style={{ width: "100%" }}
          allowClear
          placeholder="新建文章"
          value={target}
          onChange={setTarget}
          options={docs.map((d) => ({ value: d.id, label: d.title }))}
        />
      </Modal>
    </div>
  );
}

export function Files({ root, userId, owner, canEdit, heading }: PanelProps) {
  const rules = useAttachmentRules();
  const batch = useAttachmentUpload(root);
  const [showDraft, setDraft] = useState(false);
  const draft = canEdit && showDraft;
  const manual = useRef<ComponentRef<typeof Input.TextArea>>(null);
  const [reference, setReference] = useState("");
  const files =
    useData<FileInfo[]>(root + "attachments" + (draft ? "?draft=true" : "")) ||
    [];
  function deleteFile(id: string) {
    if (
      !draft &&
      localDrafts(userId, root).some(({ draft }) =>
        JSON.stringify(draft).includes(id),
      )
    ) {
      message.warning("当前标签页的草稿仍在使用该附件");
      return;
    }
    return act("attachments/" + id, "DELETE", undefined, () => {
      if (!draft) return;
      removeDraftUpload(userId, root, id);
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("knowtrace:uploads:" + userId);
        channel.postMessage({ root, id });
        channel.close();
      }
    });
  }
  async function copy(text: string) {
    if (await copyReference(text)) message.success("已复制 Markdown");
    else setReference(text);
  }
  return (
    <>
      <div className="row wrap" data-ui="attachment-header">
        {heading}
        {canEdit && (
          <label
            className="upload"
            style={{ visibility: draft ? "hidden" : "visible" }}
          >
            上传附件
            <input
              hidden
              type="file"
              accept={rules?.accept}
              aria-describedby={rules ? "attachment-hint" : undefined}
              multiple
              data-ui="project-attachment-input"
              disabled={draft || batch.uploading}
              onChange={(e) => {
                void batch.start(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      {canEdit && (
        <Segmented
          data-ui="attachment-tabs"
          disabled={batch.uploading}
          value={draft ? "draft" : "project"}
          options={[
            { label: "项目附件", value: "project" },
            { label: "我的草稿附件", value: "draft" },
          ]}
          onChange={(value) => setDraft(value === "draft")}
        />
      )}
      {canEdit && (
        <p className="muted" id="attachment-hint">
          {draft
            ? "仅自己可见。删除附件会同时移除草稿中对应的图片或文件链接。"
            : rules?.hint}
        </p>
      )}
      {canEdit && !draft && (
        <UploadStatus batch={batch} retry={() => void batch.start()} />
      )}
      {!files.length && (
        <Empty description={draft ? "暂无草稿附件" : "暂无附件"} />
      )}
      <div className="attachment-grid">
        {files.map((a) => {
          const url = api + "attachments/" + a.id + "/content";
          const image = a.content_type.startsWith("image/");
          return (
            <section className="attachment-card" key={a.id}>
              <div className="attachment-thumb">
                {image ? (
                  <Image
                    src={url + "?preview=640"}
                    alt={a.original_filename}
                    loading="lazy"
                    width="100%"
                    height="100%"
                    styles={{ image: { objectFit: "contain" } }}
                    preview={{ cover: "放大查看", src: url }}
                  />
                ) : (
                  <a href={url} title="下载附件">
                    <FileOutlined />
                    {a.original_filename.split(".").pop()?.toUpperCase()}
                  </a>
                )}
              </div>
              <div className="attachment-info">
                <a
                  className="attachment-name"
                  title={a.original_filename}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {a.original_filename}
                </a>
                <small>
                  {Math.ceil(a.size / 1024)} KB · {date(a.created_at)}
                </small>
                <div className="row" data-ui="attachment-actions">
                  <Button
                    size="small"
                    data-ui="download-attachment"
                    href={url}
                    download={a.original_filename}
                  >
                    下载
                  </Button>
                  {canEdit && !draft && (
                    <Button
                      size="small"
                      data-ui="copy-attachment-reference"
                      onClick={() => copy(attachmentLink(a, url))}
                    >
                      复制引用
                    </Button>
                  )}
                  {canEdit && (owner || a.created_by === userId) && (
                    <Popconfirm
                      title={
                        draft
                          ? "删除附件并移除草稿中的对应链接？"
                          : "删除未引用的附件？"
                      }
                      onConfirm={() => deleteFile(a.id)}
                    >
                      <Button size="small" danger data-ui="delete-attachment">
                        删除
                      </Button>
                    </Popconfirm>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>
      <Modal
        title="复制 Markdown 引用"
        open={canEdit && !!reference}
        afterOpenChange={(open) => {
          if (open) manual.current?.focus({ cursor: "all" });
        }}
        footer={null}
        onCancel={() => setReference("")}
      >
        <p>浏览器未能自动复制，请手动复制以下内容。</p>
        <Input.TextArea
          ref={manual}
          readOnly
          value={reference}
          autoSize
          onFocus={(e) => e.target.select()}
        />
      </Modal>
    </>
  );
}

const sourceNames: Record<string, string> = {
  public: "公共项目",
  project: "关联项目",
  folder: "关联目录",
  document: "关联文章",
  entry: "关联记忆",
  memory: "共享记忆",
};

type Hit = {
  folder_path?: string;
  product_version?: string;
  sources?: { kind: string }[];
  id: string;
  title: string;
  excerpt: string;
  project: string;
  project_id: string;
  workspace_id: string;
  kind: string;
  document_id: string;
  revision_number: number;
};
export function Search({
  pid,
  q,
  navigate,
}: {
  pid: string;
  q: string;
  navigate: (
    s: string,
    target: { wid: string; pid: string; searchTerm?: string },
  ) => void;
}) {
  const [url, setUrl] = useSearchParams();
  const scope = url.get("scope") || "all";
  const page = Math.max(0, Number.parseInt(url.get("page") || "0", 10) || 0);
  const params = new URLSearchParams({ q });
  for (const key of ["kind", "tag", "status"]) {
    const value = url.get(key);
    if (value) params.set(key, value);
  }
  if (scope !== "all") {
    params.set("scope", scope === "project" ? "current" : scope);
    params.set("project_id", pid);
    params.set("offset", String(page * 10));
  }
  const { data, isError } = useSharedQuery<Hit[]>(q ? "search?" + params : "");
  const hits = data ?? [];
  const resultRef = useResultHighlights(q, hits);
  const kinds: Record<string, string> = {
    document: "文章",
    revision: "历史版本",
    memo: "备忘录",
    attachment: "附件",
  };
  function filter(key: string, value: string) {
    const next = new URLSearchParams(url);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setUrl(next, { replace: true });
  }
  return (
    <>
      <h1>搜索 “{q}”</h1>
      <p data-ui="search-syntax">
        用空格分隔多个必含词，用英文双引号查找完整短语，如{" "}
        <code>附件 &quot;原件回收&quot;</code>。
      </p>
      <div className="actions">
        <Select
          value={scope}
          aria-label="检索范围"
          onChange={(v) => filter("scope", v)}
          options={[
            { value: "all", label: "全部空间" },
            { value: "workspace", label: "当前空间" },
            { value: "project", label: "当前项目" },
            { value: "related", label: "当前项目及关联知识" },
            { value: "public", label: "工作空间公共知识" },
          ]}
        />
        {[
          ["kind", "内容类型", kinds],
          ["status", "知识状态", statuses],
        ].map(([key, name, items]) => (
          <Select
            key={String(key)}
            value={url.get(String(key)) || undefined}
            placeholder={String(name)}
            allowClear
            options={Object.entries(items).map(([value, label]) => ({
              value,
              label,
            }))}
            onChange={(x) => filter(String(key), x)}
          />
        ))}
        <Input
          style={{ width: 150 }}
          value={url.get("tag") || ""}
          placeholder="按标签筛选"
          onChange={(e) => filter("tag", e.target.value)}
        />
      </div>
      {isError && <Empty description="检索失败，请检查权限或网络" />}
      {data && !hits.length && <Empty description="没有找到匹配内容" />}
      <div ref={resultRef}>
        {scope !== "all" && (page > 0 || hits.length === 10) && (
          <div className="actions">
            <Button
              disabled={!page}
              onClick={() => filter("page", String(page - 1))}
            >
              上一页
            </Button>
            <span>第 {page + 1} 页</span>
            <Button
              disabled={hits.length < 10}
              onClick={() => filter("page", String(page + 1))}
            >
              下一页
            </Button>
          </div>
        )}
        {hits.map((h) => (
          <section key={h.id} className="entryRow" data-ui="search-result">
            <div data-slot="result-heading">
              <button
                onClick={() => {
                  if (h.kind === "attachment")
                    window.open(
                      api + "attachments/" + h.id + "/content",
                      "_blank",
                      "noopener",
                    );
                  else
                    navigate(
                      h.kind === "memo"
                        ? "memos"
                        : h.kind === "revision"
                          ? "history/" + h.document_id + "?revision=" + h.id
                          : "doc/" + h.id,
                      {
                        wid: h.workspace_id,
                        pid: h.project_id,
                        searchTerm: h.kind === "memo" ? undefined : q,
                      },
                    );
                }}
              >
                <span data-search-text>{h.title}</span>{" "}
                {h.revision_number && "· R" + h.revision_number}
              </button>
              <Tag data-slot="result-kind">{kinds[h.kind]}</Tag>
            </div>
            <small data-slot="result-meta">
              <span>项目：{h.project}</span>
              {(h.kind === "document" || h.kind === "revision") &&
                h.folder_path && <span>路径：{h.folder_path}</span>}
              {h.product_version && <span>版本：{h.product_version}</span>}
              {!!h.sources?.length && (
                <span>
                  {h.project_id !== pid && "共享只读 · "}
                  {h.sources
                    .map((source) => sourceNames[source.kind])
                    .join("、")}
                </span>
              )}
            </small>
            <p data-search-text>{h.excerpt}</p>
          </section>
        ))}
      </div>
    </>
  );
}
