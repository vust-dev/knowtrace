/** 个人批注的汇总、编辑与处理操作。私有查询离开页面后立即释放。 */
import { useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Button,
  Empty,
  Input,
  Pagination,
  Popconfirm,
  Select,
  Spin,
  Tag,
  Segmented,
  Alert,
} from "antd";
import { date, query, request, report } from "./api";
import { annotationColor, type Anchor } from "./annotationAnchor";
import "./annotations.css";

type Source = {
  workspace_id: string;
  workspace_name: string;
  project_id: string;
  project_name: string;
  document_id: string;
  title: string;
};
export type Annotation = Anchor &
  Partial<Source> & {
    id: string;
    version: number;
    content: string;
    updated_at: string;
    revision_number: number | null;
    status: "pending" | "resolved";
    source: "visible" | "deleted" | "hidden";
  };
type Inbox = {
  items: Annotation[];
  sources: Source[];
  total: number;
  page: number;
};

/** 重新聚焦时复核来源权限，取消请求时同时中止网络读取。 */
export function useAnnotations<T>(path: string) {
  return useQuery({
    queryKey: ["annotations", path],
    queryFn: ({ signal }) => request<T>(path, "GET", undefined, signal),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
}

/** 导航只请求计数，避免预载批注内容。 */
export function PendingCount() {
  const { data } = useAnnotations<{ pending: number }>(
    "annotations?summary=true",
  );
  return data?.pending ? (
    <span className="annotation-count" data-ui="pending-count">
      {data.pending}
    </span>
  ) : null;
}

/** 操作后只刷新个人批注，不重新加载正文或重置滚动位置。 */
async function save(path: string, method: string, body: unknown) {
  try {
    await request(path, method, body);
    return true;
  } catch (error) {
    report(error);
    return false;
  } finally {
    await query.invalidateQueries({ queryKey: ["annotations"] });
  }
}

/** 在内网 HTTP 下也可生成 UUID，失败重试时复用同一标识。 */
function clientId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (v, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") + v.toString(16).padStart(2, "0"),
  ).join("");
}

/** 编辑期间固定基准版本，防止后台刷新后用旧草稿覆盖其他设备的新内容。 */
export function AnnotationForm({
  note,
  path,
  initial,
  done,
  cancel,
}: {
  note?: Annotation;
  path: string;
  initial?: object;
  done: () => void;
  cancel?: () => void;
}) {
  const [content, setContent] = useState(note?.content || "");
  const [busy, setBusy] = useState(false);
  const [id] = useState(clientId);
  /** 仅在服务端确认成功后清空草稿。 */
  async function submit() {
    setBusy(true);
    const ok = await save(
      path,
      note ? "PATCH" : "POST",
      note ? { version: note.version, content } : { id, ...initial, content },
    );
    setBusy(false);
    if (ok) {
      setContent("");
      done();
    }
  }
  const tooLong = Array.from(content).length > 10000;
  return (
    <section data-ui="annotation-form">
      <Input.TextArea
        aria-label="批注内容"
        placeholder="记下此刻的想法，仅自己可见"
        autoSize={{ minRows: 3, maxRows: 9 }}
        value={content}
        disabled={busy}
        onChange={(e) => setContent(e.target.value)}
      />
      {tooLong && <small role="alert">批注不能超过 10000 个字符</small>}
      <div className="actions annotation-buttons">
        <Button
          type="primary"
          disabled={!content.trim() || tooLong}
          loading={busy}
          onClick={submit}
        >
          保存批注
        </Button>
        {cancel && (
          <Button disabled={busy} onClick={cancel}>
            取消
          </Button>
        )}
      </div>
    </section>
  );
}

/** 预览和已保存的引用共用正文色号，处理状态只影响背景深浅。 */
export function AnnotationQuote({
  quote,
  resolved = false,
}: {
  quote: string;
  resolved?: boolean;
}) {
  const color = annotationColor(quote);
  return (
    <blockquote
      data-ui="annotation-quote"
      data-color={color}
      style={{ "--quote-color": `var(--annotation-${color})` } as CSSProperties}
      data-resolved={resolved}
    >
      {quote}
    </blockquote>
  );
}

/** 来源被隐藏时只渲染个人文字和操作，不构造任何原文地址。 */
export function AnnotationCard({
  note: n,
  locate,
  reading = false,
  marked = false,
}: {
  note: Annotation;
  locate?: () => void;
  reading?: boolean;
  marked?: boolean;
}) {
  const [editing, setEditing] = useState<Annotation>();
  const path = "annotations/" + n.id;
  const resolved = n.status === "resolved";
  const href = "/#/doc/" + n.document_id + "?annotation=" + n.id;
  return (
    <section
      className={"annotation-card" + (marked ? " marked" : "")}
      data-ui="annotation"
      data-annotation={n.id}
    >
      {!reading &&
        (n.source === "visible" ? (
          <>
            <small>
              {n.workspace_name} / {n.project_name}
            </small>
            <div>
              <a href={href}>
                <strong>{n.title}</strong>
              </a>
            </div>
          </>
        ) : (
          <small>
            {n.source === "deleted" ? "来源已删除" : "来源暂不可用"}
          </small>
        ))}
      {n.quote && <AnnotationQuote quote={n.quote} resolved={resolved} />}
      {reading && n.quote && !locate && <small>原文已变化或无法定位</small>}
      {editing ? (
        <AnnotationForm
          note={editing}
          path={path}
          done={() => setEditing(undefined)}
          cancel={() => setEditing(undefined)}
        />
      ) : (
        <p>{n.content}</p>
      )}
      <div className="actions wrap">
        <Tag color={resolved ? "default" : "gold"}>
          {resolved ? "已处理" : "待处理"}
        </Tag>
        <small>{date(n.updated_at)}</small>
        {n.document_id && (
          <a href={href + "&revision=" + n.revision_id}>
            原修订 R{n.revision_number}
          </a>
        )}
      </div>
      {!editing && (
        <div className="annotation-actions">
          {locate && <button onClick={locate}>定位原文</button>}
          <button onClick={() => setEditing(n)}>编辑</button>
          <button
            onClick={() =>
              save(path, "PATCH", {
                version: n.version,
                status: resolved ? "pending" : "resolved",
              })
            }
          >
            {resolved ? "重新打开" : "标记已处理"}
          </button>
          <Popconfirm
            title="删除这条个人批注？"
            okText="删除"
            onConfirm={() => save(path, "DELETE", { version: n.version })}
          >
            <button>删除</button>
          </Popconfirm>
        </div>
      )}
    </section>
  );
}

/** 来源选项取自有权查看的个人批注，跨项目筛选不改变当前工作台选择。 */
export function AnnotationInbox() {
  const [status, setStatus] = useState("pending");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const keys = ["workspace_id", "project_id", "document_id"] as const;
  const labels = ["workspace_name", "project_name", "title"] as const;
  const params = new URLSearchParams({ page: String(page) });
  if (status) params.set("status", status);
  if (q) params.set("q", q);
  filters.forEach((v, i) => {
    if (v) params.set(keys[i], v);
  });
  const { data, isError } = useAnnotations<Inbox>("annotations?" + params);
  return (
    <div data-page="annotations">
      <h1>我的批注</h1>
      <div className="annotation-filters">
        <Segmented
          value={status}
          options={[
            { label: "待处理", value: "pending" },
            { label: "已处理", value: "resolved" },
            { label: "全部", value: "" },
          ]}
          onChange={(v) => {
            setPage(1);
            setStatus(v);
          }}
        />
        <Input.Search
          placeholder="搜索批注、文章或摘录"
          allowClear
          onSearch={(v) => {
            setPage(1);
            setQ(v.trim());
          }}
        />
      </div>
      <div className="annotation-filters">
        {keys.map((key, i) => {
          const options = new Map<string, string>();
          for (const s of isError ? [] : data?.sources || []) {
            if (filters.slice(0, i).every((v, j) => !v || s[keys[j]] === v))
              options.set(s[key], s[labels[i]]);
          }
          const label = ["全部空间", "全部项目", "全部文章"][i];
          return (
            <Select
              key={key}
              aria-label={label}
              placeholder={label}
              allowClear
              showSearch={{ optionFilterProp: "label" }}
              value={options.has(filters[i]) ? filters[i] : undefined}
              options={Array.from(options, ([value, label]) => ({
                value,
                label,
              }))}
              onChange={(v) => {
                const next = filters.slice(0, i);
                next[i] = v;
                setFilters(next);
                setPage(1);
              }}
            />
          );
        })}
      </div>
      {isError ? (
        <Alert type="error" title="批注加载失败" />
      ) : !data ? (
        <Spin />
      ) : data.total === 0 ? (
        <Empty description="暂无符合条件的批注" />
      ) : (
        <>
          {data.items.map((n) => (
            <AnnotationCard key={n.id} note={n} />
          ))}
          <Pagination
            current={data.page}
            pageSize={20}
            total={data.total}
            showSizeChanger={false}
            hideOnSinglePage
            onChange={setPage}
          />
        </>
      )}
    </div>
  );
}
