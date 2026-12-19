import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("个人草稿跨标签接续，旧版本暂停覆盖，提交与放弃清空清单", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/#/new");
  const title = "跨端草稿" + Date.now();
  await page.getByPlaceholder("输入知识标题").fill(title);
  await page.locator("textarea").fill("正式正文");
  await page.getByText("保存版本", { exact: true }).click();
  await page.locator("main button").filter({ hasText: "编辑" }).first().click();
  await page.locator("textarea").fill("电脑输入");
  await expect(page.getByText(/个人草稿已保存/)).toBeVisible();
  const other = await page.context().newPage();
  await other.goto("/#/drafts");
  const row = other
    .locator('[data-ui="draft-entry"]')
    .filter({ hasText: title });
  await row.getByText("继续编辑").click();
  await expect(other.locator("textarea")).toHaveValue("电脑输入");
  await other.locator("textarea").fill("手机修改");
  await expect(other.getByText(/个人草稿已保存/)).toBeVisible();
  await page.locator("textarea").fill("电脑未保存");
  await expect(page.locator('[data-ui="draft-conflict"]')).toBeVisible();
  await expect(page.locator("textarea")).toHaveValue("电脑未保存");
  await page.getByText("采用服务器内容").click();
  await expect(page.locator("textarea")).toHaveValue("手机修改");
  await page.getByText("保存版本", { exact: true }).click();
  await expect(page.locator("article")).toContainText("手机修改");
  await other.goto("/#/drafts");
  await expect(other.getByRole("heading", { name: "我的草稿" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.locator("main button").filter({ hasText: "编辑" }).first().click();
  await page.locator("textarea").fill("要放弃的草稿");
  await expect(page.getByText(/个人草稿已保存/)).toBeVisible();
  await other.reload();
  await row.getByText("放弃草稿").click();
  await other
    .locator(".ant-popconfirm")
    .getByText("放弃草稿", { exact: true })
    .click();
  await expect(row).toHaveCount(0);
});

test("编辑后立即返回也能跨设备继续，正式阅读页不显示草稿正文", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("快速返回");
  await page.locator("textarea").fill("已发布");
  await page.getByText("保存版本", { exact: true }).click();
  await page.locator("main button").filter({ hasText: "编辑" }).first().click();
  await page.locator("textarea").fill("保留输入");
  await page
    .locator("main button")
    .filter({ hasText: /返\s*回/ })
    .first()
    .click();
  await expect(page.locator("article")).toContainText("已发布");
  await page.reload();
  await page.getByText("继续编辑", { exact: true }).click();
  await expect(page.locator("textarea")).toHaveValue("保留输入");
  await page.getByText("保存版本", { exact: true }).click();
  await expect(page.locator("article")).toContainText("保留输入");
});
