import { expect, it } from "vitest";
import { editorKey } from "./editorKeys";

function edit(
  value: string,
  start = value.length,
  end = start,
  key = "Enter",
  shift = false,
) {
  const op = editorKey(value, start, end, key, shift);
  if (!op) return;
  return [
    value.slice(0, op.from) + op.text + value.slice(op.to),
    op.start,
    op.end,
  ];
}
it("光标处插入空格，反缩进只移除行首空白", () => {
  expect(edit("甲乙", 1, 1, "Tab")).toEqual(["甲  乙", 3, 3]);
  expect(edit("  甲乙", 1, 1, "Tab", true)).toEqual(["甲乙", 0, 0]);
  expect(edit("甲乙", 2, 2, "Tab", true)).toBeUndefined();
});
it("选区不包含终点所在的下一行，混合缩进按行处理", () => {
  expect(edit("a\nb\nc", 0, 4, "Tab")).toEqual(["  a\n  b\nc", 2, 8]);
  const text = " a\n\tb\n   c\nd";
  expect(edit(text, 1, text.length, "Tab", true)).toEqual([
    "a\nb\n c\nd",
    0,
    8,
  ]);
});
it.each([
  ["- 一", "- "],
  ["* 一", "* "],
  ["+ 一", "+ "],
  ["9. 九", "10. "],
  ["  02) 二", "  03) "],
  ["- [ ] [x]", "- [ ] "],
  ["- [ ] 一", "- [ ] "],
  ["- [X] 一", "- [ ] "],
  ["> 2. [x] 已验证", "> 3. [ ] "],
  ["> > 引用", "> > "],
  ["  - 子项", "  - "],
  ["  代码", "  "],
  ["~~~js\n  - a", "  "],
  ["````md\n```\n  > 引用", "  "],
  ["```\n```\n- 一", "- "],
])("延续 %s", (line, prefix) => {
  expect(edit(line)?.[0]).toBe(line + "\n" + prefix);
});
it.each([
  ["  ", ""],
  ["- ", ""],
  ["- [ ] ", ""],
  ["- [x]", ""],
  ["> 1. ", "> "],
  ["> > ", "> "],
  ["  * ", "  "],
])("退出空项 %s", (line, expected) => {
  expect(edit(line)?.[0]).toBe(expected);
});
it("保留普通换行、选区替换和围栏内的原生输入", () => {
  for (const text of ["正文", "~~~\n- 内容", "```md\n> 内容"])
    expect(edit(text)).toBeUndefined();
  expect(edit("- 一", 1, 2)).toBeUndefined();
  expect(edit("- 一", 3, 3, "Enter", true)).toBeUndefined();
  expect(edit("- 甲乙", 3)?.[0]).toBe("- 甲\n- 乙");
});
