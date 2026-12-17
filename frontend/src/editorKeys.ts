// Offsets use textarea selection coordinates (UTF-16, LF line endings).
function replace(
  from: number,
  to: number,
  text: string,
  start = from + text.length,
  end = start,
) {
  return { from, to, text, start, end };
}

function indent(value: string, start: number, end: number, outdent: boolean) {
  if (start === end && !outdent) return replace(start, end, "  ");
  const from = value.slice(0, start).lastIndexOf("\n") + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const newline = value.indexOf("\n", last);
  const to = newline < 0 ? value.length : newline;
  const lines = value.slice(from, to).split("\n");
  let delta = 0;
  let first = 0;
  const text = lines
    .map((line, i) => {
      const change = outdent
        ? -(line.match(/^(?:\t| {1,2})/)?.[0].length ?? 0)
        : 2;
      if (!i) first = change;
      delta += change;
      return outdent ? line.slice(-change) : "  " + line;
    })
    .join("\n");
  if (!delta) return;
  const anchor = Math.max(from, start + first);
  return replace(from, to, text, anchor, Math.max(anchor, end + delta));
}

function activeFence(source: string) {
  let fence = "";
  let quoted = false;
  for (const line of source.split("\n")) {
    const match = /^(?:[ \t]*>)*[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) continue;
    const [, marker, tail] = match;
    if (!fence) {
      if (marker[0] !== "`" || !tail.includes("`")) {
        fence = marker;
        quoted = line.trimStart().startsWith(">");
      }
    } else if (marker.startsWith(fence) && !tail.trim()) fence = "";
  }
  return fence ? { quoted } : undefined;
}

function enter(value: string, pos: number) {
  const from = value.slice(0, pos).lastIndexOf("\n") + 1;
  const line = value.slice(from, pos);
  const prefix = line.match(/^[ \t]*(?:>[ \t]*)*/)![0];
  const body = line.slice(prefix.length);
  const list = /^([-+*]|(\d{1,9})[.)])([ \t]+)(?:\[[ xX]\]([ \t]+|$))?/.exec(
    body,
  );
  if (!prefix && !list) return;
  const next = (s: string) => replace(pos, pos, "\n" + s);
  const fence = activeFence(value.slice(0, from));
  if (fence) {
    const indent = fence.quoted ? prefix : line.match(/^[ \t]*/)![0];
    return indent ? next(indent) : undefined;
  }
  const atEnd = pos === value.length || value[pos] === "\n";
  if (list) {
    if (atEnd && body === list[0])
      return replace(from + prefix.length, pos, "");
    const [, marker, number, space, task] = list;
    const bullet = number
      ? String(Number(number) + 1).padStart(number.length, "0") +
        marker.slice(-1)
      : marker;
    return next(prefix + bullet + space + (task ? "[ ]" + task : ""));
  }
  if (atEnd && !body && prefix.includes(">"))
    return replace(from + prefix.lastIndexOf(">"), pos, "");
  if (atEnd && !body) return replace(from, pos, "");
  return next(prefix);
}

export function editorKey(
  value: string,
  start: number,
  end: number,
  key: string,
  shift = false,
) {
  if (key === "Tab") return indent(value, start, end, shift);
  if (key === "Enter" && !shift && start === end) return enter(value, start);
}
