import { message } from "antd";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { request, query, report, type Doc, type Item } from "./api";

type TreeItem = {
  folder: boolean;
  id: string;
  parent: string | null;
  name: string;
  revision?: string;
  insideOnly?: boolean;
};
type Target = {
  key: string;
  parent: string | null;
  side: "before" | "inside" | "after";
  index: number;
  insideOnly?: boolean;
};

/** 拖动只改变临时展开和插入提示，写入结果由服务端重新读取。 */
export function useTreeMove(
  project: string | undefined,
  folders: Item[],
  docs: Doc[],
  visible: { docs: Doc[]; folders: Item[] },
  filter: string,
  editing: string | undefined,
  enabled: boolean,
) {
  const [source, start] = useState<
    TreeItem & {
      folders: Item[];
      docs: Doc[];
      project?: string;
      visibleIds: Set<string>;
      filter: string;
    }
  >();
  const [target, show] = useState<Target>();
  const [pending, busy] = useState(false);
  const [opened, expand] = useState<string[]>([]);
  const timer = useRef<number>(0);
  const pressed = useRef<string | null>(null);
  const hover =
    target?.side === "inside" && !target.insideOnly ? target.parent : null;
  const byId = new Map(folders.map((f) => [f.id, f]));
  useEffect(() => {
    if (!hover) return;
    timer.current = window.setTimeout(
      () => expand((ids) => (ids.includes(hover) ? ids : [...ids, hover])),
      550,
    );
    return () => clearTimeout(timer.current);
  }, [hover]);
  /** 取消时不写回临时展开路径。 */
  function cancel() {
    start(undefined);
    show(undefined);
    expand([]);
  }
  // 条件改变后原落点可能已经消失，不能继续按旧视图提交。
  if (source && source.filter !== filter) cancel();
  /** 同层只比较同类节点，文章与目录不混排。 */
  function group(folder: boolean, parent: string | null) {
    return (
      folder
        ? (source?.folders ?? folders).filter((f) => f.parent_id === parent)
        : (source?.docs ?? docs).filter((d) => d.folder_id === parent)
    ).map((n) => n.id);
  }
  /** 由父链生成路径，避免同名目录歧义并识别非法落点。 */
  function path(parent: string | null) {
    const chain: Item[] = [];
    while (parent) {
      const f = byId.get(parent);
      if (!f || chain.includes(f)) break;
      chain.unshift(f);
      parent = f.parent_id;
    }
    return chain;
  }
  /** 同组上下边缘用于排序；目录中央接受文章或子目录。 */
  function locate(e: DragEvent, node?: TreeItem): Target | undefined {
    if (!source || source.project !== project || source.id === node?.id) return;
    const box = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - box.top) / box.height;
    const side =
      !node ||
      node.insideOnly ||
      (node.folder && (!source.folder || (y > 0.25 && y < 0.75)))
        ? "inside"
        : y < 0.5
          ? "before"
          : "after";
    if (node && !node.folder && source.folder) return;
    const parent = node ? (side === "inside" ? node.id : node.parent) : null;
    if (source.folder && path(parent).some((f) => f.id === source.id)) return;
    const siblings = group(source.folder, parent);
    const ids = siblings.filter((id) => id !== source.id);
    if (side !== "inside" && !ids.includes(node!.id)) return;
    const index =
      side === "inside"
        ? ids.length
        : ids.indexOf(node!.id) + Number(side === "after");
    if (parent === source.parent) {
      const from = siblings.indexOf(source.id);
      if (side === "inside" || from === index) return;
      // 仅跨过被隐藏的同级节点时，可见顺序未变，不应写回。
      if (
        !ids
          .slice(Math.min(from, index), Math.max(from, index))
          .some((id) => source.visibleIds.has(id))
      )
        return;
    }
    return {
      key: node?.id ?? "root",
      parent,
      side,
      index,
      insideOnly: node?.insideOnly,
    };
  }
  /** 提交拖动时看到的顺序，冲突或响应丢失后刷新列表，不自动重放。 */
  async function move(to: Target) {
    if (!source || pending || !project) return;
    cancel();
    busy(true);
    const dest = path(to.parent);
    try {
      await request(
        (source.folder ? "folders/" : "documents/") + source.id + "/move",
        "POST",
        {
          project_id: project,
          from_id: source.parent,
          parent_id: to.parent,
          base_revision_id: source.revision,
          source: group(source.folder, source.parent),
          target: group(source.folder, to.parent),
          index: to.index,
        },
      );
      expand(dest.map((d) => d.id));
      message.success(
        source.parent === to.parent
          ? "排序已保存"
          : "已移至 " + (dest.map((d) => d.name).join(" / ") || "根目录"),
      );
    } catch (err) {
      report(err);
    } finally {
      await Promise.all(
        [
          "projects/" + project + "/folders",
          "projects/" + project + "/documents",
          "documents/" + source.id,
        ].map((key) => query.invalidateQueries({ queryKey: [key] })),
      );
      busy(false);
    }
  }
  /** 仅允许编辑者发起本地拖动，外部文件和文字不能触发移动。 */
  function bind(node?: TreeItem) {
    const key = node?.id ?? "root";
    return {
      "data-ui": node ? "tree-node" : "tree-root-drop",
      "data-drop": target?.key === key ? target.side : undefined,
      draggable: !!(
        enabled &&
        node &&
        !node.insideOnly &&
        !pending &&
        node.id !== editing
      ),
      onMouseDownCapture: () => {
        pressed.current = node?.id ?? null;
      },
      onDragStart: (e: DragEvent) => {
        // 按下后若列表滚动或刷新，浏览器可能从原屏幕位置的另一行触发拖动。
        const origin = pressed.current;
        pressed.current = null;
        if (
          !node ||
          node.insideOnly ||
          node.id !== origin ||
          !enabled ||
          pending ||
          editing === node.id
        ) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("application/x-knowtrace", key);
        start({
          ...node,
          folders,
          docs,
          project,
          filter,
          visibleIds: new Set(
            (node.folder ? visible.folders : visible.docs).map((d) => d.id),
          ),
        });
      },
      onDragEnd: cancel,
      onDragOver: (e: DragEvent) => {
        if (!source) return;
        const to = locate(e, node);
        if (to) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }
        if (to?.key !== target?.key || to?.side !== target?.side) show(to);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          show(undefined);
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const to = locate(e, node);
        if (to) void move(to);
        else cancel();
      },
    };
  }
  return {
    bind,
    folderPath: (id: string) =>
      path(id)
        .map((folder) => folder.name)
        .join(" / "),
    opened,
    clearOpened: () => expand([]),
    dragging: !!source,
    // 临时落点已显示完整路径，避免重复提示挤占底部的可拖入区域。
    hint:
      target && !target.insideOnly
        ? path(target.parent)
            .map((d) => d.name)
            .join(" / ") || "根目录"
        : "",
  };
}
