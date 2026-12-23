import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "antd";
import { CloseOutlined, UpOutlined, DownOutlined } from "@ant-design/icons";

const normal = "knowtrace-search";
const active = "knowtrace-current";
export function supportsHighlights() {
  return (
    typeof Highlight === "function" &&
    typeof CSS !== "undefined" &&
    !!CSS.highlights
  );
}

/** 与服务端保持一致，双引号内保留空白，其余标点按字面匹配。 */
export function searchTerms(query: string) {
  const terms = new Set<string>();
  for (const match of query.matchAll(/"([^"]*)"|(\S+)/gu)) {
    const term = match[1] ?? match[2];
    if (term.trim()) terms.add(term);
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

/** 同一次阅读复用正则，避免对每个 Markdown 段落重新解析查询。 */
export function searchPattern(query: string) {
  const terms = searchTerms(query);
  if (!terms.length) return null;
  const pattern = terms
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  return new RegExp(pattern, "giu");
}

/** 按正文顺序生成互不重复的 UTF-16 区间，同一位置优先匹配长短语。 */
export function literalMatches(text: string, pattern: RegExp | null) {
  if (!pattern) return [];
  return Array.from(text.matchAll(pattern), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** 允许跨行内强调或链接匹配，保持不同块之间的边界。 */
function matches(root: Element, pattern: RegExp | null) {
  const ranges: Range[] = [];
  let text = "";
  let nodes: { node: Text; offset: number }[] = [];
  function flush() {
    if (!text) return;
    let i = 0;
    for (const { start, end } of literalMatches(text, pattern)) {
      while (nodes[i + 1]?.offset <= start) i++;
      const range = new Range();
      range.setStart(nodes[i].node, start - nodes[i].offset);
      while (nodes[i + 1]?.offset < end) i++;
      range.setEnd(nodes[i].node, end - nodes[i].offset);
      ranges.push(range);
    }
    nodes = [];
    text = "";
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let block: Element | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement!;
    if (!node.length) continue;
    if (
      parent.closest(
        ".diagram,article button,svg,[hidden],[aria-hidden=true],.ant-image",
      )
    ) {
      flush();
      continue;
    }
    const next = parent.closest("p,li,td,th,pre,h1,h2,h3,h4,h5,h6,blockquote");
    if (next !== block) {
      flush();
      block = next;
    }
    nodes.push({ node, offset: text.length });
    text += node.data;
  }
  flush();
  return ranges;
}

function register(name: string, ranges: Range[], priority = 0) {
  const highlight = new Highlight();
  highlight.priority = priority;
  for (const range of ranges) highlight.add(range);
  CSS.highlights.set(name, highlight);
  return () => {
    if (CSS.highlights.get(name) === highlight) CSS.highlights.delete(name);
  };
}

export function useResultHighlights(term: string, hits: readonly unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!term || !supportsHighlights() || !ref.current) return;
    const pattern = searchPattern(term);
    const ranges = Array.from(
      ref.current.querySelectorAll("[data-search-text]"),
    ).flatMap((el) => matches(el, pattern));
    return register(normal, ranges);
  }, [term, hits]);
  return ref;
}

export function center(range: Range) {
  const parent = range.startContainer.parentElement!;
  const viewport = parent.closest("main");
  if (!viewport) return;
  const rect = range.getBoundingClientRect();
  viewport.scrollTop +=
    rect.top +
    rect.height / 2 -
    viewport.getBoundingClientRect().top -
    viewport.clientHeight / 2;
  const code = parent.closest("pre");
  if (code && code.scrollWidth > code.clientWidth)
    code.scrollLeft +=
      rect.left +
      rect.width / 2 -
      code.getBoundingClientRect().left -
      code.clientWidth / 2;
}

export function SearchReading({
  term,
  title,
  children,
}: {
  term: string;
  title: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [ranges, setRanges] = useState<Range[]>([]);
  const [index, setIndex] = useState(0);
  const [closed, setClosed] = useState(false);
  useLayoutEffect(() => {
    if (closed || !term || !supportsHighlights() || !ref.current) return;
    const body = ref.current.querySelector("article")!;
    const pattern = searchPattern(term);
    const found = matches(body, pattern);
    const heading = title.current ? matches(title.current, pattern) : [];
    setRanges(found);
    if (!found.length && heading.length) center(heading[0]);
    return register(normal, heading.concat(found));
  }, [term, title, closed]);
  useLayoutEffect(() => {
    const current = ranges[index];
    if (!current || closed) return;
    center(current);
    return register(active, [current], 1);
  }, [ranges, index, closed]);
  useEffect(() => {
    if (!term || closed || !supportsHighlights()) return;
    function close(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) setClosed(true);
    }
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [term, closed]);
  if (!term || !supportsHighlights()) return children;
  return (
    <div ref={ref}>
      {!closed && ranges.length > 0 && (
        <div className="search-position">
          <div role="group" aria-label="正文匹配">
            <span title={term}>{term}</span>
            <output aria-live="polite">
              {index + 1} / {ranges.length}
            </output>
            <Button
              type="text"
              size="small"
              aria-label="上一个匹配"
              icon={<UpOutlined />}
              onClick={() =>
                setIndex((index + ranges.length - 1) % ranges.length)
              }
            />
            <Button
              type="text"
              size="small"
              aria-label="下一个匹配"
              icon={<DownOutlined />}
              onClick={() => setIndex((index + 1) % ranges.length)}
            />
            <Button
              type="text"
              size="small"
              aria-label="关闭高亮"
              icon={<CloseOutlined />}
              onClick={() => setClosed(true)}
            />
          </div>
        </div>
      )}
      {children}
    </div>
  );
}
