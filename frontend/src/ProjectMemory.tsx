import { Input, InputNumber, Select } from "./Fields";
import { KnowledgeSharing } from "./KnowledgeSharing";
import { limits, points } from "./fieldLimits";
import { useState, type ReactNode } from "react";
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Modal,
  Popconfirm,
  Radio,
  Spin,
  Tag,
  message,
} from "antd";
import {
  BulbOutlined,
  EyeOutlined,
  HistoryOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import {
  date,
  query,
  request,
  report,
  useDataQuery,
  useSharedQuery,
  type Doc,
} from "./api";
import type { components } from "./api.generated";
import type { Context } from "./Workspace";
import "./ProjectMemory.css";

type Snapshot = components["schemas"]["ProjectContext"];
type Entry = components["schemas"]["ContextEntry"];
type Event = components["schemas"]["ContextEvent"];
type Mode = Entry["strategy"];
const strategyName = { always: "始终读取", on_demand: "按需读取" };

/** 文章阅读和编辑只查询当前条目，不加载项目其他正文。 */
export function MemoryHint({
  root,
  id,
  editing = false,
  owner = false,
}: {
  root: string;
  id: string;
  editing?: boolean;
  owner?: boolean;
}) {
  const { data } = useDataQuery<Snapshot>(
    root + "context?mode=" + (owner ? "manage" : "list") + "&document_id=" + id,
  );
  const entry = data?.entries[0];
  if (!entry?.enabled) return null;
  return editing ? (
    <Alert
      data-ui="memory-warning"
      type="info"
      showIcon
      title="此文章已加入项目记忆。保存新版本将影响智能体后续读取的上下文，个人草稿不会产生影响。"
    />
  ) : (
    <Tag data-ui="memory-badge" icon={<BulbOutlined />} color="green">
      项目记忆 · {strategyName[entry.strategy]}
    </Tag>
  );
}

/** 从当前文章进入管理时沿用调用方已经读取的修订和配置序号。 */
export function MemoryAction({ root, doc }: { root: string; doc: Doc }) {
  const { data } = useDataQuery<Snapshot>(
    root + "context?mode=manage&document_id=" + doc.id,
  );
  const [editing, setEditing] = useState<Snapshot>();
  const existing = data?.entries[0];
  if (!data || (!existing && doc.status !== "active")) return null;
  return (
    <>
      <Button
        data-ui="article-memory"
        icon={<BulbOutlined />}
        onClick={() => setEditing(data)}
      >
        {existing ? "管理记忆" : "加入项目记忆"}
      </Button>
      {editing && (
        <MemoryForm
          root={root}
          docs={[doc]}
          base={editing}
          initial={editing.entries[0]}
          close={() => setEditing(undefined)}
        />
      )}
    </>
  );
}

/** 提交时固定用户看到的版本，冲突后保留输入并要求重新核对。 */
function MemoryForm({
  root,
  docs,
  base,
  initial,
  close,
}: {
  root: string;
  docs: Doc[];
  base: Snapshot;
  initial?: Entry;
  close: () => void;
}) {
  const options = docs.filter(
    (d) =>
      d.status === "active" &&
      !base.entries.some((e) => e.document_id === d.id),
  );
  const [id, setId] = useState(
    initial?.document_id ?? (options.length === 1 ? options[0].id : undefined),
  );
  const [mode, setMode] = useState<Mode>(initial?.strategy ?? "on_demand");
  const [summary, setSummary] = useState(initial?.summary ?? "");
  const [order, setOrder] = useState(initial?.sort_order ?? 100);
  const [busy, setBusy] = useState(false);
  const doc = docs.find((d) => d.id === id);
  const details = useDataQuery<Doc>(id ? "documents/" + id : "");
  const revision = initial?.revision_id ?? doc?.current_revision_id;
  const current = details.data?.current_revision_id === revision;
  const path = root + "context/entries";
  const live = useDataQuery<Snapshot>(root + "context?mode=manage");
  const others =
    live.data?.entries.filter((e) => e.enabled && e.document_id !== id) ?? [];
  const bodies = others.filter((e) => e.strategy === "always");
  const full = mode === "always" && (initial?.enabled ?? true);
  const projected =
    bodies.reduce((total, e) => total + e.characters, 0) +
    (full ? Array.from(details.data?.content ?? "").length : 0);
  const addingFull =
    full && !(initial?.enabled && initial.strategy === "always");
  const exceeds = addingFull && (bodies.length >= 20 || projected > 50000);
  const stale = live.data && live.data.config_version !== base.config_version;
  const valid =
    !!id &&
    current &&
    !!revision &&
    !exceeds &&
    !stale &&
    points(summary) <= limits.记忆摘要 &&
    (mode === "always" || !!summary.trim());
  /** 只保存用户预览过的配置，调整顺序不会自动确认旧摘要。 */
  async function save() {
    if (!valid) return;
    setBusy(true);
    try {
      await request(
        initial ? path + "/" + id : path,
        initial ? "PATCH" : "POST",
        {
          base_version: base.config_version,
          base_revision_id: revision,
          ...(!initial && { document_id: id }),
          strategy: mode,
          summary,
          sort_order: order,
        },
      );
      await query.invalidateQueries();
      message.success(initial ? "已更新项目记忆" : "已加入项目记忆");
      close();
    } catch (e) {
      report(e);
      await query.invalidateQueries();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={initial ? "编辑项目记忆" : "加入项目记忆"}
      onCancel={close}
      onOk={save}
      confirmLoading={busy}
      okText="保存记忆"
      okButtonProps={{ disabled: !valid }}
      width={580}
    >
      <div data-ui="memory-form" className="memory-form">
        {initial ? (
          <strong>
            {initial.title} · R{initial.revision_number}
          </strong>
        ) : (
          <Select
            aria-label="选择文章"
            placeholder="选择有效文章"
            showSearch={{ optionFilterProp: "label" }}
            value={id}
            onChange={setId}
            options={options.map((d) => ({ value: d.id, label: d.title }))}
          />
        )}
        <Radio.Group
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          options={[
            { label: "按需读取", value: "on_demand" },
            { label: "始终读取", value: "always" },
          ]}
        />
        <Input.TextArea
          aria-label="记忆摘要"
          rows={3}
          count={{ strategy: points, max: limits.记忆摘要, show: true }}
          placeholder={
            mode === "always"
              ? "记忆摘要（选填）"
              : "记忆摘要（必填），说明何时需要阅读这篇文章"
          }
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
        {points(summary) > limits.记忆摘要 && (
          <small role="alert">记忆摘要不能超过 {limits.记忆摘要} 个字符</small>
        )}
        <div className="actions">
          顺序{" "}
          <InputNumber
            aria-label="顺序"
            min={0}
            max={999999}
            precision={0}
            value={order}
            onChange={(v) => setOrder(v ?? 100)}
          />
          <small>数字越小越靠前</small>
        </div>
        {stale && (
          <Alert type="warning" title="记忆清单发生变化，请关闭并重新核对。" />
        )}
        {exceeds && (
          <Alert
            type="warning"
            title="始终读取最多 20 篇、合计 50,000 字符，请改为按需读取。"
          />
        )}
        {id && details.isError && (
          <Alert type="error" title="文章无法读取，请刷新后重试" />
        )}
        {id && details.data && !current && (
          <Alert type="warning" title="文章已更新，请关闭并重新核对" />
        )}
        {details.data && current && (
          <section className="memory-sample">
            <strong>
              {initial && !initial.enabled ? "重新启用后" : "智能体将读取"} ·{" "}
              {mode === "always"
                ? "全文 " +
                  Array.from(details.data.content ?? "").length +
                  " 字符"
                : "摘要与文章链接"}
            </strong>
            {live.data && (
              <p>
                保存后共 {others.length + Number(initial?.enabled ?? true)}{" "}
                条有效记忆 · 始终读取 {bodies.length + Number(full)} 篇 · 正文{" "}
                {projected.toLocaleString()} 字符
              </p>
            )}
            {mode === "always" && summary && <p>{summary}</p>}
            <pre>
              {mode === "always"
                ? details.data.content
                : summary || "请填写摘要"}
            </pre>
            <small>
              请核对共享范围，避免向项目成员和已授权智能体公开私人内容。
            </small>
          </section>
        )}
      </div>
    </Modal>
  );
}

/** 预览严格使用智能体的有效清单，显示超出预算的所有条目。 */
function Preview({ root }: { root: string }) {
  const { data, isError } = useSharedQuery<Snapshot>(root + "context");
  if (isError) return <Alert type="error" title="无法加载上下文" />;
  if (!data) return <Spin />;
  return (
    <div data-ui="memory-preview">
      <p>
        M{data.memory_version} · {data.entries.length} 条有效记忆
      </p>
      {!data.complete && (
        <Alert
          type="warning"
          title="上下文超过篇数、正文或摘要预算，请检查未加载项。"
        />
      )}
      {data.entries.map((e) => (
        <section className="memory-sample" key={e.document_id}>
          <strong>
            {e.title} · R{e.revision_number}
          </strong>
          <p>
            {strategyName[e.strategy]} {e.needs_review && " · 摘要待复核"}
          </p>
          {e.source_project && (
            <p>
              来源 · {e.source_project} · 优先级 {e.priority} ·{" "}
              {e.sources?.length} 条路径
            </p>
          )}
          {(e.strategy_conflict || !!e.conflicts?.length) && (
            <Alert type="warning" title="存在读取策略或知识冲突，请核对原文" />
          )}
          {e.summary && <p>{e.summary}</p>}
          {data.omitted.includes(e.document_id) ? (
            <Tag color="orange">超出预算，部分内容未加载</Tag>
          ) : (
            e.content !== undefined && <pre>{e.content}</pre>
          )}
          <a href={e.url}>阅读原文</a>
        </section>
      ))}
    </div>
  );
}

/** 按配置序号翻页，新增记录不会造成后续页面漂移。 */
function History({ root }: { root: string }) {
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const { data, isError } = useDataQuery<Event[]>(
    root + "context/history" + (before ? "?before=" + before : ""),
  );
  if (isError) return <Alert type="error" title="无法读取变更记录" />;
  if (!data) return <Spin />;
  return (
    <div data-ui="memory-history">
      {!data.length && <Empty description="暂无更多变更" />}
      {data.map((e) => (
        <div key={e.id} className="entryRow">
          <small>
            {date(e.created_at)} · M{e.memory_version}
          </small>
          <p>
            <strong>{e.actor}</strong> · {e.action}
          </p>
          {e.title ? (
            <a href={"/#/doc/" + e.document_id + "?revision=" + e.revision_id}>
              {e.title}
            </a>
          ) : (
            "文章已清除"
          )}
        </div>
      ))}
      <div className="actions">
        <Button
          disabled={!pages.length}
          onClick={() => setPages(pages.slice(0, -1))}
        >
          上一页
        </Button>
        <Button
          disabled={data.length < 50}
          onClick={() =>
            setPages([...pages, data[data.length - 1].config_version])
          }
        >
          下一页
        </Button>
      </div>
    </div>
  );
}

/** 显示工作空间内的项目精选，只向所有者提供维护入口。 */
export function ProjectMemory({
  space,
  openGuide,
  root,
  owner,
  docs,
  go,
  heading,
}: Context & { heading: ReactNode; openGuide: () => void }) {
  const url = root + "context";
  const { data, isError } = useSharedQuery<Snapshot>(
    url + "?mode=" + (owner ? "manage" : "list"),
  );
  const sharing = useSharedQuery<components["schemas"]["SharingState"]>(
    root + "knowledge-sharing",
  );
  const reviews = sharing.data?.notices?.length ?? 0;
  const [sharingOpen, setSharingOpen] = useState(false);
  const [drawer, setDrawer] = useState<"上下文预览" | "变更记录">();
  const [editing, setEditing] = useState<{ base: Snapshot; entry?: Entry }>();
  const [filter, setFilter] = useState("");
  if (isError)
    return <Alert type="error" title="无法读取项目记忆，请检查权限并刷新" />;
  if (!data) return <Spin />;
  const active = data.entries.filter((e) => e.enabled);
  const always = active.filter((e) => e.strategy === "always");
  const count = always.reduce((n, e) => n + e.characters, 0);
  const visible = data.entries.filter((e) =>
    (e.title + " " + e.summary)
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  );
  const canAdd =
    data.entries.length < 200 &&
    docs.some(
      (d) =>
        d.status === "active" &&
        !data.entries.some((e) => e.document_id === d.id),
    );
  /** 停用、复核和移除均以点击时的修订及配置版本为准。 */
  async function change(
    e: Entry,
    action: "remove" | "review" | "toggle",
    version: number,
  ) {
    const base = { base_version: version, base_revision_id: e.revision_id };
    const path = url + "/entries/" + e.document_id;
    try {
      if (action === "remove")
        await request(
          path +
            "?base_version=" +
            version +
            "&base_revision_id=" +
            e.revision_id,
          "DELETE",
        );
      else
        await request(path, "PATCH", {
          ...base,
          ...(action === "review" ? { review: true } : { enabled: !e.enabled }),
        });
      message.success("项目记忆已更新");
    } catch (error) {
      report(error);
    } finally {
      await query.invalidateQueries();
    }
  }
  return (
    <section data-page="project-memory">
      <div className="row wrap">
        {heading}
        <div className="actions">
          {space && (
            <Button
              data-ui="knowledge-sharing"
              onClick={() => setSharingOpen(true)}
            >
              知识共享
              {reviews > 0 && (
                <Tag
                  color="orange"
                  data-slot="review-count"
                  title="共享知识待复核"
                >
                  {reviews}
                </Tag>
              )}
            </Button>
          )}
          <Button
            icon={<EyeOutlined />}
            onClick={() => setDrawer("上下文预览")}
          >
            上下文预览
          </Button>
          {data.can_manage && (
            <>
              <Button
                icon={<HistoryOutlined />}
                onClick={() => setDrawer("变更记录")}
              >
                变更记录
              </Button>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                disabled={!canAdd}
                onClick={() => setEditing({ base: data })}
              >
                添加记忆
              </Button>
            </>
          )}
        </div>
      </div>
      <p>
        为智能体精选项目规则和决策。始终读取会提供全文，按需读取只提供摘要与链接。
        <Button
          type="link"
          size="small"
          data-ui="memory-guide"
          onClick={openGuide}
        >
          如何让智能体读取记忆？
        </Button>
      </p>
      {space && (
        <KnowledgeSharing
          root={root}
          owner={owner}
          workspace={space.id}
          state={sharing.data}
          isError={sharing.isError}
          open={sharingOpen}
          onClose={() => setSharingOpen(false)}
        />
      )}
      {reviews > 0 && (
        <Alert
          data-ui="sharing-review-alert"
          showIcon
          type="warning"
          title={`有 ${reviews} 篇共享文章已更新，需要复核。`}
          action={
            <Button
              type="link"
              size="small"
              onClick={() => setSharingOpen(true)}
            >
              查看详情
            </Button>
          }
        />
      )}
      <div className="row wrap memory-stats">
        <div className="actions">
          <Tag color="green">M{data.memory_version}</Tag>
          {active.length} 条已启用
          {data.can_manage &&
            " · 已配置 " + data.entries.length + " / 200 条"}{" "}
          · 始终读取 {always.length} / 20 篇 · 正文 {count.toLocaleString()} /
          50,000 字符
        </div>
        <Input
          allowClear
          placeholder="搜索文章或摘要"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {count > 50000 && (
        <Alert
          type="warning"
          title="始终读取的正文超出上限，请调整策略后再同步。"
        />
      )}
      {!visible.length && (
        <Empty
          description={
            filter
              ? "没有匹配的记忆"
              : data.can_manage
                ? canAdd
                  ? "还没有项目记忆，点击「添加记忆」精选已有文章。"
                  : "暂无可选文章，请先在知识库创建有效文章。"
                : "当前项目尚未启用记忆"
          }
        />
      )}
      {visible.map((e) => (
        <div
          key={e.document_id}
          className="entryRow row wrap"
          data-ui="memory-entry"
        >
          <div className="grow">
            <div className="actions">
              {e.available ? (
                <button
                  className="memory-title"
                  onClick={() => go("doc/" + e.document_id)}
                >
                  {e.title}
                </button>
              ) : (
                <strong>{e.title}</strong>
              )}
              <Tag
                color={
                  e.enabled
                    ? e.strategy === "always"
                      ? "green"
                      : "blue"
                    : undefined
                }
              >
                {e.enabled ? strategyName[e.strategy] : "已停用"}
              </Tag>
              {e.source_project && (
                <Tag>
                  {e.source_project} · 优先级 {e.priority}
                </Tag>
              )}
              {e.needs_review && (
                <Tag color="orange">
                  {e.dependency_changed
                    ? "引用契约有更新 · 待复核"
                    : `摘要待复核 · R${e.reviewed_revision_number} → R${e.revision_number}`}
                </Tag>
              )}
            </div>
            {e.summary && <p>{e.summary}</p>}
            <small>
              顺序 {e.sort_order} · R{e.revision_number} ·{" "}
              {e.characters.toLocaleString()} 字符
              {!e.available && " · 请先恢复文章为有效状态"}
            </small>
          </div>
          {data.can_manage && (
            <div className="actions">
              {e.available && e.needs_review && (
                <Popconfirm
                  title="已核对最新原文，确认摘要仍然适用？"
                  onConfirm={() => change(e, "review", data.config_version)}
                >
                  <Button type="link">确认复核</Button>
                </Popconfirm>
              )}
              {e.available && (
                <>
                  <Button onClick={() => setEditing({ base: data, entry: e })}>
                    编辑
                  </Button>
                  <Button
                    onClick={() => change(e, "toggle", data.config_version)}
                  >
                    {e.enabled ? "停用" : "启用"}
                  </Button>
                </>
              )}
              <Popconfirm
                title="移出项目记忆？原文章会保留。"
                onConfirm={() => change(e, "remove", data.config_version)}
              >
                <Button danger type="text">
                  移除
                </Button>
              </Popconfirm>
            </div>
          )}
        </div>
      ))}
      {editing && (
        <MemoryForm
          root={root}
          docs={docs}
          initial={editing.entry}
          base={editing.base}
          close={() => setEditing(undefined)}
        />
      )}
      {drawer && (
        <Drawer
          open
          title={drawer}
          size={560}
          onClose={() => setDrawer(undefined)}
        >
          {drawer === "上下文预览" ? (
            <Preview root={root} />
          ) : (
            <History root={root} />
          )}
        </Drawer>
      )}
    </section>
  );
}
