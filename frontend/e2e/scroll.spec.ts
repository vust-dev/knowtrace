import { expect, test, type Locator } from "@playwright/test";
import { signIn } from "./session";

const top = (el: Locator) => el.evaluate((x) => x.scrollTop);
const scroll = (el: Locator, y: number) =>
  el.evaluate((x, y) => {
    x.scrollTop = y;
  }, y);
const distance = (el: Locator) =>
  el.evaluate((x) => x.scrollHeight - x.clientHeight - x.scrollTop);

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
});

test("分屏按段落双向同步，切换模式保留位置，可暂停和恢复", async ({ page }) => {
  const source = page.locator(".editor textarea");
  const preview = page.locator(".editor article");
  const split = page.getByText("分屏", { exact: true });
  const toggle = page.getByRole("switch", { name: "同步滚动" });
  const intro =
    "## 开头\n\n" +
    "一行很长的内容".repeat(85) +
    "\n\n| 名称 | 描述 |\n|---|---|\n" +
    "| A | 说明 |\n".repeat(18) +
    "\n";
  const chapters = Array.from(
    { length: 35 },
    (_, i) => "## 第" + i + "节\n\n正文\n\n",
  ).join("");
  await source.fill(intro + chapters);
  await scroll(source, 999999);
  await split.click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => distance(preview)).toBeLessThan(2);
  await scroll(preview, 0);
  await expect.poll(() => top(source)).toBe(0);
  const heading = preview.getByText("第12节", { exact: true });
  await heading.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect.poll(() => top(source)).toBeGreaterThan(900);
  const middle = await top(source);
  await page.getByText("预览", { exact: true }).click();
  await expect(heading).toBeInViewport();
  await split.click();
  await expect(heading).toBeInViewport();
  await expect
    .poll(async () => Math.abs((await top(source)) - middle))
    .toBeLessThan(35);
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await scroll(source, 0);
  await expect(heading).toBeInViewport();
  await toggle.click();
  await expect.poll(() => top(preview)).toBe(0);
  await scroll(source, middle);
  await expect(heading).toBeInViewport();
  await scroll(source, 999999);
  await expect.poll(() => distance(preview)).toBeLessThan(2);
});

test("图片延迟加载后重新定位，短源码根据光标跟随", async ({ page }) => {
  const source = page.locator(".editor textarea");
  const preview = page.locator(".editor article");
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/attachments/abc/content", async (route) => {
    await wait;
    await route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="1100"/>',
    });
  });
  await source.fill(
    "## 图片前\n\n![示例](/api/v1/attachments/abc/content)\n\n## 图片后\n\n末尾",
  );
  await page.getByText("分屏", { exact: true }).click();
  await source.focus();
  await source.press("Control+End");
  await source.press("x");
  release();
  await expect(preview.getByText("末尾x")).toBeInViewport();
  await expect.poll(() => top(preview)).toBeGreaterThan(500);
  await source.press("Control+Home");
  await expect.poll(() => top(preview)).toBe(0);
});

test("Mermaid 展开后源码和预览仍指向图表之后的章节", async ({ page }) => {
  const source = page.locator(".editor textarea");
  const preview = page.locator(".editor article");
  const graph =
    "```mermaid\nflowchart TD\nA-->B-->C-->D-->E-->F-->G-->H-->I-->J-->K-->L\n```\n\n";
  const prefix = "开头\n\n".repeat(12) + graph;
  await source.fill(prefix + "## 图后定位点\n\n" + "段落\n\n".repeat(40));
  await page.getByText("分屏", { exact: true }).click();
  const y = await source.evaluate(
    (el, n) =>
      n * parseFloat(getComputedStyle(el).lineHeight) +
      20 -
      el.clientHeight / 2,
    prefix.split("\n").length - 1,
  );
  await scroll(source, y);
  await preview
    .locator(".diagram img")
    .evaluate((img: HTMLImageElement) => img.decode());
  await expect(preview.getByText("图后定位点")).toBeInViewport();
  await expect
    .poll(async () => Math.abs((await top(source)) - y))
    .toBeLessThan(2);
  await scroll(preview, 0);
  await expect.poll(() => top(source)).toBe(0);
  await preview
    .getByText("图后定位点")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect
    .poll(async () => Math.abs((await top(source)) - y))
    .toBeLessThan(85);
});
