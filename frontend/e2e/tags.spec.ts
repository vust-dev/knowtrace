import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("新建和编辑文章时优先复用当前项目标签，仍可创建新标签", async ({
  page,
}) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const loaded = page.waitForResponse(/\/projects\/[^/]+\/documents$/);
  await page.goto("/#/new");
  const url = (await loaded).url();
  const seed = await page.request.post(url, {
    headers,
    data: {
      title: "标签推荐示例",
      content: "正文",
      tags: ["RustDesk", "Prune", "Rust"],
    },
  });
  expect(seed.ok()).toBeTruthy();
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const other = await page.request.post(
    "/api/v1/workspaces/" + space.id + "/projects",
    {
      headers,
      data: { name: "标签隔离测试" },
    },
  );
  expect(other.ok()).toBeTruthy();
  const foreign = await page.request.post(
    "/api/v1/projects/" + (await other.json()).id + "/documents",
    {
      headers,
      data: { title: "其他项目标签", content: "正文", tags: ["Ruby"] },
    },
  );
  expect(foreign.ok()).toBeTruthy();
  await page.reload();
  await page.getByPlaceholder("输入知识标题").fill("测试标签补全");
  const tags = page.locator('[data-ui="knowledge-tags"]');
  const input = tags.locator("input");
  const menu = page.locator(".ant-select-dropdown:visible");
  const choices = menu.locator(".ant-select-item-option-content");
  await input.click();
  await expect(input).toHaveAttribute("autocomplete", "off");
  await expect(input).toHaveAttribute("data-bwignore", "true");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await expect(tags.locator(".anticon-search, .anticon-down")).toHaveCount(0);
  await input.fill("Ru");
  await expect(choices).toHaveText([
    "Rust",
    "RustDesk",
    "Prune",
    "＋ 创建标签「Ru」",
  ]);
  await input.press("Escape");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await input.fill("ru");
  await choices.first().click();
  await tags.locator(".ant-select-selection-item-remove").click();
  await input.fill("ru");
  await input.press("ArrowDown");
  // 等待组件的 250ms 连续按键防误删保护结束。
  await input.press("Enter", { delay: 300 });
  await expect(tags).toContainText("RustDesk");
  await expect(input).toHaveValue("");
  await input.press("Backspace");
  await expect(tags).not.toContainText("RustDesk");
  await input.fill(" RUST ");
  await expect(choices.first()).toHaveText("Rust");
  await input.press("Enter");
  await expect(tags).toContainText("Rust");
  await input.fill("rust");
  await expect(menu).toContainText("已添加该标签");
  await input.fill("字".repeat(33));
  await expect(menu).toContainText("标签不能超过 32 个字符");
  await input.fill("中文");
  await input.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    isComposing: true,
    keyCode: 229,
  });
  await expect(input).toHaveValue("中文");
  await input.press("Enter");
  await page.locator("textarea").fill("测试正文");
  const save = page.getByText("保存版本", { exact: true });
  await save.click();
  await expect(page.locator("article")).toContainText("测试正文");
  const readTags = async () =>
    (await (await page.request.get(url)).json()).find(
      (doc: { title: string }) => doc.title === "测试标签补全",
    ).tags;
  expect(await readTags()).toEqual(["Rust", "中文"]);
  await page.locator("button").filter({ hasText: "编辑" }).click();
  await input.fill("Ru");
  await expect(choices).toHaveText(["RustDesk", "Prune", "＋ 创建标签「Ru」"]);
  await menu.locator('[data-ui="create-tag"]').click();
  await save.click();
  await expect(page.locator("article")).toContainText("测试正文");
  expect(await readTags()).toEqual(["Rust", "中文", "Ru"]);
});
