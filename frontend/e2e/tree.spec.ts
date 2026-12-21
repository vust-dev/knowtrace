import { expect, test } from "@playwright/test";
import { showEmptyFolders, signIn } from "./session";

test("目录按项目记忆，搜索和引用自动定位深层文章", async ({ page }) => {
  await signIn(page);
  const post = async (path: string, data: object) => {
    const response = await page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data,
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const space = await post("workspaces", { name: "目录测试空间" });
  const projects = "workspaces/" + space.id + "/projects";
  const a = await post(projects, { name: "目录甲" });
  const b = await post(projects, { name: "目录乙" });
  const root = "projects/" + a.id + "/";
  const parent = await post(root + "folders", { name: "产品" });
  const child = await post(root + "folders", {
    name: "设计",
    parent_id: parent.id,
  });
  const target = await post(root + "documents", {
    title: "定位目标文章",
    folder_id: child.id,
  });
  for (let i = 0; i < 20; i++)
    await post(root + "documents", {
      title: "其他文档" + i,
      folder_id: child.id,
    });
  const entry = await post(root + "documents", {
    title: "入口文章",
    content: "[查看详情](/#/doc/" + target.id + ")",
  });
  const other = await post("projects/" + b.id + "/folders", {
    name: "独立目录",
  });
  await post("projects/" + b.id + "/documents", {
    title: "乙文章",
    folder_id: other.id,
  });
  await page.goto("/#/doc/" + entry.id);
  const tree = page.locator(".tree");
  const nested = tree.getByText("定位目标文章");
  const toggle = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await expect(tree.getByText("入口文章")).toBeVisible();
  await expect(tree.getByText("设计")).toBeHidden();
  await toggle("全部展开");
  await expect(nested).toBeVisible();
  await showEmptyFolders(page);
  // 模拟其他客户端写入，刷新后保留展开分支和当前文章。
  await post(root + "folders", { name: "其他端目录" });
  await post(root + "documents", { title: "其他端文章", folder_id: child.id });
  await toggle("刷新知识目录");
  await expect(tree.getByText("其他端目录")).toBeVisible();
  await expect(tree.getByText("其他端文章")).toBeVisible();
  await expect(nested).toBeVisible();
  await expect(page.locator("article a")).toHaveText("查看详情");
  const choose = async (name: string) => {
    await page.getByRole("combobox", { name: "项目", exact: true }).click();
    await page
      .locator(".ant-select-item-option")
      .getByText(name, { exact: true })
      .click();
  };
  await choose("目录乙");
  await expect(tree.getByText("独立目录")).toBeVisible();
  await expect(tree.getByText("乙文章")).toBeHidden();
  await choose("目录甲");
  await expect(nested).toBeVisible();
  await toggle("全部折叠");
  await expect(nested).toBeHidden();
  await page.reload();
  await expect(tree.getByText("入口文章")).toBeVisible();
  await expect(nested).toBeHidden();
  await tree.getByText("入口文章").click();
  const opened = page.waitForEvent("popup");
  await page.locator("article a").click();
  const tab = await opened;
  await expect(tab.locator(".tree .ant-tree-node-selected")).toHaveText(
    "定位目标文章",
  );
  await expect(tab.locator(".tree .ant-tree-node-selected")).toBeInViewport();
  await tab.close();
  await expect(nested).toBeHidden();
  const search = page.getByPlaceholder("搜索知识、备忘和附件");
  await search.fill("定位目标文章");
  await search.press("Enter");
  await page
    .locator("section.entryRow button")
    .filter({ hasText: "定位目标文章" })
    .first()
    .click();
  await expect(tree.locator(".ant-tree-node-selected")).toHaveText(
    "定位目标文章",
  );
  await expect(nested).toBeInViewport();
  await toggle("全部折叠");
  await expect(nested).toBeHidden();

  // 最近更新与目录共用文章列表，无需切换页面或刷新浏览器。
  await page.getByRole("button", { name: /最近更新/ }).click();
  await post(root + "documents", { title: "跨端最近更新" });
  await toggle("刷新知识目录");
  await expect(page.locator("main .entryRow").first()).toContainText(
    "跨端最近更新",
  );
  await expect(tree.getByText("跨端最近更新")).toBeVisible();
  await expect(nested).toBeHidden();

  await page.getByRole("button", { name: /新建知识/ }).click();
  const title = page.getByPlaceholder("输入知识标题");
  await title.fill("尚未提交的知识");
  await page.locator("textarea").fill("编辑中的内容");
  await post(root + "folders", { name: "编辑期间新增的目录" });
  await toggle("刷新知识目录");
  await expect(tree.getByText("编辑期间新增的目录")).toBeVisible();
  await expect(title).toHaveValue("尚未提交的知识");
  await expect(page.locator("textarea")).toHaveValue("编辑中的内容");

  await page.route("**/" + root + "documents", (route) =>
    route.fulfill({ status: 503, json: { message: "文章列表刷新失败" } }),
  );
  await toggle("刷新知识目录");
  await expect(page.getByText("文章列表刷新失败")).toBeVisible();
  await expect(tree.getByText("跨端最近更新")).toBeVisible();
  await expect(page.locator("textarea")).toHaveValue("编辑中的内容");
});
