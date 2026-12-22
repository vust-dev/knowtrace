import { Input, InputNumber } from "../Fields";
import { beijingTime } from "../datetime";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Form, Modal, Spin, Switch, message } from "antd";
import { query, read, report, request } from "../api";
import type { components } from "../api.generated";
import { UnsavedSettings } from "./UnsavedSettings";

type Policy = components["schemas"]["CleanupPolicy"];
type Counts = { tokens: number; shares: number };
type Result = {
  at: string;
  automatic: boolean;
  elapsed_ms: number;
} & ({ success: true; deleted: Counts } | { success: false });
type Status = {
  policy: Policy;
  next_run_at: string | null;
  pending: Counts;
  confirmation: string;
  last: Result | null;
};

const path = "system/cleanup";
const summary = ({ tokens, shares }: Counts) =>
  `访问令牌 ${tokens} 条，分享链接 ${shares} 条`;

export function Cleanup({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const { data, isError, refetch } = useQuery({
    queryKey: [path],
    queryFn: () => read<Status>(path),
    refetchInterval: 60000,
  });
  return (
    <>
      <h3>数据保留与清理</h3>
      {isError && !data ? (
        <Button onClick={() => void refetch()}>重新加载清理状态</Button>
      ) : !data ? (
        <Spin />
      ) : (
        <CleanupForm onDirty={onDirty} status={data} />
      )}
    </>
  );
}

function CleanupForm({
  status,
  onDirty,
}: {
  status: Status;
  onDirty: (dirty: boolean) => void;
}) {
  const [form] = Form.useForm<Policy>();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Status>();
  const values = Form.useWatch((fields) => fields, form);
  const dirty =
    !!values &&
    Object.entries(values).some(
      ([key, value]) => value !== status.policy[key as keyof Policy],
    );
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const { last, next_run_at } = status;
  async function save(policy: Policy) {
    setBusy(true);
    try {
      const saved = await request<Status>(path, "PUT", policy);
      query.setQueryData([path], saved);
      form.setFieldsValue(saved.policy);
      await query.invalidateQueries();
      message.success("清理策略已保存");
    } catch (err) {
      report(err);
    } finally {
      setBusy(false);
    }
  }
  async function run() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const result = await request<Result>(path + "/run", "POST", {
        confirmation: preview.confirmation,
      });
      if (result.success) message.success("已清理" + summary(result.deleted));
    } catch (err) {
      report(err);
    } finally {
      setPreview(undefined);
      await query.invalidateQueries();
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        按撤销和到期中较早的时间计算保留天数。清理范围覆盖全站，审计日志会保留。以下时间均为北京时间。
      </p>
      <Form
        form={form}
        layout="vertical"
        initialValues={status.policy}
        disabled={busy}
        onFinish={save}
      >
        <div className="cleanup-fields">
          <Form.Item label="自动清理" name="enabled" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            label="每天执行时间（北京时间）"
            name="run_time"
            rules={[{ required: true, message: "请选择时间" }]}
          >
            <Input type="time" disabled={!values?.enabled || busy} />
          </Form.Item>
        </div>
        <div className="cleanup-fields">
          {(
            [
              ["token_days", "失效令牌保留天数"],
              ["share_days", "失效分享保留天数"],
            ] as const
          ).map(([key, label]) => (
            <Form.Item
              key={key}
              name={key}
              label={label}
              rules={[
                {
                  required: true,
                  type: "integer",
                  min: 1,
                  max: 3650,
                  message: "请输入 1 至 3650 天",
                },
              ]}
            >
              <InputNumber min={1} max={3650} precision={0} />
            </Form.Item>
          ))}
        </div>
        <Button htmlType="submit" type="primary" disabled={!dirty}>
          保存清理策略
        </Button>
      </Form>
      <div className="center-line">
        待清理<span>{summary(status.pending)}</span>
      </div>
      <div className="center-line">
        上次执行
        <span>
          {last
            ? `${beijingTime(last.at)} · ${last.automatic ? "自动" : "手动"}`
            : "尚未执行"}
        </span>
      </div>
      {last && (
        <div className="center-line">
          执行结果
          <span>
            {last.success
              ? `已清理${summary(last.deleted)}，耗时 ${last.elapsed_ms} ms`
              : "清理失败，未删除记录，请检查运行日志"}
          </span>
        </div>
      )}
      <div className="center-line">
        下次自动清理
        <span>{next_run_at ? beijingTime(next_run_at) : "已关闭"}</span>
      </div>
      <div className="center-tools">
        <Button
          danger
          disabled={busy || dirty}
          onClick={() => setPreview(status)}
        >
          立即清理
        </Button>
        {dirty && <small>请先保存清理策略。</small>}
      </div>
      <Modal
        title="确认立即清理？"
        open={!!preview}
        okText="确认清理"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        onOk={run}
        onCancel={() => {
          if (!busy) setPreview(undefined);
        }}
      >
        {preview && (
          <p>
            将从全站永久删除{summary(preview.pending)}
            。此操作无法撤销，审计日志会保留。
          </p>
        )}
      </Modal>
      <UnsavedSettings dirty={dirty} />
    </>
  );
}
