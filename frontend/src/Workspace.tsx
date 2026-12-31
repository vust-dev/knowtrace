import { Select, Input, InputNumber } from "./Fields";
import { fieldRule, fieldCount } from "./fieldLimits";
import { ArticleRows } from "./ArticleActions";
import { useRoomNotifications } from "./RoomNotifications";
import Rooms from "./Rooms";
import { useSharingNoticeCount } from "./KnowledgeSharing";
import { ProjectMemory } from "./ProjectMemory";
import { DraftInbox } from "./Drafts";
import { AnnotationInbox, usePendingCount } from "./Annotations";
import { FestivalButton } from "./festivals/Controls";
import { Decoration } from "./festivals/Festivals";
import { UserAvatar } from "./UserAvatar";
import { ReferenceTarget } from "./referenceTarget";
import { useWorkbench } from "./navigation";
import { Author, FeaturesContext } from "./Contributions";
import {
  lazy,
  Suspense,
  type ComponentType,
  type ReactNode,
  useId,
  useMemo,
  useState,
  useContext,
} from "react";
import { useLocation, useNavigate } from "react-router";
import {
  useIsFetching,
  useQueries,
  useQueryClient,
  type QueryFilters,
} from "@tanstack/react-query";
import {
  Layout,
  Spin,
  Button,
  Dropdown,
  Empty,
  Tag,
  Tooltip,
  Popconfirm,
  Modal,
  Form,
} from "antd";
import { KnowledgeTree } from "./KnowledgeTree";
import type { CatalogSnapshot } from "./Catalog";
import { folderPathLookup } from "./catalogTree";
import { useTreeFilter } from "./treeFilter";
import { useNameForm } from "./useNameForm";
import {
  BookOutlined,
  DownOutlined,
  UpOutlined,
  BulbOutlined,
  FileTextOutlined,
  PlusOutlined,
  HistoryOutlined,
  TagsOutlined,
  DeleteOutlined,
  SnippetsOutlined,
  CommentOutlined,
  FormOutlined,
  PaperClipOutlined,
  SearchOutlined,
  MenuOutlined,
  ExportOutlined,
  ImportOutlined,
} from "@ant-design/icons";
import { settingsContext } from "./center/navigation";
import { Brand } from "./Brand";
import {
  act,
  endSession,
  api,
  date,
  isUnavailable,
  read,
  report,
  resourceLabels,
  folderOptions,
  statuses,
  useData,
  useDataQuery,
  type Doc,
  type Item,
  type User,
} from "./api";
import { PurgeDocument } from "./PurgeDocument";
import { Memos, Files, Search } from "./Panels";

/** 长名称按内容撑开列表，空间不足时平移到视口内，保留垂直翻转能力。 */
const scopePopup = {
  popupMatchSelectWidth: false,
  popupAlign: {
    overflow: { shiftX: true, adjustY: true },
    htmlRegion: "visible",
  },
  classNames: { popup: { root: "scope-options" } },
} as const;

/** 选中项与列表共用悬停说明，名称仍参与原有的自适应布局。 */
function scopeOptions(items: Item[]) {
  const display = resourceLabels(items);
  return items.map((item) => {
    const label = display(item);
    return {
      label,
      value: item.id,
      title: item.description ? label + "\n" + item.description : label,
    };
  });
}

const Editor = lazy(() =>
  import("./Writing").then((m) => ({ default: m.Editor })),
);
const Reader = lazy(() =>
  import("./Reader").then((m) => ({ default: m.Reader })),
);
const FixedReader = lazy(() =>
  import("./Reader").then((m) => ({ default: m.FixedReader })),
);
const History = lazy(() =>
  import("./Writing").then((m) => ({ default: m.History })),
);

const Catalog = lazy(() => import("./Catalog"));
const tabs = [
  { id: "rooms", name: "协作室", icon: <CommentOutlined /> },
  { id: "memos", name: "备忘录", icon: <SnippetsOutlined /> },
  { id: "annotations", name: "我的批注", icon: <FormOutlined /> },
  { id: "drafts", name: "我的草稿", icon: <FileTextOutlined /> },
  { id: "recent", name: "最近更新", icon: <HistoryOutlined /> },
  { id: "memory", name: "项目记忆", icon: <BulbOutlined /> },
  { id: "tags", name: "标签", icon: <TagsOutlined /> },
  { id: "files", name: "附件", icon: <PaperClipOutlined /> },
  { id: "trash", name: "回收站", icon: <DeleteOutlined /> },
];

/** 折叠仅改变导航布局，提醒订阅和下方目录树的状态独立保留。 */
function WorkbenchNav({
  context: { userId, canEdit, root, go },
  title,
  notices,
}: {
  context: Context;
  title: string;
  notices: ReturnType<typeof useRoomNotifications>;
}) {
  const group = useId();
  const storageKey = "knowtrace:" + userId + ":navigation-collapsed";
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "true";
    } catch {
      return false;
    }
  });
  const pending = usePendingCount();
  const reviews = useSharingNoticeCount(canEdit ? root : "");
  const library = title === "知识库";
  const label = collapsed ? "展开导航" : "收起导航";
  const description = collapsed && !library ? "当前页面为" + title : "";
  // 未读总数包含提及，同一模块只占一个快捷入口。
  const { mentions, unread } = notices;
  const reminders = [
    {
      target: "rooms",
      count: mentions || unread,
      icon: mentions ? (
        <span className="mention-symbol">@</span>
      ) : (
        <CommentOutlined />
      ),
      hint: mentions
        ? `协作室 · ${unread} 条未读消息，含 ${mentions} 条提及`
        : `协作室 · ${unread} 条未读消息`,
    },
    {
      target: "memory",
      count: reviews,
      icon: <BulbOutlined />,
      hint: `项目记忆 · ${reviews} 项共享知识待复核`,
    },
    {
      target: "annotations",
      count: pending,
      icon: <FormOutlined />,
      hint: `我的批注 · ${pending} 条待处理批注`,
    },
  ].filter((item) => item.count > 0);

  /** 目录拖动期间保持落点稳定。浏览器禁用存储时仍允许手动切换。 */
  function toggle(button: HTMLButtonElement) {
    if (button.closest("aside")?.querySelector('[data-ui="tree-root-drop"]'))
      return;
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(storageKey, String(!collapsed));
    } catch {
      // 存储受限时只保留当前工作台内的选择。
    }
  }

  return (
    <nav aria-label="工作台导航">
      <div className={library ? "library-row active" : "library-row"}>
        <button
          type="button"
          data-ui="open-library"
          onClick={() => go("library")}
        >
          <BookOutlined />
          知识库
        </button>
        {collapsed &&
          reminders.map(({ target, count, icon, hint }) => (
            <Tooltip key={target} title={hint} trigger={["hover", "focus"]}>
              <button
                type="button"
                data-ui="navigation-notice"
                data-target={target}
                data-mention={target === "rooms" && mentions > 0}
                aria-label={hint}
                onClick={() => go(target)}
              >
                {icon}
                <span data-slot="count" data-wide={count > 9}>
                  {count > 99 ? "99+" : count}
                </span>
              </button>
            </Tooltip>
          ))}
        <button
          type="button"
          data-ui="toggle-workbench-nav"
          aria-label={label}
          aria-description={description || undefined}
          aria-controls={group}
          aria-expanded={!collapsed}
          title={description ? label + " · " + description : label}
          onClick={(event) => toggle(event.currentTarget)}
        >
          {collapsed ? <DownOutlined /> : <UpOutlined />}
        </button>
      </div>
      <div id={group} data-ui="workbench-nav-items" hidden={collapsed}>
        {tabs
          .filter((t) => canEdit || t.id !== "trash")
          .map((t) => (
            <button
              key={t.id}
              type="button"
              className={title === t.name ? "active" : ""}
              onClick={() => go(t.id)}
            >
              {t.icon}
              {t.name}
              {t.id === "annotations" && pending > 0 && (
                <span className="annotation-count" data-ui="pending-count">
                  {pending}
                </span>
              )}
              {t.id === "rooms" && notices.badge}
              {t.id === "memory" && reviews > 0 && (
                <Tag
                  color="orange"
                  title="共享知识待复核"
                  data-ui="sharing-badge"
                >
                  {reviews}
                </Tag>
              )}
            </button>
          ))}
      </div>
    </nav>
  );
}

export type Context = {
  userId: string;
  space?: Item;
  root: string;
  docs: Doc[];
  folders: Item[];
  go: (path: string) => void;
  canEdit: boolean;
  owner: boolean;
};
function Content({ children }: { children: ReactNode }) {
  return (
    <main className="content">
      <Suspense fallback={<Spin />}>{children}</Suspense>
    </main>
  );
}

type WorkspaceProps = {
  me: User;
  StartupScreen: ComponentType<{ reconnect?: () => void }>;
};
const About = lazy(() => import("./About"));

/** 只刷新当前视图已挂载的查询。编辑器也读取文章详情，但不能在编辑中替换草稿基准。 */
function useTreeRefresh(
  root: string,
  view: string,
  id: string,
  revision: string | null,
) {
  const client = useQueryClient();
  const article = "documents/" + id;
  const details: string[] = [];
  if (view === "doc") {
    details.push(
      revision === null ? article : article + "/revisions/" + revision,
    );
  } else if (view === "history") {
    details.push(article + "/revisions", article + "/activity");
  } else if (view === "edit") {
    details.push(article);
  }
  // 只订阅当前页面的授权结果，不发起请求，也不将编辑器加入刷新范围。
  const observed = useQueries({
    queries: details.map((path) => ({
      queryKey: [path],
      queryFn: () => read(path),
      enabled: false,
    })),
  });
  const articleUnavailable = observed.some(({ error }) => isUnavailable(error));
  const paths = [root + "folders", root + "documents"];
  if (view !== "edit") paths.push(...details);
  const targets: QueryFilters = {
    type: "active",
    predicate: ({ queryKey }) =>
      queryKey.length === 1 &&
      typeof queryKey[0] === "string" &&
      paths.includes(queryKey[0]),
  };
  const refreshing = useIsFetching(targets) > 0;

  /** 各请求独立完成，某一项出错时仍允许其他区域更新并保留具体错误。 */
  async function refresh() {
    if (!navigator.onLine) {
      report(new Error("刷新失败，请检查网络连接后重试"));
      return;
    }
    try {
      await client.refetchQueries(targets, {
        cancelRefetch: false,
        throwOnError: true,
      });
    } catch (reason) {
      report(
        new Error(
          "刷新失败，请重试" +
            (reason instanceof Error ? " · " + reason.message : ""),
        ),
      );
    }
  }
  return { refresh, refreshing, articleUnavailable };
}

export function Workspace({ me, StartupScreen }: WorkspaceProps) {
  const info = useData<{ reference_new_tab: boolean }>("system/info");
  return (
    <ReferenceTarget
      value={info?.reference_new_tab === false ? "_self" : "_blank"}
    >
      <Workbench me={me} StartupScreen={StartupScreen} />
    </ReferenceTarget>
  );
}

function Workbench({ me, StartupScreen }: WorkspaceProps) {
  const navigate = useNavigate();
  const { pathname, search, key: page } = useLocation();
  const {
    spaces,
    space,
    projects,
    project,
    view,
    canEdit,
    id,
    open,
    openCatalog,
    catalogTarget,
    searchTerm,
    unavailable,
    pending,
    ready,
    failed,
  } = useWorkbench(me.id);
  const revision = new URLSearchParams(search).get("revision");
  const treeKey = "knowtrace:" + me.id + ":tree:" + (project?.id ?? "");
  const filter = useTreeFilter(treeKey, page);
  const [catalogHistory] = useState(() => new Map<string, CatalogSnapshot>());
  const root = project ? "projects/" + project.id + "/" : "";
  const documents = useDataQuery<Doc[]>(root && root + "documents");
  const directory = useDataQuery<Item[]>(root && root + "folders");
  const projectUnavailable =
    isUnavailable(directory.error) || isUnavailable(documents.error);
  const docs = projectUnavailable ? [] : documents.data || [];
  const folders = projectUnavailable ? [] : directory.data || [];
  const folderPath = useMemo(() => folderPathLookup(folders), [folders]);
  const { refresh, refreshing, articleUnavailable } = useTreeRefresh(
    root,
    view,
    id,
    revision,
  );
  const trash =
    useData<Doc[]>(
      root && view === "trash" ? root + "documents?trash=true" : "",
    ) || [];
  const tags = Array.from(new Set(docs.flatMap((d) => d.tags)));
  const [selectedTag, setTag] = useState("");
  const tag = tags.includes(selectedTag) ? selectedTag : "";
  const [menu, setMenu] = useState(false);
  const [about, setAbout] = useState(false);
  // 菜单接管头像时清除悬浮提示，关闭菜单后只响应新的悬浮操作。
  const [accountPopup, setAccountPopup] = useState<"menu" | "name" | null>(
    null,
  );
  const accountOpen = accountPopup === "menu";
  const query =
    view === "search" ? new URLSearchParams(search).get("q") || "" : "";
  const [purging, setPurging] = useState<Doc>();
  const [folder, setFolder] = useState<Partial<Item>>();
  const folderEditor = useNameForm();
  const owner = space?.role === "owner";
  function go(path: string) {
    setMenu(false);
    if (path !== "catalog" || view !== "catalog") open(path);
  }
  const notices = useRoomNotifications(root, go);
  const context = {
    space,
    userId: me.id,
    root,
    docs,
    folders,
    go,
    owner,
    canEdit,
  };
  function openCenter(page: "profile" | "workspaces" | "ai?tab=memory") {
    settingsContext(me.id).remember(space?.id || "", pathname + search);
    navigate("/settings/" + page);
  }
  const flags = useContext(FeaturesContext);
  // 工作台首次显示后，切换页面时只在内容区域显示加载状态。
  const [started, setStarted] = useState(false);
  if (!started) {
    if (!unavailable) {
      if (
        failed ||
        (ready &&
          project &&
          (documents.isLoadingError || directory.isLoadingError))
      )
        return <StartupScreen reconnect={() => location.reload()} />;
      if (!ready || (project && (documents.isPending || directory.isPending)))
        return <StartupScreen />;
    }
    setStarted(true);
  }
  const actions = [
    ...(flags?.profiles_enabled ? [{ key: "home", label: "个人主页" }] : []),
    { key: "settings", label: "系统设置" },
    { key: "about", label: "关于知迹" },
    { key: "logout", label: "退出登录" },
  ];
  const title =
    view === "catalog"
      ? "知识目录"
      : tabs.find((t) => t.id === view)?.name || "知识库";
  const heading = (
    <div>
      <small>
        {project?.name} / {title}
      </small>
      <h1>
        {view === "folder" ? folders.find((f) => f.id === id)?.name : title}
      </h1>
    </div>
  );
  const scoped =
    view === "trash"
      ? trash
      : docs.filter((d) => {
          if (view === "folder") return d.folder_id === id;
          if (view === "tags")
            return tag ? d.tags.includes(tag) : d.tags.length > 0;
          return true;
        });
  const browsing = view === "library" || view === "folder";
  const list = browsing
    ? scoped.filter((d) => filter.selected.includes(d.status))
    : scoped;
  const filteredEmpty = scoped.length > 0 && !list.length;
  return (
    <Layout className="shell">
      {notices.holder}
      {about && (
        <Suspense fallback={null}>
          <About close={() => setAbout(false)} />
        </Suspense>
      )}
      <header>
        <Button
          className="mobile"
          icon={<MenuOutlined />}
          onClick={() => setMenu(!menu)}
        />
        <Brand />
        <Decoration slot="trim" />
        <Select
          aria-label="工作空间"
          {...scopePopup}
          variant="borderless"
          value={space?.id}
          placeholder="工作空间"
          options={scopeOptions(spaces)}
          onChange={(v) => open("library", { wid: v, pid: "" })}
        />
        <b>/</b>
        <Select
          aria-label="项目"
          {...scopePopup}
          variant="borderless"
          value={project?.id}
          placeholder="选择项目"
          options={scopeOptions(projects || [])}
          onChange={(v) => space && open("library", { wid: space.id, pid: v })}
        />
        <Input.Search
          key={query}
          className="search"
          placeholder="搜索知识、备忘和附件"
          defaultValue={query}
          allowClear
          enterButton={<Button aria-label="搜索" icon={<SearchOutlined />} />}
          onSearch={(value) => {
            const term = value.trim();
            if (term) go("search?q=" + encodeURIComponent(term));
            else if (view === "search") go("library");
          }}
        />
        <FestivalButton openProfile={() => openCenter("profile")} />
        <Dropdown
          menu={{
            items: actions,
            onClick: ({ key }) => {
              if (key === "logout") void endSession();
              else if (key === "about") setAbout(true);
              else if (key === "home") navigate("/user/" + me.id);
              else openCenter("profile");
            },
          }}
          trigger={["click"]}
          onOpenChange={(open) => setAccountPopup(open ? "menu" : null)}
        >
          <Tooltip
            title={me.username}
            open={!about && accountPopup === "name"}
            onOpenChange={(open) => {
              if (!accountOpen && !about) setAccountPopup(open ? "name" : null);
            }}
            color="#087963"
            placement="bottomRight"
            trigger="hover"
            styles={{
              root: { maxWidth: "min(280px, calc(100vw - 24px))" },
              container: {
                color: "#fff",
                borderRadius: 6,
                boxShadow: "0 4px 12px rgb(8 121 99 / 18%)",
                overflowWrap: "anywhere",
                whiteSpace: "normal",
              },
            }}
          >
            <button
              className="account"
              data-ui="account-menu"
              aria-label={`账号菜单，${me.username}`}
              aria-haspopup="menu"
              aria-expanded={accountOpen}
            >
              <UserAvatar
                userId={me.id}
                name={me.username}
                avatar={me.avatar}
                frame={flags?.badges_enabled ? me.avatar_frame : null}
              />
            </button>
          </Tooltip>
        </Dropdown>
      </header>
      <div className="body">
        <aside className={menu ? "open" : ""}>
          {canEdit && project && (
            <Button
              type="primary"
              block
              icon={<PlusOutlined />}
              onClick={() => go("new/" + (view === "folder" ? id : ""))}
            >
              新建知识
            </Button>
          )}
          <WorkbenchNav
            key={me.id}
            context={context}
            title={title}
            notices={notices}
          />
          <KnowledgeTree
            key={treeKey}
            project={project?.id}
            storageKey={treeKey}
            filter={filter}
            folders={folders}
            docs={docs}
            go={go}
            refresh={project ? refresh : undefined}
            refreshing={refreshing}
            manage={canEdit && project ? setFolder : undefined}
            view={view}
            unavailableId={unavailable || articleUnavailable ? id : undefined}
            id={
              pending || articleUnavailable || (view === "edit" && !canEdit)
                ? undefined
                : id
            }
            menuOpen={menu}
          />
          <Decoration slot="scene" />
        </aside>
        <Content key={root + pathname + search}>
          {unavailable ||
          (projectUnavailable &&
            (browsing || view === "doc" || view === "history")) ? (
            <Empty description="资源不存在或无权访问">
              <Button onClick={() => go("library")}>返回知识库</Button>
            </Empty>
          ) : pending ? (
            <Spin />
          ) : view === "annotations" ? (
            <AnnotationInbox />
          ) : view === "drafts" ? (
            <DraftInbox go={go} />
          ) : !space || !project ? (
            <Empty
              description={
                !space
                  ? "还没有可用的工作空间，请先创建空间或联系空间所有者加入。"
                  : owner
                    ? "当前空间还没有项目，请前往空间设置创建项目。"
                    : "当前空间还没有项目，请联系空间所有者创建。"
              }
            >
              <Button onClick={() => openCenter("workspaces")}>
                前往空间设置
              </Button>
            </Empty>
          ) : browsing &&
            (documents.isLoadingError || directory.isLoadingError) ? (
            <Empty description="知识目录加载失败，请刷新重试" />
          ) : browsing && (documents.isPending || directory.isPending) ? (
            <Spin />
          ) : view === "catalog" ? (
            <Catalog
              key={page}
              root={root}
              project={project.name}
              entry={treeKey + ":" + page}
              history={catalogHistory}
              target={catalogTarget}
              filter={filter}
              go={go}
              canEdit={canEdit}
              refresh={refresh}
            />
          ) : view === "search" ? (
            <Search {...context} q={query} pid={project.id} navigate={open} />
          ) : view === "rooms" ? (
            <Rooms key={root} {...context} heading={heading} />
          ) : view === "memory" ? (
            <ProjectMemory
              {...context}
              heading={heading}
              openGuide={() => openCenter("ai?tab=memory")}
            />
          ) : view === "memos" ? (
            <Memos {...context} heading={heading} />
          ) : view === "files" ? (
            <Files {...context} heading={heading} />
          ) : view === "doc" ? (
            revision !== null ? (
              <FixedReader id={id} rid={revision} go={go} />
            ) : (
              <Reader
                {...context}
                folderPath={folderPath}
                openCatalog={openCatalog}
                id={id}
                searchTerm={searchTerm}
              />
            )
          ) : view === "history" ? (
            <History
              searchTerm={searchTerm}
              {...context}
              id={id}
              selected={new URLSearchParams(search).get("revision") || ""}
            />
          ) : (view === "edit" || view === "new") && canEdit ? (
            <Editor
              {...context}
              id={view === "new" ? "" : id}
              folder={view === "new" ? id : ""}
            />
          ) : (
            <>
              <div className="row wrap">
                {heading}
                {canEdit && (view === "library" || view === "folder") && (
                  <div className="actions">
                    <label className="upload">
                      <ImportOutlined /> 导入 Markdown
                      <input
                        hidden
                        type="file"
                        accept=".md,.markdown"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (f)
                            void act<Doc>(
                              root + "documents",
                              "POST",
                              {
                                title: f.name.replace(/\.\w+$/, ""),
                                content: await f.text(),
                                folder_id: view === "folder" ? id : null,
                              },
                              (d) => go("doc/" + d.id),
                            );
                        }}
                      />
                    </label>
                    {view === "library" && me.is_admin && (
                      <Dropdown
                        menu={{
                          items: [
                            {
                              key: "current",
                              label: (
                                <a href={api + root + "export"}>当前知识</a>
                              ),
                            },
                            {
                              key: "all",
                              label: (
                                <a href={api + root + "export?history=true"}>
                                  含历史版本
                                </a>
                              ),
                            },
                          ],
                        }}
                      >
                        <Button
                          data-ui="export-project"
                          icon={<ExportOutlined />}
                        >
                          导出
                        </Button>
                      </Dropdown>
                    )}
                  </div>
                )}
              </div>
              {view === "tags" && tags.length > 0 && (
                <div className="actions">
                  {["", ...tags].map((t) => (
                    <Tag.CheckableTag
                      key={t}
                      checked={tag === t}
                      onChange={() => setTag(t)}
                    >
                      {t || "全部标签"}
                    </Tag.CheckableTag>
                  ))}
                </div>
              )}
              <ArticleRows
                key={root + page + tag + filter.selected.join()}
                list={list}
                space={space}
                editable={canEdit && view !== "trash"}
                go={go}
              >
                {(d) => (
                  <>
                    <FileTextOutlined />
                    <div className="grow">
                      <Tooltip
                        trigger={["hover", "focus"]}
                        mouseEnterDelay={0.4}
                        destroyOnHidden
                        styles={{ root: { maxWidth: "min(480px, 90vw)" } }}
                        title={
                          view === "trash"
                            ? null
                            : () => (
                                <span
                                  data-ui="article-path"
                                  style={{ overflowWrap: "anywhere" }}
                                >
                                  {folderPath(d.folder_id).map(
                                    (folder) => folder.name + " / ",
                                  )}
                                  <strong>{d.title}</strong>
                                </span>
                              )
                        }
                      >
                        <button
                          data-slot="article-title"
                          disabled={view === "trash"}
                          onClick={() => go("doc/" + d.id)}
                        >
                          {d.title}
                        </button>
                      </Tooltip>
                      <p>
                        {view === "recent" ? (
                          <span data-ui="last-activity">
                            {d.last_action ? (
                              <>
                                {d.last_action} ·{" "}
                                {d.last_actor && (
                                  <Author
                                    id={d.last_actor_id ?? undefined}
                                    name={d.last_actor}
                                    avatar={d.last_actor_avatar}
                                  />
                                )}
                              </>
                            ) : d.author ? (
                              <>
                                <Author
                                  id={d.created_by}
                                  name={d.author}
                                  avatar={d.avatar}
                                />
                                （修订作者）
                              </>
                            ) : (
                              "暂无操作记录"
                            )}
                          </span>
                        ) : (
                          <Author
                            id={d.created_by}
                            name={d.author}
                            avatar={d.avatar}
                          />
                        )}{" "}
                        · {date(d.updated_at)} · R{d.revision_number}
                      </p>
                    </div>
                    {d.tags.map((t) => (
                      <Tag key={t}>{t}</Tag>
                    ))}
                    <Tag color={d.status === "active" ? "green" : "default"}>
                      {statuses[d.status]}
                    </Tag>
                    {view === "trash" && canEdit && (
                      <div className="actions">
                        <Button
                          onClick={() =>
                            act("documents/" + d.id + "/recover", "POST")
                          }
                        >
                          恢复
                        </Button>
                        {(owner || d.creator_id === me.id) && (
                          <Button danger onClick={() => setPurging(d)}>
                            彻底删除
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </ArticleRows>
              {view === "trash" &&
                purging &&
                trash.some((d) => d.id === purging.id) && (
                  <PurgeDocument
                    doc={purging}
                    root={root}
                    userId={me.id}
                    close={() => setPurging(undefined)}
                  />
                )}
              {view === "tags" && !tags.length && (
                <Empty
                  description={
                    canEdit
                      ? "暂无标签。在知识库中编辑文章并添加标签后，文章就会显示在这里。"
                      : "暂无标签，已添加标签的文章会显示在这里。"
                  }
                >
                  <Button onClick={() => go("library")}>前往知识库</Button>
                </Empty>
              )}
              {view !== "tags" && !list.length && (
                <Empty
                  description={
                    filteredEmpty
                      ? "当前筛选条件下暂无文章"
                      : view === "trash"
                        ? "回收站为空"
                        : "这里还没有知识文档"
                  }
                >
                  {filteredEmpty ? (
                    <Button
                      data-ui="show-all-articles"
                      onClick={filter.showAll}
                    >
                      显示全部
                    </Button>
                  ) : (
                    canEdit &&
                    view !== "trash" && (
                      <Button
                        type="primary"
                        onClick={() =>
                          go("new/" + (view === "folder" ? id : ""))
                        }
                      >
                        创建第一篇知识
                      </Button>
                    )
                  )}
                </Empty>
              )}
            </>
          )}
        </Content>
      </div>
      <Modal
        open={!!folder}
        destroyOnHidden
        title="知识目录"
        onCancel={() => setFolder(undefined)}
        footer={null}
      >
        <Form
          layout="vertical"
          data-ui="folder-editor"
          form={folderEditor.form}
          clearOnDestroy
          initialValues={{ ...folder, parent_id: folder?.parent_id ?? "" }}
          onFinish={(v) =>
            act<Item>(
              folder?.id ? "folders/" + folder.id : root + "folders",
              folder?.id ? "PATCH" : "POST",
              { ...v, parent_id: v.parent_id || null },
              (saved) => {
                if (!folder?.id) filter.revealFolder(saved.id);
                setFolder(undefined);
              },
              folderEditor.onError,
            )
          }
        >
          <Form.Item
            label="目录名"
            name="name"
            dependencies={["parent_id"]}
            rules={[fieldRule("目录名称")]}
          >
            <Input count={fieldCount("目录名称")} />
          </Form.Item>
          <Form.Item name="parent_id" label="上级目录">
            <Select
              options={folderOptions(
                folders.filter((f) => f.id !== folder?.id),
              )}
            />
          </Form.Item>
          <Form.Item name="sort_order" label="排序">
            <InputNumber />
          </Form.Item>
          <div className="row">
            <Button htmlType="submit" type="primary">
              保存目录
            </Button>
            {folder?.id && (
              <Popconfirm
                title="删除空目录？"
                onConfirm={() =>
                  act("folders/" + folder.id, "DELETE", undefined, () =>
                    setFolder(undefined),
                  )
                }
              >
                <Button danger>删除</Button>
              </Popconfirm>
            )}
          </div>
        </Form>
      </Modal>
    </Layout>
  );
}
