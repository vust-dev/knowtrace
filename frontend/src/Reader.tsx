import { MemoryAction, MemoryHint } from "./ProjectMemory";
import { AnnotatedReading } from "./AnnotatedReading";
import { Author, ArticleFeedback } from "./Contributions";
import { ReferenceTarget } from "./referenceTarget";
import { SearchReading } from "./SearchHighlight";
import type { folderPathLookup } from "./catalogTree";
import { Fragment, useContext, useRef } from "react";
import { Button, Empty, Tag, Popconfirm } from "antd";
import {
  EditOutlined,
  HistoryOutlined,
  DeleteOutlined,
} from "@ant-design/icons";
import { Preview } from "./Preview";
import { canShare, ShareButton } from "./Sharing";
import { DownloadArticle } from "./ArticleActions";
import {
  act,
  date,
  isUnavailable,
  statuses,
  useDataQuery,
  type Doc,
  type Revision,
} from "./api";
import type { Context } from "./Workspace";
import { linkLabel } from "./linkTypes";

/** 查询失败时不再渲染上次成功返回的正文，保留目录刷新入口以便重试。 */
function ReadingError({ error }: { error: Error }) {
  return (
    <Empty
      description={
        isUnavailable(error)
          ? "资源不存在或无权访问"
          : "文章读取失败，请刷新知识目录重试"
      }
    />
  );
}

export function FixedReader({
  id,
  rid,
  go,
}: {
  id: string;
  rid: string;
  go: Context["go"];
}) {
  const { data: r, error } = useDataQuery<Revision>(
    /^[a-f0-9-]{36}$/.test(rid) ? "documents/" + id + "/revisions/" + rid : "",
  );
  if (error) return <ReadingError error={error} />;
  return (
    <>
      <div className="row">
        <Tag color="gold">固定版本 · 只读</Tag>
        <Button onClick={() => go("doc/" + id)}>查看最新版</Button>
      </div>
      {r ? (
        <>
          <h1>{r.title}</h1>
          <AnnotatedReading
            key={rid}
            id={id}
            revision={rid}
            metadata={
              <small>
                R{r.revision_number} · {date(r.created_at)} {r.product_version}
              </small>
            }
          >
            <Preview text={r.content} sizes={r.image_sizes} />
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
  openCatalog,
  space,
  id,
  go,
  canEdit,
  docs,
  folderPath,
}: Context & {
  id: string;
  searchTerm: string;
  openCatalog: (folderId?: string) => void;
  folderPath: ReturnType<typeof folderPathLookup>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const target = useContext(ReferenceTarget);
  const url = "documents/" + id;
  const { data: d, error } = useDataQuery<Doc>(url);
  if (error) return <ReadingError error={error} />;
  if (!d) return <Empty description="正在读取文档或文档已移除" />;
  const path = folderPath(d.folder_id);
  const crumbs = path.length ? path : [{ id: undefined, name: "知识目录" }];
  return (
    <>
      <div className="row wrap">
        <div
          className="muted"
          data-ui="article-breadcrumb"
          role="navigation"
          aria-label="文章路径"
        >
          {crumbs.map((folder) => (
            <Fragment key={folder.id ?? "root"}>
              <button
                type="button"
                title="打开知识目录"
                onClick={() => openCatalog(folder.id)}
              >
                {folder.name}
              </button>
              {" / "}
            </Fragment>
          ))}
          <span aria-current="page">{d.title}</span>
        </div>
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
              {owner && <DownloadArticle doc={d} space={space} />}
              {canShare(d, space) && (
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
      <AnnotatedReading
        key={d.current_revision_id}
        id={id}
        revision={d.current_revision_id}
        metadata={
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
        }
      >
        <SearchReading
          key={d.revision_number + ":" + searchTerm}
          term={searchTerm}
          title={heading}
        >
          <Preview text={d.content} sizes={d.image_sizes} />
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
      {!!d.sharing_impact?.length && (
        <section className="backlinks" data-ui="sharing-impact">
          <h2>跨项目共享范围</h2>
          {(
            [
              ["memory", "精选记忆"],
              ["linked", "显式关联"],
              ["public", "公共检索"],
            ] as const
          ).map(([kind, label]) => {
            const projects = d.sharing_impact?.filter((p) => p.kind === kind);
            return projects?.length ? (
              <p key={kind}>
                <Tag>{label}</Tag>
                {projects.map((p) => p.project).join("、")}
              </p>
            ) : null;
          })}
          <small>
            可检索或关联的项目不一定已引用本文。
            {d.backlinks?.length
              ? "实际引用见下方记录。"
              : "目前没有可见的文章引用。"}
          </small>
        </section>
      )}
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
                {d.reference_impact
                  ?.filter((x) => x.id === b.id)
                  .map((x) => (
                    <small key={x.id}>
                      {" "}
                      · {x.project} · R{x.revision_number}{" "}
                      {x.latest && "跟随最新"}{" "}
                      {[...new Set(x.fixed_revisions)].map((rev) => (
                        <a key={rev} href={"#/doc/" + id + "?revision=" + rev}>
                          固定{" "}
                          {x.fixed_numbers?.[rev]
                            ? "R" + x.fixed_numbers[rev]
                            : "修订待核验"}
                          {x.fixed_numbers?.[rev] &&
                          x.fixed_numbers[rev] < d.revision_number
                            ? "（最新 R" + d.revision_number + "）"
                            : ""}{" "}
                        </a>
                      ))}
                    </small>
                  ))}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
