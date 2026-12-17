import { expect, it } from "vitest";
import { literalMatches } from "./SearchHighlight";
it("高亮按字面匹配，使用 DOM 的 UTF-16 偏移", () => {
  expect(literalMatches("🔍权限权限", "权限")).toEqual([2, 4]);
  expect(literalMatches("A.B a+b A+B", "a+b")).toEqual([4, 8]);
  expect(literalMatches("[.*] [.*]", "[.*]")).toEqual([0, 5]);
  expect(literalMatches("abc", "")).toEqual([]);
});
