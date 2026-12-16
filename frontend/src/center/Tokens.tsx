import { DATE } from "../datetime";
import { useState, useRef } from "react";
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Table,
  message,
  type InputRef,
} from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { act, date, useData } from "../api";
import type { components } from "../api.generated";
import { copyReference } from "../clipboard";
import { levels, type Level } from "./shared";

type Grant = components["schemas"]["Grant"];
type Token = Required<Grant> & {
  id: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};
type Project = {
  id: string;
  name: string;
  workspace_name: string;
  role: Level;
};
const scopes: Record<Token["scopes"][number], string> = {
  read: "读取项目内容",
  "workspace:create": "创建工作空间",
  "project:create": "创建项目",
  "doc:create": "创建文章",
  "doc:update": "更新文章",
  "doc:delete": "删除文章",
  "folder:manage": "管理目录",
  "memo:manage": "管理备忘",
  "attachment:upload": "上传附件",
};
const projectName = (p: Project) => p.workspace_name + " / " + p.name;
function isActive(t: Token) {
  return (
    !t.revoked_at && (!t.expires_at || dayjs(t.expires_at).isAfter(dayjs()))
  );
}

export function Tokens() {
  const data = useData<{
    projects: Project[];
    workspaces: { id: string; name: string }[];
    tokens: Token[];
  }>("tokens");
  const [creating, create] = useState(false);
  const [pending, setPending] = useState(false);
  const [secret, show] = useState("");
  const field = useRef<InputRef>(null);
  const projects = data?.projects ?? [];
  const spaces = data?.workspaces ?? [];
  const names = new Map(projects.map((p) => [p.id, projectName(p)]));
  async function issue({
    name,
    project_ids,
    workspace_ids,
    scopes,
    days,
    end,
  }: Grant & { days: number; end?: Dayjs }) {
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
      { name, project_ids, workspace_ids, scopes, expires_at },
      ({ token }) => {
        create(false);
        show(token);
      },
    );
    setPending(false);
  }
  return (
    <>
      <div className="center-tools">
        <p style={{ marginRight: "auto" }}>
          为 AI 智能体或其他工具创建访问令牌。令牌权限不会超过你在空间中的权限。
        </p>
        <Button type="primary" disabled={!data} onClick={() => create(true)}>
          创建令牌
        </Button>
      </div>
      {data && !projects.length && (
        <Alert
          type="info"
          title="暂无可选项目。要从零开始，请同时勾选「创建工作空间」和「创建项目」。"
        />
      )}
      <Table<Token>
        rowKey="id"
        loading={!data}
        dataSource={data?.tokens.filter(isActive)}
        scroll={{ x: 800 }}
        pagination={{ hideOnSinglePage: true }}
        locale={{ emptyText: "暂无有效令牌" }}
        columns={[
          {
            title: "令牌名称",
            render: (_, t) => <strong>{t.name}</strong>,
          },
          {
            title: "授权范围",
            render: (_, t) => (
              <>
                {t.workspace_ids.map((id) => (
                  <div key={id}>
                    可建项目 ·{" "}
                    {spaces.find((w) => w.id === id)?.name ?? "空间不可用"}
                  </div>
                ))}
                {t.project_ids.map((id) => (
                  <div key={id}>{names.get(id) ?? "项目不可用"}</div>
                ))}
                {!t.project_ids.length &&
                  !t.workspace_ids.length &&
                  "仅新建空间"}
              </>
            ),
          },
          {
            title: "操作范围",
            width: "23%",
            render: (_, t) => t.scopes.map((s) => scopes[s]).join("、"),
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
            width: 84,
            render: (_, t) => (
              <Popconfirm
                title="撤销后使用此令牌的工具将立即失去访问权限"
                okText="确认撤销"
                onConfirm={() => act("tokens/" + t.id, "DELETE")}
              >
                <Button type="link" danger>
                  撤销
                </Button>
              </Popconfirm>
            ),
          },
        ]}
      />
      <Modal
        title="创建访问令牌"
        open={creating}
        destroyOnHidden
        onCancel={() => !pending && create(false)}
        okButtonProps={{ htmlType: "submit", form: "grant" }}
        okText="创建"
        confirmLoading={pending}
      >
        <Form
          id="grant"
          layout="vertical"
          initialValues={{ days: 90, scopes: ["read"] }}
          onFinish={issue}
        >
          <Form.Item
            name="name"
            label="令牌名称"
            rules={[
              { required: true, whitespace: true, message: "请填写令牌名称" },
            ]}
          >
            <Input maxLength={180} placeholder="例如，研发知识库助手" />
          </Form.Item>
          {!!projects.length && (
            <Form.Item
              name="project_ids"
              label="可访问的已有项目"
              extra="默认只读。需要写入时，请在下方勾选相应操作。"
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
                  label: projectName(p) + " · " + levels[p.role],
                }))}
              />
            </Form.Item>
          )}
          <Form.Item
            name="scopes"
            label="操作范围"
            dependencies={["project_ids"]}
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
                  if (!getFieldValue("project_ids")?.length)
                    throw new Error(
                      projects.length
                        ? "请选择已有项目，或勾选「创建工作空间」「创建项目」中的至少一项。"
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
              options={Object.entries(scopes).map(([value, label]) => ({
                value,
                label,
                disabled: value === "read",
              }))}
            />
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
                          label: w.name,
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
                  {selected.includes("memo:manage") && (
                    <p>
                      将备忘转为新文章需勾选「创建文章」，追加到已有文章需勾选「更新文章」。
                    </p>
                  )}
                </>
              );
            }}
          </Form.Item>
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
