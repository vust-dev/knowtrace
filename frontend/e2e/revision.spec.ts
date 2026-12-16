import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("只补充产品版本也生成可对比的修订，刷新后保留", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("产品版本验证");
  await page.locator("textarea").fill("正文未变");
  const save = page.getByText("保存版本", { exact: true });
  const edit = page.locator("main button").filter({ hasText: "编辑" });
  await save.click();
  await edit.click();
  const version = page.getByPlaceholder("产品版本");
  await version.fill("v3.2.1");
  await save.click();
  await expect(
    page.locator("main small").filter({ hasText: "R2" }),
  ).toContainText("v3.2.1");
  await page.reload();
  await edit.click();
  await expect(version).toHaveValue("v3.2.1");
  await save.click();
  await page.getByText("历史版本", { exact: true }).click();
  await expect(page.locator(".diff .added")).toContainText("产品版本：v3.2.1");
  await expect(page.locator(".diff .removed")).toContainText(
    "产品版本：未填写",
  );
  await expect(page.locator(".entryRow")).toHaveCount(2);
});

test("对比多行内容与版本列对齐，窄屏可查看完整信息", async ({ page }) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const headers = { "X-KnowTrace": "1" };
  const title = "测试标题".repeat(10);
  const original = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers,
      data: { title, content: "测试内容", change_summary: "测试变更摘要" },
    })
  ).json();
  await page.request.patch("/api/v1/documents/" + original.id, {
    headers,
    data: {
      title,
      content: "测试修改内容",
      change_summary: "摘要：测试修改",
      base_revision_id: original.current_revision_id,
    },
  });
  await page.goto("/#/history/" + original.id);
  const blocks = page.locator(".diff > span > span:last-child");
  await expect(blocks).toHaveCount(3);
  const starts = await blocks.evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects())
        .filter((rect) => rect.width > 0)
        .map((rect) => rect.x);
    }),
  );
  expect(starts.length).toBeGreaterThanOrEqual(5);
  expect(new Set(starts).size).toBe(1);
  const rows = page.locator(".revision-list tbody tr");
  await expect(rows).toHaveCount(2);
  const columns = await rows.evaluateAll((rows) =>
    rows.map((row) =>
      Array.from(row.children, (cell) => cell.getBoundingClientRect().x),
    ),
  );
  expect(columns[0]).toEqual(columns[1]);
  await page.setViewportSize({ width: 390, height: 840 });
  await expect(rows.last().getByText("恢复版本")).toBeVisible();
  await expect(rows.first().getByText("当前版本")).toBeVisible();
  expect(
    await page
      .locator("main")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
});
