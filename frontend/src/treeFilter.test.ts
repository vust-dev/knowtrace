import { expect, test } from "vitest";
import { matchingFolderIds, parseStatuses } from "./treeFilter";

test("目录筛选损坏、为空或没有可用状态时显示有效和草稿", () => {
  for (const raw of [null, "{", "null", "[]", '"active"', '[false,"unknown"]'])
    expect(parseStatuses(raw)).toEqual(["active", "draft"]);
});

test("保留合法的单项选择，多项选择去重并忽略未知值", () => {
  expect(parseStatuses('["archived"]')).toEqual(["archived"]);
  expect(parseStatuses('["archived","deprecated","archived","other"]')).toEqual(
    ["deprecated", "archived"],
  );
});

test("仅保留匹配文章与新建目录的祖先，不显示同级空分支或已删除路径", () => {
  const parents = new Map([
    ["parent", null],
    ["child", "parent"],
    ["empty", "parent"],
    ["new", "child"],
  ]);
  expect([
    ...matchingFolderIds(
      parents,
      [{ folder_id: "child" }, { folder_id: null }],
      ["new", "removed"],
    ),
  ]).toEqual(["child", "parent", "new"]);
  expect(matchingFolderIds(parents, [], []).size).toBe(0);
});
