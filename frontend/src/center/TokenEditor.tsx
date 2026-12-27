/** 创建与编辑共用的令牌授权表单。 */
import { useState } from "react";
import { Alert, Button, Checkbox, Form, Segmented, Tooltip } from "antd";
import { QuestionCircleOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { DatePicker, Input, Select } from "../Fields";
import { fieldCount, fieldRule } from "../fieldLimits";
import { date } from "../api";
import { DATE } from "../datetime";
import { TokenAccess, type Access } from "./TokenAccess";
import type { Grant, Directory } from "./TokenGrants";
import "./TokenEditor.css";

type Scope = Required<Grant>["scopes"][number];
export const scopes: Record<Scope, string> = {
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
const groups: [string, Scope[]][] = [
  ["基础权限", ["read", "workspace:create", "project:create"]],
  [
    "知识管理",
    [
      "doc:create",
      "doc:update",
      "doc:delete",
      "folder:manage",
      "doc:image",
      "attachment:upload",
      "context:manage",
    ],
  ],
  [
    "备忘与批注",
    ["memo:manage", "memo:delete", "annotation:read", "annotation:manage"],
  ],
  ["协作室", ["room:read", "room:send", "room:manage"]],
];
const hints: Partial<Record<Scope, string>> = {
  "project:create":
    "仅工作空间所有者可创建项目。此令牌创建的项目会自动加入授权范围。",
  "workspace:create":
    "你将成为新空间的所有者。如需在其中创建项目，请同时勾选「创建项目」。",
  "context:manage": "仅工作空间所有者可管理项目记忆，此权限不授予文章编辑权。",
  "doc:delete": "删除文章只会移入回收站。",
  "doc:image":
    "可读取授权项目内文章及历史版本引用的图片原件和预览，不包含其他附件或个人草稿附件。",
  "annotation:read":
    "工具可读取你本人的批注和原文摘录。管理权限还允许新增、编辑、处理和删除批注。",
  "memo:manage":
    "转为文章需要创建或更新文章权限，成功后原备忘自动删除。直接删除需单独授权。",
};

/** 按业务分组展示，保持原有操作标识和依赖关系。 */
function ScopeOptions() {
  return groups.map(([title, items]) => (
    <section key={title}>
      <h4>{title}</h4>
      {items.map((value) => {
        const hint = hints[value];
        const box = (
          <Checkbox key={value} value={value} disabled={value === "read"}>
            {scopes[value]}
          </Checkbox>
        );
        return hint ? (
          <Tooltip key={value} title={hint} trigger={["hover", "focus"]}>
            <span className="token-option">
              {box}
              <QuestionCircleOutlined
                tabIndex={0}
                aria-label={scopes[value] + "说明"}
              />
            </span>
          </Tooltip>
        ) : (
          box
        );
      })}
    </section>
  ));
}

type Values = Grant & { days: number; end?: Dayjs };
/** 在固定操作栏汇总当前可访问项目，单独授权与动态授权重叠时不重复计算。 */
function Totals({
  directory,
  access,
  selected,
}: {
  directory: Directory;
  access?: Access;
  selected: Scope[];
}) {
  const dynamic = new Set(access?.access_workspace_ids);
  const explicit = new Set(access?.project_ids);
  const projects = directory.projects.filter(
    (p) => explicit.has(p.id) || dynamic.has(p.workspace_id),
  );
  const spaces = new Set([...dynamic, ...projects.map((p) => p.workspace_id)]);
  return (
    <span data-slot="grant-count">
      {spaces.size} 个空间 · {projects.length} 个项目 · {selected.length} 项权限
    </span>
  );
}

/** 窄屏只切换可见面板，保持两侧字段挂载以保留未保存的修改。 */
export function TokenEditor({
  directory,
  editing,
  removed,
  pending,
  cancel,
  save,
}: {
  directory: Directory;
  editing?: Required<Grant>;
  removed: boolean;
  pending: boolean;
  cancel: () => void;
  save: (grant: Values) => Promise<void>;
}) {
  const {
    projects,
    workspaces: spaces,
    access_workspaces: accessSpaces,
  } = directory;
  const [panel, setPanel] = useState("access");
  return (
    <Form<Values & { access: Access }>
      layout="vertical"
      className="token-editor"
      data-ui="token-editor"
      initialValues={{
        name: editing?.name,
        days: 90,
        scopes: editing?.scopes ?? ["read"],
        workspace_ids: editing?.workspace_ids,
        access: {
          project_ids: editing?.project_ids ?? [],
          access_workspace_ids: editing?.access_workspace_ids ?? [],
        },
      }}
      onFinish={({ access, ...values }) => save({ ...values, ...access })}
      onFinishFailed={({ errorFields }) => {
        if (
          errorFields.some((e) =>
            ["scopes", "workspace_ids"].includes(String(e.name[0])),
          )
        )
          setPanel("operations");
        requestAnimationFrame(() =>
          document
            .querySelector('[data-ui="token-editor"] .ant-form-item-has-error')
            ?.scrollIntoView({ block: "start" }),
        );
      }}
    >
      <div className="token-basics" data-slot="token-basics">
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
        {editing ? (
          <p title="编辑令牌不会改变有效期">
            有效期：
            {editing.expires_at
              ? date(editing.expires_at) + " 到期"
              : "永不过期"}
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
                    className="token-end"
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
                    title="长期有效，请妥善保管并在停用时撤销。"
                  />
                ) : null
              }
            </Form.Item>
          </>
        )}
      </div>
      {removed && (
        <Alert
          type="warning"
          title="保存后将移除当前账号已无权授权的项目或空间。"
        />
      )}
      <Segmented
        className="token-tabs"
        block
        value={panel}
        onChange={setPanel}
        options={[
          { label: "授权范围", value: "access" },
          { label: "操作权限", value: "operations" },
        ]}
      />
      <div className="token-panels" data-panel={panel}>
        <section data-slot="access">
          <h3>授权范围</h3>
          <p data-slot="access-hint">
            动态授权含现有及未来项目，取消后保留单独授权。
            <Tooltip
              title="跨项目共享需同时授权来源项目。"
              trigger={["hover", "focus", "click"]}
            >
              <button type="button" aria-label="跨项目共享授权说明">
                <QuestionCircleOutlined />
              </button>
            </Tooltip>
          </p>
          <Form.Item name="access" noStyle>
            <TokenAccess directory={directory} />
          </Form.Item>
        </section>
        <section data-slot="operations">
          <h3>操作权限</h3>
          <div className="token-operations">
            <Form.Item
              name="scopes"
              className="token-scope-field"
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
              dependencies={["access"]}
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
                      !getFieldValue("access")?.project_ids?.length &&
                      !getFieldValue("access")?.access_workspace_ids?.length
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
              <Checkbox.Group className="token-scopes">
                <ScopeOptions />
              </Checkbox.Group>
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(a, b) => a.scopes !== b.scopes}>
              {({ getFieldValue }) => {
                const selected: Scope[] = getFieldValue("scopes");
                const space = selected.includes("workspace:create");
                return (
                  <>
                    {selected.includes("project:create") &&
                      spaces.length > 0 && (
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
                          <Select
                            mode="multiple"
                            showSearch={{ optionFilterProp: "label" }}
                            placeholder="搜索并选择工作空间"
                            maxTagCount="responsive"
                            options={spaces.map((w) => ({
                              value: w.id,
                              label: w.name,
                            }))}
                          />
                        </Form.Item>
                      )}
                    {selected.includes("doc:image") && (
                      <p data-ui="document-image-grant">{hints["doc:image"]}</p>
                    )}
                  </>
                );
              }}
            </Form.Item>
          </div>
        </section>
      </div>
      <footer>
        <Form.Item noStyle shouldUpdate>
          {({ getFieldValue }) => (
            <Totals
              directory={directory}
              access={getFieldValue("access")}
              selected={getFieldValue("scopes")}
            />
          )}
        </Form.Item>
        <Button disabled={pending} onClick={cancel}>
          取消
        </Button>
        <Button type="primary" htmlType="submit" loading={pending}>
          {editing ? "保存" : "创建"}
        </Button>
      </footer>
    </Form>
  );
}
