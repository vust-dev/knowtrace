export const linkTypes = [
  { value: "related", label: "相关知识" },
  { value: "references", label: "参考知识" },
  { value: "depends_on", label: "依赖知识" },
  { value: "supersedes", label: "替代知识" },
  ...["需求", "缺陷", "测试用例", "代码仓库"].map((value) => ({
    value,
    label: value,
  })),
];

export function linkLabel(type: string) {
  return linkTypes.find((option) => option.value === type)?.label ?? type;
}
