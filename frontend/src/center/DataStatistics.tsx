import { useRef } from "react";
import { ReloadOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Spin, Table, Tag } from "antd";
import { ApiError, date, isUnavailable, request } from "../api";
import type { components } from "../api.generated";
import { tablePagination } from "../Fields";
import "./DataStatistics.css";

type Snapshot = components["schemas"]["InstanceStatistics"];
type Project = Snapshot["projects"][number];
const path = "system/statistics";
const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];

/** 小文件保留字节数，大文件按二进制单位显示。 */
function bytes(n: number) {
  const index =
    n < 1024 ? 0 : Math.min(Math.floor(Math.log2(n) / 10), units.length - 1);
  return (
    (n / 1024 ** index).toLocaleString("zh-CN", { maximumFractionDigits: 2 }) +
    " " +
    units[index]
  );
}

/** 分母为零时仍提供可读的空库结果。 */
function percent(n: number, total: number) {
  return (total ? n / total : 0).toLocaleString("zh-CN", {
    style: "percent",
    maximumFractionDigits: 2,
  });
}

const categories = [
  ["database", "主数据库", "#137964"],
  ["auxiliary", "数据库辅助文件", "#76bba6"],
  ["blobs", "附件原件", "#487cba"],
  ["attachments", "协作室图片等文件", "#89b7e2"],
  ["logs", "访问日志", "#d69b41"],
  ["backup", "备份运行数据", "#9582b8"],
  ["other", "其他文件", "#899997"],
] as const;

/** 目录内的文件构成和挂载点容量分开呈现，避免把其他应用的占用归给 KnowTrace。 */
function Storage({ storage: s }: { storage: Snapshot["storage"] }) {
  return (
    <section className="stats-storage" data-ui="storage-usage">
      <div className="stats-heading">
        <h3>存储空间</h3>
        <span>
          所在磁盘可用 <b>{bytes(s.available)}</b> / {bytes(s.capacity)}
        </span>
      </div>
      <div className="stats-bar" aria-hidden="true">
        {categories.map(([key, , color]) => (
          <span
            key={key}
            style={{ flexGrow: s[key], backgroundColor: color }}
          />
        ))}
      </div>
      <dl className="stats-legend">
        {categories.map(([key, label, color]) => (
          <div key={key} data-slot={key}>
            <dt>
              <i style={{ backgroundColor: color }} />
              {label}
            </dt>
            <dd title={s[key].toLocaleString() + " B"}>
              {bytes(s[key])} <small>{percent(s[key], s.total)}</small>
            </dd>
          </div>
        ))}
      </dl>
      <p>
        按数据目录内的文件大小统计，不含远程备份。磁盘容量为数据目录所在文件系统的容量。
      </p>
    </section>
  );
}

/** 统一使用键值对展示保留记录与去重指标。 */
function Metrics({
  title,
  items,
}: {
  title: string;
  items: [string, string | number][];
}) {
  return (
    <section>
      <h3>{title}</h3>
      <dl className="stats-list">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.toLocaleString("zh-CN")}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** 排行按独立原件计量，数据库占用只在全站维度展示。 */
function ProjectRanking({ projects }: { projects: Project[] }) {
  return (
    <section data-ui="project-ranking">
      <h3>项目数据排行</h3>
      <p>
        已删除项目仍保留的修订和文件计入统计。原件占用仅统计项目内去重后的附件。
      </p>
      <Table<Project>
        rowKey="id"
        dataSource={projects}
        pagination={tablePagination(projects)}
        scroll={{ x: 720 }}
        showSorterTooltip={false}
        columns={[
          { title: "工作空间", dataIndex: "workspace" },
          {
            title: "项目",
            dataIndex: "project",
            render: (name: string, row) => (
              <>
                {name} {row.deleted_at && <Tag>已删除</Tag>}
              </>
            ),
          },
          {
            title: "文章数",
            dataIndex: "articles",
            align: "right",
            width: 98,
            sorter: (a, b) => a.articles - b.articles,
          },
          {
            title: "修订数",
            dataIndex: "revisions",
            align: "right",
            width: 98,
            sorter: (a, b) => a.revisions - b.revisions,
          },
          {
            title: "附件数",
            dataIndex: "attachments",
            align: "right",
            width: 98,
            sorter: (a, b) => a.attachments - b.attachments,
          },
          {
            title: "原件占用",
            dataIndex: "original_bytes",
            align: "right",
            width: 140,
            render: bytes,
            sorter: (a, b) => a.original_bytes - b.original_bytes,
            defaultSortOrder: "descend",
          },
        ]}
      />
    </section>
  );
}

/** 文章摘要排除回收站和已删除项目，修订均值与实际保留的文章使用同一范围。 */
function Inventory({ data }: { data: Snapshot }) {
  const c = data.counts;
  const saved = Math.max(0, c.logical_bytes - c.original_bytes);
  const average = c.retained_articles ? c.revisions / c.retained_articles : 0;
  return (
    <>
      <dl className="stats-summary" data-ui="statistics-summary">
        <div>
          <dt>文章总数</dt>
          <dd>{c.articles.toLocaleString()}</dd>
        </div>
        <div>
          <dt>文章修订</dt>
          <dd>{c.revisions.toLocaleString()}</dd>
        </div>
        <div>
          <dt>附件数量</dt>
          <dd>{c.attachments.toLocaleString()}</dd>
        </div>
        <div>
          <dt>数据占用</dt>
          <dd>{bytes(data.storage.total)}</dd>
        </div>
      </dl>
      <Storage storage={data.storage} />
      <div className="stats-groups">
        <Metrics
          title="知识内容"
          items={[
            ["有效文章", c.active],
            ["草稿文章", c.draft],
            ["已归档文章", c.archived],
            ["已废弃文章", c.deprecated],
            ["回收站文章", c.trash],
            ["平均修订次数", average.toFixed(1)],
            ["知识目录", c.folders],
            ["备忘", c.memos],
            ["个人草稿", c.personal_drafts],
            ["个人批注", c.annotations],
          ]}
        />
        <Metrics
          title="附件与去重"
          items={[
            ["项目附件", c.attachments - c.draft_attachments],
            ["草稿附件", c.draft_attachments],
            ["独立原件", c.originals],
            ["逻辑大小", bytes(c.logical_bytes)],
            ["原件大小", bytes(c.original_bytes)],
            ["去重节省", bytes(saved)],
            ["节省比例", percent(saved, c.logical_bytes)],
            ["协作室图片", c.room_images],
          ]}
        />
        <Metrics
          title="组织与系统"
          items={[
            ["用户", c.users],
            ["工作空间", c.workspaces],
            ["项目", c.projects],
            ["已删除项目", c.deleted_projects],
            ["协作室", c.rooms],
            ["协作室消息", c.messages],
            ["审计日志", c.audit_logs],
            ["访问令牌", c.tokens],
            ["分享链接", c.shares],
          ]}
        />
      </div>
      <p>
        文章总数不含回收站和已删除项目。修订统计包含首版及所有保留的历史记录。令牌和分享链接包含尚未清理的失效记录。
      </p>
      <ProjectRanking projects={data.projects} />
    </>
  );
}

/** 首次访问复用服务端缓存，刷新期间保留旧结果，权限失效立即隐藏。 */
export function DataStatistics() {
  const manual = useRef(false);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: [path],
    gcTime: 0,
    queryFn: ({ signal }) => {
      const url = manual.current ? path + "?refresh=true" : path;
      manual.current = false;
      return request<Snapshot>(url, "GET", undefined, signal);
    },
  });
  const denied =
    isUnavailable(error) || (error instanceof ApiError && error.status === 401);
  if (denied) return <Alert type="error" title="当前账号无法查看数据统计" />;
  return (
    <div data-page="data-statistics" aria-busy={isFetching}>
      <div className="center-tools">
        <h3>数据概览</h3>
        {data && <small>统计于 {date(data.collected_at)}</small>}
        <Button
          icon={<ReloadOutlined />}
          loading={isFetching}
          onClick={() => {
            manual.current = true;
            void refetch();
          }}
        >
          {error ? "重试" : "刷新"}
        </Button>
      </div>
      {error && (
        <Alert
          type="warning"
          title={
            data
              ? "刷新失败，以下为上次统计结果，数据可能已过期。"
              : "无法读取数据统计，请重试。"
          }
        />
      )}
      {data ? <Inventory data={data} /> : isFetching && <Spin />}
    </div>
  );
}
