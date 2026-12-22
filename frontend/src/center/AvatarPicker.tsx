import { FramePicker } from "../FrameDialog";
import { FeaturesContext } from "../Contributions";
import { useContext, useRef, useState } from "react";
import { Button, message } from "antd";
import { query, report, request, type User } from "../api";
import { presets, UserAvatar } from "../UserAvatar";

async function crop(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 5 * 1024 * 1024
  )
    throw new Error("请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("图片无法读取，请重新选择");
  });
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 128, 128);
    ctx.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      128,
      128,
    );
    return canvas.toDataURL("image/jpeg", 0.95);
  } finally {
    bitmap.close();
  }
}

export function AvatarPicker({ me }: { me: User }) {
  const enabled = useContext(FeaturesContext)?.badges_enabled;
  const [pick, setPick] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function save(value: File | string | null) {
    if (busy || value === me.avatar) return;
    setBusy(true);
    try {
      const avatar = value instanceof File ? await crop(value) : value;
      const saved = await request<Pick<User, "avatar">>(
        "auth/me/avatar",
        "PUT",
        { avatar },
      );
      query.setQueryData(["me"], { ...me, ...saved });
      await query.invalidateQueries();
      message.success("头像已更新");
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="avatar-picker" aria-label="个人头像">
      <UserAvatar
        userId={me.id}
        name={me.username}
        avatar={me.avatar}
        size={80}
        frame={enabled ? me.avatar_frame : null}
      />
      <div>
        <div className="actions">
          <Button disabled={busy} onClick={() => input.current?.click()}>
            上传头像
          </Button>
          <input
            hidden
            type="file"
            aria-label="选择头像文件"
            accept="image/jpeg,image/png,image/webp"
            ref={input}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void save(file);
            }}
          />
          {enabled && (
            <Button
              data-ui="choose-avatar-frame"
              disabled={busy}
              onClick={() => setPick(true)}
            >
              选择头像框
            </Button>
          )}
          {me.avatar && (
            <Button disabled={busy} onClick={() => save(null)}>
              恢复首字母
            </Button>
          )}
        </div>
        <small>支持 JPG、PNG、WebP，最大 5 MB。图片将居中裁剪。</small>
        <div className="avatar-options" role="group" aria-label="选择预设头像">
          {presets.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-label={label}
              title={label}
              disabled={busy}
              aria-pressed={me.avatar === key}
              onClick={() => save(key)}
            >
              <UserAvatar
                userId={me.id}
                name={me.username}
                avatar={key}
                size={38}
              />
            </button>
          ))}
        </div>
      </div>
      {enabled && pick && (
        <FramePicker user={me} userId={me.id} onClose={() => setPick(false)} />
      )}
    </section>
  );
}
