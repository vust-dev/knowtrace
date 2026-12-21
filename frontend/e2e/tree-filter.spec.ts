import { expect, test, type Page } from "@playwright/test";
import { showEmptyFolders, signIn } from "./session";

/** 为每种交互创建独立的目录和项目，避免其他测试的数据改变可见顺序。 */
async function prepare(page: Page, name: string) {
  await signIn(page);
  await page.setViewportSize({ width: 1642, height: 793 });
  /** 由服务端生成真实的文章修订和排序。 */
  async function create(path: string, data: object) {
    const result = await page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data,
    });
    expect(result.ok()).toBeTruthy();
    return result.json();
  }
  const space = await create("workspaces", { name });
  const projects = "workspaces/" + space.id + "/projects";
  const project = await create(projects, { name: "文章筛选" });
  const root = "projects/" + project.id + "/";
  const parent = await create(root + "folders", { name: "技术规范" });
  const child = await create(root + "folders", {
    name: "旧版",
    parent_id: parent.id,
  });
  const archived = await create(root + "documents", {
    title: "历史方案",
    folder_id: child.id,
    status: "archived",
    tags: ["过往"],
  });
  const docs = [];
  for (const [title, status] of [
    ["甲文", "active"],
    ["乙文", "archived"],
    ["丙文", "draft"],
    ["丁文", "deprecated"],
  ])
    docs.push(await create(root + "documents", { title, status }));
  const second = await create(projects, { name: "其他项目" });
  const other = await create("projects/" + second.id + "/documents", {
    title: "其他文章",
  });
  await page.goto("/#/doc/" + docs[0].id);
  const tree = page.locator('[data-ui="knowledge-tree"]');
  const library = page.locator('[data-ui="open-library"]');
  const filter = page.locator('[data-ui="filter-knowledge-tree"]');
  const panel = page.locator('[data-ui="tree-status-options"]');
  const titles = tree.locator(".tree-article .tree-label");
  await expect(tree.locator(".ant-tree-node-selected")).toHaveText("甲文");
  await library.click();
  return { tree, library, filter, panel, titles, archived, other, docs, space };
}

test("默认显示已提交的有效和草稿，筛选同步列表并按项目保存", async ({
  page,
}) => {
  const { tree, filter, panel, titles, other, docs } = await prepare(
    page,
    "显示范围",
  );
  const rows = page.locator("main .entryRow");
  await expect(titles).toHaveText(["甲文", "丙文"]);
  await expect(rows).toHaveCount(2);
  await expect(tree.locator('[data-slot="article-status"]')).toHaveText("草稿");
  await expect(tree).not.toContainText("技术规范");
  await showEmptyFolders(page);
  await expect(tree).toContainText("技术规范");
  await page.reload();
  await expect(tree).toContainText("技术规范");
  await page.getByRole("button", { name: "全部展开", exact: true }).click();
  await tree.getByText("旧版").click();
  await expect(page.locator("main")).toContainText("当前筛选条件下暂无文章");
  await page.locator('[data-ui="show-all-articles"]').click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("历史方案");
  await tree.getByText("技术规范").click();
  await expect(page.locator("main")).toContainText("这里还没有知识文档");
  await filter.click();
  await panel.getByText("恢复默认").click();
  await expect(panel.getByLabel("隐藏空目录")).toBeChecked();
  await expect(tree).not.toContainText("技术规范");
  await panel.getByLabel("已归档").check();
  await expect(tree).toContainText("技术规范");
  await panel.getByLabel("有效").uncheck();
  await panel.getByLabel("草稿").uncheck();
  await expect(panel.getByLabel("已归档")).toBeDisabled();
  await expect(panel).toContainText("请至少选择一种状态");
  await expect(filter).toHaveAccessibleName("筛选文章状态，当前显示：已归档");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await page.reload();
  await expect(filter).toHaveAccessibleName("筛选文章状态，当前显示：已归档");
  await page.goto("/#/doc/" + other.id);
  await expect(tree).toContainText("其他文章");
  await expect(filter).toHaveAccessibleName(
    "筛选文章状态，当前显示：有效、草稿",
  );
  await page.goto("/#/doc/" + docs[1].id);
  await expect(filter).toHaveAccessibleName("筛选文章状态，当前显示：已归档");
  await expect(tree.locator('[data-temporary="true"]')).toHaveCount(0);
  await filter.click();
  await panel.getByText("全部显示").click();
  await expect(tree).toContainText("已废弃");
});

test("固定修订、编辑和历史只临时定位当前文章，离开后恢复，标签和最近更新仍可查询", async ({
  page,
}) => {
  const { tree, library, filter, archived } = await prepare(page, "临时定位");
  const temporary = tree.locator('[data-temporary="true"]');
  for (const path of [
    "doc/" + archived.id + "?revision=" + archived.current_revision_id,
    "edit/" + archived.id,
    "history/" + archived.id,
  ]) {
    await page.goto("/#/" + path);
    await expect(temporary).toHaveText("临时 · 已归档");
    await expect(tree.locator(".ant-tree-node-selected")).toContainText(
      "历史方案",
    );
    await expect(tree).not.toContainText("乙文");
    await expect(filter).toHaveAccessibleName(
      "筛选文章状态，当前显示：有效、草稿",
    );
  }
  await library.click();
  await expect(tree).not.toContainText("历史方案");
  await expect(tree).not.toContainText("技术规范");
  for (const path of ["tags", "recent"]) {
    await page.goto("/#/" + path);
    await expect(page.locator("main")).toContainText("历史方案");
    await expect(tree).not.toContainText("历史方案");
  }
  await page.goto("/#/doc/" + archived.id);
  await expect(temporary).toBeVisible();
  await page.route("**/api/v1/documents/" + archived.id, (route) =>
    route.fulfill({ status: 403, json: { message: "无权访问" } }),
  );
  await page.getByRole("button", { name: "刷新知识目录" }).click();
  await expect(page.locator("main")).toContainText("资源不存在或无权访问");
  await expect(tree).not.toContainText("历史方案");
});

test("拖动只跨过隐藏文章时不提交，有效排序保留完整同级集合", async ({
  page,
}) => {
  const { tree, titles, panel, filter, docs, archived } = await prepare(
    page,
    "筛选拖动",
  );
  const moves: { source: string[]; target: string[]; index: number }[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/move")) moves.push(r.postDataJSON());
  });
  const a = tree.locator('[title="甲文"]');
  const c = tree.locator('[title="丙文"]');
  await c.dragTo(a, { targetPosition: { x: 10, y: 19 } });
  await expect(page.locator('[data-ui="tree-root-drop"]')).toHaveCount(0);
  expect(moves).toHaveLength(0);
  await c.dragTo(a, { targetPosition: { x: 10, y: 1 } });
  await expect(titles).toHaveText(["丙文", "甲文"]);
  expect(moves[0]).toMatchObject({ source: docs.map((d) => d.id), index: 0 });
  await filter.click();
  await panel.getByText("全部显示").click();
  await expect(titles).toHaveText(["丙文", "甲文", "乙文", "丁文"]);
  await panel.getByText("恢复默认").click();
  await filter.click();
  await expect(tree).not.toContainText("技术规范");
  await expect(c).toHaveAttribute("draggable", "true");
  // 临时目标追加在原树下方，保持其他节点的位置，按完整路径区分同名目录。
  await c.hover();
  await page.mouse.down();
  const origin = (await c.boundingBox())!;
  await page.mouse.move(origin.x + 10, origin.y + 8, { steps: 5 });
  const child = tree
    .locator('[data-ui="tree-node"]')
    .filter({ hasText: "技术规范 / 旧版" });
  await child.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = (await child.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 12);
  await page.mouse.move(box.x + 62, box.y + 12);
  await expect(child).toHaveAttribute("data-drop", "inside");
  await page.mouse.up();
  await expect.poll(() => moves.length).toBe(2);
  expect(moves[1]).toMatchObject({ target: [archived.id], index: 1 });
  await expect(titles).toHaveText(["丙文", "甲文"]);
  await filter.click();
  await panel.getByText("全部显示").click();
  await expect(titles).toHaveText(["历史方案", "丙文", "甲文", "乙文", "丁文"]);
});

test("同一浏览器切换到只读账号后独立筛选，禁止拖动和编辑", async ({ page }) => {
  const { tree, filter, panel, docs, space, titles } = await prepare(
    page,
    "筛选权限",
  );
  await filter.click();
  await panel.getByText("全部显示").click();
  await expect(titles).toHaveCount(4);
  const headers = { "X-KnowTrace": "1" };
  const data = { username: "目录筛选读者", password: "viewer-password" };
  expect(
    (await page.request.post("/api/v1/users", { headers, data })).ok(),
  ).toBeTruthy();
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
  await page.goto("/#/doc/" + docs[0].id);
  await expect(titles).toHaveText(["甲文", "丙文"]);
  await filter.click();
  await panel.getByText("全部显示").click();
  await expect(titles).toHaveCount(4);
  await expect(tree.locator('[draggable="true"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "新建目录" })).toHaveCount(0);
  await expect(
    page.locator("main button").filter({ hasText: "编辑" }),
  ).toHaveCount(0);
});

test("偏好存储不可用时仍可筛选，切换条件会清除未提交的拖动", async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const method of ["getItem", "setItem"] as const) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (key: string, value?: string) {
        if (key.endsWith(":statuses"))
          throw new DOMException("不可用", "SecurityError");
        return Reflect.apply(original, this, [key, value]);
      };
    }
  });
  const { tree, filter, panel, titles } = await prepare(page, "筛选存储");
  const c = tree.locator('[title="丙文"]');
  await c.dispatchEvent("mousedown", { button: 0 });
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await c.dispatchEvent("dragstart", { dataTransfer });
  await tree
    .locator('[title="甲文"]')
    .dispatchEvent("dragover", { dataTransfer, clientY: 1 });
  await expect(tree.locator("[data-drop]")).toHaveCount(1);
  await expect(tree).toContainText("技术规范");
  await filter.press("Enter");
  await panel.getByLabel("隐藏空目录").uncheck();
  await expect(tree.locator("[data-drop]")).toHaveCount(0);
  await expect(page.locator('[data-ui="tree-root-drop"]')).toHaveCount(0);
  await panel.getByText("全部显示").click();
  await expect(titles).toHaveText(["甲文", "乙文", "丙文", "丁文"]);
  await page.reload();
  await expect(titles).toHaveText(["甲文", "丙文"]);
});

test("新建嵌套目录临时展开路径，离开后按偏好隐藏，空树可以恢复全部目录", async ({
  page,
}) => {
  const { tree, filter, panel, other, library } = await prepare(
    page,
    "目录例外",
  );
  await page.getByTitle("新建目录").click();
  await page.getByLabel("目录名", { exact: true }).fill("新增空目录");
  await page.getByRole("combobox", { name: "上级目录" }).click();
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: "旧版" })
    .click();
  await page.getByText("保存目录", { exact: true }).click();
  await expect(tree.getByText("新增空目录")).toBeInViewport();
  await expect(tree).toContainText("技术规范");
  await expect(tree).not.toContainText("历史方案");
  await tree.getByText("甲文").click();
  await expect(tree).not.toContainText("技术规范");
  await showEmptyFolders(page);
  await expect(tree).toContainText("技术规范");
  await page.goto("/#/doc/" + other.id);
  await expect(tree).toContainText("其他文章");
  await filter.click();
  await expect(panel.getByLabel("隐藏空目录")).toBeChecked();
  await panel.getByLabel("有效").uncheck();
  await page.keyboard.press("Escape");
  await library.click();
  await expect(tree).toContainText("当前筛选条件下暂无文章");
  await tree.getByText("显示全部").click();
  await expect(tree).toContainText("其他文章");
  await filter.click();
  await expect(panel.getByLabel("隐藏空目录")).not.toBeChecked();
});
