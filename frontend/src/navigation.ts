import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import { read, useDataQuery, type Item } from "./api";

type Selection = { wid: string; pid: string };
export type CatalogTarget = { articleId: string; folderId?: string };
const workbench =
  /^\/(?:(?:library|catalog|rooms|memory|memos|annotations|drafts|recent|tags|files|trash|search)|new(?:\/[a-f0-9-]{36})?|(?:doc|edit|folder|history|rooms)\/[a-f0-9-]{36})(?:\?|$)/;
export function workbenchPath(path: string) {
  return workbench.test(path) ? path : "/library";
}

/** 手动选择、历史记录和资源定位优先；默认项只能从当前授权列表中选取。 */
function resolveSelection(items: Item[] | undefined, id?: string | null) {
  return (
    items?.find((item) => item.id === id) ||
    items?.find((item) => item.is_default) ||
    items?.[0]
  );
}

/** 菜单使用标签页独立的选择，每条历史记录保留自己的空间和项目。 */
export function useWorkbench(userId: string) {
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const key = "knowtrace:" + userId + ":workbench:";
  const requested = workbenchPath(pathname);
  const [, view, id] = requested.split("/");
  const kind =
    view === "rooms" && id
      ? "room"
      : ["doc", "edit", "history"].includes(view)
        ? "document"
        : ["folder", "new"].includes(view)
          ? "folder"
          : null;
  const resource =
    kind && id ? "locations/" + kind + "/" + encodeURIComponent(id) : "";
  const location = useQuery({
    queryKey: [resource],
    enabled: !!resource,
    queryFn: () => read<Selection>(resource),
    staleTime: Infinity,
  });
  const selection =
    location.data ??
    (state?.userId === userId
      ? state
      : {
          wid: sessionStorage.getItem(key + "space"),
          pid: sessionStorage.getItem(key + "project"),
        });
  const spacesQuery = useDataQuery<Item[]>("workspaces");
  // 首次进入或切换空间时等待最新偏好，避免将缓存里的旧默认项写回标签页。
  const selectingSpace = !selection.wid && spacesQuery.isFetching;
  const spaces = selectingSpace ? undefined : spacesQuery.data;
  const space = resolveSelection(spaces, selection.wid);
  const canEdit = space?.role === "owner" || space?.role === "editor";
  const restricted = view === "trash" && !canEdit;
  const canonical = restricted ? "/library" : requested;
  const projectsQuery = useDataQuery<Item[]>(
    space ? "workspaces/" + space.id + "/projects" : "",
  );
  const selectedProject = space?.id === selection.wid ? selection.pid : null;
  const selectingProject = !selectedProject && projectsQuery.isFetching;
  const projects = selectingProject ? undefined : projectsQuery.data;
  const project = resolveSelection(projects, selectedProject);
  const wid = space?.id || "",
    pid = project?.id || "";
  const ready =
    !!spaces && (!space || !!projects) && (!resource || !!location.data);
  const unavailable =
    !!resource &&
    (location.isError ||
      (ready && (location.data?.pid !== pid || location.data?.wid !== wid)));
  useEffect(() => {
    if (!ready || unavailable) return;
    sessionStorage.setItem(key + "space", wid);
    sessionStorage.setItem(key + "project", pid);
    if (
      pathname !== canonical ||
      state?.userId !== userId ||
      state.wid !== wid ||
      state.pid !== pid
    )
      navigate(canonical + search, {
        replace: true,
        state: { userId, wid, pid },
      });
  }, [
    ready,
    unavailable,
    key,
    wid,
    pid,
    pathname,
    canonical,
    search,
    state,
    userId,
    navigate,
  ]);
  function open(
    path: string,
    target: Selection & {
      searchTerm?: string;
      catalogTarget?: CatalogTarget;
    } = { wid, pid },
  ) {
    navigate("/" + path.replace(/\/$/, ""), { state: { userId, ...target } });
  }
  return {
    ready,
    failed:
      spacesQuery.isLoadingError || (!!space && projectsQuery.isLoadingError),
    spaces: spaces || [],
    space,
    projects,
    project,
    view: restricted ? "library" : view,
    canEdit,
    id,
    searchTerm:
      state?.userId === userId && typeof state.searchTerm === "string"
        ? state.searchTerm
        : "",
    open,
    // 定位随当前历史条目保存，普通目录入口和其他项目不继承来源文章。
    openCatalog: (folderId?: string) =>
      open("catalog", { wid, pid, catalogTarget: { articleId: id, folderId } }),
    catalogTarget:
      state?.userId === userId && state.pid === pid
        ? (state.catalogTarget as CatalogTarget | undefined)
        : undefined,
    unavailable,
    pending:
      selectingSpace ||
      selectingProject ||
      (!!resource && (!ready || unavailable)),
  };
}
