import { Input } from "../Fields";
import { useState } from "react";
import { Button, Drawer, Empty, Tag, Tooltip } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import type { components } from "../api.generated";
import type { Level } from "./shared";
import "./TokenGrants.css";

export type Grant = components["schemas"]["Grant"];
type Space = { id: string; name: string; description?: string };
type Project = components["schemas"]["AuthorizedProject"] & { role: Level };
export type Directory = {
  workspaces: Space[];
  access_workspaces: (Space & { role: Level })[];
  projects: Project[];
};
type Group = Space & { create: boolean; dynamic: boolean; projects: Project[] };
type Summary = {
  groups: Group[];
  missingSpaces: number;
  missingProjects: number;
  empty: string;
  operations: string[];
};
const limit = 3;

/** 仅按令牌配置归组，不把动态包含的项目误计为逐项授权。 */
export function grantSummary(
  token: Required<Grant>,
  directory: Directory,
  operations: string[],
): Summary {
  const create = new Set(token.workspace_ids);
  const dynamic = new Set(token.access_workspace_ids);
  const explicit = new Set(token.project_ids);
  const groups = new Map<string, Group>();
  /** 同一空间可同时配置创建权限、动态授权和指定项目。 */
  function groupFor(id: string, name: string): Group {
    let group = groups.get(id);
    if (!group) {
      group = { id, name, create: false, dynamic: false, projects: [] };
      groups.set(id, group);
    }
    return group;
  }
  for (const space of directory.access_workspaces ?? []) {
    if (dynamic.delete(space.id)) groupFor(space.id, space.name).dynamic = true;
  }
  for (const space of directory.workspaces) {
    if (create.delete(space.id)) groupFor(space.id, space.name).create = true;
  }
  for (const project of directory.projects) {
    if (explicit.delete(project.id))
      groupFor(project.workspace_id, project.workspace_name).projects.push(
        project,
      );
  }
  return {
    groups: [...groups.values()].sort((a, b) =>
      a.name.localeCompare(b.name, "zh-CN"),
    ),
    missingSpaces: new Set([...create, ...dynamic]).size,
    missingProjects: explicit.size,
    empty: token.scopes.includes("workspace:create")
      ? "仅新建空间"
      : "暂无项目授权",
    operations,
  };
}

/** 工作空间的创建权限和动态访问权限相互独立。 */
function SpaceTags({ group }: { group: Group }) {
  return (
    <>
      {group.create && <Tag color="blue">可建项目</Tag>}
      {group.dynamic && (
        <Tooltip
          trigger={["hover", "focus"]}
          title="包含此工作空间当前及未来创建的项目，实际权限受账号角色限制。"
        >
          <Tag tabIndex={0} color="green">
            全部项目
          </Tag>
        </Tooltip>
      )}
    </>
  );
}

/** 不可用条目只提示数量，不展示历史名称或内部标识。 */
function Unavailable({ summary: s }: { summary: Summary }) {
  const labels = [
    s.missingSpaces && `${s.missingSpaces} 个空间`,
    s.missingProjects && `${s.missingProjects} 个项目`,
  ].filter(Boolean);
  return labels.length ? (
    <Tag color="orange">授权不可用 · {labels.join("、")}</Tag>
  ) : null;
}

/** 限制表格行高，完整的逐项授权可在抽屉内查阅。 */
export function GrantSummary({
  summary: s,
  show,
}: {
  summary: Summary;
  show: () => void;
}) {
  const more = s.groups.length - limit;
  return (
    <div className="token-summary" data-ui="token-summary">
      {s.groups.slice(0, limit).map((group) => (
        <div key={group.id}>
          <span className="token-space" title={group.name}>
            {group.name}
          </span>
          <SpaceTags group={group} />
          {!group.dynamic && group.projects.length > 0 && (
            <Tooltip
              trigger={["hover", "focus"]}
              title={
                <div className="token-preview">
                  {group.projects.slice(0, 8).map((p) => (
                    <div key={p.id}>{p.name}</div>
                  ))}
                  {group.projects.length > 8 && "其余项目请查看详情"}
                </div>
              }
            >
              <Tag tabIndex={0}>{group.projects.length} 个项目</Tag>
            </Tooltip>
          )}
        </div>
      ))}
      {!s.groups.length && !s.missingProjects && !s.missingSpaces && s.empty}
      <Unavailable summary={s} />
      <button className="token-more" onClick={show}>
        {more > 0 ? `另有 ${more} 个工作空间 · 查看全部` : "查看详情"} ›
      </button>
    </div>
  );
}

/** 操作名沿用授权表单，避免将部分操作概括为完整管理权限。 */
export function OperationSummary({
  operations,
  show,
}: {
  operations: string[];
  show: () => void;
}) {
  return (
    <>
      {operations.slice(0, limit).map((label, index, shown) => (
        <span className="token-operation" key={label}>
          {label}
          {index < shown.length - 1 && "、"}
        </span>
      ))}
      {operations.length > limit && (
        <button className="token-more" onClick={show}>
          另有 {operations.length - limit} 项权限 · 查看全部 ›
        </button>
      )}
    </>
  );
}

/** 搜索只筛选指定项目，不推断动态范围内的实际项目清单。 */
export function GrantDetails({
  summary: s,
  name,
  operationsFirst,
  close,
  edit,
}: {
  summary: Summary;
  name: string;
  operationsFirst: boolean;
  close: () => void;
  edit: () => void;
}) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const count = s.groups.reduce((sum, g) => sum + g.projects.length, 0);
  const matches = s.groups.flatMap((g) => {
    if (g.name.toLowerCase().includes(q)) return [g];
    const projects = g.projects.filter((p) => p.name.toLowerCase().includes(q));
    return projects.length ? [{ ...g, projects }] : [];
  });
  const permissions = (
    <section data-slot="operations">
      <h3>操作范围</h3>
      <div className="grant-tags">
        {s.operations.map((label) => (
          <Tag key={label}>{label}</Tag>
        ))}
      </div>
    </section>
  );
  return (
    <Drawer
      title="授权详情"
      open
      size={460}
      onClose={close}
      footer={
        <Button type="primary" onClick={edit}>
          编辑授权
        </Button>
      }
    >
      <div className="token-detail" data-ui="token-details">
        <h3>{name}</h3>
        <p>
          {s.groups.length} 个工作空间 · {count} 个指定项目
        </p>
        <Unavailable summary={s} />
        {!s.groups.length && !s.missingProjects && !s.missingSpaces && s.empty}
        {operationsFirst && permissions}
        {s.groups.length > 0 && (
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜索工作空间或指定项目"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        {q && !matches.length && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="没有匹配的工作空间或指定项目"
          />
        )}
        {matches.map((g) => (
          <details key={g.id + ":" + q} open>
            <summary>
              <strong>{g.name}</strong> <SpaceTags group={g} />
            </summary>
            {g.dynamic && (
              <p>动态授权包含当前及未来的全部项目，实际访问受账号角色限制。</p>
            )}
            {g.projects.length > 0 && (
              <>
                <small>指定项目 · {g.projects.length}</small>
                <ul>
                  {g.projects.map((p) => (
                    <li key={p.id}>{p.name}</li>
                  ))}
                </ul>
              </>
            )}
          </details>
        ))}
        {!operationsFirst && permissions}
      </div>
    </Drawer>
  );
}
