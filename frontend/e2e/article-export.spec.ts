import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { signIn } from "./session";

const headers = { "X-KnowTrace": "1" };
const api = "/api/v1/";

/** 使用独立空间和真实修订，避免改变其他测试所在空间的分享开关。 */
async function setup(page: Page, name: string) {
  await signIn(page);
  async function create(path: string, data: object) {
    const response = await page.request.post(api + path, { headers, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  const space = await create("workspaces", { name });
  const path = api + "workspaces/" + space.id;
  const project = await create("workspaces/" + space.id + "/projects", {
    name: "研发资料",
  });
  const root = "projects/" + project.id + "/";
  const doc = await create(root + "documents", {
    title: "通用日志设计规范",
    content: "第一版正文",
    tags: ["规范"],
  });
  const draft = await create(root + "documents", {
    title: "实现详解",
    content: "草稿",
    status: "draft",
  });
  return { create, path, root, doc, draft };
}

/** 通过文章定位新建项目，然后返回该项目的知识库列表。 */
async function library(page: Page, id: string) {
  await page.goto("/#/doc/" + id);
  await expect(page.locator("main article")).toBeVisible();
  await page.locator('[data-ui="open-library"]').click();
}

test("列表菜单按行操作，保留原生菜单、分享确认和当前修订", async ({ page }) => {
  const { path, doc } = await setup(page, "单篇下载与分享");
  await page.request.put(path + "/sharing", {
    headers,
    data: { enabled: true },
  });
  await library(page, doc.id);
  const row = page
    .locator('[data-ui="article-row"]')
    .filter({ hasText: doc.title });
  const title = row.locator('[data-slot="article-title"]');
  const menu = page.locator('[data-ui="article-menu"]');
  await expect(page.locator('[data-ui="export-project"]')).toBeVisible();
  await row.click({ button: "right" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "编辑",
    "分享",
    "下载文章",
  ]);
  await page.keyboard.press("Escape");
  await expect(title).toBeFocused();
  await title.press("Shift+F10");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(
    "固定分享《通用日志设计规范》R1",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  const other = page
    .locator('[data-ui="article-row"]')
    .filter({ hasText: "实现详解" });
  await other.locator('[data-ui="article-more"]').click();
  await expect(menu.getByRole("menuitem")).toHaveText(["编辑", "下载文章"]);
  await title.click({ button: "right" });
  await expect(menu).toHaveAttribute("aria-label", doc.title + "的操作");
  const download = page.waitForEvent("download");
  await menu.getByText("下载文章").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(doc.title + "-R1.md");
  expect(await readFile(await file.path(), "utf8")).toBe(doc.content);
  await expect(page).toHaveURL(/#\/library$/);
  await expect(menu).toHaveCount(0);
  await title.evaluate((node) =>
    window.getSelection()?.selectAllChildren(node),
  );
  const native = await title.evaluate((node) =>
    node.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    ),
  );
  expect(native).toBe(true);
  await title.evaluate(() => window.getSelection()?.removeAllRanges());
  const response = await page.request.patch(api + "documents/" + doc.id, {
    headers,
    data: {
      title: doc.title,
      content: "新正文",
      base_revision_id: doc.current_revision_id,
    },
  });
  expect(response.ok()).toBeTruthy();
  await row.click({ button: "right" });
  await menu.getByText("下载文章").click();
  await expect(
    page.getByText(/文章已更新，请核对最新修订后重新下载/),
  ).toBeVisible();
  await expect(row).toContainText("R2");
  await title.click();
  const again = page.waitForEvent("download");
  await page.locator('[data-ui="download-article"]').click();
  expect((await again).suggestedFilename()).toBe(doc.title + "-R2.md");
});

test("阅读页下载含附件的文章时自动保存为 ZIP", async ({ page }) => {
  const { root, create } = await setup(page, "单篇离线阅读");
  const upload = await page.request.post(api + root + "attachments", {
    headers,
    multipart: {
      file: {
        name: "说明.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("附件内容"),
      },
    },
  });
  expect(upload.ok()).toBeTruthy();
  const { url } = await upload.json();
  const doc = await create(root + "documents", {
    title: "部署说明",
    content: "[附件](" + url + ")",
  });
  await page.goto("/#/doc/" + doc.id);
  const download = page.waitForEvent("download");
  await page.locator('[data-ui="download-article"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("部署说明-R1.zip");
  expect((await readFile(await file.path())).subarray(0, 4)).toEqual(
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  );
  // 切换至未声明下载能力的服务，列表及阅读页都不能回退到整项目导出。
  await page.route("**/api/v1/capabilities", async (route) => {
    const response = await route.fetch();
    const capabilities = await response.json();
    delete capabilities.document_export;
    await route.fulfill({ response, json: capabilities });
  });
  const loaded = page.waitForResponse("**/api/v1/capabilities");
  await page.reload();
  await loaded;
  await expect(page.locator("main article")).toBeVisible();
  await expect(page.locator('[data-ui="download-article"]')).toHaveCount(0);
  await page.locator('[data-ui="open-library"]').click();
  const row = page
    .locator('[data-ui="article-row"]')
    .filter({ hasText: doc.title });
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem")).toHaveText(["编辑"]);
  await page.locator("main h1").click();
  await expect(page.locator('[data-ui="article-menu"]')).toHaveCount(0);
});

test("普通所有者保留单篇下载和导入，编辑者与只读不能导出", async ({
  page,
  browser,
  baseURL,
}) => {
  const { create, path, doc } = await setup(page, "下载权限边界");
  const account = { username: "资料维护人", password: "viewer-password" };
  await create("users", account);
  const member = await browser.newPage({
    baseURL,
    hasTouch: true,
    viewport: { width: 900, height: 850 },
  });
  await member.request.post(api + "auth/login", { headers, data: account });
  for (const role of ["owner", "editor", "viewer"]) {
    const grant = await page.request.put(path + "/members", {
      headers,
      data: { username: account.username, role },
    });
    expect(grant.ok()).toBeTruthy();
    await member.goto("/#/library");
    await member.reload();
    const row = member
      .locator('[data-ui="article-row"]')
      .filter({ hasText: doc.title });
    await expect(row).toBeVisible();
    await expect(member.locator('[data-ui="export-project"]')).toHaveCount(0);
    await expect(member.getByText("导入 Markdown")).toHaveCount(
      role === "viewer" ? 0 : 1,
    );
    const more = row.locator('[data-ui="article-more"]');
    if (role === "viewer") {
      await expect(more).toHaveCount(0);
      await row.click({ button: "right" });
      await expect(member.locator('[data-ui="article-menu"]')).toHaveCount(0);
    } else {
      await expect(more).toHaveCSS("opacity", "1");
      await more.tap();
      const menu = member.locator('[data-ui="article-menu"]');
      await expect(menu.getByRole("menuitem")).toHaveText(
        role === "owner" ? ["编辑", "下载文章"] : ["编辑"],
      );
      if (role === "editor") {
        await menu.getByText("编辑").click();
        await expect(member).toHaveURL(new RegExp("#/edit/" + doc.id + "$"));
      } else await member.keyboard.press("Escape");
    }
  }
  await member.close();
});
