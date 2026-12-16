import { useEffect, useState } from "react";
import { Image } from "antd";
import type { Components } from "react-markdown";
import frameScript from "./mermaidFrame.js?raw";
import { diagramFonts } from "./diagramFonts";
import mermaidUrl from "mermaid/dist/mermaid.min.js?url";

let renderer: Promise<Window> | undefined;

// Keep diagram markup out of the application DOM. Only the bundled script
// runs in this opaque origin, and diagram content cannot request network assets.
function createRenderer() {
  return new Promise<Window>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.sandbox.add("allow-scripts");
    frame.title = "Mermaid 绘图引擎";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText =
      "position:fixed;left:-2000px;top:0;width:1200px;height:800px;visibility:hidden";
    const nonce = crypto.getRandomValues(new Uint32Array(4)).join("");
    frame.onload = () => resolve(frame.contentWindow!);
    frame.onerror = () => reject(new Error("图表组件加载失败"));
    frame.srcdoc = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; font-src data:; img-src data:">
<script nonce="${nonce}" src="${mermaidUrl}"></script>
<script nonce="${nonce}">
${frameScript}</script>`;
    document.body.append(frame);
  });
}

function Diagram({ source, line }: { source: string; line?: number }) {
  const [url, setUrl] = useState("");
  const invalid = !source.trim()
    ? "请填写 Mermaid 图表内容"
    : source.length > 50000
      ? "图表超过 50000 字符，请拆分后重试"
      : "";
  const [error, setError] = useState(invalid);
  useEffect(() => {
    if (invalid) return;
    let active = true;
    let image = "";
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      active = false;
      channel.port1.close();
      setError("图表加载超时，请刷新页面或简化图表");
    }, 30000);
    const timer = setTimeout(async () => {
      try {
        const [frame, fonts] = await Promise.all([
          (renderer ??= createRenderer()),
          diagramFonts(source).catch(() => ""),
        ]);
        if (!active) return;
        channel.port1.onmessage = ({ data }) => {
          if (!active) return;
          clearTimeout(timeout);
          if (data.error) return setError(data.error);
          image = URL.createObjectURL(
            new Blob([data.svg], { type: "image/svg+xml" }),
          );
          setUrl(image);
        };
        frame.postMessage({ source, fonts }, "*", [channel.port2]);
      } catch {
        clearTimeout(timeout);
        if (active) setError("图表组件加载失败，请刷新页面");
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(timeout);
      channel.port1.close();
      if (image) URL.revokeObjectURL(image);
    };
  }, [source, invalid]);
  return (
    <figure className="diagram" data-line={line}>
      {error ? (
        <>
          <span role="alert">{error}</span>
          <pre>
            <code>{source}</code>
          </pre>
        </>
      ) : url ? (
        <Image
          src={url}
          alt="Mermaid 图表"
          preview={{ cover: "放大查看" }}
          onError={() => setError("图表显示失败，请检查源码")}
        />
      ) : (
        <span role="status">正在绘制图表…</span>
      )}
    </figure>
  );
}

export const MarkdownBlock: Components["pre"] = ({
  node,
  children,
  ...props
}) => {
  const code = node?.children[0];
  if (
    code?.type === "element" &&
    code.tagName === "code" &&
    Array.isArray(code.properties.className) &&
    code.properties.className.some(
      (name) => String(name).toLowerCase() === "language-mermaid",
    )
  ) {
    const text = code.children[0];
    const source = text?.type === "text" ? text.value.trimEnd() : "";
    return (
      <Diagram key={source} source={source} line={node?.position?.start.line} />
    );
  }
  return <pre {...props}>{children}</pre>;
};
