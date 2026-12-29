/** 协作室列表头像和可调整的面板。布局偏好仅保存在当前浏览器。 */
import { useLayoutEffect, useRef, useState } from "react";
import { CommentOutlined, RobotOutlined } from "@ant-design/icons";
import { UserAvatar } from "./UserAvatar";
import type { components } from "./api.generated";

type Room = components["schemas"]["Room"];

/** 组合头像按加入顺序排列，首行数量不足时居中。未加入的房间没有成员摘要。 */
export function RoomPortrait({ room }: { room: Room }) {
  const avatars = room.member_preview?.avatars ?? [];
  const count = avatars.length;
  const columns = count > 4 ? 3 : 2;
  const size = count === 1 ? 44 : columns === 2 ? 20 : 13;
  const first = count % columns || columns;
  return (
    <span aria-hidden="true" data-ui="room-portrait">
      {!count && <CommentOutlined />}
      {avatars.map((member, index) => (
        <span
          key={index}
          data-slot="portrait"
          style={{
            width: size,
            height: size,
            fontSize: size * 0.7,
            marginInlineStart:
              count > 1 && index === 0
                ? ((columns - first) * (size + 1)) / 2
                : undefined,
            marginInlineEnd:
              count > 1 && index === first - 1
                ? ((columns - first) * (size + 1)) / 2
                : undefined,
          }}
        >
          {member.agent ? (
            <RobotOutlined />
          ) : (
            <UserAvatar
              userId={member.user_id}
              name={member.username}
              avatar={member.avatar}
              size={size}
            />
          )}
        </span>
      ))}
    </span>
  );
}

/** 只持久化用户主动调整的尺寸，窗口变小时临时收窄，放大后恢复偏好。 */
export function RoomDivider({
  axis,
  userId,
}: {
  axis: "list" | "composer";
  userId: string;
}) {
  const horizontal = axis === "list";
  const initial = horizontal ? 260 : 120;
  const minimum = horizontal ? 200 : 100;
  const storageKey = "knowtrace:" + userId + ":room-" + axis;
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; size: number } | null>(null);
  const [preferred, setPreferred] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved >= minimum) return saved;
    } catch {
      /* 隐私模式可能禁止持久化。 */
    }
    return initial;
  });
  const [maximum, setMaximum] = useState(initial);
  const size = Math.min(preferred, maximum);
  useLayoutEffect(() => {
    const parent = handle.current!.parentElement!;
    /** 保留 360px 聊天宽度和 180px 消息高度，扣除分隔条及输入框底边距。 */
    function fit() {
      const available = parent.clientHeight - 24;
      const max = horizontal
        ? Math.min(420, parent.clientWidth - 368)
        : Math.min(available / 2, available - 180);
      setMaximum(Math.max(minimum, Math.floor(max)));
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [horizontal, minimum]);
  useLayoutEffect(() => {
    const parent = handle.current!.parentElement!;
    const property = horizontal
      ? "--room-list-width"
      : "--room-composer-height";
    parent.style.setProperty(property, size + "px");
    return () => {
      parent.style.removeProperty(property);
    };
  }, [horizontal, size]);
  /** 方向键和鼠标共用边界，拖动过程中不反复写入本地存储。 */
  function resize(value: number, save = true) {
    const next = Math.max(minimum, Math.min(maximum, Math.round(value)));
    setPreferred(next);
    if (save) persist(next);
  }
  /** 存储不可用时仍允许调整当前页面。 */
  function persist(value: number) {
    try {
      localStorage.setItem(storageKey, String(value));
    } catch {
      /* 仅在当前页面保留。 */
    }
  }
  return (
    <div
      ref={handle}
      role="separator"
      tabIndex={0}
      data-ui="room-divider"
      data-axis={axis}
      aria-label={horizontal ? "调整协作室列表宽度" : "调整输入区高度"}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuemin={minimum}
      aria-valuemax={maximum}
      aria-valuenow={size}
      title="拖动调整，双击恢复默认尺寸"
      onDoubleClick={() => {
        setPreferred(initial);
        persist(initial);
      }}
      onKeyDown={(e) => {
        const decrease = horizontal ? "ArrowLeft" : "ArrowDown";
        const increase = horizontal ? "ArrowRight" : "ArrowUp";
        if (e.key !== decrease && e.key !== increase) return;
        e.preventDefault();
        resize(size + (e.key === increase ? 10 : -10));
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: horizontal ? e.clientX : -e.clientY, size };
      }}
      onPointerMove={(e) => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId))
          return;
        resize(
          drag.current.size +
            (horizontal ? e.clientX : -e.clientY) -
            drag.current.start,
          false,
        );
      }}
      onLostPointerCapture={() => {
        if (drag.current) persist(preferred);
        drag.current = null;
      }}
    />
  );
}
