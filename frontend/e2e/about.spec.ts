import { expect, test } from "@playwright/test";
import { signIn } from "./session";
const project = "https://github.com/vust-dev/knowtrace";

test("关于知迹在无外网时展示本机许可和完整的跨端组件清单", async ({
  page,
  baseURL,
}) => {
  await signIn(page);
  const external: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) return route.continue();
    external.push(url.href);
    return route.abort();
  });
  await page.goto("/#/library");
  await page.locator(".account").click();
  await page.getByRole("menuitem", { name: "关于知迹" }).click();
  const about = page.locator('[data-page="about"]');
  await expect(
    about.getByRole("heading", { name: "知迹 KnowTrace" }),
  ).toBeVisible();
  await expect(about.getByRole("link")).toHaveCount(3);
  await expect(about.getByRole("link", { name: "项目主页" })).toHaveAttribute(
    "href",
    project,
  );
  await about.getByRole("button", { name: "开源许可证" }).click();
  await expect(about).toContainText("GNU AFFERO GENERAL PUBLIC LICENSE");
  await expect(about).toContainText("AGPL-3.0-only");
  await page.getByLabel("返回关于知迹").click();
  await about.getByRole("button", { name: "开源软件声明" }).click();
  await expect(about).toContainText("愿每一份贡献都有迹可循");
  const rows = about.locator('[data-slot="components"]');
  await expect(rows).toContainText("SQLite");
  await expect(rows).toContainText("d3-array");
  await expect(rows).toContainText("react-dom");
  await expect(rows).not.toContainText("playwright");
  await about.getByText("查看全部组件", { exact: false }).click();
  const search = about.getByPlaceholder("搜索组件名称或许可证");
  await search.fill("d3-array");
  await expect(rows.getByRole("button")).toHaveCount(2);
  await about.getByRole("button", { name: "服务端", exact: true }).click();
  await expect(about).toContainText("没有匹配的组件");
  await search.fill("uuid-simd");
  const row = rows.getByRole("button");
  await expect(row).toHaveCount(1);
  await row.click();
  const detail = page.locator('[data-ui="component-license"]');
  await expect(detail).toContainText("Copyright (c) 2021 Nugine");
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(search).toHaveValue("uuid-simd");
  await page.setViewportSize({ width: 375, height: 740 });
  await about.getByRole("button", { name: "字体与资源" }).click();
  await search.fill("OFL-1.1");
  await expect(rows).toContainText("noto-sans-sc");
  await rows.getByRole("button").first().click();
  await expect(detail).toContainText("SIL OPEN FONT LICENSE");
  expect(
    await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  expect(external).toEqual([]);
});

test("关于知迹按构建提交展示三个仓库链接", async ({ page }) => {
  await signIn(page);
  await page.route("**/about.json", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        revision: "abc1234",
      },
    });
  });
  await page.goto("/#/library");
  await page.locator(".account").click();
  await page.getByRole("menuitem", { name: "关于知迹" }).click();
  const about = page.locator('[data-page="about"]');
  for (const [name, path] of [
    ["项目主页", ""],
    ["版本日志", "/blob/abc1234/CHANGELOG.md"],
    ["获取源代码", "/tree/abc1234"],
  ]) {
    await expect(about.getByRole("link", { name })).toHaveAttribute(
      "href",
      project + path,
    );
  }
});
