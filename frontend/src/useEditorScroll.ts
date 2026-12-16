import { useLayoutEffect, useRef } from "react";

type Anchor = { line: number; y: number };

// A textarea exposes scrollTop but not the height of each wrapped line.
function sourceAnchors(input: HTMLTextAreaElement, lines: string[]): Anchor[] {
  const style = getComputedStyle(input);
  const padding = parseFloat(style.paddingTop);
  const height = parseFloat(style.lineHeight);
  const width =
    input.clientWidth -
    parseFloat(style.paddingLeft) -
    parseFloat(style.paddingRight);
  if (
    input.scrollHeight <=
    lines.length * height + padding + parseFloat(style.paddingBottom)
  ) {
    return [
      { line: 1, y: padding },
      { line: lines.length + 1, y: padding + lines.length * height },
    ];
  }
  const mirror = document.createElement("div");
  mirror.style.cssText =
    "position:fixed;visibility:hidden;left:0;top:0;white-space:pre-wrap;overflow-wrap:break-word;pointer-events:none";
  Object.assign(mirror.style, {
    width: width + "px",
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    tabSize: style.tabSize,
    wordBreak: style.wordBreak,
  });
  for (const line of lines) {
    const row = document.createElement("div");
    row.textContent = line || "\u200b";
    mirror.append(row);
  }
  document.body.append(mirror);
  const points = Array.from(mirror.children, (el, i) => ({
    line: i + 1,
    y: padding + (el as HTMLElement).offsetTop,
  }));
  points.push({ line: lines.length + 1, y: padding + mirror.offsetHeight });
  mirror.remove();
  return points;
}

function previewAnchors(article: HTMLElement, end: number): Anchor[] {
  const origin = article.getBoundingClientRect().top - article.scrollTop;
  const points: Anchor[] = [{ line: 0, y: 0 }];
  for (const block of article.querySelectorAll<HTMLElement>("[data-line]")) {
    const line = Number(block.dataset.line);
    const y = block.getBoundingClientRect().top - origin;
    const last = points[points.length - 1];
    if (line > last.line && y > last.y) points.push({ line, y });
  }
  points.push({ line: end, y: article.scrollHeight });
  return points;
}

// Interpolate within a block, including fences, blank lines and long paragraphs.
function map(points: Anchor[], from: keyof Anchor, value: number) {
  const to = from === "line" ? "y" : "line";
  let lo = 0,
    hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][from] <= value) lo = mid;
    else hi = mid;
  }
  const a = points[lo],
    b = points[hi];
  const part = Math.max(
    0,
    Math.min(1, (value - a[from]) / (b[from] - a[from])),
  );
  return a[to] + (b[to] - a[to]) * part;
}

export function useEditorScroll(value: string, mode: string, enabled: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const position = useRef({ mode, line: 0, preview: false });
  const expected = useRef(new WeakMap<HTMLElement, number>());
  useLayoutEffect(() => {
    const input = root.current!.querySelector("textarea");
    const article = root.current!.querySelector("article");
    const saved = position.current;
    const switched = saved.mode !== mode;
    saved.mode = mode;
    const linked = enabled && !!input && !!article;
    const lines = value.split("\n");
    const end = lines.length + 1;
    const cache = new Map<HTMLElement, Anchor[]>();
    function anchors(el: HTMLElement) {
      let points = cache.get(el);
      if (!points) {
        points =
          el instanceof HTMLTextAreaElement
            ? sourceAnchors(el, lines)
            : previewAnchors(el, end);
        cache.set(el, points);
      }
      return points;
    }
    function move(el: HTMLElement, top: number) {
      el.scrollTop = top;
      expected.current.set(el, el.scrollTop);
    }
    // The reference point moves from the top of the viewport to the bottom,
    // so both ends stay reachable even when the panes have different heights.
    function restore(el: HTMLElement) {
      const limit = el.scrollHeight - el.clientHeight;
      if (!limit) return;
      const y =
        saved.line <= 0
          ? 0
          : saved.line >= end
            ? el.scrollHeight
            : map(anchors(el), "line", saved.line);
      move(el, (y * limit) / el.scrollHeight);
    }
    function track(el: HTMLElement) {
      const limit = el.scrollHeight - el.clientHeight;
      if (!limit) return;
      saved.preview = el === article;
      saved.line =
        el.scrollTop <= 0
          ? 0
          : el.scrollTop >= limit - 1
            ? end
            : map(anchors(el), "y", (el.scrollTop * el.scrollHeight) / limit);
      if (linked) restore(el === article ? input : article);
    }
    function scroll(e: Event) {
      const el = e.currentTarget as HTMLElement;
      const programmed = expected.current.get(el);
      expected.current.delete(el);
      if (programmed === el.scrollTop) return;
      track(el);
    }
    // Edits can move the caret across blocks without scrolling the textarea
    // (for example, a single line of Markdown can render a very tall image).
    function followCaret() {
      if (!enabled || !input || !article || document.activeElement !== input)
        return;
      const offset =
        input.selectionDirection === "backward"
          ? input.selectionStart
          : input.selectionEnd;
      if (offset === 0 || offset === value.length) {
        // A late image load must not undo a manual scroll away from the caret.
        const distance = offset
          ? input.scrollHeight - input.clientHeight - input.scrollTop
          : input.scrollTop;
        if (distance > 1) return;
        saved.preview = false;
        saved.line = offset ? end : 0;
        restore(article);
        return;
      }
      const line = value.slice(0, offset).split("\n").length;
      const source = anchors(input);
      const top = map(source, "line", line);
      const next = map(source, "line", line + 1);
      const height = parseFloat(getComputedStyle(input).lineHeight);
      const fraction =
        (offset - value.lastIndexOf("\n", offset - 1) - 1) /
        Math.max(1, lines[line - 1].length);
      const wrapped = Math.max(0, next - top - height);
      const y = top + wrapped * fraction - input.scrollTop;
      if (y < -height || y > input.clientHeight) return;
      const cursor = line + (fraction * wrapped) / (next - top);
      const target = map(anchors(article), "line", cursor);
      if (
        target < article.scrollTop + 10 ||
        target > article.scrollTop + article.clientHeight - 40
      ) {
        move(
          article,
          target - Math.min(Math.max(20, y), article.clientHeight - 45),
        );
      }
      saved.preview = false;
      if (input.scrollHeight === input.clientHeight) saved.line = cursor;
    }
    function align() {
      cache.clear();
      if (!input || !article || !enabled) return;
      if (saved.preview) {
        restore(article);
        restore(input);
      } else {
        track(input);
        followCaret();
      }
    }
    if (switched) {
      if (input && (enabled || mode === "编辑" || !saved.preview))
        restore(input);
      if (article && (enabled || mode === "预览" || saved.preview))
        restore(article);
    } else if (linked && document.activeElement === input) {
      saved.preview = false;
    }
    input?.addEventListener("selectionchange", followCaret);
    input?.addEventListener("scroll", scroll);
    article?.addEventListener("scroll", scroll);
    const observer = new ResizeObserver(align);
    if (input) observer.observe(input);
    if (article) observer.observe(article.firstElementChild!);
    return () => {
      observer.disconnect();
      input?.removeEventListener("selectionchange", followCaret);
      input?.removeEventListener("scroll", scroll);
      article?.removeEventListener("scroll", scroll);
    };
  }, [mode, enabled, value]);
  return root;
}
