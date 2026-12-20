import type { components } from "../api.generated";
import { copyReference } from "../clipboard";
import { CopyOutlined } from "@ant-design/icons";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Pagination,
  Button,
  Input,
  Select,
  Table,
  Tag,
  Modal,
  Descriptions,
  Tooltip,
  message,
} from "antd";
import { date, readPage } from "../api";

const actions: Record<string, string> = {
  token_updated: "编辑访问令牌",
  token_created: "创建访问令牌",
  token_revoked: "撤销访问令牌",
  document_created: "创建知识",
  document_updated: "修改知识",
  folder_created: "创建目录",
  folder_updated: "修改目录",
  folder_deleted: "删除目录",
  memo_created: "创建备忘",
  memo_updated: "修改备忘",
  memo_converted: "沉淀备忘",
  attachment_uploaded: "上传附件",
  login: "登录成功",
  share_failed: "分享密码错误",
  share_created: "创建分享",
  share_revoked: "撤销分享",
  share_rotated: "重新生成分享",
  sharing_enabled: "开启分享",
  sharing_disabled: "关闭分享",
  login_failed: "登录失败",
  password_changed: "修改密码",
  avatar_changed: "修改头像",
  user_deleted: "删除用户",
  user_created: "创建用户",
  enabled: "启用账号",
  disabled: "禁用账号",
  role_created: "创建角色",
  role_updated: "修改角色",
  role_deleted: "删除角色",
  role_joined: "分配角色",
  space_role_removed: "撤销空间授权",
  role_left: "移除角色",
  member_owner: "授予所有者",
  member_editor: "授予编辑者",
  member_viewer: "授予只读",
  member_remove: "移除直接授权",
  workspace_created: "创建空间",
  workspace_transferred: "交接空间所有权",
  workspace_renamed: "重命名空间",
  room_created: "创建协作室",
  room_unarchived: "取消归档协作室",
  room_deleted: "永久删除协作室",
  room_archived: "归档协作室",
  project_created: "创建项目",
  project_deleted: "删除项目",
  project_transferred: "转移项目",
  project_renamed: "重命名项目",
  project_purged: "彻底删除项目",
  workspace_purged: "彻底删除空间",
  project_recovered: "恢复项目",
  document_deleted: "删除知识",
  document_purged: "彻底删除知识",
  document_recovered: "恢复知识",
  revision_restored: "恢复版本",
  attachment_deleted: "删除附件",
  export: "导出项目",
  instance_export: "导出全站数据",
  instance_restore: "还原全站数据",
  backup: "备份实例",
  backup_untrusted: "取消备份证书信任",
  backup_configured: "修改备份设置",
  backup_manual: "手动备份",
  backup_auto: "定时备份",
  backup_pruned: "执行备份保留策略",
  backup_prune_failed: "清理备份异常",
  backup_warning: "备份成功，清理异常",
  backup_success: "备份成功",
  backup_failed: "备份失败",
  restore: "恢复实例",
  cleanup_settings: "修改清理策略",
  cleanup_manual: "手动清理",
  cleanup_auto: "自动清理",
  system_settings: "修改系统设置",
};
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
      <div className="center-tools">
        <Input.Search
          allowClear
          placeholder="搜索操作人、IP、请求 ID 或对象"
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
      )}
    </>
  );
}
