import { test, expect } from "@playwright/test";
import { showEmptyFolders } from "./session";
test("初始化、保存、编辑、恢复、检索和备忘转换", async ({ page }) => {
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    console.log(error);
    errors.push(error.message);
  });
  const button = (name: string) =>
    page.locator("button").filter({ hasText: name });
  await page.goto("/");
  const setup = !(await (await page.request.get("/api/v1/auth/status")).json())
    .initialized;
  await page.getByPlaceholder("输入用户名").fill("admin");
  await page.locator(".signin input[type=password]").fill("test-password");
  await page.locator("button[type=submit]").click();
  if (setup) {
    await expect(page.locator("main")).toContainText("还没有可用的工作空间");
    const headers = { "X-KnowTrace": "1" };
    const space = await page.request.post("/api/v1/workspaces", {
      headers,
      data: { name: "测试空间" },
    });
    const { id } = await space.json();
    await page.request.post("/api/v1/workspaces/" + id + "/projects", {
      headers,
      data: { name: "测试项目" },
    });
    await page.reload();
  }
  await button("新建知识").click();
  await page.getByRole("combobox", { name: "知识目录" }).click();
  await page
    .locator(".ant-select-item-option")
    .getByText("根目录", { exact: true })
    .click();
  const spaces = await (await page.request.get("/api/v1/workspaces")).json();
  const { id: wid } = spaces.find(
    (s: { name: string }) => s.name === "测试空间",
  );
  const [{ id: project }] = await (
    await page.request.get("/api/v1/workspaces/" + wid + "/projects")
  ).json();

  const createFolder = async (name: string, parent_id?: string) => {
    const response = await page.request.post(
      "/api/v1/projects/" + project + "/folders",
      {
        headers: { "X-KnowTrace": "1" },
        data: { name, parent_id },
      },
    );
    expect(response.ok()).toBeTruthy();
    return (await response.json()).id;
  };
  const folderId = await createFolder(
    "用户管理",
    await createFolder("业务组织"),
  );
  await page.reload();
  const sidebar = page.locator(".tree");
  await showEmptyFolders(page);
  const parent = sidebar
    .locator(".ant-tree-treenode")
    .filter({ hasText: "业务组织" });
  const child = sidebar.getByText("用户管理");
  await expect(parent).toBeVisible();
  await expect(child).toBeHidden();
  await parent.locator(".ant-tree-switcher").click();
  await expect(child).toBeVisible();
  await page.reload();
  await expect(child).toBeVisible();
  const icon = await parent.locator(".folder-icon").boundingBox();
  const label = await parent.locator(".tree-label").boundingBox();
  expect(
    Math.abs(icon!.y + icon!.height / 2 - label!.y - label!.height / 2),
  ).toBeLessThan(2);
  expect((await child.boundingBox())!.x).toBeGreaterThan(label!.x);
  await parent.locator(".ant-tree-switcher").click();
  await expect(child).toBeHidden();
  await parent.locator(".ant-tree-switcher").click();
  await expect(child).toBeVisible();
  const effective = page.getByPlaceholder("请选择生效时间");
  await effective.click();
  await expect(page.locator(".ant-picker-dropdown thead")).toContainText("一");
  await effective.fill("2026-12-14 16:30");
  await effective.press("Enter");
  await expect(effective).toHaveValue("2026-12-14 16:30");
  await page.getByPlaceholder("输入知识标题").fill("登录规则");
  const title = await page.getByPlaceholder("输入知识标题").boundingBox();
  const saveButton = await button("保存版本").boundingBox();
  const tags = await page.locator(".knowledge-tags").boundingBox();
  expect(title!.y - saveButton!.y - saveButton!.height).toBeGreaterThan(8);
  expect(tags!.y - title!.y - title!.height).toBeGreaterThan(8);
  expect(tags!.width).toBeLessThan(260);
  await page.getByText("知识与外部资源关联", { exact: false }).click();
  await page.getByRole("combobox", { name: "关联类型" }).click();
  const types = page.locator(
    ".ant-select-dropdown:visible .ant-select-item-option-content",
  );
  await expect(types).toHaveText([
    "相关知识",
    "参考知识",
    "依赖知识",
    "替代知识",
    "需求",
    "缺陷",
    "测试用例",
    "代码仓库",
  ]);
  await types.nth(1).click();
  await page.getByPlaceholder("资源名称").fill("接口说明");
  await page.getByPlaceholder("https://").fill("https://example.org/docs");
  await button("添加关联").click();
  await page.locator("textarea").fill("初始正文 **重要**");
  await page.locator("textarea").evaluate((el) => {
    const canvas = document.createElement("canvas");
    const bytes = Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), (c) =>
      c.charCodeAt(0),
    );
    const data = new DataTransfer();
    data.items.add(new File([bytes], "截图.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.locator("textarea")).toHaveValue(/attachments/);
  await button("保存版本").click();
  await expect(page.locator("article img")).toBeVisible();
  await expect(
    page.locator("main p").filter({ hasText: "接口说明" }),
  ).toContainText("参考知识");
  await expect(page.locator("article strong")).toHaveText("重要");
  await button("编辑").click();
  await expect(effective).toHaveValue("2026-12-14 16:30");
  await page.locator("textarea").fill("第二个版本");
  await expect(page.getByText(/个人草稿已保存/)).toBeVisible();
  await button("保存版本").click();
  await button("历史版本").click();
  await button("恢复版本").click();
  await page.locator(".ant-popconfirm .ant-btn-primary").click();
  await expect(
    page.locator("main small").filter({ hasText: "R3" }),
  ).toBeVisible();
  await expect(page.locator("article strong")).toHaveText("重要");
  await page.locator("input.search,.search input").fill("登录");
  await page.keyboard.press("Enter");
  await expect(page.locator("section.entryRow")).toContainText("登录规则");
  await button("备忘录").click();
  await button("新建备忘").click();
  await page.getByPlaceholder("备忘标题").fill("丢弃片段");
  await page.locator("textarea").fill("待删除");
  await button("保存备忘").click();
  await page
    .locator('[data-ui="memo-entry"]')
    .getByRole("button", { name: /删\s*除/ })
    .click();
  await page.getByRole("button", { name: "彻底删除" }).click();
  await expect(page.getByText("丢弃片段")).toHaveCount(0);
  await button("新建备忘").click();
  await page.getByPlaceholder("备忘标题").fill("临时提示");
  await page.locator("textarea").fill("临时内容");
  await button("保存备忘").click();
  const memos = page.locator('[data-page="memos"]');
  await memos.getByRole("button", { name: /归\s*档/ }).click();
  await memos.getByText("已归档 1").click();
  await expect(memos.getByText("转为文章")).toHaveCount(0);
  await memos.getByText("恢复待整理").click();
  await memos.getByText("待整理 1").click();
  await button("转为文章").click();
  await page.locator(".ant-modal-footer .ant-btn-primary").click();
  await expect(page.locator("article")).toContainText("临时内容");
  await button("编辑").click();
  const second = await page.context().newPage();
  await second.goto(page.url());
  await second.locator("textarea").fill("来自另一标签页");
  await second.locator("button").filter({ hasText: "保存版本" }).click();
  await expect(second.locator("article")).toHaveText("来自另一标签页");
  await page.locator("textarea").fill("我的草稿");
  await button("保存版本").click();
  await expect(page.getByText(/文档已更新/)).toBeVisible();
  await expect(page.locator("textarea")).toHaveValue("我的草稿");
  await second.locator(".tree").getByText("用户管理").click();
  await expect(second.locator("main h1")).toHaveText("用户管理");
  await expect(second.getByRole("button", { name: /导出/ })).toHaveCount(0);
  await second.getByLabel("导入 Markdown").setInputFiles({
    name: "目录导入.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("导入内容"),
  });
  await expect(second.locator("article")).toHaveText("导入内容");
  const importedId = new URL(second.url()).hash.split("/").pop();
  const imported = await second.request.get("/api/v1/documents/" + importedId);
  expect((await imported.json()).folder_id).toBe(folderId);
  const main = second.locator("main");
  await second.locator("aside nav").getByText("标签", { exact: true }).click();
  await expect(main).toContainText("暂无标签");
  await expect(main.locator(".entryRow")).toHaveCount(0);
  await main.getByText("前往知识库").click();
  await expect(main).toContainText("目录导入");
  for (const label of ["账号", "权限"]) {
    const result = await second.request.post(
      "/api/v1/projects/" + project + "/documents",
      {
        headers: { "X-KnowTrace": "1" },
        data: { title: label + "说明", tags: [label] },
      },
    );
    expect(result.ok()).toBeTruthy();
  }
  await second.reload();
  await second.locator("aside nav").getByText("标签", { exact: true }).click();
  const titles = main.locator('[data-slot="article-title"]');
  await expect(titles).toHaveCount(2);
  await expect(main).not.toContainText("目录导入");
  await main.getByText("账号", { exact: true }).first().click();
  await expect(titles).toHaveText(["账号说明"]);
  await main.getByText("全部标签").click();
  await expect(titles).toHaveCount(2);
  await second.close();
  expect(errors).toEqual([]);
});
