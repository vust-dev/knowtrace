import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, notification } from "antd";
import { api, query, read } from "./api";
import type { components } from "./api.generated";

type Room = components["schemas"]["Room"];
// 使用稳定配置，避免渲染时重建通知实例并清空订阅游标。
const noticeConfig = { placement: "topRight", maxCount: 3 } as const;

/** 工作台与房间页共用列表快照，断线重连时以服务器的已读位置为准。 */
export function useRoomList(root: string) {
  const path = root + "rooms";
  return useQuery({
    queryKey: [path],
    queryFn: () => read<Room[]>(path),
    enabled: !!root,
    gcTime: 0,
  });
}

/** 只订阅当前项目，不加入房间，也不推进任一成员的已读位置。 */
export function useRoomNotifications(root: string, go: (path: string) => void) {
  const [notice, holder] = notification.useNotification(noticeConfig);
  const { data, isError } = useRoomList(root);
  const previous = useRef<Map<string, Room> | undefined>(undefined);
  const rooms = isError ? undefined : data;
  let unread = 0;
  let mentions = 0;
  for (const room of rooms ?? []) {
    if (!room.member_id || room.archived_at) continue;
    unread += room.unread;
    mentions += room.mentions;
  }

  useEffect(() => {
    if (!root) return;
    const stream = new EventSource(api + root + "room-events");
    const refresh = () => {
      void query.invalidateQueries({ queryKey: [root + "rooms"] });
    };
    stream.onmessage = refresh;
    stream.addEventListener("revoked", () => {
      stream.close();
      refresh();
    });
    const visible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      stream.close();
      document.removeEventListener("visibilitychange", visible);
      previous.current = undefined;
      notice.destroy();
    };
  }, [root, notice]);

  useEffect(() => {
    if (!rooms) {
      notice.destroy();
      return;
    }
    // 首次加载只恢复计数。用消息序号区分新提及和重连、重放的同一快照。
    const before = previous.current;
    if (
      before &&
      before.size === rooms.length &&
      rooms.every((room) => before.get(room.id) === room)
    )
      return;
    const next = new Map(rooms.map((room) => [room.id, room]));
    previous.current = next;
    const reading = document.hidden
      ? undefined
      : document.querySelector<HTMLElement>(
          '[data-ui="conversation"][data-reading="true"]',
        )?.dataset.room;
    if (!before) return;
    for (const [id, old] of before) {
      const room = next.get(id);
      if (
        !room?.mentions ||
        !room.member_id ||
        room.archived_at ||
        reading === id
      ) {
        if (old.mentions) notice.destroy(id);
        continue;
      }
      if (
        old.member_id !== room.member_id ||
        (room.latest_mention ?? 0) <= old.latest
      )
        continue;
      const open = () => {
        notice.destroy(id);
        go("rooms/" + id);
      };
      notice.info({
        key: id,
        title: "有人在协作室 @ 你",
        description: (
          <span data-ui="room-mention-notice">
            {room.name} · {room.mentions} 条未读提及
          </span>
        ),
        actions: (
          <Button
            type="link"
            onClick={(e) => {
              e.stopPropagation();
              open();
            }}
          >
            查看消息
          </Button>
        ),
        onClick: open,
        duration: document.hidden ? 0 : 8,
      });
    }
  }, [rooms, notice, go]);

  useEffect(() => {
    const title = document.title;
    const update = () => {
      document.title =
        document.hidden && unread ? `(${unread}) ${title}` : title;
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      document.title = title;
    };
  }, [unread]);

  const badge = unread > 0 && (
    <span className="room-counts" data-ui="room-counts">
      {mentions > 0 && (
        <span
          data-ui="room-mentions"
          aria-label={`${mentions} 条未读提及`}
          title={`${mentions} 条未读提及`}
        >
          @{mentions > 99 ? "99+" : mentions}
        </span>
      )}
      <span
        data-ui="room-unread"
        aria-label={`共 ${unread} 条未读消息`}
        title={`共 ${unread} 条未读消息（含提及）`}
      >
        {unread > 99 ? "99+" : unread}
      </span>
    </span>
  );
  return { holder, badge, unread, mentions };
}
