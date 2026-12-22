import { Button, message } from "antd";
import { useRef, useState } from "react";
import { query, request, type FileInfo } from "./api";

/** 保留选择时的序号，重名文件也能分别重试。 */
type Pending = { file: File; index: number };
type Failed = Pending & { reason: string };
type Results = (FileInfo | undefined)[];

/** 复制和批量插入使用相同的原件地址，图片自动使用内嵌语法。 */
export function attachmentLink(file: FileInfo, url = file.url) {
  const prefix = file.content_type.startsWith("image/") ? "!" : "";
  return prefix + "[" + file.original_filename + "](" + url + ")";
}

/** 一批只分配一个草稿 ID，最多三个工作任务并发消费同一队列。 */
export function useAttachmentUpload(root: string, draft?: () => string | null) {
  const running = useRef(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [succeeded, setSucceeded] = useState(0);
  const [failed, setFailed] = useState<Failed[]>([]);
  const previous = useRef<Results>([]);

  /** 省略文件列表时只重试上批失败项。成功结果按原序返回，供编辑器补回引用。 */
  async function start(files?: File[]) {
    const jobs: Pending[] =
      files?.map((file, index) => ({ file, index })) ?? failed;
    if (!jobs.length || running.current) return;
    const before = files ? [] : previous.current;
    const results = before.slice();
    const errors: Failed[] = [];
    const added: FileInfo[] = [];
    let next = 0,
      done = 0;
    running.current = true;
    setProgress({ done, total: jobs.length });
    setFailed([]);
    try {
      const batch = draft?.();
      const path = root + "attachments" + (batch ? "?draft_id=" + batch : "");
      /** 每次只构造一个请求体，失败不打断其他文件。 */
      async function worker() {
        while (next < jobs.length) {
          const { file, index } = jobs[next++];
          const body = new FormData();
          body.append("file", file);
          try {
            results[index] = await request<FileInfo>(path, "POST", body);
          } catch (error) {
            errors.push({
              file,
              index,
              reason: error instanceof Error ? error.message : "上传失败",
            });
          }
          setProgress({ done: ++done, total: jobs.length });
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(3, jobs.length) }, worker),
      );
      for (const { index } of jobs) {
        const result = results[index];
        if (result) added.push(result);
      }
      previous.current = errors.length ? results : [];
      setSucceeded(added.length);
      setFailed(errors.sort((a, b) => a.index - b.index));
      if (added.length) {
        void query.invalidateQueries({
          queryKey: [root + "attachments" + (batch ? "?draft=true" : "")],
        });
        if (!errors.length)
          message.success(
            draft
              ? "已插入 " + added.length + " 个附件"
              : "已上传 " + added.length + " 个附件",
          );
        return { before, results, added };
      }
    } finally {
      running.current = false;
      setProgress({ done: 0, total: 0 });
    }
  }

  return {
    start,
    progress,
    uploading: progress.total > 0,
    failed,
    succeeded,
    dismiss() {
      previous.current = [];
      setFailed([]);
    },
  };
}

export type AttachmentUpload = ReturnType<typeof useAttachmentUpload>;

/** 逐项展示失败原因，重试前可核对文件名和已成功的数量。 */
export function UploadStatus({
  batch,
  retry,
  disabled,
}: {
  batch: AttachmentUpload;
  retry: () => void;
  disabled?: boolean;
}) {
  const { progress, failed } = batch;
  if (batch.uploading)
    return (
      <div data-ui="upload-progress" role="status">
        正在上传 {progress.done}/{progress.total}
      </div>
    );
  if (!failed.length) return null;
  return (
    <div data-ui="upload-failures" role="alert">
      <div className="row wrap">
        <strong>
          上传成功 {batch.succeeded} 个，失败 {failed.length} 个
        </strong>
        <div className="actions">
          <Button size="small" onClick={retry} disabled={disabled}>
            重试失败项
          </Button>
          <Button type="text" size="small" onClick={batch.dismiss}>
            关闭
          </Button>
        </div>
      </div>
      <ul>
        {failed.map(({ file, index, reason }) => (
          <li key={index}>
            {file.name} · {reason}
          </li>
        ))}
      </ul>
    </div>
  );
}
