import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("正文缩进保留选区、撤销重做和键盘焦点", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
  const input = page.locator(".editor textarea");
  await input.fill("甲\n乙\n丙");
  await input.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(0, 4, "backward"),
  );
  await input.press("Tab");
  await expect(input).toHaveValue("  甲\n  乙\n丙");
  expect(
    await input.evaluate((el: HTMLTextAreaElement) => [
      el.selectionStart,
      el.selectionEnd,
      el.selectionDirection,
    ]),
  ).toEqual([2, 8, "backward"]);
  await input.press("Shift+Tab");
  await expect(input).toHaveValue("甲\n乙\n丙");
  await input.press("Control+z");
  await expect(input).toHaveValue("  甲\n  乙\n丙");
  await input.press("Control+y");
  await expect(input).toHaveValue("甲\n乙\n丙");
  await input.press("Control+End");
  await input.press("Tab");
  await expect(input).toHaveValue("甲\n乙\n丙  ");
  await input.press("Escape");
  await input.press("Tab");
  await expect(input).not.toBeFocused();
  await input.focus();
  await input.press("Escape");
  await input.press("Shift+Tab");
  await expect(input).not.toBeFocused();
});

test("分屏任务续行、中文输入法和已有文章编辑", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("快捷键验收");
  await page.getByText("分屏", { exact: true }).click();
  const input = page.locator(".editor textarea");
  await input.fill("- [x] 一");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(input).toHaveValue("- [x] 一");
  await input.press("Enter");
  await expect(input).toHaveValue("- [x] 一\n- [ ] ");
  await page.keyboard.insertText("二");
  await expect(page.locator(".editor article li")).toHaveCount(2);
  await page.getByText("保存版本", { exact: true }).click();
  await page
    .locator("button")
    .filter({ hasText: /^编\s*辑$/ })
    .first()
    .click();
  await input.press("Control+End");
  await input.press("Enter");
  await expect(input).toHaveValue("- [x] 一\n- [ ] 二\n- [ ] ");
  await input.press("Enter");
  await expect(input).toHaveValue("- [x] 一\n- [ ] 二\n");
});
