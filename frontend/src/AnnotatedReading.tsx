import { limits, points } from "./fieldLimits";
/** 文章阅读层，批注与搜索使用独立的高亮集合，不改动 Markdown 和剪贴板。 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Alert, Button, Drawer, Empty, Spin, Switch, message } from "antd";
import { FormOutlined } from "@ant-design/icons";
import {
  AnnotationCard,
  AnnotationForm,
  AnnotationQuote,
  useAnnotations,
  type Annotation,
} from "./Annotations";
import {
  annotationColor,
  indexArticle,
  selectedText,
} from "./annotationAnchor";
import { center, supportsHighlights } from "./SearchHighlight";

type Picked = NonNullable<ReturnType<typeof selectedText>>;

/** 仅在当前正文内响应划词。滚动或调整窗口时撤下浮动入口。 */
function SelectionButton({
  article,
  onPick,
}: {
  article: HTMLElement;
  onPick: (value: Picked) => void;
}) {
  const [position, setPosition] = useState<{ left: number; top: number }>();
  useEffect(() => {
    const hide = () => setPosition(undefined);
    function change() {
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return hide();
      const range = selection.getRangeAt(0);
      if (!article.contains(range.commonAncestorContainer)) return hide();
      const rect = range.getBoundingClientRect();
      setPosition({
        left: Math.max(
          8,
          Math.min(innerWidth - 112, rect.left + rect.width / 2 - 50),
        ),
        top:
          rect.top > 50
            ? rect.top - 44
            : Math.min(innerHeight - 44, rect.bottom + 6),
      });
    }
    document.addEventListener("selectionchange", change);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("selectionchange", change);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [article]);
  if (!position) return null;
  return (
    <Button
      data-ui="annotate-selection"
      style={{ position: "fixed", zIndex: 900, ...position }}
      type="primary"
      icon={<FormOutlined />}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const selection = window.getSelection();
        if (!selection?.rangeCount) return;
        const picked = selectedText(article, selection.getRangeAt(0));
        if (!picked || points(picked.quote) > limits.批注摘录) {
          message.warning(`请选择不超过 ${limits.批注摘录} 个字符的正文`);
          return;
        }
        selection.removeAllRanges();
        onPick(picked);
      }}
    >
      添加批注
    </Button>
  );
}

/** 让固定修订和当前文章共享选区、定位和个人抽屉。 */
export function AnnotatedReading({
  id,
  revision,
  metadata,
  children,
}: {
  id: string;
  revision: string;
  metadata: ReactNode;
  children: ReactNode;
}) {
  const path = "documents/" + id + "/annotations";
  const { data, isError } = useAnnotations<Annotation[]>(path);
  const root = useRef<HTMLDivElement>(null);
  const [article, setArticle] = useState<HTMLElement>();
  const [ranges, setRanges] = useState(new Map<string, Range>());
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(true);
  const [picked, setPicked] = useState<Picked>();
  const [marked, setMarked] = useState<string[]>([]);
  const target = useRef(
    new URLSearchParams(location.hash.split("?")[1]).get("annotation"),
  );
  useLayoutEffect(() => {
    const body = root.current!.querySelector("article")!;
    setArticle(body);
    const found = new Map<string, Range>();
    if (!isError && data?.some((n) => n.quote)) {
      const lookup = indexArticle(body);
      for (const n of data) {
        const range = lookup(n, revision);
        if (range) found.set(n.id, range);
      }
    }
    setRanges(found);
    if (!isError && data && target.current) {
      const range = found.get(target.current);
      if (range) center(range);
      setMarked([target.current]);
      setOpen(true);
      target.current = null;
    }
  }, [data, revision, children, isError]);
  useLayoutEffect(() => {
    if (!shown || !supportsHighlights() || isError || !data) return;
    const groups = new Map<string, Highlight>();
    for (const note of data) {
      const range = ranges.get(note.id);
      if (!range || !note.quote) continue;
      const color = annotationColor(note.quote);
      const name = `knowtrace-annotation-${note.status}-${color}`;
      let group = groups.get(name);
      if (!group) {
        group = new Highlight();
        // 搜索使用 0 和 1。批注内部待处理优先，同状态按固定色号覆盖。
        group.priority = color - (note.status === "pending" ? 6 : 12);
        groups.set(name, group);
      }
      group.add(range);
    }
    for (const [name, group] of groups) CSS.highlights.set(name, group);
    return () => {
      for (const [name, group] of groups) {
        if (CSS.highlights.get(name) === group) CSS.highlights.delete(name);
      }
    };
  }, [shown, ranges, data, isError]);
  const notes = isError ? [] : data || [];
  const ordered = marked.length
    ? [
        ...notes.filter((n) => marked.includes(n.id)),
        ...notes.filter((n) => !marked.includes(n.id)),
      ]
    : notes;
  /** 退出抽屉时清除上一次选区，避免后续全文批注误带摘录。 */
  function close() {
    setOpen(false);
    setPicked(undefined);
    setMarked([]);
  }
  return (
    <>
      <div className="actions reading-meta" data-ui="reading-meta">
        {metadata}
        <div className="actions annotation-tools" data-ui="annotation-tools">
          {!!ranges.size && supportsHighlights() && (
            <label>
              <Switch size="small" checked={shown} onChange={setShown} />{" "}
              高亮批注
            </label>
          )}
          <Button icon={<FormOutlined />} onClick={() => setOpen(true)}>
            <span>个人批注</span>
            {notes.length > 0 && (
              <span className="annotation-count" data-slot="annotation-count">
                {notes.length}
              </span>
            )}
          </Button>
        </div>
      </div>
      <div
        ref={root}
        onClick={(e) => {
          if (
            !shown ||
            !supportsHighlights() ||
            !window.getSelection()?.isCollapsed ||
            (e.target as Element).closest("a,button")
          )
            return;
          const hits = Array.from(ranges)
            .filter(([, range]) =>
              Array.from(range.getClientRects()).some(
                (r) =>
                  e.clientX >= r.left &&
                  e.clientX <= r.right &&
                  e.clientY >= r.top &&
                  e.clientY <= r.bottom,
              ),
            )
            .map(([id]) => id);
          if (hits.length) {
            setMarked(hits);
            setOpen(true);
          }
        }}
      >
        {children}
      </div>
      {article && !open && (
        <SelectionButton
          article={article}
          onPick={(value) => {
            setPicked(value);
            setOpen(true);
          }}
        />
      )}
      <Drawer
        title="个人批注"
        open={open}
        size={430}
        onClose={close}
        destroyOnHidden
      >
        <div data-ui="annotation-drawer">
          <strong>{picked ? "划词批注" : "全文批注"}</strong>
          {picked && <AnnotationQuote quote={picked.quote} />}
          <AnnotationForm
            path={path}
            initial={{ revision_id: revision, ...picked }}
            done={close}
            cancel={picked ? close : undefined}
          />
          <h3>本文批注 · {notes.length}</h3>
          {isError ? (
            <Alert type="error" title="批注加载失败" />
          ) : !data ? (
            <Spin />
          ) : !notes.length ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="还没有批注"
            />
          ) : (
            ordered.map((n) => {
              const range = ranges.get(n.id);
              return (
                <AnnotationCard
                  key={n.id}
                  reading
                  note={n}
                  marked={marked.includes(n.id)}
                  locate={
                    range
                      ? () => {
                          close();
                          setShown(true);
                          center(range);
                        }
                      : undefined
                  }
                />
              );
            })
          )}
        </div>
      </Drawer>
    </>
  );
}
