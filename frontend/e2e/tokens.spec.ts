import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("个人令牌只显示一次，可撤销", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  await page.getByLabel("令牌名称").fill("开发机");
  await page
    .getByRole("checkbox", { name: /测试项目/ })
    .first()
    .check();
  await page.getByText("90 天", { exact: true }).click();
  await page.getByText("永不过期", { exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /创\s*建/ })
    .click();
  const token = await page.getByLabel("新令牌").inputValue();
  expect(token).toMatch(/^kt_/);
  await page.getByText("已保存").click();
  await page.reload();
  await expect(page.getByText("开发机")).toBeVisible();
  await expect(page.getByLabel("新令牌")).toHaveCount(0);
  await page.getByRole("button", { name: /^撤\s*销$/ }).click();
  await page.getByText("确认撤销").click();
  await expect(page.getByText("开发机")).toHaveCount(0);
  await expect(page.getByText("失效记录")).toHaveCount(0);
  await expect(page.getByText("已撤销")).toHaveCount(0);
});

test("仅显示有效令牌，宽屏和窄屏下每个时间各占一行", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/v1/tokens", async (route) => {
    const token = {
      created_at: "2025-12-16T09:05:00Z",
      last_used_at: "2026-12-18T09:05:00Z",
      workspace_ids: [],
      project_ids: [],
      scopes: ["read"],
    };
    await route.fulfill({
      json: {
        workspaces: [],
        projects: [],
        tokens: [
          {
            ...token,
            id: "1",
            name: "有效工具",
            expires_at: "2099-12-28T09:05:00Z",
          },
          {
            ...token,
            id: "2",
            name: "过期工具",
            expires_at: "2025-02-01T00:00:00Z",
          },
          {
            ...token,
            id: "3",
            name: "撤销工具",
            revoked_at: "2025-01-02T00:00:00Z",
          },
        ],
      },
    });
  });
  await page.goto("/#/settings/tokens");
  await expect(page.getByText("有效工具")).toBeVisible();
  await expect(page.getByText(/过期工具|撤销工具|失效记录/)).toHaveCount(0);
  const times = page.getByRole("cell", { name: /创建.*最近.*到期/ });
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1500, 390]) {
    await page.setViewportSize({ width, height: 850 });
    const layout = await times.evaluate((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const lines = new Set(Array.from(range.getClientRects(), (r) => r.top));
      return { lines: lines.size, fits: cell.scrollWidth <= cell.clientWidth };
    });
    expect(layout).toEqual({ lines: 3, fits: true });
  }
});

test("仅授权新空间和新项目，不授权已有项目", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  await page.getByLabel("令牌名称").fill("初始化工具");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /创\s*建/ })
    .click();
  await expect(page.getByText(/请选择已有项目/)).toBeVisible();
  for (const name of ["创建工作空间", "创建项目"]) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /创\s*建/ })
    .click();
  const token = await page.getByLabel("新令牌").inputValue();
  const headers = { Authorization: "Bearer " + token };
  const info = await (
    await page.request.get("/api/v1/tokens/current", { headers })
  ).json();
  expect(info.projects).toEqual([]);
  expect(info.workspaces).toEqual([]);
  expect(info.scopes).toEqual(["read", "workspace:create", "project:create"]);
  await page.getByText("已保存").click();
});
