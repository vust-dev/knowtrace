/** 选区格式 v1 以非空白 Unicode 码点为单位，原句另存以保留排版。 */
export type Anchor = {
  quote: string | null;
  start_offset: number | null;
  prefix: string | null;
  suffix: string | null;
  revision_id: string | null;
};

/** 与服务端的 Unicode White_Space 定义保持一致。 */
function compact(text: string) {
  return text.replace(/\p{White_Space}/gu, "");
}

/** 配色 v1 与定位共用非空白码点。每一步按无符号 32 位截断，便于 Flutter 复现。 */
export function annotationColor(quote: string) {
  let hash = 0;
  for (const ch of compact(quote))
    hash = (31 * hash + ch.codePointAt(0)!) >>> 0;
  return hash % 6;
}

/** 新版本只接受唯一摘录或前后文能唯一确认的重复摘录。 */
export function locate(
  text: string,
  anchor: Anchor,
  revision: string,
  characters = Array.from(text),
) {
  const quote = compact(anchor.quote ?? "");
  if (!quote || anchor.start_offset === null) return;
  if (anchor.revision_id === revision) {
    const start = anchor.start_offset;
    const length = Array.from(quote).length;
    return characters.slice(start, start + length).join("") === quote
      ? start
      : undefined;
  }
  let match = -1,
    contextual = -1,
    count = 0;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
    count++;
    match = i;
    const prefix = anchor.prefix || "",
      suffix = anchor.suffix || "";
    if (
      (prefix || suffix) &&
      text.endsWith(prefix, i) &&
      text.startsWith(suffix, i + quote.length)
    ) {
      if (contextual !== -1) return;
      contextual = i;
    }
  }
  const offset = count === 1 ? match : contextual;
  if (offset >= 0) return Array.from(text.slice(0, offset)).length;
}

const excluded =
  ".diagram,button,svg,[hidden],[aria-hidden=true],.ant-image,[data-anchor-ignore]";

/** 从可见文本建立临时 DOM 索引，持久化时不携带任何节点路径或 UTF-16 下标。 */
export function indexArticle(article: HTMLElement) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const points: { node: Text; offset: number }[] = [];
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest(excluded)) continue;
    let offset = 0;
    for (const ch of node.data) {
      if (compact(ch)) {
        text += ch;
        points.push({ node, offset });
      }
      offset += ch.length;
    }
  }
  const characters = Array.from(text);
  return (anchor: Anchor, revision: string) => {
    const start = locate(text, anchor, revision, characters);
    if (start === undefined) return;
    const first = points[start],
      last = points[start + Array.from(compact(anchor.quote!)).length - 1];
    const range = new Range();
    range.setStart(first.node, first.offset);
    range.setEnd(
      last.node,
      last.offset + (last.node.data.codePointAt(last.offset)! > 65535 ? 2 : 1),
    );
    return range;
  };
}

/** 使用相同的过滤规则计算选区起点，避免把图表和按钮文案写入摘录。 */
export function selectedText(article: HTMLElement, range: Range) {
  if (range.collapsed || !article.contains(range.commonAncestorContainer))
    return;
  if (
    range.startContainer.parentElement?.closest(excluded) ||
    range.endContainer.parentElement?.closest(excluded)
  )
    return;
  const selected = range.cloneContents();
  if (selected.querySelector(excluded)) return;
  const quote = range.toString().trim();
  if (!quote) return;
  const before = new Range();
  before.selectNodeContents(article);
  before.setEnd(range.startContainer, range.startOffset);
  const fragment = before.cloneContents();
  fragment.querySelectorAll(excluded).forEach((node) => node.remove());
  return {
    quote,
    start_offset: Array.from(compact(fragment.textContent || "")).length,
    anchor_format: 1,
  };
}
