import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("数据管理默认展示全站统计，排行可排序且窄屏不撑开页面", async ({
  page,
}) => {
  await signIn(page);
  await page.route("**/api/v1/system/statistics", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    // 固定两个方向相反的排行，避免依赖其他用例遗留的项目。
    const base = {
      workspace: "统计空间",
      revisions: 8,
      attachments: 2,
      deleted_at: null,
    };
    data.projects = [
      {
        ...base,
        id: "a",
        project: "附件较多",
        articles: 1,
        original_bytes: 8192,
      },
      {
        ...base,
        id: "b",
        project: "文章较多",
        articles: 5,
        original_bytes: 128,
      },
    ];
    await route.fulfill({ response, json: data });
  });
  await page.goto("/#/settings/data");
  const panel = page.locator('[data-page="data-statistics"]');
  await expect(page.getByRole("tab", { name: "数据统计" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(panel.locator('[data-ui="statistics-summary"] dd')).toHaveCount(
    4,
  );
  await expect(panel.getByText("去重节省")).toBeVisible();
  const table = panel.locator('[data-ui="project-ranking"]');
  const first = table.locator("tbody tr[data-row-key]").first();
  await expect(first).toContainText("附件较多");
  const sort = table.getByRole("columnheader", { name: /文章数/ });
  await sort.click();
  await sort.click();
  await expect(first).toContainText("文章较多");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
      .toBe(true);
  }
});

test("统计刷新失败保留上次结果，拒绝访问后不再展示", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/data");
  const panel = page.locator('[data-page="data-statistics"]');
  const summary = panel.locator('[data-ui="statistics-summary"]');
  await expect(summary).toBeVisible();
  const before = await summary.locator("dd").allTextContents();
  let status = 500;
  await page.route("**/api/v1/system/statistics?refresh=true", (route) =>
    route.fulfill({ status, json: { message: "统计失败" } }),
  );
  await panel.getByRole("button", { name: /刷\s*新/ }).click();
  await expect(panel.getByText(/数据可能已过期/)).toBeVisible();
  await expect(summary.locator("dd")).toHaveText(before);
  status = 403;
  await panel.getByRole("button", { name: /重\s*试/ }).click();
  await expect(page.getByText("当前账号无法查看数据统计")).toBeVisible();
  await expect(summary).toHaveCount(0);
});
