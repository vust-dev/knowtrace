import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import { read, useDataQuery, type Item } from "./api";

type Selection = { wid: string; pid: string };
const workbench =
  /^\/(?:(?:library|catalog|rooms|memory|memos|annotations|drafts|recent|tags|files|trash|search)|new(?:\/[a-f0-9-]{36})?|(?:doc|edit|folder|history|rooms)\/[a-f0-9-]{36})(?:\?|$)/;
export function workbenchPath(path: string) {
  return workbench.test(path) ? path : "/library";
}

// Menu URLs use tab-local selection. Each history entry remembers its own project.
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
  const spaces = spacesQuery.data;
  const space = spaces?.find((s) => s.id === selection.wid) || spaces?.[0];
  const canEdit = space?.role === "owner" || space?.role === "editor";
  const restricted = view === "trash" && !canEdit;
  const canonical = restricted ? "/library" : requested;
  const projectsQuery = useDataQuery<Item[]>(
    space ? "workspaces/" + space.id + "/projects" : "",
  );
  const projects = projectsQuery.data;
  const project =
    projects?.find((p) => p.id === selection.pid) || projects?.[0];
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
    target: Selection & { searchTerm?: string } = { wid, pid },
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
    unavailable,
    pending: !!resource && (!ready || unavailable),
  };
}
