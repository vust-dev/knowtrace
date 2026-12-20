import { fieldRule, fieldCount } from "./fieldLimits";
import { useRoomNotifications } from "./RoomNotifications";
import { SharingBadge } from "./KnowledgeSharing";
import { ProjectMemory } from "./ProjectMemory";
import { DraftInbox } from "./Drafts";
import { AnnotationInbox, PendingCount } from "./Annotations";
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
  useState,
  useContext,
} from "react";
import { useLocation, useNavigate } from "react-router";
import {
  Layout,
  Spin,
  Button,
  Select,
  Input,
  Dropdown,
  Empty,
  Tag,
  Popconfirm,
  Modal,
  Form,
  InputNumber,
} from "antd";
import { KnowledgeTree } from "./KnowledgeTree";
import {
  BookOutlined,
  BulbOutlined,
  FileTextOutlined,
  PlusOutlined,
  HistoryOutlined,
  TagsOutlined,
  DeleteOutlined,
  InboxOutlined,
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
  report,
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
  return items.map(({ id, name, description }) => ({
    label: name,
    value: id,
    title: description ? name + "\n" + description : name,
  }));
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

const Rooms = lazy(() => import("./Rooms"));
const tabs = [
  { id: "library", name: "知识库", icon: <BookOutlined /> },
  { id: "rooms", name: "协作室", icon: <CommentOutlined /> },
  { id: "memory", name: "项目记忆", icon: <BulbOutlined /> },
  { id: "memos", name: "工作备忘", icon: <InboxOutlined /> },
  { id: "annotations", name: "我的批注", icon: <FormOutlined /> },
  { id: "drafts", name: "我的草稿", icon: <FileTextOutlined /> },
  { id: "recent", name: "最近更新", icon: <HistoryOutlined /> },
  { id: "tags", name: "标签", icon: <TagsOutlined /> },
  { id: "files", name: "附件", icon: <PaperClipOutlined /> },
  { id: "trash", name: "回收站", icon: <DeleteOutlined /> },
];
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
  const { pathname, search } = useLocation();
  const {
    spaces,
    space,
    projects,
    project,
    view,
    canEdit,
    id,
    open,
    searchTerm,
    unavailable,
    pending,
    ready,
    failed,
  } = useWorkbench(me.id);
  const revision = new URLSearchParams(search).get("revision");
  const treeKey = "knowtrace:" + me.id + ":tree:" + (project?.id ?? "");
  const root = project ? "projects/" + project.id + "/" : "";
  const documents = useDataQuery<Doc[]>(root && root + "documents");
  const docs = documents.data || [];
  const trash =
    useData<Doc[]>(
      root && view === "trash" ? root + "documents?trash=true" : "",
    ) || [];
  const directory = useDataQuery<Item[]>(root && root + "folders");
  /** 只刷新项目列表，保留正在阅读的正文、目录展开状态和编辑草稿。 */
  async function refreshTree() {
    const results = await Promise.all([
      directory.refetch({ cancelRefetch: false }),
      documents.refetch({ cancelRefetch: false }),
    ]);
    const failed = results.find((result) => result.isError);
    if (failed) report(failed.error);
  }
  const folders = directory.data || [];
  const tags = Array.from(new Set(docs.flatMap((d) => d.tags)));
  const [selectedTag, setTag] = useState("");
  const tag = tags.includes(selectedTag) ? selectedTag : "";
  const [menu, setMenu] = useState(false);
  const [about, setAbout] = useState(false);
  const query =
    view === "search" ? new URLSearchParams(search).get("q") || "" : "";
  const [purging, setPurging] = useState<Doc>();
  const [folder, setFolder] = useState<Partial<Item>>();
  const owner = space?.role === "owner";
  function go(path: string) {
    setMenu(false);
    open(path);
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
  const title = tabs.find((t) => t.id === view)?.name || "知识库";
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
  const list =
    view === "trash"
      ? trash
      : docs.filter((d) => {
          if (view === "folder") return d.folder_id === id;
          if (view === "tags")
            return tag ? d.tags.includes(tag) : d.tags.length > 0;
          return true;
        });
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
        >
          <button className="account">
            <UserAvatar name={me.username} avatar={me.avatar} /> {me.username}
          </button>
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
          <nav>
            {tabs
              .filter((t) => canEdit || t.id !== "trash")
              .map((t) => (
                <button
                  key={t.id}
                  className={title === t.name ? "active" : ""}
                  onClick={() => go(t.id)}
                >
                  {t.icon}
                  {t.name}
                  {t.id === "annotations" && <PendingCount />}
                  {t.id === "rooms" && notices.badge}
                  {t.id === "memory" && canEdit && root && (
                    <SharingBadge root={root} />
                  )}
                </button>
              ))}
          </nav>
          <KnowledgeTree
            key={treeKey}
            project={project?.id}
            storageKey={treeKey}
            folders={folders}
            docs={docs}
            go={go}
            refresh={project ? refreshTree : undefined}
            refreshing={directory.isFetching || documents.isFetching}
            manage={canEdit && project ? setFolder : undefined}
            view={view}
            id={id}
            menuOpen={menu}
          />
          <Decoration slot="scene" />
        </aside>
        <Content key={root + pathname + search}>
          {unavailable ? (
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
              <Reader {...context} id={id} searchTerm={searchTerm} />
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
                    {view === "library" && (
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
                        <Button icon={<ExportOutlined />}>导出</Button>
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
              <div className="list">
                {list.map((d) => (
                  <div className="row entryRow" key={d.id}>
                    <FileTextOutlined />
                    <div className="grow">
                      <button
                        disabled={view === "trash"}
                        onClick={() => go("doc/" + d.id)}
                      >
                        {d.title}
                      </button>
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
                  </div>
                ))}
              </div>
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
                    view === "trash" ? "回收站为空" : "这里还没有知识文档"
                  }
                >
                  {canEdit && view !== "trash" && (
                    <Button
                      type="primary"
                      onClick={() => go("new/" + (view === "folder" ? id : ""))}
                    >
                      创建第一篇知识
                    </Button>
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
          initialValues={{ ...folder, parent_id: folder?.parent_id ?? "" }}
          onFinish={(v) =>
            act(
              folder?.id ? "folders/" + folder.id : root + "folders",
              folder?.id ? "PATCH" : "POST",
              { ...v, parent_id: v.parent_id || null },
              () => setFolder(undefined),
            )
          }
        >
          <Form.Item label="目录名" name="name" rules={[fieldRule("目录名称")]}>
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
