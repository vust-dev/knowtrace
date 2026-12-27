import { tablePagination, Input } from "../Fields";
import { useState, useRef, useMemo } from "react";
import {
  Alert,
  Button,
  Modal,
  Popconfirm,
  Table,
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
import { TokenEditor, scopes } from "./TokenEditor";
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

const projectName = (p: Project) => p.workspace_name + " / " + p.name;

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
              <ul className="token-additions">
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
      {data && (
        <Modal
          title={editing ? "编辑访问令牌" : "创建访问令牌"}
          open={open}
          width={1080}
          className="token-editor-modal"
          centered
          destroyOnHidden
          footer={null}
          onCancel={() => !pending && setOpen(false)}
        >
          <TokenEditor
            directory={data}
            editing={initialGrant}
            removed={!!removed}
            pending={pending}
            cancel={() => setOpen(false)}
            save={saveGrant}
          />
        </Modal>
      )}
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
