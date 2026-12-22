import type { components } from "./api.generated";
import { useState } from "react";
import { Button, Modal, message } from "antd";
import { CheckOutlined, LockOutlined } from "@ant-design/icons";
import { query, report, request, useDataQuery, type User } from "./api";
import { Medal, medals, isMedal, type Key, type Badge } from "./Contributions";
import { UserAvatar } from "./UserAvatar";
import { dateOnly } from "./datetime";

type Props = {
  user: Pick<User, "username" | "avatar" | "avatar_frame">;
  userId: string;
  onClose: () => void;
};

/** 设置页复用勋章通知的缓存，个人主页关闭时仍可独立管理头像框。 */
export function FramePicker(props: Props) {
  const { data, isError, refetch } = useDataQuery<Badge[]>("auth/me/badges");
  if (isError)
    return (
      <Modal open title="头像框" onCancel={props.onClose} footer={null}>
        <Button onClick={() => void refetch()}>重新加载</Button>
      </Modal>
    );
  const current = props.user.avatar_frame;
  const initial =
    current && isMedal(current)
      ? current
      : data?.find((b) => isMedal(b.badge))?.badge;
  return (
    <FrameDialog
      {...props}
      key={initial ?? "first"}
      initial={initial ?? "first"}
      badges={data ?? []}
      own
      picker
      loading={!data}
    />
  );
}

/** 试戴只改变弹窗内的预览，服务端成功保存后再刷新各处的身份信息。 */
export function FrameDialog({
  user,
  userId,
  initial,
  badges,
  own,
  onClose,
  picker = false,
  loading = false,
}: Props & {
  initial: Key;
  badges: Badge[];
  own: boolean;
  picker?: boolean;
  loading?: boolean;
}) {
  const [kind, setKind] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [name, rule, frame] = medals[kind];
  const badge = badges.find((b) => b.badge === kind);
  const worn = user.avatar_frame === kind;
  /** 只提交勋章标识，头像文件与精选顺序保持原样。 */
  async function save() {
    setSaving(true);
    try {
      const saved = await request<components["schemas"]["AvatarFrame"]>(
        "auth/me/avatar-frame",
        "PUT",
        { avatar_frame: worn ? null : kind },
      );
      query.setQueryData<User>(
        ["me"],
        (current) => current && { ...current, ...saved },
      );
      await query.invalidateQueries();
      message.success(worn ? "已卸下头像框" : "已佩戴「" + frame + "」");
      onClose();
    } catch (error) {
      report(error);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      open
      title={picker ? "选择头像框" : "勋章详情"}
      width={520}
      centered
      className="frame-modal"
      loading={loading}
      onCancel={onClose}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
      footer={
        own ? (
          <Button
            data-ui="toggle-avatar-frame"
            disabled={!badge || loading}
            type="primary"
            loading={saving}
            onClick={save}
          >
            {worn ? "卸下头像框" : "佩戴头像框"}
          </Button>
        ) : null
      }
    >
      <div className="frame-detail" data-ui="frame-detail">
        <div className="frame-pair">
          <div>
            <Medal kind={kind} />
            <strong>{name}</strong>
          </div>
          <div>
            <UserAvatar
              userId={userId}
              name={user.username}
              avatar={user.avatar}
              size={96}
              frame={kind}
            />
            <strong>{frame} · 头像框</strong>
          </div>
        </div>
        <p>{rule}</p>
        <small className="frame-description">
          {badge
            ? badge.created_at
              ? dateOnly(badge.created_at) + " 获得"
              : "已获得"
            : "未解锁，获得勋章后即可佩戴"}
          {worn && " · 佩戴中"}
        </small>
        {picker && (
          <div className="frame-options" role="group" aria-label="试戴头像框">
            {(Object.keys(medals) as Key[]).map((k) => {
              const status =
                user.avatar_frame === k
                  ? "worn"
                  : badges.some((b) => b.badge === k)
                    ? "unlocked"
                    : "locked";
              return (
                <button
                  key={k}
                  data-status={status}
                  type="button"
                  disabled={saving}
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  <UserAvatar
                    userId={userId}
                    name={user.username}
                    avatar={user.avatar}
                    size={32}
                    frame={k}
                  />
                  {medals[k][2]}
                  <small className="frame-status">
                    {status === "worn" && <CheckOutlined aria-hidden />}
                    {status === "locked" && <LockOutlined aria-hidden />}
                    {status === "worn"
                      ? "佩戴中"
                      : status === "unlocked"
                        ? "已解锁"
                        : "未解锁"}
                  </small>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
