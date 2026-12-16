import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("密码策略保存后生效，已有账号仍能登录", async ({ page }) => {
  await signIn(page);
  const path = "/api/v1/system/settings";
  const before = await (await page.request.get("/api/v1/system/info")).json();
  const headers = { "X-KnowTrace": "1" };
  try {
    await page.goto("/#/settings/security");
    const minimum = page.getByLabel("密码最少字符数");
    await expect(minimum).toHaveValue("5");
    await minimum.fill("16");
    await page.getByRole("switch", { name: "拒绝弱密码" }).click();
    await page.getByText("保存设置").click();
    await expect(page.getByText("系统配置已保存")).toBeVisible();
    await page.reload();
    await expect(minimum).toHaveValue("16");
    await expect(
      page.getByRole("switch", { name: "拒绝弱密码" }),
    ).not.toBeChecked();
    await page.goto("/#/settings/profile");
    await expect(page.getByText("至少 16 个字符")).toBeVisible();
    const r = await page.request.post("/api/v1/auth/login", {
      headers,
      data: { username: "admin", password: "test-password" },
    });
    expect(r.ok()).toBeTruthy();
  } finally {
    expect(
      (await page.request.put(path, { headers, data: before })).ok(),
    ).toBeTruthy();
  }
});

test("设置分组独立保存，离开前可放弃或继续修改", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/incentives");
  const save = page.getByRole("button", { name: "保存设置" });
  const badges = page.getByRole("switch", { name: "成就勋章" });
  await expect(save).toBeDisabled();
  await badges.click();
  await expect(save).toBeEnabled();
  await page.getByRole("button", { name: "基础设置" }).click();
  await page.getByText("继续编辑").click();
  await badges.click();
  await expect(save).toBeDisabled();
  await badges.click();
  await page.getByRole("button", { name: "基础设置" }).click();
  await page.getByText("放弃修改").click();
  await expect(page).toHaveURL(/settings\/basic$/);
  await page.getByRole("button", { name: "激励设置" }).click();
  await expect(badges).toBeChecked();
  await badges.click();
  const req = page.waitForRequest((r) => r.url().endsWith("/system/settings"));
  await save.click();
  expect((await req).postDataJSON()).toEqual({
    profiles_enabled: true,
    badges_enabled: false,
    feedback_enabled: true,
  });
  await expect(save).toBeDisabled();
  await page.reload();
  await expect(badges).not.toBeChecked();
  await badges.click();
  await save.click();
  await expect(save).toBeDisabled();
});
