import { Input, Select } from "../Fields";
import { actions } from "./actions";
import type { components } from "../api.generated";
import { copyReference } from "../clipboard";
import { CopyOutlined } from "@ant-design/icons";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Pagination,
  Button,
  Table,
  Tag,
  Modal,
  Descriptions,
  Tooltip,
  message,
} from "antd";
import { date, readPage } from "../api";

type RecordRow = components["schemas"]["AuditRecord"];

function actorName(row: RecordRow) {
  if (row.actor_id) return row.actor;
  if (row.action === "cleanup_auto") return "系统";
  if (row.actor === "-") return "匿名访客";
  return row.actor;
}

function ClientIP({ ip }: { ip: string | null }) {
  if (!ip) return <>—</>;
  return (
    <Tooltip title={ip + " · 点击复制"}>
      <Button
        className="audit-ip"
        type="text"
        aria-label={"复制客户端 IP " + ip}
        onClick={async () => {
          if (await copyReference(ip)) message.success("IP 已复制");
          else message.warning("复制失败，请在详情中手动复制");
        }}
      >
        <span>{ip}</span>
        <CopyOutlined />
      </Button>
    </Tooltip>
  );
}

export function Audit() {
  const [detail, show] = useState<RecordRow>();
  const [q, find] = useState("");
  const [action, choose] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const path =
    "system/audit?" +
    new URLSearchParams({
      q,
      action,
      offset: String((page - 1) * pageSize),
      limit: String(pageSize),
    });
  const { data, isFetching, refetch } = useQuery({
    queryKey: [path],
    queryFn: () => readPage<RecordRow>(path),
  });
  return (
    <>
      <p>查看全站关键操作，追踪权限变更与安全事件。</p>
      <div className="center-tools">
        <Input.Search
          allowClear
          placeholder="搜索操作人、IP、请求 ID、记录编号或对象"
          onSearch={(v) => {
            find(v.trim());
            setPage(1);
          }}
        />
        <Select
          aria-label="操作类型"
          style={{ width: 184 }}
          options={[
            { value: "", label: "全部操作" },
            ...Object.entries(actions).map(([value, label]) => ({
              value,
              label,
            })),
          ]}
          value={action}
          onChange={(v) => {
            choose(v);
            setPage(1);
          }}
        />
        <Button onClick={() => void refetch()}>刷新</Button>
      </div>
      <Table<RecordRow>
        rowKey="id"
        scroll={{ x: 1000 }}
        dataSource={data?.rows}
        loading={isFetching}
        pagination={false}
        columns={[
          {
            title: "时间",
            width: 208,
            className: "audit-time",
            dataIndex: "created_at",
            render: date,
          },
          {
            title: "操作人",
            width: 140,
            render: (_, row) => (
              <>
                {actorName(row)} {row.actor_deleted && <Tag>已删除</Tag>}
              </>
            ),
          },
          {
            title: "客户端 IP",
            width: 192,
            render: (_, row) => <ClientIP ip={row.client_ip} />,
          },
          {
            title: "操作类型",
            width: 146,
            dataIndex: "action",
            render: (key: string) => (
              <Tag
                color={
                  key === "login_failed" || key === "share_failed"
                    ? "red"
                    : "default"
                }
              >
                {actions[key] || key}
              </Tag>
            ),
          },
          { title: "操作对象与变更", dataIndex: "target" },
          {
            title: "详情",
            width: 76,
            render: (_, row) => (
              <Button type="link" onClick={() => show(row)}>
                查看
              </Button>
            ),
          },
        ]}
      />
      <Modal
        title="审计详情"
        width={580}
        open={!!detail}
        onCancel={() => show(undefined)}
        footer={null}
      >
        {detail && (
          <Descriptions
            column={1}
            size="small"
            bordered
            items={[
              {
                key: "date",
                label: "时间",
                children: date(detail.created_at),
              },
              {
                key: "actor",
                label: "操作人",
                children:
                  actorName(detail) +
                  (detail.actor_deleted ? "（已删除）" : ""),
              },
              {
                key: "client_ip",
                label: "客户端 IP",
                children: detail.client_ip || "—",
              },
              {
                key: "request_id",
                label: "请求 ID",
                children: detail.request_id ? (
                  <code style={{ overflowWrap: "anywhere" }}>
                    {detail.request_id}
                  </code>
                ) : (
                  "—"
                ),
              },
              ...(detail.actor_id
                ? [
                    {
                      key: "actor_id",
                      label: "操作人 ID",
                      children: (
                        <code style={{ overflowWrap: "anywhere" }}>
                          {detail.actor_id}
                        </code>
                      ),
                    },
                  ]
                : []),
              {
                key: "action",
                label: "操作类型",
                children: actions[detail.action] || detail.action,
              },
              {
                key: "target",
                label: "操作对象与变更",
                children: detail.target,
              },
              ...(detail.context && "source_workspace_id" in detail.context
                ? [
                    {
                      key: "source",
                      label: "原工作空间",
                      children:
                        detail.context.source_name +
                        " · " +
                        detail.context.source_workspace_id,
                    },
                    {
                      key: "destination",
                      label: "目标工作空间",
                      children:
                        detail.context.target_name +
                        " · " +
                        detail.context.target_workspace_id,
                    },
                    {
                      key: "shares",
                      label: "撤销分享数",
                      children: detail.context.revoked_shares,
                    },
                    {
                      key: "tokens",
                      label: "移除指定授权的令牌数",
                      children: detail.context.updated_tokens,
                    },
                  ]
                : detail.context && "added" in detail.context
                  ? [
                      {
                        key: "removed",
                        label: "移除或修改前",
                        children: detail.context.removed.join("、") || "无",
                      },
                      {
                        key: "added",
                        label: "新增或修改后",
                        children: detail.context.added.join("、") || "无",
                      },
                    ]
                  : detail.context
                    ? [
                        {
                          key: "workspace",
                          label: "所属空间",
                          children: detail.context.workspace,
                        },
                        {
                          key: "project",
                          label: "所属项目",
                          children: detail.context.project,
                        },
                        {
                          key: "title",
                          label: "文章标题",
                          children: detail.context.title,
                        },
                        {
                          key: "revision",
                          label: "分享版本",
                          children: "R" + detail.context.revision_number,
                        },
                        {
                          key: "result",
                          label: "操作结果",
                          children: "分享密码验证失败",
                        },
                      ]
                    : []),
              ...(detail.target_id
                ? [
                    {
                      key: "id",
                      label:
                        detail.action === "share_failed"
                          ? "分享记录 ID"
                          : "对象 ID",
                      children: (
                        <code style={{ overflowWrap: "anywhere" }}>
                          {detail.target_id}
                        </code>
                      ),
                    },
                  ]
                : []),
              {
                key: "log",
                label: "日志 ID",
                children: (
                  <code style={{ overflowWrap: "anywhere" }}>{detail.id}</code>
                ),
              },
            ]}
          />
        )}
      </Modal>
      {data && (
        <div
          ref={(container) => {
            // 分页器没有公开跳页输入框的属性，仅在本地分页区域处理内置控件。
            container?.querySelectorAll("input").forEach((input) => {
              input.autocomplete = "off";
              input.dataset.bwignore = "true";
            });
          }}
        >
          <Pagination
            className="audit-pagination"
            current={page}
            pageSize={pageSize}
            total={data.total}
            showTotal={(total, [start, end]) =>
              total
                ? `共 ${total} 条 · 第 ${start}–${end} 条（本页 ${data.rows.length} 条）`
                : "共 0 条"
            }
            showSizeChanger
            pageSizeOptions={[10, 20, 50, 100]}
            showQuickJumper
            responsive
            onChange={(next, size) => {
              setPage(size === pageSize ? next : 1);
              setPageSize(size);
            }}
          />
        </div>
      )}
    </>
  );
}
