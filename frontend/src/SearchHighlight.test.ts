import { expect, it } from "vitest";
import { literalMatches, searchPattern, searchTerms } from "./SearchHighlight";

/** 按实际阅读页的匹配流程校验范围。 */
const positions = (text: string, query: string) =>
  literalMatches(text, searchPattern(query));

it("高亮按字面匹配，使用 DOM 的 UTF-16 偏移", () => {
  expect(positions("🔍权限权限", "权限")).toEqual([
    { start: 2, end: 4 },
    { start: 4, end: 6 },
  ]);
  expect(positions("A.B a+b A+B", "a+b")).toEqual([
    { start: 4, end: 7 },
    { start: 8, end: 11 },
  ]);
  expect(positions("[.*] [.*]", "[.*]")).toEqual([
    { start: 0, end: 4 },
    { start: 5, end: 9 },
  ]);
  expect(positions("abc", "")).toEqual([]);
});

it("保留短语空格、技术标点和未闭合的引号", () => {
  expect(searchTerms('  附件  "a b" 附件 "" "版本')).toEqual([
    "a b",
    '"版本',
    "附件",
  ]);
  expect(positions("去重与附件回收 附件", "附件 去重 附件回收")).toEqual([
    { start: 0, end: 2 },
    { start: 3, end: 7 },
    { start: 8, end: 10 },
  ]);
});
