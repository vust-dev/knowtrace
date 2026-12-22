import { tablePagination, DatePicker, Input, Select } from "../Fields";
import { fieldRule, fieldCount } from "../fieldLimits";
import { DATE } from "../datetime";
import { useState, useRef, useMemo } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Modal,
  Popconfirm,
  Table,
  Tooltip,
  message,
  type InputRef,
} from "antd";
import dayjs, { type Dayjs } from "dayjs";
import {
  act,
  date,
  useData,
  request,
  query,
  report,
  ApiError,
  resourceLabels,
} from "../api";
import type { components } from "../api.generated";
import { copyReference } from "../clipboard";
import { levels } from "./shared";
import {
  type Directory,
  type Grant,
  grantSummary,
  GrantSummary,
  OperationSummary,
  GrantDetails,
} from "./TokenGrants";

type Token = Required<Grant> & {
  version: number;
  id: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};
type Project = Directory["projects"][number];
const scopes: Record<Token["scopes"][number], string> = {
  read: "读取项目内容",
  "workspace:create": "创建工作空间",
  "project:create": "创建项目",
  "doc:create": "创建文章",
  "doc:update": "更新文章",
  "doc:delete": "删除文章",
  "folder:manage": "管理目录",
  "memo:manage": "管理备忘",
  "memo:delete": "删除备忘",
  "room:read": "查看协作室",
  "room:send": "协作室发言",
  "room:manage": "管理协作室",
  "context:manage": "管理项目记忆",
  "annotation:read": "读取个人批注",
  "annotation:manage": "管理个人批注",
  "doc:image": "读取文章图片",
  "attachment:upload": "上传附件",
};
const projectName = (p: Project) => p.workspace_name + " / " + p.name;
/** 保持复选框名称简洁，悬停或聚焦时展示授权对象的用途。 */
function grantLabel(label: string, description?: string) {
  if (!description) return label;
  return (
    <Tooltip
      title={
        <div
          style={{
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            maxHeight: "50vh",
            overflowY: "auto",
          }}
        >
          {description}
        </div>
      }
      trigger={["hover", "focus"]}
    >
      <span tabIndex={0} data-ui="grant-description">
        {label}
      </span>
    </Tooltip>
  );
}

function isActive(t: Token) {
  return (
    !t.revoked_at && (!t.expires_at || dayjs(t.expires_at).isAfter(dayjs()))
  );
}

/** 授权表单、确认信息和详情共用消歧后的名称，保留原始查询缓存和授权 ID。 */
function grantDirectory(data: Directory & { tokens: Token[] }) {
  const accessSpaces = data.access_workspaces ?? [];
  const space = resourceLabels([
    ...data.workspaces,
    ...accessSpaces,
    ...data.projects.map((p) => ({
      id: p.workspace_id,
      name: p.workspace_name,
    })),
  ]);
  const project = resourceLabels(
    data.projects,
    (p) => p.workspace_id + "/" + p.name,
  );
  return {
    tokens: data.tokens,
    workspaces: data.workspaces.map((w) => ({ ...w, name: space(w) })),
    access_workspaces: accessSpaces.map((w) => ({
      ...w,
      name: space(w),
    })),
    projects: data.projects.map((p) => ({
      ...p,
      name: project(p),
      workspace_name: space({ id: p.workspace_id, name: p.workspace_name }),
    })),
  };
}

export function Tokens() {
  const raw = useData<Directory & { tokens: Token[] }>("tokens");
  const data = useMemo(() => raw && grantDirectory(raw), [raw]);
  const [selection, setSelection] = useState<{
    id: string;
    operationsFirst: boolean;
  }>();
  const rows = data?.tokens.filter(isActive).map((token) => ({
    ...token,
    summary: grantSummary(
      token,
      data,
      token.scopes.map((scope) => scopes[scope]),
    ),
  }));
  const detail = rows?.find((row) => row.id === selection?.id);
  /** 从列表和详情打开同一个编辑表单。 */
  function openEditor(token: Token) {
    setSelection(undefined);
    edit(token);
    setOpen(true);
  }
  const [editing, edit] = useState<Token>();
  const [modal, contextHolder] = Modal.useModal();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [secret, show] = useState("");
  const field = useRef<InputRef>(null);
  const projects = data?.projects ?? [];
  const spaces = data?.workspaces ?? [];
  const accessSpaces = data?.access_workspaces ?? [];
  const names = new Map(projects.map((p) => [p.id, projectName(p)]));
  // 已失去访问权的条目无法再次授权，保存前明确提示会清除的范围。
  const initialGrant = editing && {
    ...editing,
    project_ids: editing.project_ids.filter((id) => names.has(id)),
    workspace_ids: editing.workspace_ids.filter((id) =>
      spaces.some((w) => w.id === id),
    ),
    access_workspace_ids: editing.access_workspace_ids.filter((id) =>
      accessSpaces.some((w) => w.id === id),
    ),
  };
  const removed =
    editing &&
    initialGrant &&
    (initialGrant.project_ids.length !== editing.project_ids.length ||
      initialGrant.workspace_ids.length !== editing.workspace_ids.length ||
      initialGrant.access_workspace_ids.length !==
        editing.access_workspace_ids.length);
  /** 编辑时仅发送授权配置，密钥和到期时间保持不变。 */
  async function saveGrant({
    name,
    project_ids = [],
    access_workspace_ids = [],
    workspace_ids = [],
    scopes: selected = ["read"],
    days,
    end,
  }: Grant & { days: number; end?: Dayjs }) {
    const grant = {
      name,
      project_ids,
      access_workspace_ids,
      workspace_ids: selected.includes("project:create") ? workspace_ids : [],
      scopes: selected,
    };
    if (editing) {
      const additions = [
        ...selected
          .filter((v) => !editing.scopes.includes(v))
          .map((v) => scopes[v]),
        ...project_ids
          .filter((id) => !editing.project_ids.includes(id))
          .map((id) => "项目 · " + names.get(id)),
        ...access_workspace_ids
          .filter((id) => !editing.access_workspace_ids.includes(id))
          .map(
            (id) =>
              "当前及未来项目 · " + accessSpaces.find((w) => w.id === id)?.name,
          ),
        ...grant.workspace_ids
          .filter((id) => !editing.workspace_ids.includes(id))
          .map((id) => "可建项目 · " + spaces.find((w) => w.id === id)?.name),
      ];
      if (
        additions.length &&
        !(await modal.confirm({
          title: "确认扩大令牌权限？",
          okText: "确认授权",
          cancelText: "返回修改",
          content: (
            <>
              <p>
                所有持有原令牌的客户端都将获得新增权限。若密钥可能已泄露，请撤销令牌。
              </p>
              <ul>
                {additions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </>
          ),
        }))
      )
        return;
      setPending(true);
      try {
        await request("tokens/" + editing.id, "PATCH", {
          ...grant,
          version: editing.version,
        } satisfies components["schemas"]["TokenUpdate"]);
        setOpen(false);
        message.success("令牌已更新，原密钥继续有效");
      } catch (error) {
        if (error instanceof ApiError && [404, 409].includes(error.status))
          setOpen(false);
        report(error);
      } finally {
        await query.invalidateQueries({ queryKey: ["tokens"] });
        setPending(false);
      }
      return;
    }
    const expires_at =
      days === 0
        ? null
        : days === -1
          ? end!.add(1, "day").startOf("day").toISOString()
          : dayjs().add(days, "day").toISOString();
    setPending(true);
    await act<{ token: string }>(
      "tokens",
      "POST",
      { ...grant, expires_at },
      ({ token }) => {
        setOpen(false);
        show(token);
      },
    );
    setPending(false);
  }
  return (
    <>
      {contextHolder}
      <div className="center-tools" data-page="tokens">
        <p style={{ marginRight: "auto" }}>
          令牌权限不会超过你在空间中的权限。使用知识共享时，令牌需同时覆盖当前项目和来源项目。
        </p>
        <Button
          type="primary"
          disabled={!data}
          onClick={() => {
            edit(undefined);
            setOpen(true);
          }}
        >
          创建令牌
        </Button>
      </div>
      {data && !projects.length && !accessSpaces.length && (
        <Alert
          type="info"
          title="暂无可选项目。要从零开始，请同时勾选「创建工作空间」和「创建项目」。"
        />
      )}
      <Table
        rowKey="id"
        loading={!data}
        dataSource={rows}
        scroll={{ x: 1040 }}
        pagination={tablePagination(rows)}
        locale={{ emptyText: "暂无有效令牌" }}
        columns={[
          {
            title: "令牌名称",
            render: (_, t) => <strong>{t.name}</strong>,
          },
          {
            title: "授权范围",
            render: (_, t) => (
              <GrantSummary
                summary={t.summary}
                show={() => setSelection({ id: t.id, operationsFirst: false })}
              />
            ),
          },
          {
            title: "操作范围",
            width: "23%",
            render: (_, t) => (
              <OperationSummary
                operations={t.summary.operations}
                show={() => setSelection({ id: t.id, operationsFirst: true })}
              />
            ),
          },
          {
            title: "使用时间",
            width: 276,
            className: "token-times",
            render: (_, t) => (
              <>
                创建　{date(t.created_at)}
                <br />
                最近　{t.last_used_at ? date(t.last_used_at) : "从未使用"}
                <br />
                到期　{t.expires_at ? date(t.expires_at) : "永不过期"}
              </>
            ),
          },
          {
            title: "操作",
            width: 144,
            render: (_, t) => (
              <>
                <Button
                  type="link"
                  data-ui="edit-token"
                  onClick={() => openEditor(t)}
                >
                  编辑
                </Button>
                <Popconfirm
                  title="撤销后使用此令牌的工具将立即失去访问权限"
                  okText="确认撤销"
                  onConfirm={() => act("tokens/" + t.id, "DELETE")}
                >
                  <Button type="link" danger>
                    撤销
                  </Button>
                </Popconfirm>
              </>
            ),
          },
        ]}
      />
      {detail && (
        <GrantDetails
          summary={detail.summary}
          operationsFirst={selection?.operationsFirst ?? false}
          name={detail.name}
          close={() => setSelection(undefined)}
          edit={() => openEditor(detail)}
        />
      )}
      <Modal
        title={editing ? "编辑访问令牌" : "创建访问令牌"}
        open={open}
        destroyOnHidden
        onCancel={() => !pending && setOpen(false)}
        okButtonProps={{ htmlType: "submit", form: "grant" }}
        okText={editing ? "保存" : "创建"}
        confirmLoading={pending}
      >
        <Form
          id="grant"
          layout="vertical"
          initialValues={initialGrant ?? { days: 90, scopes: ["read"] }}
          onFinish={saveGrant}
        >
          {removed && (
            <Alert
              type="warning"
              title="保存后将移除当前账号已无权授权的项目或空间。"
            />
          )}
          <Form.Item
            name="name"
            label="令牌名称"
            rules={[fieldRule("访问令牌名称")]}
          >
            <Input
              count={fieldCount("访问令牌名称")}
              placeholder="例如，研发知识库助手"
            />
          </Form.Item>
          {!!projects.length && (
            <Form.Item
              name="project_ids"
              label="可访问的已有项目"
              extra="默认只读。跨项目检索或加载共享记忆时，请同时授权来源项目。需要写入时另选相应操作。"
            >
              <Checkbox.Group
                style={{
                  display: "grid",
                  gap: 8,
                  maxHeight: 168,
                  overflow: "auto",
                }}
                options={projects.map((p) => ({
                  value: p.id,
                  label: grantLabel(
                    projectName(p) + " · " + levels[p.role],
                    [
                      p.workspace_description &&
                        "空间　" + p.workspace_description,
                      p.description && "项目　" + p.description,
                    ]
                      .filter(Boolean)
                      .join("\n"),
                  ),
                }))}
              />
            </Form.Item>
          )}
          {!!accessSpaces.length && (
            <Form.Item
              name="access_workspace_ids"
              label="按工作空间动态授权"
              extra="包含所选空间内所有当前及未来项目，不授予创建项目的权限。取消后仍保留单独勾选的项目。"
            >
              <Checkbox.Group
                style={{
                  display: "grid",
                  gap: 8,
                  maxHeight: 136,
                  overflow: "auto",
                }}
                options={accessSpaces.map((w) => ({
                  value: w.id,
                  label: grantLabel(
                    w.name + " · 全部项目 · " + levels[w.role],
                    w.description,
                  ),
                }))}
              />
            </Form.Item>
          )}
          <Form.Item
            name="scopes"
            label="操作范围"
            normalize={(values: string[], previous: string[] = []) => {
              // 发言和管理依赖查看，取消查看时同步去掉依赖项。
              const needsRoom = (v: string) =>
                v === "room:send" || v === "room:manage";
              if (values.some(needsRoom) && !values.includes("room:read")) {
                values = previous.includes("room:read")
                  ? values.filter((v) => !needsRoom(v))
                  : [...values, "room:read"];
              }
              if (
                !values.includes("annotation:manage") ||
                values.includes("annotation:read")
              )
                return values;
              return previous.includes("annotation:read")
                ? values.filter((value) => value !== "annotation:manage")
                : [...values, "annotation:read"];
            }}
            dependencies={["project_ids", "access_workspace_ids"]}
            rules={[
              ({ getFieldValue }) => ({
                async validator(_, selected: string[]) {
                  if (selected.includes("workspace:create")) return;
                  if (selected.includes("project:create")) {
                    if (!spaces.length)
                      throw new Error(
                        "你没有可创建项目的空间，请同时勾选「创建工作空间」。",
                      );
                    return;
                  }
                  if (
                    !getFieldValue("project_ids")?.length &&
                    !getFieldValue("access_workspace_ids")?.length
                  )
                    throw new Error(
                      projects.length || accessSpaces.length
                        ? "请选择已有项目、动态授权空间，或勾选「创建工作空间」「创建项目」中的至少一项。"
                        : "请勾选「创建工作空间」或「创建项目」。",
                    );
                },
              }),
            ]}
          >
            <Checkbox.Group
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr 1fr",
                gap: 8,
              }}
            >
              {Object.entries(scopes).map(([value, label]) =>
                value === "project:create" || value === "context:manage" ? (
                  <Tooltip
                    key={value}
                    title={
                      value === "context:manage"
                        ? "仅工作空间所有者可管理项目记忆，此权限不授予文章编辑权。"
                        : "仅工作空间所有者可创建项目。编辑者和查看者无法在该空间内创建项目。"
                    }
                  >
                    <Checkbox value={value}>{label}</Checkbox>
                  </Tooltip>
                ) : (
                  <Checkbox
                    key={value}
                    value={value}
                    disabled={value === "read"}
                  >
                    {label}
                  </Checkbox>
                ),
              )}
            </Checkbox.Group>
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.scopes !== b.scopes}>
            {({ getFieldValue }) => {
              const selected: string[] = getFieldValue("scopes");
              const space = selected.includes("workspace:create");
              const project = selected.includes("project:create");
              return (
                <>
                  {project && spaces.length > 0 && (
                    <Form.Item
                      name="workspace_ids"
                      label={
                        space
                          ? "还允许在哪些已有空间创建项目（选填）"
                          : "允许创建项目的空间"
                      }
                      preserve={false}
                      extra="只能选择你拥有的空间。此授权不包含空间内的已有项目。"
                      rules={
                        space
                          ? []
                          : [
                              {
                                required: true,
                                message:
                                  "请选择至少一个空间，或勾选「创建工作空间」。",
                              },
                            ]
                      }
                    >
                      <Checkbox.Group
                        style={{
                          display: "grid",
                          gap: 8,
                          maxHeight: 136,
                          overflow: "auto",
                        }}
                        options={spaces.map((w) => ({
                          value: w.id,
                          label: grantLabel(
                            w.name,
                            accessSpaces.find((s) => s.id === w.id)
                              ?.description,
                          ),
                        }))}
                      />
                    </Form.Item>
                  )}
                  {space && (
                    <p>
                      {project
                        ? "工具可在它新建的空间中创建项目，你将成为空间所有者。"
                        : "你将成为新空间的所有者。如需在其中创建项目，请同时勾选「创建项目」。"}
                    </p>
                  )}
                  {project && <p>此令牌创建的项目会自动加入授权范围。</p>}
                  {selected.includes("doc:delete") && (
                    <p>删除文章只会移入回收站。</p>
                  )}
                  {selected.includes("doc:image") && (
                    <p data-ui="document-image-grant">
                      可读取授权项目内文章及历史版本引用的图片原件和预览，不包含其他附件或个人草稿附件。
                    </p>
                  )}
                  {selected.includes("annotation:read") && (
                    <p>
                      工具可读取授权项目内你本人的批注和原文摘录。管理权限还允许新增、编辑、处理和删除批注。
                    </p>
                  )}
                  {selected.includes("memo:manage") && (
                    <p>
                      将备忘转为新文章需勾选「创建文章」，追加到已有文章需勾选「更新文章」。转换成功后原备忘自动删除，直接删除需单独授权。
                    </p>
                  )}
                </>
              );
            }}
          </Form.Item>
          {editing ? (
            <p>
              有效期保持不变，
              {editing.expires_at
                ? date(editing.expires_at) + " 到期"
                : "永不过期"}
              。
            </p>
          ) : (
            <>
              <Form.Item name="days" label="有效期">
                <Select
                  options={[
                    ...[7, 30, 90, 180, 365].map((value) => ({
                      value,
                      label: value + " 天",
                    })),
                    { value: -1, label: "自定义日期" },
                    { value: 0, label: "永不过期" },
                  ]}
                />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.days !== b.days}>
                {({ getFieldValue }) =>
                  getFieldValue("days") === -1 ? (
                    <Form.Item
                      name="end"
                      label="有效至（含当天）"
                      rules={[{ required: true, message: "请选择日期" }]}
                    >
                      <DatePicker
                        format={DATE}
                        disabledDate={(d) => d.isBefore(dayjs(), "day")}
                      />
                    </Form.Item>
                  ) : getFieldValue("days") === 0 ? (
                    <Alert
                      type="warning"
                      title="此令牌长期有效，请妥善保管并在停用时撤销。"
                    />
                  ) : null
                }
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>
      <Modal
        open={!!secret}
        title="保存访问令牌"
        destroyOnHidden
        closable={false}
        keyboard={false}
        mask={{ closable: false }}
        footer={
          <Button type="primary" onClick={() => show("")}>
            已保存
          </Button>
        }
      >
        <p>
          关闭后将无法再次查看令牌，请立即复制并妥善保存。使用 Skill
          时，在终端登录提示中输入令牌，勿发送到对话或写入代码仓库。
        </p>
        <Input
          ref={field}
          value={secret}
          readOnly
          aria-label="新令牌"
          onFocus={(e) => e.target.select()}
          suffix={
            <Button
              type="link"
              onClick={async () => {
                if (await copyReference(secret, field.current?.input))
                  message.success("已复制");
                else message.info("请选择令牌并手动复制");
              }}
            >
              复制
            </Button>
          }
        />
      </Modal>
    </>
  );
}
