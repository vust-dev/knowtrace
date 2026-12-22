import Markdown, { type ExtraProps } from "react-markdown";
import { MarkdownBlock } from "./Mermaid";
import gfm from "remark-gfm";
import { ReferenceTarget } from "./referenceTarget";
import {
  createContext,
  useRef,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Image, message } from "antd";
type Grant = { token: string; proof: string; downloads: boolean };
const filePattern = /^\/api\/v1\/attachments\/([\da-f-]+)\/content$/;
async function fetchFile(
  id: string,
  share: Pick<Grant, "token" | "proof">,
  signal?: AbortSignal,
  query = "",
) {
  const response = await fetch("/api/v1/public/files/" + id + query, {
    credentials: "omit",
    headers: { "X-Share-Token": share.token, "X-Share-Proof": share.proof },
    signal,
  });
  if (!response.ok) throw new Error("附件不可用");
  return URL.createObjectURL(await response.blob());
}
/** 文章和分享页共用尺寸，编辑器没有尺寸时保持原图预览。 */
type Pictures = { share?: Grant; sizes?: Record<string, [number, number]> };
const PicturesContext = createContext<Pictures>({});

/** 分享凭证只放在请求头，离开文章或关闭大图后释放对应的对象地址。 */
function useSharedFile(
  id: string,
  share: Grant | undefined,
  query: string,
  enabled: boolean,
) {
  const [url, setUrl] = useState("");
  const token = share?.token,
    proof = share?.proof;
  useEffect(() => {
    if (!enabled || !token || proof === undefined) return;
    const controller = new AbortController();
    let src = "";
    fetchFile(id, { token, proof }, controller.signal, query)
      .then((value) => {
        if (controller.signal.aborted) URL.revokeObjectURL(value);
        else {
          src = value;
          setUrl(value);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) message.error("图片不可用或分享已失效");
      });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
      setUrl("");
    };
  }, [id, token, proof, query, enabled]);
  return url;
}

/** 以原图比例预留位置，只在进入阅读区域附近时加载，点击放大才请求原件。 */
function ArticleImage({
  src,
  id,
  alt,
}: {
  src: string;
  id: string;
  alt?: string;
}) {
  const { share, sizes } = useContext(PicturesContext);
  const size = sizes?.[id];
  const slot = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(
    !sizes || typeof IntersectionObserver === "undefined",
  );
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (near || !slot.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(slot.current);
    return () => observer.disconnect();
  }, [near]);
  const query = sizes
    ? "?preview=" +
      (typeof window !== "undefined" && window.innerWidth <= 640 ? 640 : 1080)
    : "";
  const thumb = useSharedFile(id, share, query, near);
  const original = useSharedFile(id, share, "", open && !!query);
  const url = share ? thumb : src + query;
  return (
    <span
      ref={slot}
      data-ui="article-image"
      style={size ? { width: size[0], aspectRatio: size.join("/") } : undefined}
    >
      {near && url ? (
        <Image
          width={size ? "100%" : undefined}
          src={url}
          alt={alt}
          preview={{
            cover: "放大查看",
            src: share ? original || thumb : src,
            onOpenChange: setOpen,
          }}
        />
      ) : null}
    </span>
  );
}

/** 稳定 Markdown 的图片组件身份，阅读器状态变化时保留已加载的图片。 */
function MarkdownImage({ src, alt }: { src?: string | Blob; alt?: string }) {
  const id = typeof src === "string" && src.match(filePattern)?.[1];
  return id && typeof src === "string" ? (
    <ArticleImage key={id} src={src} id={id} alt={alt} />
  ) : (
    <span data-anchor-ignore>[外部图片：{alt}]</span>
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
  sizes,
  share,
  editor,
}: {
  text: string;
  sizes?: Pictures["sizes"];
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
        img: MarkdownImage,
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
      <PicturesContext.Provider value={{ sizes, share }}>
        {editor ? <div className="preview-content">{content}</div> : content}
      </PicturesContext.Provider>
    </article>
  );
}
