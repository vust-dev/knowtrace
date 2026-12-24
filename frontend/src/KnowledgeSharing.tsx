import { Input, InputNumber, Select } from "./Fields";
import { useState } from "react";
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Form,
  Modal,
  Popconfirm,
  Tag,
  message,
} from "antd";
import { useQuery } from "@tanstack/react-query";
import {
  options,
  query,
  read,
  report,
  resourceLabels,
  request,
  useData,
  type Doc,
  type Item,
} from "./api";
import type { components } from "./api.generated";

type Rule = components["schemas"]["SharingRule"] & {
  label?: string;
  project?: string;
  current_revision_id?: string;
};
type State = components["schemas"]["SharingState"];
const kinds = {
  public: "公共项目",
  project: "整个项目",
  folder: "目录及子目录",
  document: "指定文章",
  entry: "关联精选记忆",
  memory: "空间共享记忆",
};

/** 只查询当前项目有权获取的待复核提醒，失去访问权后清空显示。 */
export function useSharingNoticeCount(root: string) {
  const path = root + "knowledge-sharing";
  const { data, isError } = useQuery({
    queryKey: [path],
    queryFn: () => read<State>(path),
    refetchInterval: 60000,
    enabled: !!root,
  });
  return !root || isError ? 0 : (data?.notices?.length ?? 0);
}

/** 无论从哪个项目打开管理面板，规则始终限于本空间。 */
export function KnowledgeSharing({
  root,
  owner,
  workspace,
  state,
  isError,
  open,
  onClose,
}: {
  root: string;
  owner: boolean;
  workspace: string;
  state?: State;
  isError: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const [editing, edit] = useState<Rule>();
  const path = root + "knowledge-sharing";
  const projects =
    useData<Item[]>("workspaces/" + workspace + "/projects") ?? [];
  const projectLabel = resourceLabels(projects);
  const names = new Map(projects.map((p) => [p.id, projectLabel(p)]));
  const notices = state?.notices ?? [];
  // 仅允许直接调整当前项目生效、原文已变化的唯一空间记忆规则。
  const pendingRules = owner
    ? (state?.rules as Rule[] | undefined)?.filter(
        (rule) =>
          rule.kind === "memory" &&
          rule.reviewed_revision_id !== rule.current_revision_id &&
          state?.effective?.some((source) => source.id === rule.id),
      )
    : undefined;
  const pid = root.split("/")[1];
  const [busy, setBusy] = useState(false);
  /** 版本冲突时保留表单，不以新版本号静默重放。 */
  async function save(rule: Rule) {
    setBusy(true);
    try {
      await request(path, "POST", rule);
      edit(undefined);
      await query.invalidateQueries();
      message.success(rule.remove ? "已取消共享" : "已保存共享规则");
    } catch (e) {
      report(e);
      await query.invalidateQueries({ queryKey: [path] });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Drawer
        title="工作空间知识共享"
        open={open}
        size="large"
        destroyOnHidden
        onClose={onClose}
      >
        <section data-ui="sharing-panel">
          {isError && (
            <Alert
              type="error"
              title="共享配置加载失败，请重新核对权限或网络"
            />
          )}
          <Alert
            showIcon
            type="info"
            title="共享不会扩大成员或令牌的访问权限。公共项目供检索，只有精选记忆参与上下文。"
          />
          {notices.length > 0 && (
            <section data-ui="sharing-reviews">
              <h3>需要复核（{notices.length}）</h3>
              {notices.map((n) => {
                const citation = n.kind === "citation";
                const rules = pendingRules?.filter(
                  (r) => r.resource_id === n.id,
                );
                return (
                  <div key={n.id} data-slot="sharing-review">
                    <Tag color="orange">
                      {citation ? "文章引用" : "精选记忆"}
                    </Tag>
                    <strong>{n.title}</strong>
                    <div className="muted">来源项目：{n.project}</div>
                    <div>
                      {citation ? "引用的原文" : "记忆对应的原文"}已更新至 R
                      {n.revision_number}
                    </div>
                    <div className="actions">
                      <Button
                        size="small"
                        href={"#/doc/" + n.id}
                        target="_blank"
                        rel="noreferrer"
                      >
                        查看原文
                      </Button>
                      {rules?.length === 1 && (
                        <Button size="small" onClick={() => edit(rules[0])}>
                          调整规则
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          )}
          <h3>当前项目生效的来源</h3>
          {!state ? null : state.effective?.length ? (
            state.effective.map((r) => (
              <Tag key={r.id}>
                {r.project} · {kinds[r.kind as keyof typeof kinds]}
              </Tag>
            ))
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="未配置共享来源"
            />
          )}
          {owner && (
            <>
              <div className="row wrap">
                <h3>空间内全部规则</h3>
                <Button
                  type="primary"
                  data-ui="add-sharing"
                  onClick={() =>
                    edit({
                      kind: "public",
                      source_id: pid,
                      audience: "all",
                      project_ids: [],
                      strategy: "on_demand",
                      priority: 20,
                      sort_order: 100,
                    })
                  }
                >
                  新增规则
                </Button>
              </div>
              {(state?.rules as Rule[] | undefined)?.map((r) => (
                <section className="entryRow" key={r.id}>
                  <div className="row wrap">
                    <strong>
                      {names.get(r.source_id ?? "") ?? r.project}
                      {r.label !== r.project && " / " + r.label}
                    </strong>
                    <Tag>{kinds[r.kind!]}</Tag>
                  </div>
                  <p>
                    {r.audience === "all"
                      ? "全部项目（含新建）" +
                        (r.project_ids?.length ? "，排除 " : "")
                      : "仅限 "}
                    {projects
                      .filter((p) => r.project_ids?.includes(p.id))
                      .map(projectLabel)
                      .join("、")}
                  </p>
                  <div className="actions">
                    {r.kind === "memory" &&
                      r.reviewed_revision_id !== r.current_revision_id && (
                        <Tag color="orange">原文已变化</Tag>
                      )}
                    <Button size="small" onClick={() => edit(r)}>
                      调整规则
                    </Button>
                    <Popconfirm
                      title="确认取消此共享规则？其他有效来源仍会保留。"
                      onConfirm={() =>
                        save({ id: r.id, version: r.version, remove: true })
                      }
                    >
                      <Button size="small" danger>
                        取消共享
                      </Button>
                    </Popconfirm>
                  </div>
                </section>
              ))}
            </>
          )}
        </section>
      </Drawer>
      {editing && (
        <RuleForm
          initial={editing}
          projects={projects}
          pid={pid}
          busy={busy}
          cancel={() => edit(undefined)}
          save={save}
        />
      )}
    </>
  );
}

/** 只有显式选择空间精选项时才允许配置始终读取，保存时核对原文修订。 */
function RuleForm({
  initial,
  projects,
  pid,
  busy,
  cancel,
  save,
}: {
  initial: Rule;
  projects: Item[];
  pid: string;
  busy: boolean;
  cancel: () => void;
  save: (rule: Rule) => Promise<void>;
}) {
  const [form] = Form.useForm<Rule>();
  const kind = Form.useWatch("kind", form) ?? initial.kind!;
  const source = Form.useWatch("source_id", form) ?? initial.source_id;
  const audience = Form.useWatch("audience", form) ?? initial.audience;
  const item = Form.useWatch("resource_id", form);
  const strategy = Form.useWatch("strategy", form);
  const memory = kind === "memory";
  const global = kind === "public" || memory;
  const prefix = "projects/" + source + "/";
  const folders = useData<Item[]>(kind === "folder" ? prefix + "folders" : "");
  const docs = useData<Doc[]>(
    memory || kind === "document" ? prefix + "documents" : "",
  );
  const entries = useData<components["schemas"]["ProjectContext"]>(
    kind === "entry" ? prefix + "context?mode=manage" : "",
  );
  const doc = docs?.find((d) => d.id === item);
  const choices =
    kind === "folder"
      ? options(folders ?? [])
      : kind === "entry"
        ? entries?.entries
            .filter((x) => x.enabled && x.available)
            .map((e) => ({ label: e.title, value: e.document_id }))
        : docs
            ?.filter((d) => d.status === "active")
            .map((d) => ({ label: d.title, value: d.id }));
  return (
    <Modal
      open
      title={initial.id ? "调整共享规则" : "新增共享规则"}
      onCancel={cancel}
      confirmLoading={busy}
      onOk={() => form.submit()}
      okText={memory ? "核对并保存" : "保存"}
      destroyOnHidden
    >
      <Form
        data-ui="sharing-form"
        form={form}
        layout="vertical"
        initialValues={initial}
        onFinish={(v) =>
          save({
            id: initial.id,
            version: initial.version,
            strategy: "on_demand",
            priority: 20,
            sort_order: 100,
            ...v,
            conflict_id: v.conflict_id?.trim() || null,
            reviewed_revision_id: doc?.current_revision_id,
          })
        }
      >
        <Form.Item label="共享范围" name="kind">
          <Select
            options={Object.entries(kinds).map(([value, label]) => ({
              value,
              label,
            }))}
            onChange={(k) => {
              const all = ["public", "memory"].includes(k);
              form.setFieldsValue({
                resource_id: null,
                conflict_id: null,
                audience: all ? "all" : "selected",
                project_ids: all ? [] : [pid],
                priority: k === "memory" ? 60 : k === "entry" ? 40 : 20,
                strategy: "on_demand",
              });
            }}
          />
        </Form.Item>
        <Form.Item
          label="来源项目"
          name="source_id"
          rules={[{ required: true }]}
        >
          <Select
            options={options(projects)}
            onChange={() => form.setFieldValue("resource_id", null)}
          />
        </Form.Item>
        {!["public", "project"].includes(kind) && (
          <Form.Item
            name="resource_id"
            label={kinds[kind]}
            rules={[{ required: true }]}
          >
            <Select showSearch optionFilterProp="label" options={choices} />
          </Form.Item>
        )}
        <Form.Item name="audience" label="适用范围">
          <Select
            disabled={!global}
            onChange={() => form.setFieldValue("project_ids", [])}
            options={[
              { value: "all", label: "全部项目（含新建项目）" },
              { value: "selected", label: "指定项目" },
            ]}
          />
        </Form.Item>
        <Form.Item
          label={audience === "all" ? "排除项目" : "适用项目"}
          name="project_ids"
          rules={[
            { required: audience === "selected", message: "请选择适用项目" },
          ]}
        >
          <Select mode="multiple" options={options(projects)} />
        </Form.Item>
        {(memory || kind === "entry") && (
          <>
            <Form.Item name="strategy" label="读取策略">
              <Select
                options={[
                  { value: "on_demand", label: "按需读取" },
                  { value: "always", label: "始终读取" },
                ]}
                onChange={(v) =>
                  form.setFieldValue(
                    "priority",
                    v === "always" && memory ? 100 : memory ? 60 : 40,
                  )
                }
              />
            </Form.Item>
            <div className="actions">
              <Form.Item
                name="priority"
                label="优先级（高优先）"
                rules={[{ required: true }]}
              >
                <InputNumber min={0} max={100} />
              </Form.Item>
              <Form.Item
                name="sort_order"
                label="同级顺序（小优先）"
                rules={[{ required: true }]}
              >
                <InputNumber min={0} max={1000000} />
              </Form.Item>
            </div>
          </>
        )}
        {memory && (
          <>
            {doc && (
              <p>
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={
                    "#/doc/" + doc.id + "?revision=" + doc.current_revision_id
                  }
                >
                  核对《{doc.title}》R{doc.revision_number}
                </a>
              </p>
            )}
            <Form.Item
              name="summary"
              label="记忆摘要"
              rules={[
                {
                  required: strategy === "on_demand",
                  whitespace: true,
                  message: "按需读取必须填写记忆摘要",
                },
              ]}
            >
              <Input.TextArea maxLength={500} showCount />
            </Form.Item>
            <Form.Item name="conflict_id" label="冲突文章 ID（可选）">
              <Input
                allowClear
                placeholder="双方均进入上下文时提示，不自动裁决"
              />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  );
}
