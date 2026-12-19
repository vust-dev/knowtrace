/** 已有文章的跨端草稿。新建文章的本地草稿继续由各标签页管理。 */
import { Alert, Button, Empty, Popconfirm, Spin, Tag } from "antd";
import type { components } from "./api.generated";
import { date, query, report, request, useDataQuery } from "./api";

type DraftEntry = components["schemas"]["DraftEntry"];

/** 草稿 ID 区分不同生命周期，版本号区分同一份草稿的不同保存。 */
export function draftParams(meta?: components["schemas"]["DraftMeta"] | null) {
  return meta ? `?draft_id=${meta.id}&draft_version=${meta.version}` : "";
}

/** 仅放弃用户确认时看到的版本，其他设备已经更新时重新加载清单。 */
async function discard(row: DraftEntry) {
  try {
    await request(
      "documents/" + row.document_id + "/draft" + draftParams(row),
      "DELETE",
    );
  } catch (error) {
    report(error);
  } finally {
    await query.invalidateQueries({ queryKey: ["drafts"] });
    await query.invalidateQueries({
      queryKey: ["documents/" + row.document_id],
    });
  }
}

/** 按服务端权限汇总本人的草稿，继续编辑时由文章路由定位所属项目。 */
export function DraftInbox({ go }: { go: (path: string) => void }) {
  const { data, isError, refetch } = useDataQuery<DraftEntry[]>("drafts");
  if (isError)
    return (
      <Alert
        type="error"
        title="未能加载个人草稿"
        action={<Button onClick={() => void refetch()}>重试</Button>}
      />
    );
  if (!data) return <Spin />;
  return (
    <div data-page="drafts">
      <h1>我的草稿</h1>
      <p>
        这里汇总各项目中你正在编辑的文章。新建文章的本地草稿仅保留在原标签页。
      </p>
      {!data.length && <Empty description="暂无个人草稿" />}
      {data.map((row) => (
        <section className="entryRow" data-ui="draft-entry" key={row.id}>
          <div>
            <strong>{row.title}</strong>
            <div>
              <small>
                {row.workspace_name} / {row.project_name} ·{" "}
                {date(row.updated_at)} ·{" "}
                {row.base_revision_number
                  ? "基于 R" + row.base_revision_number
                  : "基准未知"}
              </small>
              {row.needs_review && (
                <Tag color="orange">待核对 · 当前 R{row.revision_number}</Tag>
              )}
            </div>
          </div>
          <div className="actions">
            <Button onClick={() => go("edit/" + row.document_id)}>
              继续编辑
            </Button>
            <Popconfirm
              title="放弃个人草稿？"
              description="所有设备将失去这份草稿，已提交的文章不受影响。"
              okText="放弃草稿"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => discard(row)}
            >
              <Button danger>放弃草稿</Button>
            </Popconfirm>
          </div>
        </section>
      ))}
    </div>
  );
}
