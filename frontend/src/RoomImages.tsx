import { useEffect, useRef, useState } from "react";
import { Button, Dropdown, Image, message } from "antd";
import { PictureOutlined, CloseOutlined } from "@ant-design/icons";
import { api, request, query, report } from "./api";

type Pending = { file: File; url: string; id?: string; error?: string };

/** 单个会话串行排队，失败时保留原文件、顺序和其他已上传图片。 */
export function useRoomImages(path: string) {
  const [items, set] = useState<Pending[]>([]);
  const urls = useRef(new Set<string>());
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    const active = urls.current;
    return () => {
      for (const url of active) URL.revokeObjectURL(url);
      active.clear();
    };
  }, []);
  /** 释放待发送预览，未绑定的临时文件由服务端定期清理。 */
  function remove(item?: Pending) {
    for (const url of urls.current)
      if (!item || item.url === url) {
        URL.revokeObjectURL(url);
        urls.current.delete(url);
      }
    set((old) => old.filter((x) => item && x.url !== item.url));
  }
  /** 同一队列最多一个上传请求，避免一次粘贴多张截图占满带宽。 */
  function upload(item: Pending) {
    const update = (change: Partial<Pending>) =>
      set((old) =>
        old.map((x) => (x.url === item.url ? { ...x, ...change } : x)),
      );
    update({ error: undefined });
    queue.current = queue.current.then(async () => {
      if (!urls.current.has(item.url)) return;
      const body = new FormData();
      body.append("file", item.file);
      try {
        const result = await request<{ id: string }>(
          path + "images",
          "POST",
          body,
        );
        update({ id: result.id });
      } catch (e) {
        update({ error: e instanceof Error ? e.message : "上传失败" });
      }
    });
  }
  /** 只处理本地文件，不从剪贴板 HTML 抓取外部地址。 */
  function add(files: FileList) {
    for (const file of files) {
      if (
        !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
        file.size > 20 * 1024 * 1024
      ) {
        message.error(file.name + " 仅支持 20 MiB 以内的 PNG、JPEG 或 WebP");
        continue;
      }
      const item = { file, url: URL.createObjectURL(file) };
      urls.current.add(item.url);
      set((old) => [...old, item]);
      upload(item);
    }
  }
  return { items, add, remove, upload, ready: items.every((x) => x.id) };
}

/** 发送前可预览原图和移除误选文件。 */
export function PendingImages({
  images,
  disabled,
}: {
  images: ReturnType<typeof useRoomImages>;
  disabled: boolean;
}) {
  if (!images.items.length) return null;
  return (
    <div data-ui="room-pending-images" className="room-pictures">
      {images.items.map((x) => (
        <div key={x.url} title={x.file.name}>
          <Image width={68} height={56} src={x.url} alt={x.file.name} />
          <Button
            type="text"
            size="small"
            aria-label="移除图片"
            disabled={disabled}
            onClick={() => images.remove(x)}
            icon={<CloseOutlined />}
          />
          {x.error ? (
            <Button
              size="small"
              danger
              title={x.error}
              onClick={() => images.upload(x)}
            >
              重试
            </Button>
          ) : (
            !x.id && <small>上传中</small>
          )}
        </div>
      ))}
      <small>原图发送，发送后不可撤回</small>
    </div>
  );
}

/** 文件选择器与粘贴、拖放共用同一上传队列。 */
export function ImagePicker({
  add,
  disabled,
}: {
  add: (files: FileList) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        data-ui="room-image-input"
        ref={input}
        type="file"
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          if (e.target.files) add(e.target.files);
          e.target.value = "";
        }}
      />
      <Button
        type="text"
        title="添加图片"
        aria-label="添加图片"
        disabled={disabled}
        onClick={() => input.current?.click()}
        icon={<PictureOutlined />}
      />
    </>
  );
}

/** 列表只加载缩略图，打开预览或下载时才获取需授权的原图。 */
export function RoomImages({
  path,
  ids,
  canSave,
}: {
  path: string;
  ids?: string[];
  canSave: boolean;
}) {
  if (!ids?.length) return null;
  return (
    <div className="room-pictures" data-ui="room-images">
      <Image.PreviewGroup>
        {ids.map((id, index) => {
          const route = path + "images/" + id;
          const url = api + route;
          async function save() {
            try {
              await request(route + "/attachment", "POST");
              message.success("已保存到项目附件");
              void query.invalidateQueries({
                queryKey: [path.split("rooms/")[0] + "attachments"],
              });
            } catch (e) {
              report(e);
            }
          }
          return (
            <Dropdown
              key={id}
              trigger={["contextMenu"]}
              menu={{
                items: [
                  {
                    key: "download",
                    label: (
                      <a href={url} download>
                        下载原图
                      </a>
                    ),
                  },
                  ...(canSave
                    ? [{ key: "save", label: "保存到项目附件", onClick: save }]
                    : []),
                ],
              }}
            >
              <span>
                <Image
                  width={144}
                  height={104}
                  loading="lazy"
                  src={url + "?preview=true"}
                  alt={"图片 " + (index + 1)}
                  preview={{ src: url }}
                />
              </span>
            </Dropdown>
          );
        })}
      </Image.PreviewGroup>
    </div>
  );
}
