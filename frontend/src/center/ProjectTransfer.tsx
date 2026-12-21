import { Alert, Input, Modal, Select, message } from "antd";
import { useState } from "react";
import type { components } from "../api.generated";
import { act, isNameConflict, report, resourceLabels, type Item } from "../api";

export type TransferSelection = { source: Item; project: Item };

/** 固定打开弹窗时的来源，避免切换空间后误操作其他项目。 */
export function ProjectTransfer({
  selection,
  spaces,
  close,
}: {
  selection: TransferSelection;
  spaces: Item[];
  close: () => void;
}) {
  const { source, project } = selection;
  const display = resourceLabels(spaces);
  const [target, setTarget] = useState<string>();
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState("");
  const expected = source.name + "/" + project.name;
  const targets = spaces.filter(
    (w) => w.id !== source.id && w.role === "owner",
  );
  const destination = targets.find((w) => w.id === target);
  /** 确认内容必须与来源完全一致，提交时同时携带来源 ID 供服务端复核。 */
  async function transfer() {
    if (!destination || confirmation !== expected || pending) return;
    setPending(true);
    await act<components["schemas"]["ProjectTransferDetails"]>(
      "projects/" + project.id + "/transfer",
      "POST",
      {
        source_workspace_id: source.id,
        target_workspace_id: destination.id,
        confirm_name: confirmation,
      } satisfies components["schemas"]["TransferProject"],
      (result) => {
        message.success(
          "项目已转移至「" +
            result.target_name +
            "」，请重新确认关联仓库的绑定。",
        );
        close();
      },
      (error) => {
        if (isNameConflict(error)) setConflict(error.message);
        else report(error);
      },
    );
    setPending(false);
  }
  return (
    <Modal
      open
      title="转移项目"
      okText="确认转移"
      cancelText="取消"
      confirmLoading={pending}
      okButtonProps={{ disabled: !destination || confirmation !== expected }}
      onCancel={() => !pending && close()}
      onOk={transfer}
    >
      <div
        data-ui="project-transfer"
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          overflowWrap: "anywhere",
          gap: 12,
        }}
      >
        <div>
          当前项目　
          <strong>
            {display(source)} / {project.name}
          </strong>
          <br />
          <small>项目 ID　{project.id}</small>
        </div>
        <label htmlFor="transfer-space">目标工作空间</label>
        <Select
          id="transfer-space"
          disabled={pending}
          value={target}
          placeholder="选择你拥有的其他空间"
          options={targets.map((w) => ({
            value: w.id,
            label: display(w),
          }))}
          status={conflict ? "error" : undefined}
          onChange={(id) => {
            setTarget(id);
            setConflict("");
          }}
        />
        {conflict && <Alert type="error" showIcon title={conflict} />}
        <Alert
          type="warning"
          showIcon
          title="项目内容和历史版本将一并转移"
          description={
            <>
              <p>
                成员权限按目标空间重新计算。动态授权目标空间的令牌将可访问此项目。
              </p>
              <p>
                原公开分享链接将失效，所有令牌对该项目的指定授权将移除。转回原空间也不会恢复这些授权和链接。
              </p>
              已关联的开发仓库需要重新绑定。
            </>
          }
        />
        <label htmlFor="transfer-confirm">
          请输入「<strong>{expected}</strong>」确认转移
        </label>
        <Input
          id="transfer-confirm"
          autoComplete="off"
          disabled={pending}
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
        />
      </div>
    </Modal>
  );
}
