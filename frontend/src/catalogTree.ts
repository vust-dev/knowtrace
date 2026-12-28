/** 全景视图只处理已授权的列表字段，不读取文章正文或个人草稿。 */
import type { Doc, Item } from "./api";
import type { TreeFilter } from "./treeFilter";

type Folder = Pick<Item, "id" | "name" | "parent_id">;
type Article = Pick<
  Doc,
  "id" | "title" | "folder_id" | "status" | "revision_number" | "updated_at"
>;
export type CatalogRow = {
  key: string;
  name: string;
  depth: number;
  parent: string | null;
} & (
  | { article: Article }
  | { folder: Folder; count: number; children: CatalogRow[] }
);

/** 按项目目录建立索引，列表提示与拖动落点共用从根到叶的目录顺序。 */
export function folderPathLookup(folders: Folder[]) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  /** 由父链生成路径，避免同名目录歧义并识别非法落点。 */
  return function path(parent?: string | null) {
    const chain: Folder[] = [];
    while (parent) {
      const f = byId.get(parent);
      if (!f || chain.includes(f)) break;
      chain.unshift(f);
      parent = f.parent_id;
    }
    return chain;
  };
}

/** 保留接口给出的目录顺序及文章的手动顺序，按父节点一次分组。 */
export function groupByParent<T>(
  items: T[],
  parent: (item: T) => string | null | undefined,
) {
  const groups = new Map<string | null, T[]>();
  for (const item of items) {
    const id = parent(item) ?? null;
    const siblings = groups.get(id);
    if (siblings) siblings.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

/** 与后端拖动排序使用相同的同序号比较规则。 */
export function documentOrder(
  a: Pick<Doc, "id" | "sort_order">,
  b: Pick<Doc, "id" | "sort_order">,
) {
  return (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id.localeCompare(b.id);
}

/** 只在目录、文章或状态偏好变化时重建索引。 */
export function catalogIndex(
  folders: Folder[],
  docs: (Article & Pick<Doc, "sort_order">)[],
  selected: TreeFilter["selected"],
) {
  return {
    folders: groupByParent(folders, (f) => f.parent_id),
    docs: groupByParent(
      docs.filter((d) => selected.includes(d.status)).sort(documentOrder),
      (d) => d.folder_id,
    ),
  };
}

/** 目录命中向下保留子树，标题命中向上保留路径。计数与展开状态无关。 */
export function catalogResult(
  index: ReturnType<typeof catalogIndex>,
  term: string,
  hideEmpty: boolean,
) {
  const seen = new Set<string>();
  const branches = new Set<string>();
  const automatic = new Set<string>();
  const parents = new Map<string, string | null>();
  /** 同一节点只从所属目录进入一次，断链及循环数据不会从根目录进入。 */
  function visit(id: string | null, depth: number, include: boolean) {
    const children: CatalogRow[] = [];
    let count = 0;
    let matched = false;
    const parent = id && "folder/" + id;
    for (const folder of index.folders.get(id) ?? []) {
      const key = "folder/" + folder.id;
      if (seen.has(key)) continue;
      seen.add(key);
      const hit = !!term && folder.name.toLowerCase().includes(term);
      const sub = visit(folder.id, depth + 1, include || hit);
      if (hideEmpty && !sub.count) continue;
      if (!include && !hit && !sub.matched) continue;
      parents.set(key, parent);
      count += sub.count;
      if (hit || sub.matched) matched = true;
      if (sub.children.length) {
        branches.add(key);
        if (hit || sub.matched) automatic.add(key);
      }
      children.push({
        key,
        name: folder.name,
        depth,
        parent,
        folder,
        count: sub.count,
        children: sub.children,
      });
    }
    for (const article of index.docs.get(id) ?? []) {
      const key = "doc/" + article.id;
      if (seen.has(key)) continue;
      const hit = !!term && article.title.toLowerCase().includes(term);
      if (!include && !hit) continue;
      seen.add(key);
      parents.set(key, parent);
      if (hit) matched = true;
      count++;
      children.push({ key, name: article.title, depth, parent, article });
    }
    return { children, count, matched };
  }
  return { ...visit(null, 0, !term), branches, automatic, parents };
}

/** 只为当前可见的分支生成连续行，供键盘导航与虚拟滚动共用。 */
export function catalogRows(roots: CatalogRow[], expanded: Set<string>) {
  const rows: CatalogRow[] = [];
  function append(nodes: CatalogRow[]) {
    for (const row of nodes) {
      rows.push(row);
      if ("children" in row && expanded.has(row.key)) append(row.children);
    }
  }
  append(roots);
  return rows;
}
