import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("划词批注跨修订定位，可从个人汇总回看和处理", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("批注定位验证");
  await page
    .getByPlaceholder(/使用 Markdown 记录知识/)
    .fill("甲😀 **乙丙** 丁");
  await page.getByText("保存版本", { exact: true }).click();
  const notesButton = page.getByRole("button", { name: /个人批注/ });
  const badge = notesButton.locator('[data-slot="annotation-count"]');
  await expect(notesButton).toBeVisible();
  await expect(badge).toHaveCount(0);
  const meta = page.locator('[data-ui="reading-meta"]');
  /** 当前文章与固定版本共用信息行，高亮开关出现后按钮仍靠右。 */
  async function checkPosition(sameLine: boolean) {
    const row = (await meta.boundingBox())!;
    const button = (await notesButton.boundingBox())!;
    const info = (await meta.locator(":scope > :first-child").boundingBox())!;
    expect(button.x + button.width).toBeCloseTo(row.x + row.width, 0);
    if (sameLine) {
      expect(button.y + button.height / 2).toBeCloseTo(
        info.y + info.height / 2,
        0,
      );
    } else {
      expect(button.y).toBeGreaterThanOrEqual(info.y + info.height);
    }
    expect(await meta.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
  await checkPosition(true);
  await page.locator("article strong").evaluate((node) => {
    const range = new Range();
    range.selectNodeContents(node);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await page.getByText("添加批注", { exact: true }).click();
  const input = page.getByPlaceholder("记下此刻的想法，仅自己可见");
  const quote = page.locator('[data-ui="annotation-quote"]');
  await expect(quote).toHaveCSS("background-color", "rgb(255, 240, 184)");
  await input.fill("考虑另一种写法");
  await page.getByText("保存批注", { exact: true }).click();
  const count = () =>
    page.evaluate(
      () => CSS.highlights.get("knowtrace-annotation-pending-0")?.size ?? 0,
    );
  await expect.poll(count).toBe(1);
  await checkPosition(true);
  await page.getByRole("switch").click();
  await expect.poll(count).toBe(0);
  await page.locator("main button").filter({ hasText: "编辑" }).click();
  await page.getByPlaceholder(/使用 Markdown 记录知识/).fill("乙丙已经移动");
  await page.getByText("保存版本", { exact: true }).click();
  await expect.poll(count).toBe(1);
  await page.locator("nav button").filter({ hasText: "我的批注" }).click();
  const card = page
    .locator('[data-ui="annotation"]')
    .filter({ hasText: "考虑另一种写法" });
  await expect(quote).toHaveCSS("background-color", "rgb(255, 240, 184)");
  await card.getByText("标记已处理").click();
  await expect(card).toHaveCount(0);
  await page.getByText("已处理", { exact: true }).click();
  await expect(quote).toHaveAttribute("data-resolved", "true");
  await expect(quote).not.toHaveCSS("background-color", "rgb(255, 240, 184)");
  await card.getByText("重新打开").click();
  await page.getByText("待处理", { exact: true }).click();
  await card.getByText("原修订 R1").click();
  await expect(page.getByText("固定版本 · 只读")).toBeVisible();
  await expect(page.locator('[data-ui="annotation-drawer"]')).toContainText(
    "考虑另一种写法",
  );
  await page.getByText("定位原文").click();
  await expect.poll(count).toBe(1);
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(badge).toHaveText("1");
  await checkPosition(false);
  await notesButton.click();
  await input.fill("整篇想法");
  await page.getByText("保存批注", { exact: true }).click();
  await expect(badge).toHaveText("2");

  await badge.click();
  const whole = page
    .locator('[data-ui="annotation"]')
    .filter({ hasText: "整篇想法" });
  await whole.getByText("编辑", { exact: true }).click();
  const editing = page
    .locator('[data-ui="annotation"]')
    .filter({ has: page.locator("textarea") });
  await editing.locator("textarea").fill("整理后的想法");
  await editing.getByText("保存批注").click();
  const changed = page
    .locator('[data-ui="annotation"]')
    .filter({ hasText: "整理后的想法" });
  await changed.getByText("删除", { exact: true }).click();
  await page
    .locator(".ant-popconfirm")
    .getByRole("button", { name: /删\s*除/ })
    .click();
  await expect(changed).toHaveCount(0);
  await expect(page.getByText("本文批注 · 1")).toBeVisible();
});

test("重叠批注按摘录配色，深色偏好和处理状态不改变色号", async ({ page }) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const headers = { "X-KnowTrace": "1" };
  const doc = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers,
      data: { title: "配色验证", content: "甲乙丙" },
    })
  ).json();
  for (const quote of ["甲乙丙", "乙丙"]) {
    const result = await page.request.post(
      "/api/v1/documents/" + doc.id + "/annotations",
      {
        headers,
        data: {
          revision_id: doc.current_revision_id,
          content: "想法" + quote,
          quote,
          start_offset: quote === "乙丙" ? 1 : 0,
          anchor_format: 1,
        },
      },
    );
    expect(result.ok()).toBeTruthy();
  }
  await page.goto("/#/doc/" + doc.id);
  const colors = () =>
    page.evaluate(() =>
      Array.from(CSS.highlights, ([name, group]) => [name, group.priority])
        .filter(([key]) => String(key).startsWith("knowtrace-annotation-"))
        .sort(),
    );
  await expect.poll(colors).toEqual([
    ["knowtrace-annotation-pending-0", -6],
    ["knowtrace-annotation-pending-2", -4],
  ]);
  const text = page.locator("article p");
  const point = await text.evaluate((node) => {
    const range = new Range();
    range.setStart(node.firstChild!, 1);
    range.setEnd(node.firstChild!, 2);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('[data-ui="annotation"].marked')).toHaveCount(2);
  const blue = page.locator('[data-ui="annotation-quote"][data-color="2"]');
  await expect(blue).toHaveCSS("background-color", "rgb(220, 235, 255)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(blue).toHaveCSS("background-color", "rgb(36, 70, 105)");
  await page
    .locator('[data-ui="annotation"]')
    .filter({ has: blue })
    .getByText("标记已处理")
    .click();
  await expect.poll(colors).toEqual([
    ["knowtrace-annotation-pending-0", -6],
    ["knowtrace-annotation-resolved-2", -10],
  ]);
});
