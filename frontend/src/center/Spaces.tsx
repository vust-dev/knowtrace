import { tablePagination, Input, Select } from "../Fields";
import { fieldRule, fieldCount } from "../fieldLimits";
import { ProjectTransfer, type TransferSelection } from "./ProjectTransfer";
import { useNameForm } from "../useNameForm";
import { Purge, type PurgeTarget } from "./Purge";
import { Author } from "../Contributions";
import { useState } from "react";
import { settingsContext } from "./navigation";
import {
  Button,
  Form,
  Modal,
  Popconfirm,
  Switch,
  Table,
  Tag,
  Empty,
} from "antd";
import {
  act,
  query,
  report,
  request,
  resourceLabels,
  useData,
  type Item,
  type User,
} from "../api";
import type { components } from "../api.generated";
import { colors, levelOptions, levels, type Level } from "./shared";

type Member = {
  avatar?: string | null;
  user_id: string;
  username: string;
  is_active: boolean;
  role: Level;
  direct_role: Level | null;
  sources: { name: string; level: Level }[];
};
type Edit = { title: string; path: string; item?: Item };
export function Spaces({ me, spaces }: { me: User; spaces: Item[] }) {
  const [selected, setSelected] = useState(() => settingsContext(me.id).space);
  const space = spaces.find((s) => s.id === selected) || spaces[0];
  const selectSpace = (id: string) => {
    settingsContext(me.id).selectSpace(id);
    setSelected(id);
  };
  const ws = space ? "workspaces/" + space.id : "";
  const owner = space?.role === "owner";
  const [transfer, setTransfer] = useState<TransferSelection>();
  const canTransfer =
    owner && spaces.some((w) => w.role === "owner" && w.id !== space.id);
  const [purge, setPurge] = useState<PurgeTarget>();
  const active = useData<Item[]>(ws && ws + "/projects");
  const trash = useData<Item[]>(owner ? ws + "/projects?trash=true" : "");
  const projects = active ?? [];
  const [savingDefault, setSavingDefault] = useState<string>();
  /** 两级偏好独立保存，只刷新发生变化的列表，不切换工作台当前页面。 */
  async function saveDefault(enabled: boolean, projectId?: string) {
    if (!space || savingDefault) return;
    const body:
      | components["schemas"]["DefaultProject"]
      | components["schemas"]["DefaultWorkspace"] = projectId
      ? { project_id: projectId, enabled }
      : { enabled };
    const list = projectId ? ws + "/projects" : "workspaces";
    setSavingDefault(projectId ?? space.id);
    try {
      await request(
        ws + (projectId ? "/default-project" : "/default"),
        "PUT",
        body,
      );
    } catch (error) {
      report(error);
    } finally {
      await query.invalidateQueries({ queryKey: [list] });
      setSavingDefault(undefined);
    }
  }
  const deleted = trash ?? [];
  const spaceLabel = resourceLabels(spaces);
  const projectLabel = resourceLabels([...projects, ...deleted]);
  const empty = active?.length === 0 && trash?.length === 0;
  const roles = useData<
    { id: string; name: string; version: number; level: Level }[]
  >(owner ? ws + "/roles" : "");
  const members = useData<Member[]>(owner ? ws + "/members" : "");
  const users = useData<User[]>(owner && me.is_admin ? "users" : "") || [];
  const [edit, setEdit] = useState<Edit>();
  const editor = useNameForm();
  const field = edit?.path.includes("projects") ? "项目名称" : "工作空间名称";
  const [adding, add] = useState(false);
  const grant = (username: string, role: string) =>
    act(ws + "/members", "PUT", { username, role }, () => add(false));
  return (
    <>
      <div className="center-tools">
        <Select
          style={{ width: 240 }}
          aria-label="管理空间"
          placeholder="选择空间"
          value={space?.id}
          onChange={selectSpace}
          options={spaces.map((w) => ({
            value: w.id,
            label: spaceLabel(w),
          }))}
        />
        {space && (
          <label
            className="scope-default"
            title="仅对自己生效，首次打开工作台时优先进入此空间"
          >
            默认显示
            <Switch
              size="small"
              data-ui="default-workspace"
              aria-label={spaceLabel(space) + " 工作空间默认显示"}
              checked={!!space.is_default}
              loading={savingDefault === space.id}
              disabled={!!savingDefault}
              onChange={(enabled) => saveDefault(enabled)}
            />
          </label>
        )}
        {owner && (
          <Button
            onClick={() =>
              setEdit({ path: ws, item: space, title: "编辑空间" })
            }
          >
            编辑空间
          </Button>
        )}
        <Button
          type="primary"
          onClick={() => setEdit({ path: "workspaces", title: "新建工作空间" })}
        >
          新建工作空间
        </Button>
      </div>
      {!space ? (
        <Empty description="尚未加入工作空间" />
      ) : (
        <>
          {space.description && (
            <p data-ui="workspace-description" className="scope-description">
              {space.description}
            </p>
          )}
          {!owner && (
            <p>
              你在这个空间的权限为「{levels[space.role as Level]}
              」，仅空间所有者可以管理项目和成员。
            </p>
          )}
          {owner && (
            <>
              {!!roles?.length && (
                <>
                  <h3>已授权角色</h3>
                  {roles.map((r) => (
                    <div key={r.id} className="center-line">
                      <div className="actions">
                        <strong>{r.name}</strong>
                        <Tag color={colors[r.level]}>{levels[r.level]}</Tag>
                      </div>
                      <Popconfirm
                        title={"撤销「" + r.name + "」在当前空间的授权？"}
                        description="该角色的所有成员都会失去这项授权，其他授权不变。"
                        onConfirm={() =>
                          act(
                            ws + "/roles/" + r.id + "?version=" + r.version,
                            "DELETE",
                          )
                        }
                      >
                        <Button type="link" danger>
                          撤销空间授权
                        </Button>
                      </Popconfirm>
                    </div>
                  ))}
                </>
              )}
              <div className="center-tools">
                <h3>空间成员</h3>
                <Button onClick={() => add(true)}>添加成员</Button>
              </div>
              <Table<Member>
                loading={!members}
                rowKey="user_id"
                dataSource={members}
                scroll={{ x: 650 }}
                pagination={tablePagination(members)}
                columns={[
                  {
                    title: "成员",
                    render: (_, m) => (
                      <strong>
                        <Author
                          id={m.user_id}
                          name={m.username}
                          avatar={m.avatar}
                          size={24}
                        />
                        {m.user_id === me.id
                          ? "（我）"
                          : !m.is_active
                            ? "（已禁用）"
                            : ""}
                      </strong>
                    ),
                  },
                  {
                    title: "所属角色",
                    render: (_, m) =>
                      m.sources.length ? (
                        <div className="grant-tags">
                          {m.sources.map((s) => (
                            <Tag key={s.name}>
                              {s.name} · {levels[s.level]}
                            </Tag>
                          ))}
                        </div>
                      ) : (
                        <small>无</small>
                      ),
                  },
                  {
                    title: "直接授权",
                    width: 166,
                    render: (_, m) =>
                      m.user_id === me.id ? (
                        m.direct_role ? (
                          levels[m.direct_role]
                        ) : (
                          "无直接授权"
                        )
                      ) : (
                        <Select
                          aria-label={m.username + "的直接授权"}
                          style={{ width: 130 }}
                          options={[
                            { label: "无直接授权", value: "remove" },
                            ...levelOptions,
                          ]}
                          value={m.direct_role || "remove"}
                          onChange={(level) => grant(m.username, level)}
                        />
                      ),
                  },
                  {
                    title: "生效权限",
                    width: 120,
                    render: (_, m) =>
                      m.is_active ? (
                        <Tag color={colors[m.role]}>{levels[m.role]}</Tag>
                      ) : (
                        <small>已停用</small>
                      ),
                  },
                ]}
              />
              <p>
                直接授权与所属角色取最高权限。要将成员降为只读，需同时移除所有更高权限的授权。
              </p>
            </>
          )}
          <div className="center-tools">
            <h3>项目管理</h3>
            {!!projects.length && (
              <small>
                「默认显示」仅对自己生效，切换到此空间时优先打开所选项目。
              </small>
            )}
            {owner && (
              <Button
                onClick={() =>
                  setEdit({ path: ws + "/projects", title: "新建项目" })
                }
              >
                新建项目
              </Button>
            )}
          </div>
          {!projects.length && <Empty description="暂无项目" />}
          {projects.map((p) => (
            <div className="center-line" data-ui="project-row" key={p.id}>
              <div className="project-details">
                {projectLabel(p)}
                {p.description && (
                  <div className="scope-description" data-slot="description">
                    {p.description}
                  </div>
                )}
              </div>
              <div className="actions">
                <label className="scope-default">
                  默认显示
                  <Switch
                    size="small"
                    data-ui="default-project"
                    aria-label={projectLabel(p) + " 默认显示"}
                    checked={!!p.is_default}
                    loading={savingDefault === p.id}
                    disabled={!!savingDefault}
                    onChange={(enabled) => saveDefault(enabled, p.id)}
                  />
                </label>
                {owner && (
                  <>
                    <Button
                      type="link"
                      onClick={() =>
                        setEdit({
                          path: "projects/" + p.id,
                          item: p,
                          title: "编辑项目",
                        })
                      }
                    >
                      编辑项目
                    </Button>
                    {canTransfer && (
                      <Button
                        type="link"
                        data-ui="transfer-project"
                        onClick={() =>
                          setTransfer({ source: space, project: p })
                        }
                      >
                        转移
                      </Button>
                    )}
                    <Popconfirm
                      title="将项目移入回收站？"
                      onConfirm={() => act("projects/" + p.id, "DELETE")}
                    >
                      <Button type="link" danger>
                        删除
                      </Button>
                    </Popconfirm>
                  </>
                )}
              </div>
            </div>
          ))}
          {!!deleted.length && <h3>已删除项目</h3>}
          {deleted.map((p) => (
            <div className="center-line" key={p.id}>
              {projectLabel(p)}
              <div className="actions">
                <Button
                  onClick={() => act("projects/" + p.id + "/recover", "POST")}
                >
                  恢复项目
                </Button>
                <Button
                  danger
                  onClick={() => setPurge({ kind: "projects", item: p })}
                >
                  彻底删除
                </Button>
              </div>
            </div>
          ))}
          {owner && (
            <div className="center-line" style={{ marginTop: 32 }}>
              <small>
                {empty
                  ? "此空间已无项目，删除后无法恢复。"
                  : "彻底删除空间前，请先清空项目和已删除项目。"}
              </small>
              <Button
                danger
                disabled={!empty}
                onClick={() => setPurge({ kind: "workspaces", item: space })}
              >
                彻底删除空间
              </Button>
            </div>
          )}
        </>
      )}
      {transfer && (
        <ProjectTransfer
          selection={transfer}
          spaces={spaces}
          close={() => setTransfer(undefined)}
        />
      )}
      {purge && (
        <Purge
          target={purge}
          close={() => setPurge(undefined)}
          removed={() => {
            if (purge.kind === "workspaces")
              selectSpace(spaces.find((s) => s.id !== purge.item.id)?.id ?? "");
            setPurge(undefined);
          }}
        />
      )}
      <Modal
        title={edit?.title}
        open={!!edit}
        destroyOnHidden
        footer={null}
        onCancel={() => setEdit(undefined)}
      >
        {edit && (
          <Form
            layout="vertical"
            data-ui="scope-editor"
            form={editor.form}
            clearOnDestroy
            initialValues={edit.item}
            onFinish={(v) =>
              act<Item>(
                edit.path,
                edit.item ? "PATCH" : "POST",
                v,
                (item) => {
                  if (edit.path === "workspaces") selectSpace(item.id);
                  setEdit(undefined);
                },
                editor.onError,
              )
            }
          >
            <Form.Item name="name" label={field} rules={[fieldRule(field)]}>
              <Input count={fieldCount(field)} placeholder="名称" />
            </Form.Item>
            <Form.Item
              name="description"
              label="描述（选填）"
              rules={[fieldRule("描述")]}
              extra="成员和获授权的智能体可查看描述，请勿填写敏感信息。"
            >
              <Input.TextArea
                data-slot="description"
                autoSize={{ minRows: 3, maxRows: 8 }}
                count={fieldCount("描述")}
                placeholder={
                  field === "项目名称"
                    ? "说明项目职责、知识范围和适用场景"
                    : "说明工作空间的用途和目标"
                }
              />
            </Form.Item>
            <Button type="primary" htmlType="submit">
              保存
            </Button>
          </Form>
        )}
      </Modal>
      <Modal
        title={"添加成员 · " + space?.name}
        open={adding}
        destroyOnHidden
        footer={null}
        onCancel={() => add(false)}
      >
        <Form
          layout="vertical"
          initialValues={{ role: "viewer" }}
          onFinish={(v) => grant(v.username, v.role)}
        >
          <Form.Item name="username" label="用户" rules={[fieldRule("用户名")]}>
            {me.is_admin ? (
              <Select
                showSearch
                placeholder="搜索并选择用户"
                options={users
                  .filter(
                    (u) =>
                      u.is_active && !members?.some((m) => m.user_id === u.id),
                  )
                  .map((u) => ({ value: u.username, label: u.username }))}
              />
            ) : (
              <Input
                count={fieldCount("用户名")}
                placeholder="输入已有用户名"
              />
            )}
          </Form.Item>
          <Form.Item label="直接授权" name="role">
            <Select options={levelOptions} />
          </Form.Item>
          <Button type="primary" htmlType="submit">
            确认添加
          </Button>
        </Form>
      </Modal>
    </>
  );
}
