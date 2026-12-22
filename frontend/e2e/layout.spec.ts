import { expect, test } from "@playwright/test";
import { signIn } from "./session";

/** 分别验证页面内容区和弹窗视口的定位基准，超高时仍可滚动到提交按钮。 */
test("页面空状态占据剩余空间，弹窗相对视口居中", async ({ page }) => {
  await signIn(page);
  await page.route("**/projects/*/rooms", (route) =>
    route.fulfill({ json: [] }),
  );
  for (const [width, height] of [
    [2552, 1012],
    [390, 740],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/#/rooms");
    const rooms = page.locator('[data-page="rooms"]');
    const empty = rooms.locator(".ant-empty");
    await expect(empty).toContainText("还没有协作室");
    await expect
      .poll(() =>
        empty.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const header =
            element.previousElementSibling!.getBoundingClientRect();
          const main = element.closest("main")!;
          const bottom =
            main.getBoundingClientRect().bottom -
            parseFloat(getComputedStyle(main).paddingBottom);
          return Math.abs(rect.top - header.bottom - (bottom - rect.bottom));
        }),
      )
      .toBeLessThan(5);
    await rooms.getByRole("button", { name: "新建协作室" }).click();
    const dialog = page.getByRole("dialog");
    await expect
      .poll(() =>
        dialog.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return Math.abs(rect.top + rect.height / 2 - innerHeight / 2);
        }),
      )
      .toBeLessThan(2);
    await page.setViewportSize({ width, height: 160 });
    const submit = page.getByRole("button", { name: "创建并加入" });
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
});
