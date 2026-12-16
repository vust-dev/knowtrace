import { useState } from "react";
import { Alert, Button, Input, Modal, Spin, message } from "antd";
import { useQuery } from "@tanstack/react-query";
import { query, read, request, report, type User } from "../api";
import { Handover } from "./Handover";
import type { components } from "../api.generated";

type Preview = components["schemas"]["DeletionPreview"];

export function DeleteUser({ user, close }: { user: User; close: () => void }) {
  const [name, confirmName] = useState("");
  const [busy, setBusy] = useState(false);
  const path = "users/" + user.id;
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: [path + "/deletion"],
    queryFn: () => read<Preview>(path + "/deletion"),
    gcTime: 0,
  });
  const allowed =
    !!data &&
    !isFetching &&
    !isError &&
    !data.blocked_spaces.length &&
    name === user.username;
  async function remove() {
    if (!allowed || busy) return;
    setBusy(true);
    try {
      await request(path, "DELETE", { username: name, token: data.token });
      close();
      message.success("用户已删除，历史记录已保留");
      void query.invalidateQueries();
    } catch (error) {
      report(error);
      confirmName("");
      void refetch();
    } finally {
      setBusy(false);
    }
  }
  if (data?.blocked_spaces.length && !isError && !isFetching)
    return (
      <Handover
        user={user}
        spaces={data.blocked_spaces}
        close={close}
        action="删除"
      />
    );
  return (
    <Modal
      title="删除用户"
      open
      onCancel={close}
      onOk={remove}
      okText="确认删除"
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{ danger: true, disabled: !allowed }}
      cancelButtonProps={{ disabled: busy }}
      keyboard={!busy}
      closable={!busy}
      mask={{ closable: false }}
    >
      {isFetching ? (
        <Spin size="small" />
      ) : isError || !data ? (
        <Alert
          type="error"
          title="无法获取删除范围"
          action={<Button onClick={() => void refetch()}>重试</Button>}
        />
      ) : (
        <>
          <p>
            删除后「{user.username}
            」将立即退出所有会话，账号无法恢复。同名新账号不会继承其权限或数据。
          </p>
          <div className="deletion-impact">
            <section>
              <strong>将移除</strong>
              <div>{data.roles} 个角色关联</div>
              <div>{data.memberships} 项空间直接授权</div>
              <div>{data.drafts} 篇服务器草稿</div>
              <div>{data.draft_files} 个未引用的草稿附件</div>
            </section>
            <section>
              <strong>将保留</strong>
              <div>{data.documents} 篇创建的文章</div>
              <div>{data.revisions} 条版本记录</div>
              <div>{data.attachments} 个项目附件</div>
              <div>{data.memos} 条工作备忘</div>
            </section>
          </div>
          <p>空间、项目和审计日志都会保留。历史作者将标记为「已删除」。</p>
          <label>
            请输入用户名 <strong>{user.username}</strong> 确认删除
            <Input
              autoComplete="off"
              disabled={busy}
              value={name}
              onChange={(e) => confirmName(e.target.value)}
              placeholder="输入完整用户名"
            />
          </label>
        </>
      )}
    </Modal>
  );
}
