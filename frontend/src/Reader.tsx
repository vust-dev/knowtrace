import { MemoryAction, MemoryHint } from "./ProjectMemory";
import { AnnotatedReading } from "./AnnotatedReading";
import { Author, ArticleFeedback } from "./Contributions";
import { ReferenceTarget } from "./referenceTarget";
import { SearchReading } from "./SearchHighlight";
import { useContext, useRef } from "react";
import { Button, Empty, Tag, Popconfirm } from "antd";
import {
  EditOutlined,
  HistoryOutlined,
  DeleteOutlined,
} from "@ant-design/icons";
import { Preview } from "./Preview";
import { ShareButton } from "./Sharing";
import { act, date, statuses, useData, type Doc, type Revision } from "./api";
import type { Context } from "./Workspace";
import { linkLabel } from "./linkTypes";

export function FixedReader({
  id,
  rid,
  go,
}: {
  id: string;
  rid: string;
  go: Context["go"];
}) {
  const r = useData<Revision>(
    /^[a-f0-9-]{36}$/.test(rid) ? "documents/" + id + "/revisions/" + rid : "",
  );
  return (
    <>
      <div className="row">
        <Tag color="gold">固定版本 · 只读</Tag>
        <Button onClick={() => go("doc/" + id)}>查看最新版</Button>
      </div>
      {r ? (
        <>
          <h1>{r.title}</h1>
          <small>
            R{r.revision_number} · {date(r.created_at)} {r.product_version}
          </small>
          <AnnotatedReading key={rid} id={id} revision={rid}>
            <Preview text={r.content} />
          </AnnotatedReading>
        </>
      ) : (
        <Empty description="正在读取版本或版本不可用" />
      )}
    </>
  );
}

export function Reader({
  root,
  owner,
  searchTerm,
  space,
  id,
  go,
  canEdit,
  docs,
  folders,
}: Context & { id: string; searchTerm: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const target = useContext(ReferenceTarget);
  const url = "documents/" + id;
  const d = useData<Doc>(url);
  if (!d) return <Empty description="正在读取文档或文档已移除" />;
  return (
    <>
      <div className="row wrap">
        <small>
          {folders.find((f) => f.id === d.folder_id)?.name || "知识库"} /{" "}
          {d.title}
        </small>
        <div className="actions">
          {owner && <MemoryAction root={root} doc={d} />}
          <Button
            icon={<HistoryOutlined />}
            onClick={() => go("history/" + id)}
          >
            历史版本
          </Button>
          {canEdit && (
            <>
              {!!space?.sharing_enabled && d.status !== "draft" && (
                <ShareButton key={d.id} doc={d} space={space} />
              )}
              <Button
                type="primary"
                icon={<EditOutlined />}
                onClick={() => go("edit/" + id)}
              >
                {d.draft ? "继续编辑" : "编辑"}
              </Button>
              <Popconfirm
                title="移入回收站？"
                onConfirm={() =>
                  act(url, "DELETE", undefined, () => go("library"))
                }
              >
                <Button icon={<DeleteOutlined />} />
              </Popconfirm>
            </>
          )}
        </div>
      </div>
      <h1 ref={heading}>{d.title}</h1>
      <div className="actions">
        <Tag color="green">{statuses[d.status]}</Tag>
        <MemoryHint root={root} id={id} owner={owner} />
        {d.tags.map((t) => (
          <Tag key={t}>{t}</Tag>
        ))}
        <small>
          R{d.revision_number} ·{" "}
          <Author id={d.created_by} name={d.author} avatar={d.avatar} /> ·{" "}
          {date(d.updated_at)} {d.product_version}{" "}
          {d.effective_at && " · 生效于 " + date(d.effective_at)}
        </small>
      </div>
      <AnnotatedReading
        key={d.current_revision_id}
        id={id}
        revision={d.current_revision_id}
      >
        <SearchReading
          key={d.revision_number + ":" + searchTerm}
          term={searchTerm}
          title={heading}
        >
          <Preview text={d.content} />
        </SearchReading>
      </AnnotatedReading>
      {d.links.map((l, i) => (
        <p key={i}>
          {linkLabel(l.type)} ·{" "}
          {l.document_id ? (
            <Button
              type="link"
              target={target}
              rel="noopener noreferrer"
              href={"/#/doc/" + l.document_id}
            >
              {docs.find((x) => x.id === l.document_id)?.title || l.name}
            </Button>
          ) : (
            <a href={l.url || ""} target="_blank" rel="noreferrer">
              {l.name}
            </a>
          )}
        </p>
      ))}
      <ArticleFeedback doc={d} />
      {!!d.backlinks?.length && (
        <section className="backlinks" aria-labelledby="backlinks-heading">
          <h2 id="backlinks-heading">以下文章引用了本文</h2>
          <ul>
            {d.backlinks.map((b) => (
              <li key={b.id}>
                <a
                  href={"/#/doc/" + b.id}
                  target={target}
                  rel="noopener noreferrer"
                >
                  {b.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
