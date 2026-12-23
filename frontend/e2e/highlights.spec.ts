import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./session";
const headers = { "X-KnowTrace": "1" };
async function projectRoot(page: Page) {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  return "/api/v1/projects/" + project.id;
}
async function create(page: Page, title: string, content: string) {
  const res = await page.request.post(
    (await projectRoot(page)) + "/documents",
    { headers, data: { title, content } },
  );
  expect(res.ok()).toBeTruthy();
  return res.json();
}
const ranges = (page: Page, name = "knowtrace-search") =>
  page.evaluate(
    (key) => Array.from(CSS.highlights.get(key) ?? [], String),
    name,
  );
const search = (term: string) => "/#/search?q=" + encodeURIComponent(term);
test("高亮标题、摘要和正文，跨行内标签匹配，循环定位和清理", async ({
  page,
  context,
}) => {
  const term = "a+b";
  const doc = await create(
    page,
    "筛选示例 A+B",
    "段落\n\n".repeat(50) +
      "A+B 和 a+b\n\n- **A**+B\n\n| 字段 |\n| --- |\n| a+b |\n\n```txt\nA+B\n```\n\n```mermaid\nflowchart LR\nA[A+B] --> B\n```",
  );
  await page.goto(search(term));
  const hit = page.locator(".entryRow button").filter({ hasText: "筛选示例" });
  await expect(hit).toBeVisible();
  await expect.poll(() => ranges(page)).toEqual(["A+B", "A+B"]);
  await page.getByPlaceholder("按标签筛选").fill("不存在的标签");
  await expect.poll(() => ranges(page)).toEqual([]);
  await page.getByPlaceholder("按标签筛选").clear();
  await hit.click();
  await expect(page).toHaveURL("/#/doc/" + doc.id);
  const bar = page.getByRole("group", { name: "正文匹配" });
  await expect(bar).toContainText("1 / 5");
  expect(await ranges(page, "knowtrace-current")).toEqual(["A+B"]);
  expect(
    await page.locator("main").evaluate((el) => el.scrollTop),
  ).toBeGreaterThan(100);
  await page.getByLabel("上一个匹配").click();
  await expect(bar).toContainText("5 / 5");
  await page.getByLabel("下一个匹配").click();
  await expect(bar).toContainText("1 / 5");
  await page.getByLabel("下一个匹配").click();
  expect(await ranges(page, "knowtrace-current")).toEqual(["a+b"]);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.locator("article")).toBeVisible();
  expect(await ranges(other)).toEqual([]);
  await other.close();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  expect(await ranges(page)).toEqual([]);
  expect(await ranges(page, "knowtrace-current")).toEqual([]);
  await page.goBack();
  await expect(hit).toBeVisible();
  await page.goForward();
  await expect(bar).toContainText("1 / 5");
  await page
    .locator(".tree")
    .getByText("筛选示例 A+B", { exact: true })
    .click();
  await expect(bar).toHaveCount(0);
  expect(await ranges(page)).toEqual([]);
  expect(await ranges(page, "knowtrace-current")).toEqual([]);
  await page.goBack();
  await expect(bar).toContainText("1 / 5");
  await page.setViewportSize({ width: 375, height: 700 });
  await expect(bar).toBeInViewport();
  await page.getByLabel("关闭高亮").click();
  await expect(bar).toHaveCount(0);
});
test("仅标题命中、切换关键词及不支持 API 的浏览器", async ({ page }) => {
  await create(page, "仅标题关键词", "用于回退验证");
  await page.goto(search("仅标题"));
  await page.locator(".entryRow button").click();
  await expect(page.locator("article")).toBeVisible();
  expect(await ranges(page)).toEqual(["仅标题"]);
  await expect(page.locator(".search-position")).toHaveCount(0);
  await page.goto(search("回退验证"));
  await expect.poll(() => ranges(page)).toEqual(["回退验证"]);
  await page.addInitScript(() =>
    Object.defineProperty(CSS, "highlights", { value: undefined }),
  );
  await page.reload();
  await page.locator(".entryRow button").click();
  await expect(page.locator("article")).toContainText("用于回退验证");
  await expect(page.locator(".search-position,mark")).toHaveCount(0);
});
test("历史版本仅匹配展开的正文，切换版本后更新", async ({ page }) => {
  const title = "版本定位";
  const doc = await create(page, title, "历史命中 历史命中");
  const updated = await page.request.patch("/api/v1/documents/" + doc.id, {
    headers,
    data: {
      title,
      content: "历史命中",
      base_revision_id: doc.current_revision_id,
    },
  });
  expect(updated.ok()).toBeTruthy();
  await page.goto(search("历史命中"));
  await page.locator("main").getByRole("combobox").nth(1).click();
  await page
    .locator(".ant-select-item-option-content")
    .filter({ hasText: "历史版本" })
    .click();
  const previous = page
    .locator('[data-ui="search-result"]')
    .filter({ hasText: "R1" });
  await expect(previous.locator('[data-slot="result-kind"]')).toHaveText(
    "历史版本",
  );
  await expect(previous.locator('[data-slot="result-meta"]')).toContainText(
    "路径：根目录",
  );
  await previous.getByRole("button").click();
  await expect(page.locator(".search-position")).toContainText("1 / 2");
  expect(await ranges(page)).toHaveLength(2);
  await page.locator(".revision-list button").filter({ hasText: "R2" }).click();
  await expect(page.locator(".search-position")).toContainText("1 / 1");
  expect(await ranges(page)).toHaveLength(1);
});

test("备忘和附件名匹配，不标记项目标签", async ({ page }) => {
  const root = await projectRoot(page);
  const memo = await page.request.post(root + "/memos", {
    headers,
    data: { title: "备忘KT42", content: "验证kt42" },
  });
  expect(memo.ok()).toBeTruthy();
  const file = await page.request.post(root + "/attachments", {
    headers,
    multipart: {
      file: {
        name: "KT42.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("file"),
      },
    },
  });
  expect(file.ok()).toBeTruthy();
  await page.goto(search("kt42"));
  await expect(page.locator(".entryRow")).toHaveCount(2);
  await expect(page.locator('[data-slot="result-kind"]')).toHaveText([
    /备忘录|附件/,
    /备忘录|附件/,
  ]);
  await expect(page.locator('[data-slot="result-meta"]')).toHaveText([
    /^项目：[^：]+$/,
    /^项目：[^：]+$/,
  ]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(
          CSS.highlights.get("knowtrace-search") ?? [],
          (r) =>
            (r as Range).startContainer.parentElement?.closest(
              "[data-search-text]",
            )?.tagName,
        ).sort(),
      ),
    )
    .toEqual(["P", "P", "P", "SPAN", "SPAN"]);
});

test("多词与精确短语按正文顺序高亮并跳转", async ({ page }) => {
  const doc = await create(
    page,
    "原件回收说明",
    "附件和 base id，附件。base other id",
  );
  await page.goto(search('原件 "base id" 附件'));
  await expect
    .poll(() => ranges(page))
    .toEqual(["原件", "原件", "附件", "base id", "附件"]);
  await page.getByRole("button", { name: /原件回收说明/ }).click();
  await expect(page).toHaveURL("/#/doc/" + doc.id);
  await expect.poll(() => ranges(page, "knowtrace-current")).toEqual(["附件"]);
  await page.getByLabel("下一个匹配").click();
  await expect
    .poll(() => ranges(page, "knowtrace-current"))
    .toEqual(["base id"]);
});

test("文章标题和类型在前，未标注版本时仅展示项目和目录", async ({ page }) => {
  await create(page, "检索布局验证" + "LongTitle".repeat(9), "布局测试");
  await page.goto(search("检索布局验证"));
  const result = page.locator('[data-ui="search-result"]');
  await expect(
    result.locator('[data-slot="result-heading"] button'),
  ).toContainText("· R1");
  await expect(result.locator('[data-slot="result-kind"]')).toHaveText("文章");
  await expect(result.locator('[data-slot="result-meta"] > span')).toHaveText([
    /^项目：.+/,
    "路径：根目录",
  ]);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await result.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.getBoundingClientRect().right <= innerWidth,
      ),
    ).toBe(true);
  }
});
