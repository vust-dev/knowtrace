import { expect, it } from "vitest";
import { annotationColor, locate } from "./annotationAnchor";

const anchor = {
  revision_id: "1",
  quote: "乙 丙",
  prefix: "甲😀",
  suffix: "丁",
  start_offset: 2,
};
it("按码点核对原修订选区，不用 UTF-16 长度", () => {
  expect(locate("甲😀乙丙丁", anchor, "1")).toBe(2);
  expect(locate("甲乙丙丁", anchor, "1")).toBeUndefined();
});
it("新修订只定位唯一摘录或上下文可消歧的摘录", () => {
  expect(locate("乙丙", anchor, "2")).toBe(0);
  expect(locate("乙丙甲😀乙丙丁", anchor, "2")).toBe(4);
  expect(locate("甲😀乙丙丁甲😀乙丙丁", anchor, "2")).toBeUndefined();
  expect(locate("乙丙乙丙", anchor, "2")).toBeUndefined();
  expect(locate("甲😀改写丁", anchor, "2")).toBeUndefined();
});

it.each([
  ["乙丙", 0],
  ["乙 \n\u3000丙", 0],
  ["知识", 1],
  ["手动备份永久保留", 2],
  ["方案", 3],
  ["😀", 4],
  ["甲😀乙", 5],
  ["e\u0301", 0],
] as const)("按跨端配色 v1 将摘录 %s 映射到色号 %i", (quote, expected) => {
  expect(annotationColor(quote)).toBe(expected);
});
