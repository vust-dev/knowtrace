import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./session";

/** 通过独立的 HTTP 请求模拟另一端提交，避免触发阅读页自身的缓存更新。 */
async function openArticle(page: Page, name: string) {
  await signIn(page);
  const api = "/api/v1/";
  const headers = { "X-KnowTrace": "1" };
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const [project] = await (
    await page.request.get(api + "workspaces/" + space.id + "/projects")
  ).json();
  const root = api + "projects/" + project.id + "/";
  const folder = await (
    await page.request.post(root + "folders", {
      headers,
      data: { name: name + "目录" },
    })
  ).json();
  const title = name + "文章";
  const body = "阅读位置占位段落。\n\n".repeat(40);
  const article = await (
    await page.request.post(root + "documents", {
      headers,
      data: { title, content: "初始正文\n\n" + body, folder_id: folder.id },
    })
  ).json();
  const path = api + "documents/" + article.id;
  const url = "/#/doc/" + article.id;
  const refresh = page.getByRole("button", { name: "刷新知识目录" });
  await page.goto(url);
  await expect(page.locator("article")).toContainText("初始正文");
  let base = article.current_revision_id;
  /** 用上一笔成功提交的修订作为基准，保留未指定的目录和标题。 */
  async function update(content: string, fields: object = {}) {
    const response = await page.request.patch(path, {
      headers,
      data: {
        title,
        content: content + "\n\n" + body,
        folder_id: folder.id,
        base_revision_id: base,
        ...fields,
      },
    });
    expect(response.ok()).toBeTruthy();
    base = (await response.json()).current_revision_id;
  }
  return { article, path, headers, title, url, refresh, update, space };
}

test("仅修改正文也能一键刷新最新版，保留目录定位和阅读位置", async ({
  page,
}) => {
  const { refresh, update, title, url } = await openArticle(page, "正文刷新");
  const main = page.locator("main");
  const selected = page.locator(".tree .ant-tree-node-selected");
  await expect(selected).toHaveText(title);
  await main.evaluate((el) => {
    el.scrollTop = 400;
  });
  await update("其他端提交的正文");
  await refresh.click();
  await expect(main.locator("article")).toContainText("其他端提交的正文");
  await expect(main).toContainText("R2");
  await expect(main).not.toContainText("初始正文");
  await expect(selected).toHaveText(title);
  await expect(page).toHaveURL(url);
  expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(350);
  await update("再次更新", {
    title: "新的阅读标题",
    status: "archived",
    tags: ["复核"],
  });
  await refresh.click();
  await expect(main.locator("h1")).toHaveText("新的阅读标题");
  await expect(selected.locator(".tree-label")).toHaveText("新的阅读标题");
  await expect(selected.locator('[data-temporary="true"]')).toHaveText(
    "临时 · 已归档",
  );
  await expect(main).toContainText("已归档");
  await expect(main).toContainText("复核");
  await expect(main).toContainText("R3");
  // 外部关联可以独立变更，不能以修订号没变为由跳过详情。
  await update("再次更新", {
    title: "新的阅读标题",
    links: [{ name: "关联契约", url: "https://example.org/contract" }],
  });
  await refresh.click();
  await expect(main.getByRole("link", { name: "关联契约" })).toBeVisible();
  await expect(main).toContainText("R3");
});

test("固定修订保持原文，刷新历史页同步修订与操作记录", async ({ page }) => {
  const { article, url, update, refresh, path, headers } = await openArticle(
    page,
    "历史刷新",
  );
  const pinned = url + "?revision=" + article.current_revision_id;
  await page.goto(pinned);
  await expect(page.getByText("固定版本 · 只读")).toBeVisible();
  await update("修订二", { title: "跨端修订二" });
  await refresh.click();
  await expect(page.locator(".tree")).toContainText("跨端修订二");
  await expect(page).toHaveURL(pinned);
  await expect(page.locator("article")).toContainText("初始正文");
  await page.goto("/#/history/" + article.id);
  const rows = page.locator(".revision-list tbody tr");
  await expect(rows).toHaveCount(2);
  await page.getByRole("tab", { name: "操作记录" }).click();
  const events = page.locator('[data-slot="activity"]');
  await expect(events).toHaveCount(2);
  await update("修订三");
  await refresh.click();
  await expect(events).toHaveCount(3);
  await page.getByRole("tab", { name: "版本历史" }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("R3");
  await page.goto(pinned);
  await expect(page.locator("article")).toContainText("初始正文");
  expect((await page.request.delete(path, { headers })).ok()).toBeTruthy();
  await refresh.click();
  await expect(page.locator("main")).toContainText("资源不存在或无权访问");
  await expect(page.locator("article")).toHaveCount(0);
});

test("编辑已有文章时只刷新目录，不重新加载草稿或修改基准", async ({ page }) => {
  const { path, refresh, update } = await openArticle(page, "编辑刷新");
  await page
    .locator("main button")
    .filter({ hasText: /^编辑$/ })
    .click();
  const title = page.getByPlaceholder("输入知识标题");
  const content = page.getByPlaceholder(/使用 Markdown 记录知识/);
  await title.fill("正在编辑的标题");
  await content.fill("个人未提交的内容");
  await update("其他端已保存", { title: "其他端的新标题" });
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && new URL(r.url()).pathname === path)
      requests.push(r.url());
  });
  await refresh.click();
  await expect(page.locator(".tree")).toContainText("其他端的新标题");
  await expect(refresh).toBeEnabled();
  await expect(title).toHaveValue("正在编辑的标题");
  await expect(content).toHaveValue("个人未提交的内容");
  expect(requests).toEqual([]);
});

test("详情请求慢时等待，短暂失败可重试，失去权限后隐藏旧正文", async ({
  page,
}) => {
  const { refresh, path, update } = await openArticle(page, "异常刷新");
  const main = page.locator("main");
  await update("重试后的正文", { title: "等待查询结束" });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**" + path,
    async (route) => {
      await gate;
      await route.abort();
    },
    { times: 1 },
  );
  await refresh.click();
  await expect(page.locator(".tree")).toContainText("等待查询结束");
  await expect(refresh).toBeDisabled();
  release();
  await expect(page.getByText(/刷新失败，请重试/)).toBeVisible();
  await refresh.click();
  await expect(main.locator("article")).toContainText("重试后的正文");
  await page.route("**" + path, (route) =>
    route.fulfill({ status: 403, json: { message: "无权访问" } }),
  );
  await refresh.click();
  await expect(main).toContainText("资源不存在或无权访问");
  await expect(main).not.toContainText("重试后的正文");
  await expect(page.locator(".tree")).not.toContainText("等待查询结束");
});

test("成员被移除后刷新，目录和阅读区不再展示已失权的文章", async ({
  page,
  browser,
  baseURL,
}) => {
  const { space, headers, title, url } = await openArticle(page, "权限刷新");
  const account = { username: "刷新权限读者", password: "viewer-password" };
  const created = await page.request.post("/api/v1/users", {
    headers,
    data: account,
  });
  expect(created.ok()).toBeTruthy();
  /** 用所有者账号改变同一空间的授权，保留读者的原有浏览器会话。 */
  async function grant(role: "viewer" | "remove") {
    const result = await page.request.put(
      "/api/v1/workspaces/" + space.id + "/members",
      {
        headers,
        data: { username: account.username, role },
      },
    );
    expect(result.ok()).toBeTruthy();
  }
  await grant("viewer");
  const reader = await browser.newPage({ baseURL });
  try {
    const login = await reader.request.post("/api/v1/auth/login", {
      headers,
      data: account,
    });
    expect(login.ok()).toBeTruthy();
    await reader.goto(url);
    await expect(reader.locator("article")).toContainText("初始正文");
    await expect(reader.locator(".tree")).toContainText(title);
    await grant("remove");
    await reader.getByRole("button", { name: "刷新知识目录" }).click();
    await expect(reader.locator("main")).toContainText("资源不存在或无权访问");
    await expect(reader.locator("article")).toHaveCount(0);
    await expect(reader.locator(".tree")).not.toContainText(title);
  } finally {
    await reader.close();
  }
});
