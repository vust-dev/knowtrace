import { useState } from "react";
import { Checkbox, Modal, Spin, Alert, message } from "antd";
import { useQuery } from "@tanstack/react-query";
import { query, useData, read, request, report, type Doc } from "./api";
import { localDrafts } from "./localDrafts";

export function PurgeDocument({
  doc,
  root,
  userId,
  close,
}: {
  doc: Doc;
  root: string;
  userId: string;
  close: () => void;
}) {
  const [cleanup, setCleanup] = useState(false);
  const [busy, setBusy] = useState(false);
  const incoming = useData<Doc["backlinks"]>(
    "documents/" + doc.id + "/backlinks",
  );
  const path = "documents/" + doc.id + "/purge";
  const { data, isError, isFetching } = useQuery({
    queryKey: [path, doc.deleted_at],
    queryFn: () => read<{ id: string; name: string }[]>(path),
    gcTime: 0,
  });
  const drafts = localDrafts(userId, root);
  const files =
    data?.filter(
      (a) => !drafts.some(({ draft }) => JSON.stringify(draft).includes(a.id)),
    ) || [];
  async function purge() {
    setBusy(true);
    try {
      const result = await request<{ deleted_attachments: string[] }>(
        path,
        "POST",
        {
          deleted_at: doc.deleted_at,
          attachment_ids: cleanup ? files.map((a) => a.id) : [],
        },
      );
      for (const { key, draft } of drafts) {
        if (draft.links?.some((link) => link.document_id === doc.id)) {
          sessionStorage.setItem(
            key,
            JSON.stringify({
              ...draft,
              links: draft.links.filter((link) => link.document_id !== doc.id),
            }),
          );
        }
      }
      close();
      query.removeQueries({
        predicate: (q) =>
          String(q.queryKey[0]).startsWith("documents/" + doc.id),
      });
      void query.invalidateQueries();
      message.success(
        cleanup
          ? "文章已彻底删除，已清理 " +
              result.deleted_attachments.length +
              " 个附件"
          : "文章已彻底删除，附件已保留",
      );
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title="彻底删除文章？"
      onCancel={close}
      onOk={purge}
      okText="彻底删除"
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{ danger: true, disabled: !data || isFetching || isError }}
      cancelButtonProps={{ disabled: busy }}
      closable={!busy}
      mask={{ closable: false }}
      keyboard={!busy}
    >
      <p>
        《{doc.title}
        》的正文、全部历史版本和个人草稿将永久删除，无法恢复。关联的备忘将回到待整理列表。
      </p>
      {incoming?.length ? (
        <Alert
          type="warning"
          title="删除后以下文章的引用将失效"
          description={incoming.map((d) => d.title).join("、")}
        />
      ) : null}
      {isError ? (
        <Alert type="error" title="无法检查附件，请刷新回收站后重试" />
      ) : isFetching ? (
        <Spin size="small" />
      ) : files.length ? (
        <>
          <Checkbox
            checked={cleanup}
            onChange={(e) => setCleanup(e.target.checked)}
          >
            同时删除仅由该文章及历史版本引用的附件（{files.length}）
          </Checkbox>
          <ul className="purge-files">
            {files.map((a) => (
              <li key={a.id}>{a.name}</li>
            ))}
          </ul>
          <small>
            仅列出你有权删除的附件。其他文章、备忘和服务器草稿仍在使用的附件会保留。
          </small>
        </>
      ) : (
        <p>没有可一并清理的附件。</p>
      )}
    </Modal>
  );
}
