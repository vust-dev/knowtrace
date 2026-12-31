import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./session";

/** 每个场景用独立项目，复用真实授权、列表查询和阅读页。 */
async function prepare(page: Page, name: string) {
  await signIn(page);
  await page.setViewportSize({ width: 1642, height: 793 });
  async function create(path: string, data: object) {
    const response = await page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data,
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  const space = await create("workspaces", { name });
  const project = await create("workspaces/" + space.id + "/projects", {
    name: "知识目录验收",
  });
  const root = "projects/" + project.id + "/";
  const base = await create(root + "folders", { name: "技术规范" });
  const folder = await create(root + "folders", {
    name: "服务端",
    parent_id: base.id,
  });
  const article = await create(root + "documents", {
    title: "RPC 接口契约",
    content: "正式版本",
    folder_id: folder.id,
  });
  await create(root + "documents", {
    title: "迁移说明",
    status: "draft",
    folder_id: folder.id,
  });
  await create(root + "documents", {
    title: "归档契约",
    status: "archived",
    folder_id: folder.id,
  });
  await create(root + "documents", { title: "项目导航" });
  await page.goto("/#/doc/" + article.id);
  await expect(page.locator("article")).toContainText("正式版本");
  await page.locator('[data-ui="open-library"]').click();
  const catalog = page.locator('[data-page="catalog"]');
  const input = catalog.getByLabel("查找目录或文章标题");
  const open = page.getByRole("button", { name: "打开目录全景视图" });
  const tree = page.locator('[data-ui="knowledge-tree"]');
  return { article, folder, root, open, catalog, input, tree, space, create };
}

test("目录入口、查找与状态同步，阅读返回保留结果和焦点", async ({ page }) => {
  const { open, catalog, input, tree, article } = await prepare(
    page,
    "全景视图查找",
  );
  await expect(open).toHaveCSS("color", "rgb(5, 119, 96)");
  await expect(open.locator("svg")).toHaveCount(0);
  await open.hover();
  await expect(open).toHaveCSS("cursor", "pointer");
  await expect(open).toHaveCSS("text-decoration-line", "underline");
  await open.press("Enter");
  await expect(page).toHaveURL(/#\/catalog$/);
  await expect(open).toHaveCSS("font-weight", "700");
  const names = catalog.locator('[data-slot="name"]');
  await expect(names).toHaveText(["技术规范", "项目导航"]);
  await catalog.getByText("全部展开").click();
  await expect(names).toHaveText([
    "技术规范",
    "服务端",
    "RPC 接口契约",
    "迁移说明",
    "项目导航",
  ]);
  await expect(tree).not.toContainText("服务端");
  await expect(catalog.locator('[data-slot="count"]')).toHaveText(["2", "2"]);
  await input.fill("  rpc ");
  await expect(catalog.locator("mark")).toHaveText("RPC");
  await expect(names).toHaveText(["技术规范", "服务端", "RPC 接口契约"]);
  const row = catalog.locator('[data-ui="catalog-article"]').first();
  await expect(row).toContainText("R1");
  await row.getByRole("button").click();
  await expect(page).toHaveURL(new RegExp("#/doc/" + article.id + "$"));
  await expect(page.locator("article")).toContainText("正式版本");
  await page.goBack();
  await expect(input).toHaveValue("  rpc ");
  await expect(row.getByRole("button")).toBeFocused();
  await input.fill("服务端");
  await expect(names).toHaveText([
    "技术规范",
    "服务端",
    "RPC 接口契约",
    "迁移说明",
  ]);
  await catalog.locator('[data-ui="filter-knowledge-tree"]').click();
  await page.getByLabel("已归档", { exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(names.last()).toHaveText("归档契约");
  await page.locator('aside [aria-label="全部展开"]').click();
  await expect(tree).toContainText("归档契约");
  await catalog.getByText("全部折叠").click();
  await expect(names).toHaveText(["技术规范"]);
  await expect(tree).toContainText("服务端");
  await open.click();
  await expect(input).toHaveValue("服务端");
  await input.fill("不存在的文章");
  await catalog.getByText("清空查找").click();
  await expect(names).toHaveCount(6);
  await page.setViewportSize({ width: 390, height: 820 });
  await expect
    .poll(() =>
      catalog
        .locator("th")
        .first()
        .evaluate((el) => el.clientWidth),
    )
    .toBeGreaterThan(240);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await page.reload();
  await expect(catalog).toBeVisible();
  await expect(page).toHaveURL(/#\/catalog$/);
});

test("切换全景视图先保存编辑输入，新建草稿可以取消离开", async ({ page }) => {
  const { article, open, catalog } = await prepare(page, "全景视图草稿");
  await page.goto("/#/edit/" + article.id);
  await page.locator("textarea").fill("防抖期间的编辑");
  await open.click();
  await expect(catalog).toBeVisible();
  await page.goto("/#/edit/" + article.id);
  await expect(page.locator("textarea")).toHaveValue("防抖期间的编辑");
  await page.route("**/documents/" + article.id + "/draft**", (route) =>
    route.fulfill({ status: 500, json: { message: "失败" } }),
  );
  await page.locator("textarea").fill("保存失败的修改");
  await open.click();
  await expect(page.getByText(/保存失败，请保留本机内容/)).toBeVisible();
  await expect(page.locator("textarea")).toHaveValue("保存失败的修改");
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("保留草稿测试");
  await open.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "继续编辑" })
    .click();
  await expect(page.getByPlaceholder("输入知识标题")).toHaveValue(
    "保留草稿测试",
  );
  await open.click();
  await page.getByRole("dialog").getByText("保留草稿", { exact: true }).click();
  await expect(catalog).toBeVisible();
});

test("目录刷新失败后可重试，权限撤销后清除两侧旧结果", async ({ page }) => {
  const { root, open, catalog, input, tree } = await prepare(
    page,
    "全景视图权限",
  );
  await open.click();
  await input.fill("RPC");
  await expect(catalog.locator("mark")).toBeVisible();
  const refresh = page.locator('[data-ui="refresh-knowledge-tree"]');
  const path = "**/" + root + "documents";
  await page.route(path, (route) => route.fulfill({ status: 500, json: {} }), {
    times: 1,
  });
  await refresh.click();
  await page
    .locator("main")
    .getByRole("button", { name: /重\s*试/ })
    .click();
  await expect(input).toHaveValue("RPC");
  await page.route(path, (route) => route.fulfill({ status: 403, json: {} }));
  await refresh.click();
  await expect(page.locator("main")).toContainText("资源不存在或无权访问");
  await expect(tree).not.toContainText("技术规范");
  await expect(catalog).toHaveCount(0);
});

test("五千篇文章只渲染视口附近的行，查找不读取正文，返回与清空恢复滚动", async ({
  page,
}) => {
  const { open, catalog, input, folder, root } = await prepare(
    page,
    "全景视图大目录",
  );
  const children = Array.from({ length: 100 }, (_, i) => ({
    id: "group-" + i,
    name: "子目录 " + i,
    parent_id: folder.id,
    sort_order: i,
  }));
  const docs = Array.from({ length: 5000 }, (_, i) => ({
    id: "sample-" + i,
    title: "RPC 规范 " + i,
    folder_id: children[Math.floor(i / 50)].id,
    sort_order: i,
    status: "active",
    tags: [],
    revision_number: 1,
    updated_at: "2026-12-01T00:00:00Z",
  }));
  // 只扩充两份列表，阅读和授权流程仍由真实服务处理。
  for (const [path, items] of [
    ["folders", children],
    ["documents", docs],
  ] as const) {
    await page.route("**/" + root + path, async (route) => {
      const response = await route.fetch();
      const list = await response.json();
      await route.fulfill({ response, json: [...list, ...items] });
    });
  }
  const requests: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("/api/v1/") &&
      /\/documents(?:\/|$)|\/folders$/.test(request.url())
    )
      requests.push(request.url());
  });
  await open.press("Space");
  await expect(catalog).toContainText("共 5003 篇文章");
  const scroll = catalog.locator('[data-ui="catalog-scroll"]');
  const rows = scroll.locator("tbody tr[data-index]");
  const before = requests.length;
  await catalog.getByText("全部展开").click();
  await expect(scroll.getByRole("table")).toHaveAttribute(
    "aria-rowcount",
    "5106",
  );
  expect(await rows.count()).toBeLessThan(50);
  await scroll.evaluate((el) => {
    el.scrollTop = 8800;
  });
  await expect(rows.first()).toHaveAttribute("data-index", "194");
  await input.pressSequentially("RPC");
  await expect(catalog).toContainText("共 5001 篇文章");
  await rows.first().getByRole("button").press("End");
  const target = catalog.getByRole("button", { name: /RPC 接口契约/ });
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  expect(requests.length).toBe(before);
  const top = await scroll.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(200000);
  await target.click();
  await expect(page.locator("article")).toContainText("正式版本");
  await page.goBack();
  await expect(target).toBeFocused();
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(top);
  await input.press("Escape");
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(8800);
  await expect(rows.first()).toHaveAttribute("data-index", "194");
});

test("切换项目和只读账号时隔离查找条件，读者可以查看长标题和阅读文章", async ({
  page,
}) => {
  const { space, create, open, catalog, input, article, root } = await prepare(
    page,
    "全景视图隔离",
  );
  await create("workspaces/" + space.id + "/projects", { name: "空白项目" });
  const title = "技术契约".repeat(20) + "详细说明";
  await create(root + "documents", { title });
  await page.reload();
  await open.click();
  await input.fill("迁移");
  await page.getByRole("combobox", { name: "项目", exact: true }).click();
  await page.locator(".ant-select-item-option").getByText("空白项目").click();
  await expect(page.locator("main")).toContainText("空白项目");
  await open.click();
  await expect(input).toHaveValue("");
  await expect(catalog).toContainText("创建第一篇知识");
  await page.goBack();
  await page.goBack();
  await expect(input).toHaveValue("迁移");
  const headers = { "X-KnowTrace": "1" };
  const data = { username: "全景目录读者", password: "viewer-password" };
  await create("users", data);
  const granted = await page.request.put(
    "/api/v1/workspaces/" + space.id + "/members",
    { headers, data: { username: data.username, role: "viewer" } },
  );
  expect(granted.ok()).toBeTruthy();
  await page.goto("about:blank");
  await page.context().clearCookies();
  expect(
    (await page.request.post("/api/v1/auth/login", { headers, data })).ok(),
  ).toBeTruthy();
  await page.goto("/#/doc/" + article.id);
  await expect(page.locator("article")).toContainText("正式版本");
  await open.click();
  await expect(input).toHaveValue("");
  await expect(page.getByTitle("新建目录")).toHaveCount(0);
  await expect(catalog.locator('[draggable="true"]')).toHaveCount(0);
  await catalog.getByRole("button", { name: title }).focus();
  await expect(page.getByRole("tooltip")).toHaveText(title);
  await input.fill("rpc");
  await catalog.locator('[data-ui="catalog-article"] button').click();
  await expect(page.locator("article")).toContainText("正式版本");
});

test("阅读期间文章被删除，返回时更新计数并聚焦最近的可见目录", async ({
  page,
}) => {
  const { open, catalog, input, article } = await prepare(
    page,
    "全景视图返回定位",
  );
  await open.click();
  await input.fill("服务端");
  await catalog
    .locator('[data-ui="catalog-article"]')
    .first()
    .getByRole("button")
    .click();
  await expect(page.locator("article")).toContainText("正式版本");
  const response = await page.request.delete(
    "/api/v1/documents/" + article.id,
    { headers: { "X-KnowTrace": "1" } },
  );
  expect(response.ok()).toBeTruthy();
  await page.goBack();
  await expect(input).toHaveValue("服务端");
  await expect(catalog.getByRole("button", { name: /服务端/ })).toBeFocused();
  await expect(catalog).not.toContainText("RPC 接口契约");
  await expect(catalog).toContainText("共 1 篇文章");
});

/** 面包屑按目录编号定位，定位条目和普通入口各自保留浏览位置。 */
test("文章路径定位同名目录、同级文章和根目录，保留历史与状态筛选", async ({
  page,
}) => {
  const { catalog, article, root, create, open } = await prepare(
    page,
    "文章路径定位",
  );
  const other = await create(root + "folders", { name: "客户端" });
  const duplicate = await create(root + "folders", {
    name: "服务端",
    parent_id: other.id,
  });
  await create(root + "documents", {
    title: "另一篇契约",
    folder_id: duplicate.id,
  });
  await page.goto("/#/doc/" + article.id);
  const path = page.locator('[data-ui="article-breadcrumb"]');
  await expect(path.getByRole("button")).toHaveText(["技术规范", "服务端"]);
  await expect(path.locator('[aria-current="page"]')).toHaveText(
    "RPC 接口契约",
  );
  const parent = path.getByRole("button", { name: "服务端" });
  await expect(parent).toHaveAttribute("title", "打开知识目录");
  await expect(parent).toHaveCSS("color", "rgb(5, 119, 96)");
  await expect(parent).toHaveCSS("text-decoration-line", "none");
  await parent.hover();
  await expect(parent).toHaveCSS("text-decoration-line", "underline");
  await parent.click();
  const source = catalog.getByRole("button", { name: "RPC 接口契约" });
  const markedArticles = catalog.locator(
    '[data-ui="catalog-article"][data-location]',
  );
  const target = catalog.locator('[data-location="folder"] button');
  await expect(target).toContainText("服务端");
  await expect(target).toHaveAttribute("aria-expanded", "true");
  await expect(target).not.toBeFocused();
  const tooltip = page.getByRole("tooltip").filter({ hasText: "服务端" });
  await expect(tooltip).toBeHidden();
  await target.hover();
  await expect(tooltip).toBeVisible();
  await expect(source).toBeVisible();
  await expect(markedArticles).toHaveCount(0);
  await expect(catalog.getByText("迁移说明")).toBeVisible();
  await expect(catalog.getByText("归档契约")).toHaveCount(0);
  await expect(catalog.getByRole("button", { name: /客户端/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.goBack();
  await expect(page).toHaveURL(new RegExp("#/doc/" + article.id + "$"));
  await path.getByRole("button", { name: "技术规范" }).press("Enter");
  await expect(target).toContainText("技术规范");
  await expect(target).not.toBeFocused();
  await expect(source).toBeVisible();
  await catalog.getByText("项目导航").click();
  await path.getByRole("button", { name: "知识目录", exact: true }).click();
  const rootArticle = catalog.getByRole("button", { name: "项目导航" });
  await expect(rootArticle).toBeInViewport();
  await expect(rootArticle).not.toBeFocused();
  await expect(markedArticles).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await page.goBack();
  await open.click();
  await expect(catalog).toBeVisible();
  await expect(source).toHaveCount(0);
  await expect(
    catalog.getByRole("button", { name: /技术规范/ }),
  ).toHaveAttribute("aria-expanded", "false");
});

/** 前面的目录远超虚拟列表渲染范围，仍须滚动到真实目标且保留同级文章。 */
test("从面包屑跳到视口外的目录并查看同级文章", async ({ page }) => {
  const { root, article, catalog } = await prepare(page, "全景视图远端定位");
  const folders = Array.from({ length: 120 }, (_, i) => ({
    id: "folder-" + i,
    name: "其他目录 " + i,
    parent_id: null,
    sort_order: i,
  }));
  const docs = folders.map((f, i) => ({
    ...article,
    id: "article-" + i,
    title: "其他文章 " + i,
    folder_id: f.id,
  }));
  for (const [path, items] of [
    ["folders", folders],
    ["documents", docs],
  ] as const) {
    await page.route("**/" + root + path, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: [...items, ...(await response.json())],
      });
    });
  }
  await page.goto("/#/doc/" + article.id);
  await page
    .locator('[data-ui="article-breadcrumb"]')
    .getByRole("button", { name: "服务端" })
    .click();
  const destination = catalog.locator('[data-location="folder"] button');
  await expect(destination).toBeInViewport({ ratio: 1 });
  await expect(destination).not.toBeFocused();
  await expect(
    catalog.getByText("RPC 接口契约", { exact: true }),
  ).toBeInViewport({
    ratio: 1,
  });
  await expect(catalog.getByText("迁移说明")).toBeInViewport();
  expect(
    await catalog
      .locator('[data-ui="catalog-scroll"]')
      .evaluate((el) => el.scrollTop),
  ).toBeGreaterThan(4000);
});
