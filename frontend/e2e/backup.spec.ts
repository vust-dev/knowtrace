import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("备份配置预览、明文风险提示和未保存保护", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/data");
  await page.getByRole("tab", { name: "数据备份" }).click();
  const panel = page.locator('[data-ui="webdav-backup"]');
  await expect(panel.getByRole("button", { name: "立即备份" })).toBeDisabled();
  await panel.getByLabel("WebDAV 目录地址").fill("http://dav.example.com/test");
  await expect(panel).toContainText("http://dav.example.com/test/KnowTrace/");
  await expect(panel).toContainText("明文传输");
  await panel.getByLabel("定时备份", { exact: true }).click();
  await expect(panel.getByLabel("备份时间")).toHaveValue("02:00");
  for (const [label, count] of [
    ["备份频率", 8],
    ["保留策略", 2],
  ] as const) {
    await panel.getByRole("combobox", { name: label }).click();
    const menu = page.locator(".ant-select-dropdown:visible").last();
    const options = menu.locator(".ant-select-item-option-content");
    await expect(options).toHaveCount(count);
    await expect
      .poll(() =>
        options.evaluateAll((items) =>
          items.every((item) => item.scrollWidth <= item.clientWidth),
        ),
      )
      .toBe(true);
    await expect
      .poll(() =>
        options.first().evaluate((el) => {
          const holder = el.closest("[class$=list-holder]");
          return !!holder && holder.scrollHeight <= holder.clientHeight;
        }),
      )
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
  await page.getByRole("tab", { name: "全站迁移" }).click();
  await page.getByRole("dialog").getByText("放弃修改").click();
  await expect(page.getByText("数据保留与清理")).toBeVisible();
});

test("管理员核对指纹后才重试连接，更换主机清除信任", async ({ page }) => {
  await signIn(page);
  const origin = "https://nas.example.com:9999";
  const fingerprint = "ab".repeat(32);
  const pin = origin + "#" + fingerprint;
  let attempts = 0;
  await page.route("**/api/v1/system/backup/test", async (route) => {
    const settings = route.request().postDataJSON();
    attempts++;
    if (attempts === 1) {
      expect(settings.certificate_pin).toBeFalsy();
      await route.fulfill({
        status: 422,
        json: {
          message: "请核对指纹",
          certificate: {
            origin,
            subject: "CN=NAS",
            issuer: "CN=Local",
            from: 1700000000,
            until: 2000000000,
            fingerprint,
            pin,
          },
        },
      });
    } else {
      expect(settings.certificate_pin).toBe(pin);
      await route.fulfill({ json: { ok: true } });
    }
  });
  await page.goto("/#/settings/data");
  await page.getByRole("tab", { name: "数据备份" }).click();
  const address = page.getByLabel("WebDAV 目录地址");
  await address.fill(origin + "/test/");
  await page.getByRole("button", { name: "测试连接" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("CN=NAS");
  await expect(dialog).toContainText("AB:AB");
  expect(attempts).toBe(1);
  await dialog.getByText("信任此证书并重新连接").click();
  await expect(page.getByText(/连接成功，已验证/)).toBeVisible();
  expect(attempts).toBe(2);
  await expect(page.getByText("取消信任")).toBeVisible();
  await address.fill("https://nas.example.com:8888/test/");
  await expect(page.getByText("取消信任")).toBeHidden();
});

test("加密密码至少六个字符，两次一致才允许保存", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/data");
  await page.getByRole("tab", { name: "数据备份" }).click();
  const toggle = page.getByLabel("备份加密", { exact: true });
  const save = page.getByRole("button", { name: "保存备份设置" });
  const password = page.getByLabel("加密密码", { exact: true });
  const confirm = page.getByLabel("确认加密密码", { exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await password.fill("一二三四五");
  await confirm.fill("一二三四五");
  await expect(save).toBeDisabled();
  await password.fill("一二三四五六");
  await expect(page.getByText("两次输入的加密密码不一致")).toBeVisible();
  await expect(save).toBeDisabled();
  await confirm.fill("一二三四五六");
  await expect(save).toBeEnabled();
  await toggle.click();
  await expect(password).toBeHidden();
  await toggle.click();
  await expect(password).toHaveValue("");
  await expect(confirm).toHaveValue("");
});

test("系统管理在宽屏展开说明区域，窄屏表单不横向溢出", async ({ page }) => {
  await signIn(page);
  for (const width of [2560, 390]) {
    await page.setViewportSize({ width, height: 950 });
    for (const section of [
      "basic",
      "security",
      "attachments",
      "incentives",
      "data",
    ]) {
      await page.goto("/#/settings/" + section);
      const panel = page.locator(
        section === "data"
          ? '[data-page="data-management"]'
          : `[data-page="system-${section}"]`,
      );
      await expect(panel).toBeVisible();
      if (section === "data") {
        await page.getByRole("tab", { name: "数据备份" }).click();
        await expect(panel.locator("#dav-url")).toBeVisible();
        if (width === 2560) {
          await expect(panel.locator("#dav-url")).toHaveCSS("width", "800px");
          await expect(panel.locator("#dav-user")).toHaveCSS("width", "600px");
        }
      }
      if (width === 2560) await expect(panel).toHaveCSS("width", "1200px");
      await expect
        .poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
        .toBe(true);
    }
  }
});
