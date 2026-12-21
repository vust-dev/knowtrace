import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("鼠标和回车都可搜索，清空后返回当前知识库", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/library");
  const input = page.getByPlaceholder("搜索知识、备忘和附件");
  const submit = page.getByRole("button", { name: "搜索", exact: true });
  const empty = page.getByText("没有找到匹配内容");
  const term = "未收录的搜索测试文章";
  await input.fill(term);
  await submit.click();
  await expect(empty).toBeVisible();
  await input.clear();
  await input.press("Enter");
  await expect(page).toHaveURL(/#\/library$/);
  await expect(empty).toBeHidden();

  await page.goBack();
  await expect(input).toHaveValue(term);
  await input.fill("   ");
  await submit.click();
  await expect(page).toHaveURL(/#\/library$/);
  // 路由先更新，等知识库的空搜索框替换旧输入框后再输入下一次查询。
  await expect(input).toHaveValue("");
  await input.fill(term);
  await input.press("Enter");
  await expect(empty).toBeVisible();
  await page.locator(".search .ant-input-clear-icon").click();
  await expect(page).toHaveURL(/#\/library$/);
  await expect(input).toHaveValue("");
});
