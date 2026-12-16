import { useBeforeUnload, useBlocker } from "react-router";
import { Modal } from "antd";

export function UnsavedSettings({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useBeforeUnload((event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  return (
    <Modal
      open={blocker.state === "blocked"}
      title="有未保存的设置"
      okText="放弃修改"
      cancelText="继续编辑"
      onOk={blocker.proceed}
      onCancel={blocker.reset}
    >
      离开此页会丢失本次修改，确定离开吗？
    </Modal>
  );
}
