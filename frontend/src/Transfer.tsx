import { dateOnly } from "./datetime";
import { useState } from "react";
import { Button, Modal, Upload } from "antd";
import { DownloadOutlined, UploadOutlined } from "@ant-design/icons";
import { api, request, report } from "./api";

export function ExportInstance() {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      const response = await fetch(api + "system/export", {
        method: "POST",
        headers: { "X-KnowTrace": "1" },
      });
      if (!response.ok)
        throw new Error((await response.json()).message || "导出失败");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "KnowTrace-" + dateOnly(new Date()) + ".zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h3>全站迁移</h3>
      <p>
        导出全部空间、项目、文章及历史版本、附件、备忘、个人批注、账号权限、系统设置和审计日志。在新实例的初始化页上传还原。
      </p>
      <p className="muted">
        迁移包包含密码哈希和私有内容，未加密，请妥善保管。导出期间会短暂阻塞写入，建议在低峰期操作。
      </p>
      <Button icon={<DownloadOutlined />} loading={busy} onClick={download}>
        {busy ? "正在生成迁移包…" : "导出全站数据"}
      </Button>
    </>
  );
}

export function RestoreInstance({ disabled }: { disabled: boolean }) {
  const [file, select] = useState<File>();
  const [busy, setBusy] = useState(false);
  async function restore() {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const result = await request<Record<string, number>>(
        "system/restore",
        "POST",
        body,
      );
      select(undefined);
      Modal.success({
        title: "全站数据已还原",
        content: `已还原 ${result.users} 个用户、${result.projects} 个项目、${result.documents} 篇文章和 ${result.attachments} 个附件。请使用原账号和密码登录。`,
        okText: "前往登录",
        onOk: () => {
          window.history.replaceState(null, "", "#/");
          location.reload();
        },
      });
    } catch (error) {
      report(error);
      select(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Upload
        accept=".zip"
        showUploadList={false}
        disabled={disabled || busy}
        beforeUpload={(f) => {
          select(f);
          return false;
        }}
      >
        <Button
          type="link"
          disabled={disabled || busy}
          icon={<UploadOutlined />}
        >
          从全站迁移包还原
        </Button>
      </Upload>
      <Modal
        open={!!file}
        title="还原全站数据"
        okText={busy ? "正在上传并还原…" : "确认还原"}
        cancelText="取消"
        confirmLoading={busy}
        closable={!busy}
        keyboard={!busy}
        mask={{ closable: false }}
        cancelButtonProps={{ disabled: busy }}
        onCancel={() => select(undefined)}
        onOk={restore}
      >
        <p style={{ overflowWrap: "anywhere" }}>{file?.name}</p>
        <p>
          仅使用来自可信实例的全站迁移包。还原后将沿用原有账号、密码和权限，无需创建新管理员。
        </p>
        {busy && <p>正在校验数据并重建搜索索引，请勿关闭页面。</p>}
      </Modal>
    </>
  );
}
