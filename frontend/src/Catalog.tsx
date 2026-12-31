import { Input } from "./Fields";
/** 工作台知识目录全景视图。历史记录只保留查找条件和节点编号，不缓存标题和正文。 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Button, Empty, Spin, Tag, Tooltip } from "antd";
import {
  DownOutlined,
  RightOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import {
  date,
  isUnavailable,
  statuses,
  useDataQuery,
  type Doc,
  type Item,
} from "./api";
import {
  catalogIndex,
  catalogResult,
  catalogRows,
  folderPathLookup,
  type CatalogRow,
} from "./catalogTree";
import { TreeStatusFilter } from "./TreeStatusFilter";
import type { TreeFilter } from "./treeFilter";
import type { CatalogTarget } from "./navigation";
import "./catalog.css";

type Position = { path: string[]; offset: number; focus?: string[] };
type View = { expanded?: Set<string>; position?: Position };
export type CatalogSnapshot = { query: string; normal: View; search: View };
type Props = {
  root: string;
  project: string;
  entry: string;
  history: Map<string, CatalogSnapshot>;
  target?: CatalogTarget;
  filter: TreeFilter;
  canEdit: boolean;
  go: (path: string) => void;
  refresh: () => void;
};

/** 每次进入或从文章返回时复核两份列表，复核完成前不回显历史数据。 */
export default function Catalog(props: Props) {
  const folders = useDataQuery<Item[]>(props.root + "folders");
  const documents = useDataQuery<Doc[]>(props.root + "documents");
  const denied = isUnavailable(folders.error) || isUnavailable(documents.error);
  useLayoutEffect(() => {
    if (denied) props.history.clear();
  }, [denied, props.history]);
  if (denied)
    return (
      <Empty description="资源不存在或无权访问">
        <Button onClick={() => props.go("library")}>返回知识库</Button>
      </Empty>
    );
  if (folders.isError || documents.isError)
    return (
      <Empty description="知识目录加载失败">
        <Button
          loading={folders.isFetching || documents.isFetching}
          onClick={props.refresh}
        >
          重试
        </Button>
      </Empty>
    );
  if (
    !folders.isFetchedAfterMount ||
    !documents.isFetchedAfterMount ||
    !folders.data ||
    !documents.data
  )
    return <Spin />;
  return (
    <CatalogBrowser {...props} folders={folders.data} docs={documents.data} />
  );
}

/** 仅根据最新授权列表展开来源路径。目录已移动时退回当前父目录，筛选隐藏时逐级向上定位。 */
function initialView(
  target: CatalogTarget | undefined,
  folders: Item[],
  docs: Doc[],
): View {
  if (!target) return {};
  const article = docs.find((d) => d.id === target.articleId);
  if (!article) return {};
  const path = folderPathLookup(folders)(article.folder_id)
    .reverse()
    .map((f) => "folder/" + f.id);
  const index = path.indexOf("folder/" + target.folderId);
  const anchor = index < 0 ? ["doc/" + article.id, ...path] : path.slice(index);
  return {
    expanded: new Set(path),
    // 面包屑只滚动定位，避免自动聚焦触发名称提示。历史返回仍恢复原焦点。
    position: { path: anchor, offset: 0 },
  };
}

/** 搜索临时展开与普通浏览分别记录，清空关键词即可恢复原来的分支和位置。 */
function CatalogBrowser({
  folders,
  docs,
  project,
  entry,
  history,
  target,
  filter,
  canEdit,
  go,
}: Props & { folders: Item[]; docs: Doc[] }) {
  const [state, setState] = useState<CatalogSnapshot>(
    () =>
      history.get(entry) ?? {
        query: "",
        normal: initialView(target, folders, docs),
        search: {},
      },
  );
  const term = state.query.trim().toLowerCase();
  const mode = term ? "search" : "normal";
  const view = state[mode];
  const index = useMemo(
    () => catalogIndex(folders, docs, filter.selected),
    [folders, docs, filter.selected],
  );
  const result = useMemo(
    () => catalogResult(index, term, filter.hideEmpty),
    [index, term, filter.hideEmpty],
  );
  const expanded = view.expanded ?? result.automatic;
  const rows = useMemo(
    () => catalogRows(result.children, expanded),
    [result, expanded],
  );
  const position = useRef(view.position);
  useLayoutEffect(() => {
    position.current = view.position;
  }, [view.position, term]);
  useLayoutEffect(() => {
    return () => {
      history.set(entry, {
        ...state,
        [mode]: { ...view, position: position.current },
      });
      // 历史只在当前工作台内有效，限制大型项目反复进入时的内存开销。
      if (history.size > 20) history.delete(history.keys().next().value!);
    };
  }, [history, entry, state, mode, view]);

  /** 改变实际匹配词时重新展开命中路径，不因首尾空格重置手动折叠。 */
  function search(query: string) {
    const next = query.trim().toLowerCase();
    if (next === term) setState({ ...state, query });
    else
      setState({
        query,
        normal: term
          ? state.normal
          : { ...state.normal, position: position.current },
        search: {},
      });
  }
  /** 只变更当前模式的展开集合，不改侧栏持久化偏好。 */
  function expand(ids: Set<string>) {
    setState({ ...state, [mode]: { ...view, expanded: ids } });
  }
  const empty = !folders.length && !docs.length;
  return (
    <section data-page="catalog">
      <small>{project} / 知识目录</small>
      <div className="catalog-heading">
        <h1>知识目录</h1>
        <span data-ui="catalog-total" aria-live="polite">
          共 {result.count} 篇文章
        </span>
      </div>
      <div className="catalog-tools">
        <Input
          prefix={<SearchOutlined />}
          allowClear
          aria-label="查找目录或文章标题"
          placeholder="查找目录或文章标题"
          value={state.query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") search("");
          }}
        />
        <TreeStatusFilter {...filter} />
        <Button
          disabled={![...result.branches].some((key) => !expanded.has(key))}
          onClick={() => expand(result.branches)}
        >
          全部展开
        </Button>
        <Button
          disabled={![...expanded].some((key) => result.branches.has(key))}
          onClick={() => expand(new Set())}
        >
          全部折叠
        </Button>
      </div>
      {rows.length ? (
        <CatalogTable
          key={term}
          rows={rows}
          expanded={expanded}
          term={term}
          parents={result.parents}
          restore={view.position}
          targetFolderId={target?.folderId}
          remember={(p) => {
            position.current = p;
          }}
          activate={(row) => {
            if ("article" in row) return go(row.key);
            const ids = new Set(expanded);
            if (!ids.delete(row.key)) ids.add(row.key);
            expand(ids);
          }}
        />
      ) : empty ? (
        <Empty description="这里还没有知识文档">
          {canEdit && (
            <Button type="primary" onClick={() => go("new")}>
              创建第一篇知识
            </Button>
          )}
        </Empty>
      ) : term ? (
        <Empty description="没有匹配的目录或文章">
          <Button onClick={() => search("")}>清空查找</Button>
        </Empty>
      ) : (
        <Empty description="当前筛选条件下暂无文章">
          <Button onClick={filter.showAll}>显示全部</Button>
        </Empty>
      )}
    </section>
  );
}

/** 使用原始文本片段高亮，关键词中的正则符号按普通字符匹配。 */
function highlight(name: string, term: string) {
  if (!term) return name;
  const parts = [];
  const lower = name.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, from)) {
    parts.push(
      name.slice(from, at),
      <mark key={at}>{name.slice(at, at + term.length)}</mark>,
    );
    from = at + term.length;
  }
  return [...parts, name.slice(from)];
}

// 统一行高让定位不受视口外的长标题影响，完整名称通过悬停和键盘聚焦展示。
const rowHeight = 44;
const headHeight = 40;
type TableProps = {
  rows: CatalogRow[];
  parents: Map<string, string | null>;
  term: string;
  expanded: Set<string>;
  restore?: Position;
  targetFolderId?: string;
  remember: (position: Position) => void;
  activate: (row: CatalogRow) => void;
};

/** 只挂载视口与前后少量行，使用稳定节点而非旧行号恢复浏览位置。 */
function CatalogTable({
  rows,
  parents,
  term,
  expanded,
  restore,
  targetFolderId,
  remember,
  activate,
}: TableProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(500);
  const [top, setTop] = useState(0);
  const pendingFocus = useRef<number | undefined>(undefined);
  const first = Math.max(
    0,
    Math.min(rows.length - 1, Math.floor(top / rowHeight)) - 6,
  );
  const end = Math.min(rows.length, first + Math.ceil(height / rowHeight) + 13);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    setHeight(el.clientHeight);
    if (restore) {
      const indices = new Map(rows.map((r, i) => [r.key, i]));
      /** 原文章移出结果时，按原路径逐级寻找仍然可见的目录。 */
      function nearest(path: string[]) {
        return path.map((key) => indices.get(key)).find((i) => i !== undefined);
      }
      const index = nearest(restore.path);
      let y = index === undefined ? 0 : index * rowHeight + restore.offset;
      if (restore.focus) {
        const focus = nearest(restore.focus) ?? index;
        pendingFocus.current = focus;
        if (
          focus !== undefined &&
          (focus * rowHeight < y ||
            (focus + 1) * rowHeight > y + el.clientHeight - headHeight)
        )
          y = focus * rowHeight;
      }
      el.scrollTop = y;
      setTop(el.scrollTop);
    }
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const index = pendingFocus.current;
    if (index === undefined) return;
    const button = viewport.current?.querySelector<HTMLButtonElement>(
      `[data-index="${index}"] button`,
    );
    if (button) {
      pendingFocus.current = undefined;
      button.focus({ preventScroll: true });
    }
  });

  /** 结果中的父链只包含已授权且符合筛选条件的节点。 */
  function pathToRoot(key: string | null) {
    const path: string[] = [];
    while (key) {
      path.push(key);
      key = parents.get(key) ?? null;
    }
    return path;
  }
  /** 打开文章时分别记录首行与焦点，返回时尽可能保持两者的相对位置。 */
  function locate(focus?: string) {
    const y = viewport.current!.scrollTop;
    remember({
      path: pathToRoot(rows[Math.floor(y / rowHeight)]?.key),
      offset: y % rowHeight,
      focus: focus ? pathToRoot(focus) : undefined,
    });
  }
  /** 键盘跨越虚拟窗口时先滚动，再把焦点移到刚挂载的行。 */
  function move(e: KeyboardEvent, index: number) {
    const row = rows[index];
    const el = viewport.current!;
    let next = index;
    if (e.key === "ArrowDown") next++;
    else if (e.key === "ArrowUp") next--;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = rows.length - 1;
    else if (e.key === "ArrowLeft" && !expanded.has(row.key) && row.parent)
      next = rows.findIndex((r) => r.key === row.parent);
    else if (e.key === "ArrowRight" && expanded.has(row.key)) next++;
    else if (
      (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
      "folder" in row &&
      row.children.length &&
      expanded.has(row.key) === (e.key === "ArrowLeft")
    ) {
      e.preventDefault();
      activate(row);
      return;
    } else return;
    e.preventDefault();
    if (next < 0 || next >= rows.length) return;
    const y = next * rowHeight;
    el.scrollTop = Math.max(
      y + rowHeight + headHeight - el.clientHeight,
      Math.min(y, el.scrollTop),
    );
    const button = el.querySelector<HTMLButtonElement>(
      `[data-index="${next}"] button`,
    );
    if (button) button.focus({ preventScroll: true });
    else pendingFocus.current = next;
    setTop(el.scrollTop);
  }
  return (
    <div
      data-ui="catalog-scroll"
      ref={viewport}
      onScroll={(e) => {
        setTop(e.currentTarget.scrollTop);
        locate();
      }}
    >
      <table aria-label="知识目录全景视图" aria-rowcount={rows.length + 1}>
        <thead>
          <tr style={{ height: headHeight }}>
            <th>名称</th>
            <th>状态</th>
            <th>修订号</th>
            <th>最后更新</th>
          </tr>
        </thead>
        <tbody>
          {first > 0 && (
            <tr aria-hidden style={{ height: first * rowHeight }} />
          )}
          {rows.slice(first, end).map((row, i) => {
            const index = first + i;
            const folder = "folder" in row;
            const destination = folder && row.folder.id === targetFolderId;
            const branch = folder && !!row.children.length;
            const open = branch && expanded.has(row.key);
            return (
              <tr
                key={row.key}
                data-index={index}
                data-location={destination ? "folder" : undefined}
                data-ui={folder ? "catalog-folder" : "catalog-article"}
                aria-rowindex={index + 2}
                style={{ height: rowHeight }}
              >
                <td>
                  <Tooltip
                    trigger={["hover", "focus"]}
                    title={row.name}
                    placement="topLeft"
                    mouseEnterDelay={0.55}
                  >
                    <button
                      style={{
                        paddingLeft: `min(calc(${row.depth} * var(--catalog-indent)),40%)`,
                      }}
                      aria-disabled={(folder && !branch) || undefined}
                      aria-expanded={branch ? open : undefined}
                      onKeyDown={(e) => move(e, index)}
                      onClick={() => {
                        if (folder && !branch) return;
                        locate(folder ? undefined : row.key);
                        activate(row);
                      }}
                    >
                      <span data-slot="toggle">
                        {branch &&
                          (open ? <DownOutlined /> : <RightOutlined />)}
                      </span>
                      {folder ? (
                        open ? (
                          <FolderOpenOutlined />
                        ) : (
                          <FolderOutlined />
                        )
                      ) : (
                        <FileTextOutlined />
                      )}
                      <span data-slot="name">{highlight(row.name, term)}</span>
                      {folder && <span data-slot="count">{row.count}</span>}
                    </button>
                  </Tooltip>
                </td>
                {folder ? (
                  <>
                    <td />
                    <td />
                    <td />
                  </>
                ) : (
                  <>
                    <td>
                      <Tag
                        color={
                          row.article.status === "active" ? "green" : "default"
                        }
                      >
                        {statuses[row.article.status]}
                      </Tag>
                    </td>
                    <td>R{row.article.revision_number}</td>
                    <td>{date(row.article.updated_at)}</td>
                  </>
                )}
              </tr>
            );
          })}
          {end < rows.length && (
            <tr
              aria-hidden
              style={{ height: (rows.length - end) * rowHeight }}
            />
          )}
        </tbody>
      </table>
    </div>
  );
}
