import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("目录名称保留超限输入，修正到 64 个表情后可保存", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/library");
  await page.getByTitle("新建目录").click();
  const name = page.getByLabel("目录名", { exact: true });
  await name.fill("🤖".repeat(65));
  await expect(name).toHaveValue("🤖".repeat(65));
  await expect(page.getByText(/目录名称不能超过 64/)).toBeVisible();
  await name.fill("🤖".repeat(64));
  await page.getByText("保存目录", { exact: true }).click();
  await expect(
    page.getByText("🤖".repeat(64), { exact: true }).first(),
  ).toBeVisible();
});

test("产品版本号超限后可就地修正并恢复自动保存", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("字段测试" + Date.now());
  await page.locator("textarea").fill("正式正文");
  const save = page.getByRole("button", { name: "保存版本" });
  await save.click();
  await page.locator("main button").filter({ hasText: "编辑" }).first().click();
  const version = page.getByPlaceholder("产品版本");
  await version.fill("版".repeat(65));
  await expect(page.getByText(/产品版本号不能超过 64/).first()).toBeVisible();
  await expect(save).toBeDisabled();
  await version.fill("版".repeat(64));
  await expect(page.getByText(/个人草稿已保存/)).toBeVisible();
  await expect(save).toBeEnabled();
});
