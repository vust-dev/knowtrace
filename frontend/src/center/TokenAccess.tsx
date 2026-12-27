/** 令牌访问范围。按工作空间呈现，搜索和折叠只改变可见项。 */
import { useMemo, useState } from "react";
import { Checkbox, Empty, Tooltip } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import { Input } from "../Fields";
import { levels } from "./shared";
import type { Directory, Grant } from "./TokenGrants";

export type Access = Required<
  Pick<Grant, "project_ids" | "access_workspace_ids">
>;
type Group = {
  id: string;
  name: string;
  space?: Directory["access_workspaces"][number];
  projects: Directory["projects"];
};

/** 只有服务端列出的可动态授权空间才显示动态选项，空空间也可提前授权。 */
function groupDirectory(directory: Directory) {
  const groups = new Map<string, Group>();
  for (const space of directory.access_workspaces) {
    groups.set(space.id, {
      id: space.id,
      name: space.name,
      space,
      projects: [],
    });
  }
  for (const p of directory.projects) {
    const group: Group = groups.get(p.workspace_id) ?? {
      id: p.workspace_id,
      name: p.workspace_name,
      projects: [],
    };
    group.projects.push(p);
    groups.set(group.id, group);
  }
  return Array.from(groups.values());
}

/** 修改单个授权时保留被过滤、折叠或被空间动态授权覆盖的其他选择。 */
function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}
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

/** 两类授权分别记录；分组计数显示合并后可访问的项目数。 */
export function TokenAccess({
  directory,
  value,
  onChange,
}: {
  directory: Directory;
  value?: Access;
  onChange?: (next: Access) => void;
}) {
  const groups = useMemo(() => groupDirectory(directory), [directory]);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const keyword = query.trim().toLowerCase();
  const { project_ids = [], access_workspace_ids = [] } = value ?? {};
  const selected = new Set(project_ids);
  const visible = groups.flatMap((group) => {
    const matches = group.name.toLowerCase().includes(keyword);
    const projects = matches
      ? group.projects
      : group.projects.filter((p) => p.name.toLowerCase().includes(keyword));
    return matches || projects.length ? [{ group, projects }] : [];
  });
  const allClosed = visible.every(({ group }) => collapsed.includes(group.id));
  return (
    <div className="token-access">
      <div className="token-search">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="搜索工作空间或项目"
          aria-label="搜索工作空间或项目"
          value={query}
          onPressEnter={(e) => e.preventDefault()}
          onChange={(e) => {
            setQuery(e.target.value);
            setCollapsed([]);
          }}
        />
        {visible.length > 1 && (
          <button
            type="button"
            onClick={() =>
              setCollapsed(
                allClosed ? [] : visible.map(({ group }) => group.id),
              )
            }
          >
            {allClosed ? "全部展开" : "全部折叠"}
          </button>
        )}
      </div>
      <div data-slot="access-list">
        {!visible.length && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              keyword
                ? "没有匹配的工作空间或项目"
                : "暂无可授权的工作空间或项目"
            }
          />
        )}
        {visible.map(({ group, projects }) => {
          const { id, name, space } = group;
          const dynamic = access_workspace_ids.includes(id);
          const count = dynamic
            ? group.projects.length
            : group.projects.filter((p) => selected.has(p.id)).length;
          return (
            <details key={id} open={!collapsed.includes(id)}>
              <summary
                onClick={(event) => {
                  event.preventDefault();
                  setCollapsed((current) => toggle(current, id));
                }}
              >
                <strong>{name}</strong>
                <small>
                  {count} / {group.projects.length}
                </small>
              </summary>
              {space && (
                <Checkbox
                  checked={dynamic}
                  aria-label={name + " · 全部项目 · " + levels[space.role]}
                  onChange={() =>
                    onChange?.({
                      project_ids,
                      access_workspace_ids: toggle(access_workspace_ids, id),
                    })
                  }
                >
                  {grantLabel("动态授权全部项目", space.description)}
                  <small>{levels[space.role]}</small>
                </Checkbox>
              )}
              {projects.map((p) => (
                <Checkbox
                  key={p.id}
                  checked={selected.has(p.id)}
                  aria-label={name + " / " + p.name + " · " + levels[p.role]}
                  onChange={() =>
                    onChange?.({
                      project_ids: toggle(project_ids, p.id),
                      access_workspace_ids,
                    })
                  }
                >
                  {grantLabel(
                    p.name,
                    [
                      p.workspace_description &&
                        "空间　" + p.workspace_description,
                      p.description && "项目　" + p.description,
                    ]
                      .filter(Boolean)
                      .join("\n"),
                  )}
                  <small>{levels[p.role]}</small>
                  {dynamic && <span data-slot="covered">已覆盖</span>}
                </Checkbox>
              ))}
            </details>
          );
        })}
      </div>
    </div>
  );
}
