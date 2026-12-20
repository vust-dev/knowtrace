import { expect, test } from "vitest";
import { fieldCount, fieldError, points } from "./fieldLimits";

test("名称按码点计数，普通空白可去除，换行和控制字符不能混入", () => {
  expect(points("🤖中e\u0301")).toBe(4);
  expect(fieldError("目录名称", "　" + "🤖".repeat(64) + " ")).toBeUndefined();
  expect(fieldError("项目名称", "🤖".repeat(65))).toContain("当前 65");
  expect(fieldError("用户名", "　 ")).toContain("不能为空");
  for (const ch of ["\n", "\t", "\u0000", "\u2028"])
    expect(fieldError("文章标题", "标题" + ch)).toContain("控制字符");
  expect(fieldError("产品版本号", "")).toBeUndefined();
});

test("标签上限为 32，标题接近上限时显示计数", () => {
  expect(fieldError("标签", "字".repeat(32))).toBeUndefined();
  expect(fieldError("标签", "字".repeat(33))).toContain("32");
  const count = fieldCount("文章标题");
  expect(count.show({ count: 143 })).toBeNull();
  expect(count.show({ count: 144 })).toBe("144/180");
});

test("描述允许留空和换行，500 个码点为上限", () => {
  expect(fieldError("描述", "")).toBeUndefined();
  expect(fieldError("描述", "a\n" + "🤖".repeat(498))).toBeUndefined();
  expect(fieldError("描述", "🤖".repeat(501))).toContain("当前 501");
});
