import {
  DatePicker as AntDatePicker,
  Input as AntInput,
  InputNumber as AntInputNumber,
  Select as AntSelect,
} from "antd";
import type { BaseOptionType, DefaultOptionType } from "antd/es/select";
import {
  useImperativeHandle,
  useRef,
  type ComponentProps,
  type ComponentRef,
} from "react";
import type { Dayjs } from "dayjs";

/** 业务字段默认不接收浏览器历史和登录凭据。登录和初始化单独使用凭据输入框。 */
const noAutofill = { autoComplete: "off", "data-bwignore": "true" } as const;

/** 保留 Ant Design 的输入框引用和表单注入的事件。 */
export function Input(props: ComponentProps<typeof AntInput>) {
  return <AntInput {...props} {...noAutofill} />;
}

/** 搜索建议由应用提供。 */
Input.Search = function Search(props: ComponentProps<typeof AntInput.Search>) {
  // Search 会把 data 属性移到按钮组，借助公开的输入框引用标记真实节点。
  const search = useRef<ComponentRef<typeof AntInput.Search>>(null);
  useImperativeHandle(props.ref, () => search.current!);
  return (
    <AntInput.Search
      {...props}
      autoComplete="off"
      ref={(instance) => {
        search.current = instance;
        if (instance?.input) instance.input.dataset.bwignore = "true";
      }}
    />
  );
};

/** 业务密码不能套用本站登录密码。 */
Input.Password = function Password(
  props: ComponentProps<typeof AntInput.Password>,
) {
  return <AntInput.Password {...props} {...noAutofill} />;
};

/** 多行表单沿用相同的输入策略。 */
Input.TextArea = function TextArea(
  props: ComponentProps<typeof AntInput.TextArea>,
) {
  return <AntInput.TextArea {...props} {...noAutofill} />;
};

/** 数值配置中的密码长度等字段也可能触发密码管理器。 */
export function InputNumber<T extends number | string = number | string>(
  props: ComponentProps<typeof AntInputNumber<T>>,
) {
  return <AntInputNumber<T> {...props} {...noAutofill} />;
}

/** 原生搜索框和选择器内的真实输入节点共用此策略。 */
export function NativeInput(props: ComponentProps<"input">) {
  return <input {...props} {...noAutofill} />;
}

/** 编辑器和协作室依赖原生文本框的选区及滚动接口。 */
export function NativeTextArea(props: ComponentProps<"textarea">) {
  return <textarea {...props} {...noAutofill} />;
}

/** 分页大小选择器由表格内部生成，保持原来超过 50 条才显示的规则。 */
export function tablePagination(rows: readonly unknown[] = []) {
  return {
    hideOnSinglePage: true,
    showSizeChanger:
      rows.length > 50
        ? { autoComplete: "off", components: { input: NativeInput } }
        : false,
  };
}

/** Select 默认把 data 属性传给外层容器，需指定内部输入组件。 */
export function Select<
  V = string,
  O extends BaseOptionType = DefaultOptionType,
>(props: ComponentProps<typeof AntSelect<V, O>>) {
  return (
    <AntSelect<V, O>
      {...props}
      autoComplete="off"
      components={{ ...props.components, input: NativeInput }}
    />
  );
}

/** 日期控件将 data 属性传入实际的日期输入框。 */
export function DatePicker(props: ComponentProps<typeof AntDatePicker<Dayjs>>) {
  return <AntDatePicker {...props} {...noAutofill} />;
}

/** 日期区间的起止输入框使用相同策略。 */
DatePicker.RangePicker = function RangePicker(
  props: ComponentProps<typeof AntDatePicker.RangePicker>,
) {
  return <AntDatePicker.RangePicker {...props} {...noAutofill} />;
};
