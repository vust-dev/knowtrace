import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./session";

async function clock(page: Page, time: () => string) {
  await page.route("**/api/v1/auth/status", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), server_time: time() },
    });
  });
}

test("按服务端时间跨零点切换，访客可关闭，分享页面不加载节日装饰", async ({
  page,
}) => {
  await signIn(page);
  await page.context().clearCookies();
  let time = "2026-12-23T15:59:58Z";
  await clock(page, () => time);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const loaded: string[] = [];
  page.on("request", (r) => {
    if (/\/(christmas|new-year|spring)-.*\.(js|css)$/.test(r.url()))
      loaded.push(r.url());
  });
  await page.goto("/");
  await expect(page.getByText("欢迎回来")).toBeVisible();
  expect(loaded).toHaveLength(0);
  time = "2026-12-23T16:00:01Z";
  await expect(page.locator(".cover .festival-scene")).toHaveAttribute(
    "data-theme",
    "christmas",
  );
  await expect(page.locator(".festival-shower")).toBeHidden();
  expect(loaded.every((url) => url.includes("christmas-"))).toBe(true);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByText("关闭本次节日氛围").click();
  await expect(page.locator(".festival-art")).toHaveCount(0);
  time = "2027-01-01T00:00:00Z";
  await page.reload();
  await expect(page.locator(".mobile .festival-mark")).toHaveAttribute(
    "data-theme",
    "new-year",
  );
  await page.goto("/#/s/invalid");
  await expect(page.locator(".shared-page")).toBeVisible();
  await expect(page.locator(".festival-art")).toHaveCount(0);
});

test("账号偏好、关闭当次与恢复，在新页面中保持一致", async ({ page }) => {
  await signIn(page);
  let time = "2027-02-05T04:00:00Z";
  await clock(page, () => time);
  await page.goto("/#/library");
  const toggle = page.getByRole("button", { name: "节日氛围" });
  await expect(page.locator("aside .festival-scene")).toHaveAttribute(
    "data-theme",
    "spring",
  );
  await toggle.click();
  const motion = page.getByRole("switch", { name: "节日动画" });
  await motion.click();
  await expect(page.locator(".festival-shower")).toHaveCount(0);
  await page.getByText("关闭本次节日氛围").click();
  await expect(toggle).toHaveCount(0);
  time = "2027-02-10T07:00:00Z";
  await page.reload();
  await expect(page.locator(".account")).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await page.goto("/#/settings/profile");
  await page.getByText("恢复本次春节氛围").click();
  await expect(page.locator(".festival-mark")).toBeVisible();
  await expect(motion).not.toBeChecked();
  await motion.click();
  await expect(motion).toBeChecked();
  const theme = page.getByRole("switch", { name: "节日氛围" });
  await theme.click();
  await expect(theme).not.toBeChecked();
  await page.reload();
  await expect(theme).not.toBeChecked();
  await theme.click();
  await expect(theme).toBeChecked();
});

test("管理员预览仅当前标签可见，系统开关控制自动展示", async ({ page }) => {
  await signIn(page);
  let time = "2026-12-15T03:00:00Z";
  await clock(page, () => time);
  await page.goto("/#/settings/basic");
  await page.getByRole("button", { name: "预览效果" }).click();
  await expect(page.locator(".festival-sample svg")).toBeVisible();
  const other = await page.context().newPage();
  await clock(other, () => time);
  await other.goto("/#/library");
  await expect(other.locator(".account")).toBeVisible();
  await expect(other.locator(".festival-art")).toHaveCount(0);
  await other.close();
  await page.getByRole("button", { name: "返回工作台" }).click();
  await expect(page.locator("aside .festival-scene")).toHaveAttribute(
    "data-theme",
    "spring",
  );
  await page.getByRole("button", { name: "退出预览" }).click();
  await expect(page.locator(".festival-art")).toHaveCount(0);
  time = "2026-12-24T03:00:00Z";
  await page.goto("/#/settings/basic");
  await page.reload();
  const enabled = page.getByRole("switch", { name: "全站节日氛围" });
  const save = page.getByRole("button", { name: "保存设置" });
  await expect(page.locator(".festival-mark")).toBeVisible();
  await enabled.click();
  await save.click();
  await expect(page.locator(".festival-art")).toHaveCount(0);
  await expect(save).toBeDisabled();
  await enabled.click();
  await save.click();
  await expect(page.locator(".festival-mark")).toBeVisible();
});

test("管理员可检索并预览全部主题，首发日和周年使用不同文案", async ({
  page,
}) => {
  await signIn(page);
  test.setTimeout(90000);
  let time = "2026-12-16T02:00:00Z";
  await clock(page, () => time);
  await page.goto("/#/settings/basic");
  const cover = page.locator(".festival-sample");
  const { rules } = await import("../src/festivals/rules");
  for (const rule of rules) {
    const input = page.getByRole("combobox", { name: "预览节日" });
    await input.click();
    await input.fill(rule.name);
    await page
      .locator(".ant-select-item-option")
      .filter({ hasText: rule.name })
      .first()
      .click();
    await page.getByRole("button", { name: "预览效果" }).click();
    await expect(cover.locator(".festival-scene")).toHaveAttribute(
      "data-theme",
      rule.id,
    );
    await expect(cover.locator("svg")).toBeVisible();
    await expect(cover).toContainText(rule.greeting);
  }
  await page.getByRole("button", { name: "退出预览" }).click();
  await page.getByRole("button", { name: "返回工作台" }).click();
  await page.getByRole("button", { name: "节日氛围" }).click();
  await expect(page.locator(".festival-options")).toContainText(
    "KnowTrace 正式发布",
  );
  time = "2027-12-16T02:00:00Z";
  await page.reload();
  await page.getByRole("button", { name: "节日氛围" }).click();
  await expect(page.locator(".festival-options")).toContainText(
    "KnowTrace 1 周年",
  );
});
