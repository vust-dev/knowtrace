/** 在原表单中展示服务端判重结果，不依赖客户端当前可见的资源列表。 */
import { Form } from "antd";
import { isNameConflict, report } from "./api";

/** 表单销毁后清空状态，避免把重名提示带到下一次新建或编辑。 */
export function useNameForm() {
  const [form] = Form.useForm();
  /** 只将名称冲突定位到输入框，其他错误沿用统一提示。 */
  function onError(error: unknown) {
    if (!isNameConflict(error)) return report(error);
    form.setFields([{ name: "name", errors: [error.message] }]);
    form.focusField("name");
  }
  return { form, onError };
}
