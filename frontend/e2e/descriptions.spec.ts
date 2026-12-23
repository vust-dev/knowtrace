import { expect, test } from "@playwright/test";
import { signIn, waitForDialogReady } from "./session";

test("空间与项目描述可编辑、清空并用于工作台和授权选择", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/workspaces");
  const editor = page.locator('[data-ui="scope-editor"]');
  const description = editor.locator('textarea[data-slot="description"]');
  const save = editor.locator('button[type="submit"]');
  const row = page
    .locator('[data-ui="project-row"]')
    .filter({ hasText: "通用实践" });
  const workspaceDescription = "按主题整理的工程经验";
  const projectDescription = "工程实践\n日志和错误处理";
  await page.getByRole("button", { name: "新建工作空间" }).click();
  await editor.getByPlaceholder("名称").fill("实践手册");
  await description.fill("🤖".repeat(501));
  await save.click();
  await expect(editor).toContainText("当前 501 个字符");
  await description.fill(workspaceDescription);
  await save.click();
  await expect(page.locator('[data-ui="workspace-description"]')).toHaveText(
    workspaceDescription,
  );
  await page.getByRole("button", { name: "新建项目" }).click();
  await editor.getByPlaceholder("名称").fill("通用实践");
  await description.fill("初始描述");
  await save.click();
  await expect(row).toContainText("初始描述");
  await row.getByRole("button", { name: "编辑项目" }).click();
  await expect(description).toHaveValue("初始描述");
  await description.fill(projectDescription);
  await save.click();
  await expect(row.locator('[data-slot="description"]')).toHaveText(
    projectDescription,
  );
  await page.goto("/#/library");
  const header = page.locator("header");
  await header.getByRole("combobox", { name: "工作空间", exact: true }).click();
  const list = page.locator(".scope-options:visible");
  await list.getByTitle("实践手册\n" + workspaceDescription).click();
  await header.getByRole("combobox", { name: "项目", exact: true }).click();
  await list.getByTitle("通用实践\n" + projectDescription).click();
  await expect(
    header.getByTitle("通用实践\n" + projectDescription),
  ).toBeVisible();
  await page.goto("/#/settings/ai?tab=tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  const dialog = page.getByRole("dialog");
  await waitForDialogReady(dialog);
  await dialog
    .locator('[data-ui="grant-description"]')
    .filter({ hasText: "通用实践" })
    .hover();
  await expect(page.getByRole("tooltip")).toContainText("日志和错误处理");
  await page.keyboard.press("Escape");
  await page.goto("/#/settings/workspaces");
  await page.getByRole("button", { name: "编辑空间" }).click();
  await expect(description).toHaveValue(workspaceDescription);
  await description.clear();
  await save.click();
  await expect(editor).toBeHidden();
  await expect(page.locator('[data-ui="workspace-description"]')).toHaveCount(
    0,
  );
});
