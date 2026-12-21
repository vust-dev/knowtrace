// 单篇操作共用原文权限和修订。列表只维护一个菜单，避免逐行挂载弹窗或请求正文。
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Button, Tooltip } from "antd";
import {
  DownloadOutlined,
  EditOutlined,
  EllipsisOutlined,
  ShareAltOutlined,
} from "@ant-design/icons";
import {
  ApiError,
  downloadArticle,
  query,
  report,
  useData,
  type Doc,
  type Item,
} from "./api";
import { canShare, ShareDialog, type Settings } from "./Sharing";
import type { components } from "./api.generated";
import "./ArticleActions.css";

/** 旧服务未声明能力时不展示下载入口。过期响应只刷新数据，不自动重试下载。 */
function useArticleDownload(space?: Item) {
  const capabilities = useData<components["schemas"]["ServerCapabilities"]>(
    space?.role === "owner" ? "capabilities" : "",
  );
  const [pending, setPending] = useState<string>();
  const busy = useRef(false);
  const enabled = space?.role === "owner" && !!capabilities?.document_export;
  async function download(doc: Doc) {
    if (!enabled || busy.current) return;
    busy.current = true;
    setPending(doc.id);
    try {
      await downloadArticle(doc, space.id);
    } catch (error) {
      report(error);
      if (error instanceof ApiError && [403, 404, 409].includes(error.status))
        await query.invalidateQueries();
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }
  return { enabled, pending, download };
}

/** 仅在当前修订的阅读工具栏提供一键下载。 */
export function DownloadArticle({ doc, space }: { doc: Doc; space?: Item }) {
  const { enabled, pending, download } = useArticleDownload(space);
  return (
    enabled && (
      <Tooltip title="含项目图片或附件时自动打包为 ZIP">
        <Button
          data-ui="download-article"
          icon={<DownloadOutlined />}
          loading={!!pending}
          onClick={() => download(doc)}
        >
          下载文章
        </Button>
      </Tooltip>
    )
  );
}

type Anchor = {
  doc: Doc;
  trigger: HTMLElement;
  x: number;
  y: number;
};

/** 菜单挂到视口，避开滚动容器裁剪，按键操作结束后回到原行。 */
function ArticleMenu({
  anchor,
  close,
  children,
}: {
  anchor: Anchor;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    menu.style.left =
      Math.max(
        8,
        Math.min(anchor.x, window.innerWidth - menu.offsetWidth - 8),
      ) + "px";
    menu.style.top =
      Math.max(
        8,
        Math.min(anchor.y, window.innerHeight - menu.offsetHeight - 8),
      ) + "px";
    menu.querySelector("button")?.focus({ preventScroll: true });
    function outside(event: Event) {
      if (!menu.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [anchor, close]);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-ui="article-menu"
      aria-label={anchor.doc.title + "的操作"}
      onKeyDown={(event) => {
        const { key } = event;
        if (key === "Escape" || key === "Tab") {
          if (key === "Escape") event.preventDefault();
          close();
          anchor.trigger.focus({ preventScroll: true });
        } else if (key === "ArrowDown" || key === "ArrowUp") {
          event.preventDefault();
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:enabled",
            ),
          );
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          buttons[
            (index + (key === "ArrowDown" ? 1 : -1) + buttons.length) %
              buttons.length
          ]?.focus();
        }
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** 只拦截可操作的文章行。保留作者链接、选中文本及回收站的原生右键行为。 */
export function ArticleRows({
  list,
  space,
  editable,
  go,
  children,
}: {
  list: Doc[];
  space?: Item;
  editable: boolean;
  go: (path: string) => void;
  children: (doc: Doc) => ReactNode;
}) {
  const [menu, setMenu] = useState<Anchor>();
  const close = useCallback(() => setMenu(undefined), []);
  const [sharing, setSharing] = useState<Doc>();
  const settings = useData<Settings>(sharing ? "system/info" : "");
  const { enabled, pending, download } = useArticleDownload(
    editable ? space : undefined,
  );
  const active =
    editable &&
    menu &&
    list.some(
      (d) =>
        d.id === menu.doc.id &&
        d.current_revision_id === menu.doc.current_revision_id,
    )
      ? menu
      : undefined;
  const doc = active?.doc;
  /** 键盘和更多按钮按触发器位置打开，鼠标右键使用实际点击点。 */
  function show(
    doc: Doc,
    trigger: HTMLElement,
    point?: { clientX: number; clientY: number },
  ) {
    const rect = trigger.getBoundingClientRect();
    setMenu({
      doc,
      trigger,
      x: point?.clientX ?? rect.left,
      y: point?.clientY ?? rect.bottom,
    });
  }
  return (
    <div className="list">
      {list.map((d) => (
        <div
          className="row entryRow"
          data-ui="article-row"
          key={d.id}
          data-active={doc?.id === d.id || undefined}
          onContextMenu={(event) => {
            if (
              !editable ||
              !window.getSelection()?.isCollapsed ||
              (event.target as Element).closest(
                "a,input,textarea,select,[contenteditable=true]",
              )
            )
              return;
            event.preventDefault();
            const trigger = event.currentTarget.querySelector<HTMLElement>(
              '[data-slot="article-title"]',
            )!;
            show(d, trigger, event);
          }}
          onKeyDown={(event) => {
            if (
              !editable ||
              (event.target as Element).closest(
                "a,input,textarea,select,[contenteditable=true]",
              )
            )
              return;
            if (
              event.key === "ContextMenu" ||
              (event.shiftKey && event.key === "F10")
            ) {
              event.preventDefault();
              show(d, event.target as HTMLElement);
            }
          }}
        >
          {children(d)}
          {editable && (
            <Button
              type="text"
              className="article-more"
              data-ui="article-more"
              aria-label={"更多操作 · " + d.title}
              aria-haspopup="menu"
              aria-expanded={doc?.id === d.id}
              icon={<EllipsisOutlined />}
              loading={pending === d.id}
              onClick={(e) => show(d, e.currentTarget)}
            />
          )}
        </div>
      ))}
      {active && doc && (
        <ArticleMenu anchor={active} close={close}>
          <button
            role="menuitem"
            onClick={() => {
              setMenu(undefined);
              go("edit/" + doc.id);
            }}
          >
            <EditOutlined />
            编辑
          </button>
          {canShare(doc, space) && (
            <button
              role="menuitem"
              onClick={() => {
                setMenu(undefined);
                setSharing(doc);
              }}
            >
              <ShareAltOutlined />
              分享
            </button>
          )}
          {enabled && (
            <button
              role="menuitem"
              data-ui="download-article"
              disabled={!!pending}
              title="含项目图片或附件时自动打包为 ZIP"
              onClick={() => {
                setMenu(undefined);
                active.trigger.focus({ preventScroll: true });
                void download(doc);
              }}
            >
              <DownloadOutlined />
              下载文章
            </button>
          )}
        </ArticleMenu>
      )}
      {sharing && editable && canShare(sharing, space) && settings && (
        <ShareDialog
          doc={sharing}
          settings={settings}
          space={space}
          close={() => setSharing(undefined)}
        />
      )}
    </div>
  );
}
