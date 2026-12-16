import { test, expect } from "@playwright/test";

test("启动时短暂断连自动恢复，登录失效直接进入登录页", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/v1/auth/status", (route) =>
    ++attempts === 1
      ? route.abort()
      : route.fulfill({ json: { initialized: true } }),
  );
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({ status: 401, json: { message: "请登录" } }),
  );
  await page.goto("/");
  await expect(page.getByText("正在连接 KnowTrace")).toBeVisible();
  await expect(page.getByText("欢迎回来")).toBeVisible();
  expect(attempts).toBe(2);
});

test("启动连续失败时可以手动重新连接", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/v1/auth/status", (route) =>
    ++attempts <= 4
      ? route.fulfill({ status: 503, json: { message: "服务尚未就绪" } })
      : route.fulfill({ json: { initialized: false } }),
  );
  await page.goto("/");
  const retry = page.getByRole("button", { name: "重新连接" });
  await expect(retry).toBeVisible({ timeout: 12000 });
  await page.setViewportSize({ width: 375, height: 700 });
  await retry.click();
  await expect(page.getByText("初始化 KnowTrace")).toBeVisible();
  expect(attempts).toBe(5);
});
