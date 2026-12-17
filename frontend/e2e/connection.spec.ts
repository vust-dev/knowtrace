import { test, expect } from "@playwright/test";
import { signIn } from "./session";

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
  await expect(page.getByText("知识，正在徐徐展开")).toBeVisible();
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
  await expect(
    page.getByRole("heading", { name: "书页暂未翻开" }),
  ).toBeVisible();
  await expect(
    page.getByText("暂时无法连接 KnowTrace，请检查网络后重试。"),
  ).toBeVisible();
  await page.setViewportSize({ width: 375, height: 700 });
  await retry.click();
  await expect(page.getByText("初始化 KnowTrace")).toBeVisible();
  expect(attempts).toBe(5);
});

test("刷新目录时首屏等待目录数据，空目录正常进入工作台", async ({ page }) => {
  await signIn(page);
  const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  await page.route("**/locations/folder/" + id, (route) =>
    route.fulfill({ json: { wid: space.id, pid: project.id } }),
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/projects/" + project.id + "/folders", async (route) => {
    await gate;
    await route.fulfill({ json: [{ id, name: "首屏目录", parent_id: null }] });
  });
  const request = page.waitForRequest("**/projects/" + project.id + "/folders");
  await page.goto("/#/folder/" + id);
  await request;
  await expect(page.getByText("知识，正在徐徐展开")).toBeVisible();
  await expect(page.locator(".shell")).toHaveCount(0);
  release();
  await expect(page.getByRole("heading", { name: "首屏目录" })).toBeVisible();
});

test("空项目列表和无权访问的资源不会卡在启动页", async ({ page }) => {
  await signIn(page);
  await page.route("**/workspaces/*/projects", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/#/library");
  await expect(page.getByText(/当前空间还没有项目/)).toBeVisible();
  await page.goto("/#/folder/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  await page.reload();
  await expect(page.getByText("资源不存在或无权访问")).toBeVisible();
});
