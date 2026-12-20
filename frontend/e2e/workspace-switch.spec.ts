import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("工作台在宽屏展示长名称，窄屏展开后能区分相同前缀的选项", async ({
  page,
}) => {
  await signIn(page);
  const spaces = ["华东", "华南"].map(
    (region) => "企业级应用集成与自动化测试平台" + region + "研发中心",
  );
  const projects = [
    "example-suite-protocol-simulation",
    "example-suite-protocol-validation",
    "x".repeat(64),
  ];
  /** 通过真实接口建立同前缀选项，覆盖无断词点的最长项目名称。 */
  const create = async (path: string, name: string) => {
    const response = await page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data: { name },
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const space = await create("workspaces", spaces[0]);
  await create("workspaces", spaces[1]);
  for (const name of projects)
    await create("workspaces/" + space.id + "/projects", name);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/library");
  const header = page.locator("header");
  const popup = page.locator(".ant-select-dropdown:visible");
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [label, names] of [
      ["工作空间", spaces],
      ["项目", projects],
    ] as const) {
      await header.getByRole("combobox", { name: label, exact: true }).click();
      await expect(popup.getByTitle(names[0], { exact: true })).toBeVisible();
      await expect
        .poll(() =>
          popup.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return (
              rect.left >= -1 &&
              rect.right <= innerWidth + 1 &&
              [...el.querySelectorAll(".ant-select-item-option-content")].every(
                (item) =>
                  item.scrollWidth <= item.clientWidth &&
                  item.scrollHeight <= item.clientHeight,
              )
            );
          }),
        )
        .toBe(true);
      await popup.getByTitle(names[0], { exact: true }).click();
      await expect(popup).toBeHidden();
      await expect(header).toContainText(names[0]);
    }
    await expect
      .poll(() => header.evaluate((el) => el.scrollWidth <= el.clientWidth))
      .toBe(true);
    if (width === 1440) {
      await expect
        .poll(() =>
          header
            .locator(".ant-select-content")
            .evaluateAll(
              (items) =>
                items.length === 2 &&
                items.every((item) => item.scrollWidth <= item.clientWidth),
            ),
        )
        .toBe(true);
    }
  }
});
