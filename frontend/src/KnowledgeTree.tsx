import { documentOrder, groupByParent } from "./catalogTree";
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
import { statuses, type Doc, type Item } from "./api";
import { TreeStatusFilter } from "./TreeStatusFilter";
import { matchingFolderIds, type TreeFilter } from "./treeFilter";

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
  filter: TreeFilter;
  docs: Doc[];
  folders: Item[];
  view: string;
  id?: string;
  unavailableId?: string;
  menuOpen: boolean;
  go: (path: string) => void;
  refresh?: () => void;
  refreshing: boolean;
  manage?: (folder: Partial<Item>) => void;
};

export function KnowledgeTree({
  project,
  storageKey,
  filter,
  folders,
  docs,
  view,
  id,
  unavailableId,
  menuOpen,
  go,
  manage,
  refresh,
  refreshing,
}: Props) {
  const location = useLocation();
  docs = [...docs].sort(documentOrder);
  const current = ["doc", "edit", "history"].includes(view)
    ? docs.find((d) => d.id === id)
    : undefined;
  const temporary =
    current && !filter.selected.includes(current.status)
      ? current.id
      : undefined;
  const visible = docs.filter(
    (d) =>
      d.id !== unavailableId &&
      (d.id === temporary || filter.selected.includes(d.status)),
  );
  const parents = new Map(folders.map((f) => [f.id, f.parent_id]));
  const kept = filter.hideEmpty
    ? matchingFolderIds(parents, visible, filter.created)
    : undefined;
  const shownFolders = kept ? folders.filter((f) => kept.has(f.id)) : folders;
  const drag = useTreeMove(
    project,
    folders,
    docs,
    { docs: visible, folders: shownFolders },
    filter.selected.join() + ":" + filter.hideEmpty,
    view === "edit" ? id : undefined,
    !!manage,
  );
  const [preferences, setPreferences] = useState(() => ({
    ids: loadExpanded(storageKey),
    manualAt: "",
  }));
  const selected = current
    ? "doc/" + current.id
    : view === "folder"
      ? "folder/" + id
      : "";
  // 只在末尾追加临时落点。原位插入会让起拖时指针下的目标变成另一行。
  const dropFolders =
    drag.dragging && kept ? folders.filter((f) => !kept.has(f.id)) : [];
  const latest = filter.created.at(-1);
  const focusFolder = latest && parents.has(latest) ? latest : undefined;
  const focus = focusFolder ? "folder/" + focusFolder : selected;
  const position = location.key + ":" + (focusFolder ?? "");
  const branches = new Set<string>();
  for (const folder of shownFolders)
    if (folder.parent_id) branches.add(folder.parent_id);
  for (const doc of visible) if (doc.folder_id) branches.add(doc.folder_id);
  const expanded = new Set(preferences.ids.filter((key) => branches.has(key)));
  // 新建目录时展开父路径，不切换当前阅读或编辑页面。
  if (preferences.manualAt !== position) {
    for (let parent of [
      view === "folder" ? parents.get(id ?? "") : current?.folder_id,
      parents.get(focusFolder ?? ""),
    ]) {
      const visited = new Set<string>();
      while (parent && !visited.has(parent)) {
        visited.add(parent);
        expanded.add(parent);
        parent = parents.get(parent);
      }
    }
  }
  for (const key of drag.opened) expanded.add(key);
  function remember(ids: string[]) {
    drag.clearOpened();
    setPreferences({ ids, manualAt: position });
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
    [menuOpen, focus, filter.selected, filter.hideEmpty],
  );
  const byParent = groupByParent(shownFolders, (f) => f.parent_id);
  const byFolder = groupByParent(visible, (d) => d.folder_id);
  function tree(parent: string | null): TreeDataNode[] {
    return [
      ...(byParent.get(parent) ?? []).map((f) => {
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
                ref={focus === key ? reveal : undefined}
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
      ...(byFolder.get(parent) ?? []).map((d) => ({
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
            ref={focus === "doc/" + d.id ? reveal : undefined}
            className="tree-article"
            title={d.title}
          >
            <span className="tree-label">{d.title}</span>
            {(d.id === temporary || d.status !== "active") && (
              <span
                data-slot="article-status"
                data-temporary={d.id === temporary}
              >
                {d.id === temporary && "临时 · "}
                {statuses[d.status]}
              </span>
            )}
          </span>
        ),
        icon: <FileTextOutlined />,
      })),
    ];
  }

  return (
    <>
      <div className="row muted" data-ui="knowledge-tree-toolbar">
        {drag.dragging && (
          <div className="tree-drop" {...drag.bind()}>
            移到根目录
          </div>
        )}
        {project ? (
          <button
            data-ui="open-catalog"
            aria-label="打开目录全景视图"
            title="打开目录全景视图"
            aria-current={view === "catalog" ? "page" : undefined}
            onClick={() => go("catalog")}
          >
            知识目录
          </button>
        ) : (
          "知识目录"
        )}
        <div className="actions">
          {project && <TreeStatusFilter {...filter} />}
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
        {shownFolders.length + visible.length ? (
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
        ) : docs.length || folders.length ? (
          <p>
            {docs.length ? "当前筛选条件下暂无文章" : "当前没有可显示的目录"}
            <br />
            <Button type="link" size="small" onClick={filter.showAll}>
              显示全部
            </Button>
          </p>
        ) : (
          <p>暂无目录和文档</p>
        )}
        {dropFolders.length > 0 && (
          <div data-ui="hidden-folder-targets">
            <small>其他可移入目录</small>
            {dropFolders.map((folder) => (
              <div
                key={folder.id}
                className="tree-folder"
                {...drag.bind({
                  id: folder.id,
                  parent: folder.parent_id,
                  folder: true,
                  name: folder.name,
                  insideOnly: true,
                })}
              >
                <FolderOutlined className="folder-icon" />
                <span>{drag.folderPath(folder.id)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {drag.hint && <small className="tree-hint">目标 · {drag.hint}</small>}
    </>
  );
}
