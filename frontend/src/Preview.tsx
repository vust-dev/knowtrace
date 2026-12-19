import Markdown, { type ExtraProps } from "react-markdown";
import { MarkdownBlock } from "./Mermaid";
import gfm from "remark-gfm";
import { ReferenceTarget } from "./referenceTarget";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { Image, message } from "antd";
type Grant = { token: string; proof: string; downloads: boolean };
const filePattern = /^\/api\/v1\/attachments\/([\da-f-]+)\/content$/;
async function fetchFile(id: string, share: Grant, signal?: AbortSignal) {
  const response = await fetch("/api/v1/public/files/" + id, {
    credentials: "omit",
    headers: { "X-Share-Token": share.token, "X-Share-Proof": share.proof },
    signal,
  });
  if (!response.ok) throw new Error("附件不可用");
  return URL.createObjectURL(await response.blob());
}
function ArticleImage({ src, alt }: { src: string; alt?: string }) {
  return <Image src={src} alt={alt} preview={{ cover: "放大查看" }} />;
}

function SharedImage({
  id,
  share,
  alt,
}: {
  id: string;
  share: Grant;
  alt?: string;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let src = "";
    fetchFile(id, share, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) URL.revokeObjectURL(value);
        else {
          src = value;
          setUrl(value);
        }
      })
      .catch(() => setUrl(""));
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [id, share]);
  return url ? (
    <ArticleImage src={url} alt={alt} />
  ) : (
    <span>[图片：{alt}]</span>
  );
}
function SharedLink({
  href,
  share,
  children,
}: {
  href?: string;
  share: Grant;
  children: ReactNode;
}) {
  const id = href?.match(filePattern)?.[1];
  if (id && share.downloads)
    return (
      <button
        className="shared-file"
        onClick={async () => {
          try {
            const src = await fetchFile(id, share);
            const a = document.createElement("a");
            a.href = src;
            a.download = typeof children === "string" ? children : "附件";
            a.click();
            setTimeout(() => URL.revokeObjectURL(src), 30000);
          } catch {
            message.error("附件不可用或分享已失效");
          }
        }}
      >
        {children}
      </button>
    );
  if (
    href &&
    /^https?:\/\//i.test(href) &&
    URL.canParse(href) &&
    new URL(href).origin !== location.origin
  )
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  return <span title="分享范围仅限当前文章">{children}</span>;
}
// Source positions come from the same parse that renders the preview.
type Block = NonNullable<ExtraProps["node"]>;
function markBlocks() {
  return (tree: Pick<Block, "children">) => {
    function visit(parent: Pick<Block, "children">) {
      for (const child of parent.children) {
        if (child.type !== "element") continue;
        if (child.position)
          child.properties["data-line"] = child.position.start.line;
        if (
          ["ul", "ol", "li", "blockquote", "table", "thead", "tbody"].includes(
            child.tagName,
          )
        )
          visit(child);
      }
    }
    visit(tree);
  };
}

export function Preview({
  text,
  share,
  editor,
}: {
  text: string;
  share?: Grant;
  editor?: boolean;
}) {
  const target = useContext(ReferenceTarget);
  const content = (
    <Markdown
      rehypePlugins={editor ? [markBlocks] : []}
      remarkPlugins={[gfm]}
      skipHtml
      components={{
        pre: MarkdownBlock,
        img: ({ src, alt }) =>
          typeof src === "string" && filePattern.test(src) ? (
            share ? (
              <SharedImage id={src.split("/")[4]} share={share} alt={alt} />
            ) : (
              <ArticleImage src={src} alt={alt} />
            )
          ) : (
            <span data-anchor-ignore>[外部图片：{alt}]</span>
          ),
        a: ({ href, children }) =>
          share ? (
            <SharedLink share={share} href={href}>
              {children}
            </SharedLink>
          ) : (
            <a
              href={href}
              rel="noopener noreferrer"
              target={href?.startsWith("/#/doc/") ? target : "_blank"}
            >
              {children}
            </a>
          ),
      }}
    >
      {text}
    </Markdown>
  );
  return (
    <article>
      {editor ? <div className="preview-content">{content}</div> : content}
    </article>
  );
}
