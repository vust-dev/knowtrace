import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("同一账号的默认头像跨页面和尺寸保持配色，改名仅更新首字", async ({
  page,
}) => {
  await signIn(page);
  let username = "林清";
  await page.route("**/api/v1/auth/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), username, avatar: null },
    });
  });
  await page.goto("/#/library");
  const avatar = page.locator('.account [data-ui="user-avatar"]');
  await expect(avatar).toHaveText("林");
  const background = await avatar.evaluate(
    (el) => getComputedStyle(el).backgroundImage,
  );
  expect(background).toContain("linear-gradient");
  await page.goto("/#/settings/profile");
  const preview = page.locator('.avatar-picker > [data-ui="user-avatar"]');
  await expect(preview).toHaveCSS("background-image", background);
  username = "grace";
  await page.reload();
  await expect(preview).toHaveText("G");
  await expect(preview).toHaveCSS("background-image", background);
});

test("账号菜单只显示头像，连续 32 个字符的用户名在视口内完整换行", async ({
  page,
}) => {
  await signIn(page);
  const username = "W".repeat(32);
  await page.route("**/api/v1/auth/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), username, avatar: null },
    });
  });
  await page.goto("/#/library");
  const account = page.locator('[data-ui="account-menu"]');
  await expect(account).toHaveAccessibleName(`账号菜单，${username}`);
  await expect(account).toHaveText("W");
  await expect(account).toHaveCSS("width", "32px");
  const tip = page.getByRole("tooltip");
  for (const width of [1440, 280]) {
    await page.setViewportSize({ width, height: 800 });
    await account.hover();
    await expect(tip).toHaveText(username);
    await expect(tip).toBeVisible();
    await expect
      .poll(() =>
        tip.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return (
            rect.left >= 0 &&
            rect.right <= window.innerWidth &&
            rect.width <= 280 &&
            el.scrollWidth <= el.clientWidth &&
            el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) * 2
          );
        }),
      )
      .toBe(true);
    await page.mouse.move(0, 400);
    await expect(tip).toBeHidden();
  }
  await account.click();
  await expect(page.getByRole("menuitem", { name: "退出登录" })).toBeVisible();
  await expect(tip).toBeHidden();
});

test("个人头像可预设、上传、恢复，上传的头像仅登录可见", async ({
  page,
  request,
}) => {
  await signIn(page);
  await page.goto("/#/settings/profile");
  await expect(page).toHaveTitle("KnowTrace · 知识库");
  const presets = page.getByRole("group", { name: "选择预设头像" });
  await expect(presets.getByRole("button")).toHaveCount(10);
  for (const name of ["小狗", "小鹿"]) {
    const animal = presets.getByRole("button", { name });
    await animal.click();
    await expect(animal).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(animal).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator(".avatar-picker > [data-ui=user-avatar] svg"),
    ).toBeVisible();
  }
  const choice = page.getByRole("button", { name: "狐狸" });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  const png = await choice.screenshot();
  await page
    .getByLabel("选择头像文件")
    .setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
  const image = page.locator(".center-user img");
  await expect(image).toHaveJSProperty("naturalWidth", 128);
  const src = (await image.getAttribute("src"))!;
  expect((await request.get(src)).status()).toBe(401);
  await page.reload();
  await expect(image).toHaveJSProperty("naturalWidth", 128);
  await page.getByText("恢复首字母").click();
  await expect(image).toHaveCount(0);
  expect((await page.request.get(src)).status()).toBe(404);
});
