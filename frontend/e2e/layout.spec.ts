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

/** 调整窗口后仍由消息区独立滚动，空提示以标题栏和输入框之间的区域为准。 */
test("协作室在桌面和窄屏下居中显示空提示，长消息不撑高页面", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/#/rooms");
  await page.getByRole("button", { name: "新建协作室" }).click();
  const name = "布局验证" + Date.now();
  await page.getByLabel("协作室名称").fill(name);
  await page.getByRole("button", { name: "创建并加入" }).click();
  const main = page.locator("main");
  await expect(
    main.locator('[data-ui="conversation"]').getByText(name, { exact: true }),
  ).toBeVisible();
  const feed = main.locator('[data-slot="messages"]');
  const composer = main.locator('[data-slot="composer"]');
  const empty = feed.locator(".ant-empty");
  await expect(empty).toContainText("还没有消息");
  const sizes = [
    [1920, 1080],
    [2560, 1440],
    [2559, 1278],
    [1280, 720],
    [390, 844],
  ];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    expect(await main.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
      0,
    );
    const area = (await feed.boundingBox())!;
    const hint = (await empty.boundingBox())!;
    expect(hint.y + hint.height / 2).toBeCloseTo(area.y + area.height / 2, 0);
    expect(hint.x + hint.width / 2).toBeCloseTo(area.x + area.width / 2, 0);
    await expect(composer).toBeInViewport({ ratio: 1 });
  }
  const input = main.getByRole("textbox", { name: "发送消息" });
  await input.fill("长消息验证\n".repeat(100));
  await input.press("Enter");
  await expect(feed.locator('[data-ui="room-message"]')).toHaveCount(1);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect(composer).toBeInViewport({ ratio: 1 });
    expect(await main.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
      0,
    );
    expect(
      await feed.evaluate((el) => {
        el.scrollTop = 100;
        return el.scrollTop;
      }),
    ).toBe(100);
  }
});
