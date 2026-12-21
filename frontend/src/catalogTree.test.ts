import { expect, test } from "vitest";
import { catalogIndex, catalogResult, catalogRows } from "./catalogTree";

const folders = [
  { id: "base", name: "技术规范", parent_id: null },
  { id: "server", name: "服务端", parent_id: "base" },
  { id: "client", name: "客户端", parent_id: "base" },
  { id: "empty", name: "空目录", parent_id: "base" },
  { id: "loop", name: "循环", parent_id: "loop" },
];
/** 构造列表摘要，验证查找无需正文。 */
function article(
  id: string,
  title: string,
  folder_id: string | null,
  sort_order = 0,
) {
  return {
    id,
    title,
    folder_id,
    sort_order,
    revision_number: 1,
    updated_at: "",
    status: "active" as const,
  };
}
const docs = [
  article("root", "项目导航", null),
  {
    ...article("m", "接口契约迁移说明", "server", 2),
    status: "draft" as const,
  },
  article("s", "接口契约", "server", 1),
  article("c", "接口契约", "client"),
  { ...article("old", "旧规范", "empty"), status: "archived" as const },
  article("lost", "断链", "missing"),
  article("loop", "循环", "loop"),
];
const index = catalogIndex(folders, docs, ["active", "draft"]);

test("按目录顺序和文章手动排序展示，折叠保留后代计数与根文章", () => {
  const result = catalogResult(index, "", true);
  expect(result.count).toBe(4);
  expect(result.children[0]).toMatchObject({ count: 3 });
  expect(
    catalogRows(result.children, result.automatic).map((r) => r.name),
  ).toEqual(["技术规范", "项目导航"]);
  expect(
    catalogRows(result.children, result.branches).map((r) => r.name),
  ).toEqual([
    "技术规范",
    "服务端",
    "接口契约",
    "接口契约迁移说明",
    "客户端",
    "接口契约",
    "项目导航",
  ]);
});
test.each([
  ["服务端", 2, ["技术规范", "服务端", "接口契约", "接口契约迁移说明"]],
  ["迁移", 1, ["技术规范", "服务端", "接口契约迁移说明"]],
  [
    "接口契约",
    3,
    [
      "技术规范",
      "服务端",
      "接口契约",
      "接口契约迁移说明",
      "客户端",
      "接口契约",
    ],
  ],
  ["技术", 3, ["技术规范", "服务端", "客户端"]],
  ["断链", 0, []],
  ["空目录", 0, []],
] as const)("按 %s 查找时仅自动展开匹配路径", (term, count, names) => {
  const result = catalogResult(index, term, true);
  expect(result.count).toBe(count);
  expect(
    catalogRows(result.children, result.automatic).map((r) => r.name),
  ).toEqual(names);
});
test("目录和标题同时命中时按编号去重，不带出隐藏状态", () => {
  const hit = article("x", "服务端配置", "server");
  const result = catalogResult(
    catalogIndex(folders, [...docs, hit, hit], ["active"]),
    "服务端",
    true,
  );
  expect(result.count).toBe(2);
  expect(
    catalogRows(result.children, result.automatic).filter(
      (r) => r.key === "doc/x",
    ),
  ).toHaveLength(1);
  const empty = catalogResult(index, "空目录", false);
  expect(
    catalogRows(empty.children, empty.automatic).map((r) => r.name),
  ).toEqual(["技术规范", "空目录"]);
  expect(empty.count).toBe(0);
});
