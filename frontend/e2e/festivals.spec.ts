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
  const desktopControls = page.locator(
    '.cover footer [data-ui="guest-festival"]',
  );
  await desktopControls.getByRole("button", { name: "播放动画" }).click();
  await expect(page.locator(".festival-shower i")).toHaveCount(24);
  await expect(page.locator(".festival-shower i").first()).toHaveCSS(
    "animation-iteration-count",
    "infinite",
  );
  await page.getByRole("button", { name: "暂停动画" }).click();
  await expect(page.locator(".festival-shower")).toHaveCount(0);
  expect(loaded.every((url) => url.includes("christmas-"))).toBe(true);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(desktopControls).toBeHidden();
  await page
    .locator(".signin")
    .getByRole("button", { name: "关闭本次节日氛围" })
    .click();
  await expect(page.locator('[data-ui="guest-festival"]')).toHaveCount(0);
  await expect(page.locator(".festival-art")).toHaveCount(0);
  time = "2027-01-01T00:00:00Z";
  await page.reload();
  await expect(page.locator(".mobile .festival-mark")).toHaveAttribute(
    "data-theme",
    "new-year",
  );
  await page.goto("/#/s/invalid");
  await expect(page.locator('[data-page="share-unavailable"]')).toBeVisible();
  await expect(page.locator(".festival-art")).toHaveCount(0);
});

test("登录页记住手动播放和暂停，登录后仍使用账号偏好", async ({ page }) => {
  await signIn(page);
  await page.context().clearCookies();
  const christmas = () => "2026-12-24T04:00:00Z";
  await clock(page, christmas);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "播放动画" }).click();
  await page.reload();
  await expect(page.locator(".festival-shower i")).toHaveCount(24);
  await page.getByRole("button", { name: "暂停动画" }).click();

  const reopened = await page.context().newPage();
  await clock(reopened, christmas);
  await reopened.emulateMedia({ reducedMotion: "no-preference" });
  await reopened.goto("/");
  await expect(
    reopened.getByRole("button", { name: "播放动画" }),
  ).toBeVisible();
  await expect(reopened.locator(".festival-shower")).toHaveCount(0);
  await signIn(reopened);
  await reopened.reload();
  await expect(reopened.locator(".account")).toBeVisible();
  await expect(reopened.locator(".festival-shower")).toBeVisible();
});

test("账号偏好、关闭当次与恢复，在新页面中保持一致", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  let time = "2027-02-05T04:00:00Z";
  await clock(page, () => time);
  await page.goto("/#/library");
  const toggle = page.getByRole("button", { name: "节日氛围" });
  await expect(page.locator("aside .festival-scene")).toHaveAttribute(
    "data-theme",
    "spring",
  );
  const tree = page.locator('[data-ui="knowledge-tree"]');
  await expect(tree).toBeVisible();
  const decoratedBounds = await tree.boundingBox();
  await toggle.click();
  const motion = page.getByRole("combobox", { name: "节日动画" });
  const choose = async (label: string) => {
    await motion.click();
    await page
      .locator(".ant-select-item-option")
      .filter({ hasText: label })
      .click();
    await expect(motion).toBeEnabled();
  };
  await choose("始终关闭");
  await expect(page.locator(".festival-shower")).toHaveCount(0);
  await page.getByText("关闭本次节日氛围").click();
  await expect(toggle).toHaveCount(0);
  await expect(page.locator("aside .festival-scene")).toHaveCount(0);
  expect(await tree.boundingBox()).toEqual(decoratedBounds);
  time = "2027-02-10T07:00:00Z";
  await page.reload();
  await expect(page.locator(".account")).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await page.goto("/#/settings/profile");
  await page.getByText("恢复本次春节氛围").click();
  await expect(page.locator(".festival-mark")).toBeVisible();
  await expect(page.locator(".festival-option")).toContainText("始终关闭");
  await expect(page.locator(".festival-shower")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await choose("始终开启");
  const steady = page.locator('.festival-shower i[data-burst="false"]');
  await expect(steady).toHaveCount(8);
  await expect(steady.first()).toHaveCSS(
    "animation-iteration-count",
    "infinite",
  );
  await page.reload();
  await expect(steady.first()).toBeVisible();
  await choose("跟随系统");
  await expect(page.locator(".festival-shower")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(steady.first()).toBeVisible();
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
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/settings/basic");
  await page.getByRole("button", { name: "预览效果" }).click();
  await expect(page.locator(".festival-shower")).toHaveCount(0);
  await page.getByRole("button", { name: "播放预览动画" }).click();
  const particle = page.locator(".festival-shower i").first();
  await expect(particle).toHaveCSS("animation-iteration-count", "infinite");
  await page.getByRole("button", { name: "暂停预览动画" }).click();
  await expect(particle).toHaveCount(0);
  await page.getByRole("button", { name: "播放预览动画" }).click();
  await expect(
    page.locator(".festival-sample .festival-scene svg"),
  ).toBeVisible();
  const sample = page.locator(".festival-sample .festival-shower");
  await expect(sample).toBeVisible();
  await page.evaluate(() => document.documentElement.requestFullscreen());
  await expect(sample.locator("i").first()).toHaveCSS(
    "animation-play-state",
    "running",
  );
  await page.evaluate(() => document.exitFullscreen());
  await page.getByRole("button", { name: "预览效果" }).click();
  await expect(sample).toBeVisible();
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
  await expect(particle).toBeVisible();
  await page.getByRole("button", { name: "退出预览" }).click();
  await expect(particle).toHaveCount(0);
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
    await expect(cover.locator(".festival-scene svg")).toBeVisible();
    await expect(cover).toContainText(rule.greeting);
    const shower = cover.locator(".festival-shower");
    await expect(shower).toHaveAttribute("data-theme", rule.id);
    await expect(shower.locator("i")).toHaveCount(rule.animation.density ?? 6);
    await expect(shower.locator("i").first()).toHaveCSS(
      "animation-iteration-count",
      "infinite",
    );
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

test("节日动画在编辑和全屏时暂停，返回工作台后继续", async ({ page }) => {
  await signIn(page);
  await clock(page, () => "2026-10-24T04:00:00Z");
  await page.goto("/#/library");
  const shower = page.locator(".festival-shower");
  const steady = shower.locator('i[data-burst="false"]').first();
  await expect(shower).toContainText("</>");
  await expect(shower.locator('i[data-burst="true"]').first()).toHaveCSS(
    "animation-iteration-count",
    "1",
  );
  await expect(steady).toHaveCSS("animation-play-state", "running");
  await page.evaluate(() => document.documentElement.requestFullscreen());
  await expect(steady).toHaveCSS("animation-play-state", "paused");
  await page.evaluate(() => document.exitFullscreen());
  await expect(steady).toHaveCSS("animation-play-state", "running");
  await page.goto("/#/new");
  await expect(page.locator(".editor")).toBeVisible();
  await expect(steady).toHaveCSS("animation-play-state", "paused");
  await expect(steady).toBeHidden();
  await page.goto("/#/library");
  await expect(steady).toHaveCSS("animation-play-state", "running");
});
