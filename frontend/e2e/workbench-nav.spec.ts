import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("知识库箭头独立切换导航，保留文章、目录定位和跨项目偏好", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1642, height: 793 });
  await signIn(page);
  /** 使用独立项目，保证目录节点足够多且顺序可控。 */
  async function create(path: string, data: object) {
    const result = await page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data,
    });
    expect(result.ok()).toBeTruthy();
    return result.json();
  }
  const space = await create("workspaces", { name: "侧栏验证" });
  const path = "workspaces/" + space.id + "/projects";
  const a = await create(path, { name: "侧栏甲" });
  await create(path, { name: "侧栏乙" });
  const root = "projects/" + a.id + "/";
  const folder = await create(root + "folders", { name: "规范" });
  const doc = await create(root + "documents", {
    folder_id: folder.id,
    title: "当前文章",
    content: "正在阅读的内容",
  });
  for (let i = 0; i < 22; i++)
    await create(root + "documents", {
      title: "示例 " + i,
      folder_id: folder.id,
    });
  await page.goto("/#/doc/" + doc.id);
  const toggle = page.locator('[data-ui="toggle-workbench-nav"]');
  const group = page.locator('[data-ui="workbench-nav-items"]');
  const tree = page.locator('[data-ui="knowledge-tree"]');
  const selected = tree.locator(".ant-tree-node-selected");
  await expect(page.locator("article")).toContainText("正在阅读的内容");
  await expect(selected).toHaveText("当前文章");
  await expect(toggle).toHaveAccessibleName("收起导航");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const height = await tree.evaluate((e) => e.clientHeight);
  await toggle.press("Enter");
  await expect(group).toBeHidden();
  await expect(toggle).toHaveAccessibleName("展开导航");
  await expect(toggle).toBeFocused();
  await expect(selected).toHaveText("当前文章");
  await expect(page).toHaveURL("/#/doc/" + doc.id);
  expect(await tree.evaluate((e) => e.clientHeight)).toBeGreaterThan(
    height + 300,
  );
  await toggle.press("Tab");
  const catalog = page.locator('[data-ui="open-catalog"]');
  await expect(catalog).toBeFocused();
  await catalog.press("Tab");
  const filter = page.locator('[data-ui="filter-knowledge-tree"]');
  await expect(filter).toBeFocused();
  await filter.press("Tab");
  await expect(
    page.locator('[data-ui="refresh-knowledge-tree"]'),
  ).toBeFocused();
  await tree.getByText("示例 10", { exact: true }).click();
  await expect(selected).toHaveText("示例 10");
  await toggle.press("Space");
  await expect(group).toBeVisible();
  await expect(selected.locator(".tree-label")).toBeInViewport({ ratio: 1 });
  await expect(tree.getByText("当前文章")).toBeVisible();
  await page.getByRole("button", { name: "全部折叠" }).click();
  await toggle.click();
  await expect(tree.getByText("当前文章")).toBeHidden();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(selected).toHaveText("示例 10");
  await page.locator('[data-ui="open-library"]').click();
  await expect(page).toHaveURL(/#\/library$/);
  await page.getByRole("combobox", { name: "项目", exact: true }).click();
  await page.locator(".ant-select-item-option").getByText("侧栏乙").click();
  await expect(page.locator("main")).toContainText("侧栏乙");
  await expect(group).toBeHidden();
});

test("禁用导航偏好存储时，切换仍保留编辑内容和窄屏抽屉", async ({ page }) => {
  await signIn(page);
  await page.addInitScript(() => {
    const { getItem, setItem } = Storage.prototype;
    Storage.prototype.getItem = function (key) {
      if (key.endsWith(":navigation-collapsed"))
        throw new DOMException("存储受限");
      return getItem.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key.endsWith(":navigation-collapsed"))
        throw new DOMException("存储受限");
      setItem.call(this, key, value);
    };
  });
  await page.goto("/#/new");
  const input = page.getByPlaceholder("输入知识标题");
  await input.fill("未保存的标题");
  const toggle = page.locator('[data-ui="toggle-workbench-nav"]');
  await toggle.click();
  await expect(input).toHaveValue("未保存的标题");
  await page.setViewportSize({ width: 390, height: 820 });
  await page.locator("header .mobile").click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(page.locator('[data-ui="workbench-nav-items"]')).toBeVisible();
  await page.locator("header .mobile").click();
  await expect(toggle).toBeHidden();
  await expect(input).toHaveValue("未保存的标题");
});

test("折叠提醒按权限展示，切换账号独立记忆导航偏好", async ({ page }) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const api = "/api/v1/";
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const viewer = { username: "侧栏读者", password: "viewer-password" };
  const created = await page.request.post(api + "users", {
    headers,
    data: viewer,
  });
  expect(created.ok()).toBeTruthy();
  const granted = await page.request.put(
    api + "workspaces/" + space.id + "/members",
    {
      headers,
      data: { username: viewer.username, role: "viewer" },
    },
  );
  expect(granted.ok()).toBeTruthy();
  let sharingRequests = 0;
  await page.route("**/api/v1/projects/*/knowledge-sharing", (route) => {
    sharingRequests++;
    return route.fulfill({ json: { notices: [{}, {}] } });
  });
  await page.route("**/api/v1/annotations?summary=true", (route) =>
    route.fulfill({ json: { pending: 3 } }),
  );
  await page.goto("/#/tags");
  const toggle = page.locator('[data-ui="toggle-workbench-nav"]');
  await expect(page.locator('[data-ui="pending-count"]')).toHaveText("3");
  await expect(page.locator('[data-ui="sharing-badge"]')).toHaveText("2");
  await toggle.click();
  await expect(page).toHaveURL(/#\/tags$/);
  await expect(toggle).toHaveAccessibleDescription("当前页面为标签");
  const shortcuts = page.locator('[data-ui="navigation-notice"]');
  await expect(shortcuts).toHaveText(["2", "3"]);
  await shortcuts.first().click();
  await expect(page).toHaveURL(/#\/memory$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await shortcuts.last().press("Enter");
  await expect(page).toHaveURL(/#\/annotations$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.goto("about:blank");
  await page.context().clearCookies();
  const before = sharingRequests;
  const login = await page.request.post(api + "auth/login", {
    headers,
    data: viewer,
  });
  expect(login.ok()).toBeTruthy();
  await page.goto("/#/library");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("aside")).not.toContainText(/回收站|新建知识/);
  await toggle.click();
  await expect(shortcuts).toHaveCount(1);
  await expect(shortcuts).toHaveAccessibleName("我的批注 · 3 条待处理批注");
  expect(sharingRequests).toBe(before);
});

test("三个提醒并排时保留图标和完整提示，点击可直接进入协作室", async ({
  page,
}) => {
  await signIn(page);
  await page.route("**/api/v1/projects/*/rooms", (route) =>
    route.fulfill({
      json: [{ id: "test", member_id: "reader", unread: 165, mentions: 108 }],
    }),
  );
  await page.route("**/api/v1/projects/*/knowledge-sharing", (route) =>
    route.fulfill({ json: { notices: [{}, {}] } }),
  );
  await page.route("**/api/v1/annotations?summary=true", (route) =>
    route.fulfill({ json: { pending: 3 } }),
  );
  await page.goto("/#/library");
  const toggle = page.locator('[data-ui="toggle-workbench-nav"]');
  const shortcuts = page.locator('[data-ui="navigation-notice"]');
  await expect(page.locator('[data-ui="room-mentions"]')).toHaveText("@99+");
  await expect(shortcuts).toHaveCount(0);
  const height = await toggle.evaluate((el) => el.clientHeight);
  await toggle.click();
  await expect(shortcuts).toHaveCount(3);
  const rooms = shortcuts.first();
  await expect(rooms.locator('[data-slot="count"]')).toBeHidden();
  await expect(rooms.getByText("@", { exact: true })).toBeVisible();
  await expect(shortcuts.last().locator('[data-slot="count"]')).toBeVisible();
  expect(await toggle.evaluate((el) => el.clientHeight)).toBe(height);
  await rooms.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "165 条未读消息，含 108 条提及",
  );
  await rooms.click();
  await expect(page).toHaveURL(/#\/rooms$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});
