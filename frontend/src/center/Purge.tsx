import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Descriptions, Input, Modal, Spin, message } from "antd";
import { query, read, report, request, type Item } from "../api";
import type { components } from "../api.generated";

type Preview = components["schemas"]["ProjectPurgePreview"];
export type PurgeTarget = { kind: "projects" | "workspaces"; item: Item };

function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1024 ** 2).toFixed(1) + " MB";
}

export function Purge({
  target,
  close,
  removed,
}: {
  target: PurgeTarget;
  close: () => void;
  removed: () => void;
}) {
  const { kind, item } = target;
  const project = kind === "projects";
  const label = project ? "项目" : "空间";
  const path = kind + "/" + item.id + "/purge";
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: [path],
    queryFn: () => read<Preview>(path),
    enabled: project,
    gcTime: 0,
  });
  const ready = !project || (!!data && !isFetching && !isError);
  const expected = data?.name ?? item.name;
  const allowed = ready && name === expected && !busy;
  async function submit() {
    if (!allowed) return;
    setBusy(true);
    try {
      await request(path, "POST", {
        confirm_name: name,
        deleted_at: data?.deleted_at,
      });
      // 先更新空间选择。过早删除仍有订阅的缓存会让旧组件重新请求已删除空间。
      if (!project)
        query.setQueryData<Item[]>(["workspaces"], (spaces) =>
          spaces?.filter((s) => s.id !== item.id),
        );
      removed();
      message.success(label + "已彻底删除");
      const prefix = kind + "/" + item.id + "/";
      await query.invalidateQueries({
        predicate: (q) => !String(q.queryKey[0]).startsWith(prefix),
      });
      query.removeQueries({
        predicate: (q) => String(q.queryKey[0]).startsWith(prefix),
      });
    } catch (error) {
      report(error);
      setBusy(false);
      close();
      await query.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== path,
      });
    }
  }
  return (
    <Modal
      open
      title={"彻底删除" + label}
      okText="彻底删除"
      cancelText="取消"
      okButtonProps={{ danger: true, disabled: !allowed }}
      confirmLoading={busy}
      onOk={submit}
      onCancel={() => {
        if (!busy) close();
      }}
      cancelButtonProps={{ disabled: busy }}
      closable={!busy}
    >
      {!ready ? (
        isError ? (
          <Alert
            type="error"
            title="无法读取项目数据，请检查项目状态及权限。"
            action={<Button onClick={() => void refetch()}>重试</Button>}
          />
        ) : (
          <Spin />
        )
      ) : (
        <>
          <Alert
            showIcon
            type="warning"
            title={
              <>
                将永久删除{label}「{expected}」，此操作无法撤销。
              </>
            }
            description={
              project
                ? "回收站文章、草稿、分享和全部附件也会删除。其他项目中的相关链接将失效。"
                : "所有成员、角色和访问令牌在此空间的授权将被移除。账号、角色和令牌本身会保留。"
            }
          />
          {data && (
            <Descriptions size="small" column={1} style={{ marginTop: 16 }}>
              <Descriptions.Item label="知识目录">
                {data.folders} 个
              </Descriptions.Item>
              <Descriptions.Item label="文章（含回收站）">
                {data.documents} 篇
              </Descriptions.Item>
              <Descriptions.Item label="历史版本">
                {data.history} 个
              </Descriptions.Item>
              <Descriptions.Item label="工作备忘">
                {data.memos} 条
              </Descriptions.Item>
              <Descriptions.Item label="附件（含草稿）">
                {data.attachments} 个（{size(data.attachment_bytes)}）
              </Descriptions.Item>
            </Descriptions>
          )}
          <p>
            <label htmlFor="purge-name">请输入完整{label}名称以确认删除</label>
          </p>
          <Input
            id="purge-name"
            autoComplete="off"
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
        </>
      )}
    </Modal>
  );
}
