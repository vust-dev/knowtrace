/** 输入长度按 Unicode 码点计算。DOM 选区及文章引用仍按 UTF-16 偏移定位。 */
export function points(value: string) {
  return Array.from(value).length;
}

type Field =
  | "用户名"
  | "角色名称"
  | "工作空间名称"
  | "项目名称"
  | "描述"
  | "目录名称"
  | "访问令牌名称"
  | "文章标题"
  | "备忘标题"
  | "标签"
  | "产品版本号"
  | "变更摘要"
  | "资源名称"
  | "协作室名称"
  | "协作室消息"
  | "整理正文"
  | "记忆摘要"
  | "批注摘录"
  | "批注正文";
declare const __FIELD_LIMITS__: Record<Field, number>;
export const limits = __FIELD_LIMITS__;

/** 与 Rust trim 一致，首尾空白不占用名称配额。 */
export function fieldError(field: Field, value = "") {
  if (field !== "描述" && /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value))
    return field + "不能包含换行或控制字符";
  const clean = value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
  if (
    !clean &&
    field !== "描述" &&
    field !== "产品版本号" &&
    field !== "变更摘要"
  )
    return field + "不能为空";
  const size = points(field === "描述" ? value : clean);
  if (size > limits[field])
    return `${field}不能超过 ${limits[field]} 个字符，当前 ${size} 个字符`;
}

/** 表单校验保留超限输入，允许用户就地修改。 */
export function fieldRule(field: Field) {
  return {
    validator: async (_: unknown, value?: string) => {
      const error = fieldError(field, value);
      if (error) throw new Error(error);
    },
  };
}

/** 接近上限再出现计数，避免常规输入时挤占空间。 */
export function fieldCount(field: Field) {
  const max = limits[field];
  return {
    strategy: (value: string) =>
      points(field === "描述" ? value : value.trim()),
    show: ({ count }: { count: number }) =>
      count >= max * 0.8 ? `${count}/${max}` : null,
  };
}
