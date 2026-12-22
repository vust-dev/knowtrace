import { Select } from "../Fields";
import { useState } from "react";
import { Alert, Modal, message } from "antd";
import {
  isNameConflict,
  query,
  request,
  report,
  useData,
  type User,
} from "../api";
import type { components } from "../api.generated";

export type HandoverSpace = components["schemas"]["HandoverSpace"];

export function Handover({
  user,
  spaces,
  close,
  action,
}: {
  user: User;
  spaces: HandoverSpace[];
  close: () => void;
  action?: "删除" | "禁用";
}) {
  const users = useData<User[]>("users");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const options = users
    ?.filter((u) => u.id !== user.id && u.is_active)
    .map((u) => ({
      value: u.id,
      label: u.username + (u.is_admin ? "（系统管理员）" : ""),
    }));
  const ready =
    spaces.length > 0 &&
    spaces.every((s) => options?.some((o) => o.value === selected[s.id]));
  async function transfer() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await request("users/" + user.id + "/handover", "POST", {
        successors: selected,
      });
      message.success("交接完成，用户「" + user.username + "」的账号已保留");
      if (action !== "删除") close();
    } catch (error) {
      report(error);
      if (!isNameConflict(error)) close();
    } finally {
      await query.invalidateQueries();
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title="交接空间所有权"
      onCancel={close}
      onOk={transfer}
      okText="确认交接"
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{ disabled: !ready }}
      cancelButtonProps={{ disabled: busy }}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: false }}
    >
      <p>
        {action ? (
          <>
            请先为
            {spaces.length === 1
              ? "工作空间「" + spaces[0].name + "」"
              : "以下 " + spaces.length + " 个工作空间分别"}
            指定接手人，才能{action}用户「{user.username}」。
          </>
        ) : (
          <>
            用户「{user.username}
            」是以下空间唯一的在用直接所有者，请为每个空间指定接手人。
          </>
        )}
      </p>
      {spaces.map((space) => {
        const label = spaces.some(
          (other) => other.id !== space.id && other.name === space.name,
        )
          ? space.name + " · " + space.id.slice(0, 8)
          : space.name;
        return (
          <div className="handover-space" key={space.id}>
            <strong>{label}</strong>
            <Select
              aria-label={label + "的接手人"}
              showSearch={{ optionFilterProp: "label" }}
              placeholder="选择接手人"
              options={options}
              loading={!users}
              disabled={busy}
              value={selected[space.id]}
              onChange={(value) =>
                setSelected((old) => ({ ...old, [space.id]: value }))
              }
            />
          </div>
        );
      })}
      {options?.length === 0 && <p>暂无可选用户，请先创建或启用其他账号。</p>}
      <Alert
        type="warning"
        showIcon
        title="确认后立即生效"
        description={
          <>
            接手人将获得空间所有者权限，可查看全部项目并管理成员。「
            {user.username}」在这些空间的直接授权将移除，角色授权不变。
            {action
              ? "交接后仍需单独确认" +
                action +
                "，取消" +
                action +
                "不会撤销交接。"
              : "交接不会禁用或删除账号。"}
          </>
        }
      />
    </Modal>
  );
}
