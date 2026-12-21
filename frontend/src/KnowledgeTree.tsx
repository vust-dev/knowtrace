import { useTreeMove } from "./useTreeMove";
import { useCallback, useState } from "react";
import { useLocation } from "react-router";
import { Button, Tree, type TreeDataNode } from "antd";
import {
  DownOutlined,
  EditOutlined,
  FileTextOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  NodeCollapseOutlined,
  NodeExpandOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import type { Doc, Item } from "./api";

function loadExpanded(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

type Props = {
  project?: string;
  storageKey: string;
  docs: Doc[];
  folders: Item[];
  view: string;
  id?: string;
  menuOpen: boolean;
  go: (path: string) => void;
  refresh?: () => void;
  refreshing: boolean;
  manage?: (folder: Partial<Item>) => void;
};

export function KnowledgeTree({
  project,
  storageKey,
  folders,
  docs,
  view,
  id,
  menuOpen,
  go,
  manage,
  refresh,
  refreshing,
}: Props) {
  const location = useLocation();
  docs = [...docs].sort(
    (a, b) =>
      (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id.localeCompare(b.id),
  );
  const drag = useTreeMove(
    project,
    folders,
    docs,
    view === "edit" ? id : undefined,
    !!manage,
  );
  const [preferences, setPreferences] = useState(() => ({
    ids: loadExpanded(storageKey),
    manualAt: "",
  }));
  const selected = ["doc", "edit", "history"].includes(view)
    ? "doc/" + id
    : view === "folder"
      ? "folder/" + id
      : "";
  const parents = new Map(folders.map((f) => [f.id, f.parent_id]));
  const branches = new Set<string>();
  for (const parent of parents.values()) if (parent) branches.add(parent);
  for (const doc of docs) if (doc.folder_id) branches.add(doc.folder_id);
  const expanded = new Set(preferences.ids.filter((key) => branches.has(key)));
  // Reveal only the current path, until the user changes the tree on this page.
  if (selected && preferences.manualAt !== location.key) {
    let parent =
      view === "folder"
        ? parents.get(id ?? "")
        : docs.find((d) => d.id === id)?.folder_id;
    const visited = new Set<string>();
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      expanded.add(parent);
      parent = parents.get(parent);
    }
  }
  for (const key of drag.opened) expanded.add(key);
  function remember(ids: string[]) {
    drag.clearOpened();
    setPreferences({ ids, manualAt: location.key });
    try {
      localStorage.setItem(storageKey, JSON.stringify(ids));
    } catch {
      // The tree stays usable when storage is disabled or full.
    }
  }
  const allExpanded =
    branches.size > 0 && [...branches].every((id) => expanded.has(id));
  const toggleLabel = allExpanded ? "全部折叠" : "全部展开";
  /** 导航展开挤压目录时，只为原本可见的选中项做最少滚动，保留手动浏览位置。 */
  const reveal = useCallback(
    (label: HTMLSpanElement | null) => {
      if (!label) return;
      const container = label.closest<HTMLElement>(
        '[data-ui="knowledge-tree"]',
      );
      if (!container) return;
      let height = container.clientHeight;
      const observer = new ResizeObserver(() => {
        const next = container.clientHeight;
        if (next && next < height) {
          const bottom =
            label.getBoundingClientRect().bottom -
            container.getBoundingClientRect().top;
          if (bottom > next && bottom <= height)
            container.scrollTop += Math.ceil(bottom - next);
        }
        height = next;
      });
      observer.observe(container);
      const frame = requestAnimationFrame(() =>
        label.scrollIntoView({ block: "nearest", inline: "nearest" }),
      );
      return () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
      };
    },
    [menuOpen, selected],
  );
  function tree(parent: string | null): TreeDataNode[] {
    return [
      ...folders
        .filter((f) => f.parent_id === parent)
        .map((f) => {
          const children = tree(f.id);
          const key = "folder/" + f.id;
          return {
            key,
            title: (
              <span
                className="tree-folder"
                {...drag.bind({
                  id: f.id,
                  parent: f.parent_id,
                  folder: true,
                  name: f.name,
                })}
              >
                <span
                  ref={selected === key ? reveal : undefined}
                  className="tree-label"
                  title={f.name}
                >
                  {f.name}
                </span>
                {manage && (
                  <Button
                    size="small"
                    type="text"
                    aria-label={"管理目录：" + f.name}
                    title="管理目录"
                    icon={<EditOutlined />}
                    onClick={(e) => {
                      e.stopPropagation();
                      manage(f);
                    }}
                  />
                )}
              </span>
            ),
            icon:
              children.length && expanded.has(f.id) ? (
                <FolderOpenOutlined className="folder-icon" />
              ) : (
                <FolderOutlined className="folder-icon" />
              ),
            children,
          };
        }),
      ...docs
        .filter((d) => d.folder_id === parent)
        .map((d) => ({
          key: "doc/" + d.id,
          title: (
            <span
              {...drag.bind({
                id: d.id,
                parent: d.folder_id ?? null,
                folder: false,
                name: d.title,
                revision: d.current_revision_id,
              })}
              ref={selected === "doc/" + d.id ? reveal : undefined}
              className="tree-label"
              title={d.title}
            >
              {d.title}
            </span>
          ),
          icon: <FileTextOutlined />,
        })),
    ];
  }

  return (
    <>
      <div className="row muted" style={{ position: "relative" }}>
        {drag.dragging && (
          <div className="tree-drop" {...drag.bind()}>
            移到根目录
          </div>
        )}
        知识目录
        <div className="actions">
          {refresh && (
            <Button
              data-ui="refresh-knowledge-tree"
              aria-label="刷新知识目录"
              title="刷新知识目录"
              type="text"
              icon={<ReloadOutlined spin={refreshing} />}
              disabled={refreshing}
              onClick={refresh}
            />
          )}
          {branches.size > 0 && (
            <Button
              aria-label={toggleLabel}
              title={toggleLabel}
              type="text"
              icon={
                allExpanded ? <NodeCollapseOutlined /> : <NodeExpandOutlined />
              }
              onClick={() => remember(allExpanded ? [] : [...branches])}
            />
          )}
          {manage && (
            <Button
              title="新建目录"
              type="text"
              icon={<FolderAddOutlined />}
              onClick={() => manage({})}
            />
          )}
        </div>
      </div>
      <div
        data-ui="knowledge-tree"
        className="tree"
        onDragOver={(e) => {
          if (
            !drag.dragging ||
            e.currentTarget.scrollHeight <= e.currentTarget.clientHeight
          )
            return;
          const el = e.currentTarget,
            r = el.getBoundingClientRect();
          if (e.clientY < r.top + 24) el.scrollTop -= 14;
          if (e.clientY > r.bottom - 24) el.scrollTop += 14;
        }}
      >
        {folders.length + docs.length ? (
          <Tree
            showIcon
            blockNode
            switcherIcon={<DownOutlined />}
            expandedKeys={[...expanded].map((id) => "folder/" + id)}
            onExpand={(keys) =>
              remember(keys.map((key) => String(key).slice("folder/".length)))
            }
            selectedKeys={selected ? [selected] : []}
            treeData={tree(null)}
            onSelect={(_, info) => go(String(info.node.key))}
          />
        ) : (
          <p>暂无目录和文档</p>
        )}
      </div>
      {drag.hint && <small className="tree-hint">目标 · {drag.hint}</small>}
    </>
  );
}
