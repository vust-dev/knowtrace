import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./session";

const headers = { "X-KnowTrace": "1" };

/** 通过可见的空间、项目选择器验证工作台真实跳转，不依赖浏览器存储的内部格式。 */
async function choose(page: Page, label: string, name: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByTitle(name, { exact: true })
    .click();
}

/** 各用例创建独立的成员和项目，不影响其他用例的默认选择。 */
async function create(page: Page, path: string, data: object) {
  const result = await page.request.post("/api/v1/" + path, { headers, data });
  expect(result.ok(), await result.text()).toBeTruthy();
  return result.json();
}

test("登录后依次进入个人默认空间和项目，刷新和直链保留选择，撤权后回退", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const user = { username: "默认空间成员", password: "viewer-password" };
  await create(page, "users", user);
  const a = await create(page, "workspaces", { name: "空间甲" });
  const b = await create(page, "workspaces", { name: "空间乙" });
  const projects = (id: string) => "workspaces/" + id + "/projects";
  const first = await create(page, projects(a.id), { name: "甲项目" });
  const doc = await create(page, "projects/" + first.id + "/documents", {
    title: "甲项目规范",
  });
  await create(page, projects(b.id), { name: "乙项目" });
  await create(page, projects(b.id), { name: "乙组件库" });
  /** 只授予读取权限，验证偏好设置独立于空间管理权。 */
  async function grant(id: string, role: string) {
    const result = await page.request.put(
      "/api/v1/workspaces/" + id + "/members",
      {
        headers,
        data: { username: user.username, role },
      },
    );
    expect(result.ok()).toBeTruthy();
  }
  await grant(a.id, "viewer");
  await grant(b.id, "viewer");
  /** 使用独立浏览器上下文模拟其他设备，避免沿用已有标签页的选择。 */
  async function login() {
    const member = await browser.newPage({ baseURL });
    const response = await member.request.post("/api/v1/auth/login", {
      headers,
      data: user,
    });
    expect(response.ok()).toBeTruthy();
    return member;
  }
  const settings = await login();
  await settings.goto("/#/settings/workspaces");
  const toggle = settings.locator('[data-ui="default-workspace"]');
  await expect(toggle).not.toBeChecked();
  await choose(settings, "管理空间", b.name);
  await toggle.click();
  await expect(toggle).toBeChecked();
  const project = settings.getByRole("switch", { name: "乙组件库 默认显示" });
  await project.click();
  await expect(project).toBeChecked();
  await settings.close();
  const member = await login();
  const header = member.locator("header");
  await member.goto("/#/library");
  await expect(header).toContainText(b.name);
  await expect(header).toContainText("乙组件库");
  await choose(member, "工作空间", a.name);
  await expect(header).toContainText(first.name);
  await member.reload();
  await expect(header).toContainText(a.name);
  await choose(member, "工作空间", b.name);
  await expect(header).toContainText("乙组件库");
  await member.goto("/#/doc/" + doc.id);
  await expect(member.locator("main article")).toBeVisible();
  await expect(header).toContainText(first.name);
  await choose(member, "工作空间", b.name);
  await expect(header).toContainText("乙组件库");
  await grant(b.id, "remove");
  await member.reload();
  await expect(header).toContainText(a.name);
  await expect(header).toContainText(first.name);
  await member.close();
});

test("成员分别设置默认项目，切换空间时应用，手动选择和文章直链优先", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const space = await create(page, "workspaces", { name: "默认项目团队" });
  const path = "workspaces/" + space.id;
  const first = await create(page, path + "/projects", { name: "主程序" });
  const second = await create(page, path + "/projects", { name: "组件库" });
  const doc = await create(page, "projects/" + first.id + "/documents", {
    title: "主程序约定",
  });
  const user = { username: "项目只读成员", password: "viewer-password" };
  await create(page, "users", user);
  const grant = await page.request.put("/api/v1/" + path + "/members", {
    headers,
    data: { username: user.username, role: "viewer" },
  });
  expect(grant.ok()).toBeTruthy();
  await page.goto("/#/settings/workspaces");
  await choose(page, "管理空间", space.name);
  const toggle = (p: Page, name: string) =>
    p.getByRole("switch", { name: name + " 默认显示", exact: true });
  await toggle(page, first.name).click();
  await expect(toggle(page, first.name)).toBeChecked();
  await toggle(page, second.name).click();
  await expect(toggle(page, second.name)).toBeChecked();
  await expect(toggle(page, first.name)).not.toBeChecked();
  const viewer = await browser.newPage({ baseURL });
  await viewer.request.post("/api/v1/auth/login", { headers, data: user });
  await viewer.goto("/#/settings/workspaces");
  await expect(toggle(viewer, second.name)).not.toBeChecked();
  await expect(viewer.getByText("编辑项目", { exact: true })).toHaveCount(0);
  await toggle(viewer, first.name).click();
  await expect(toggle(viewer, first.name)).toBeChecked();
  await viewer.close();
  await page.goto("/#/library");
  const header = page.locator("header");
  await choose(page, "工作空间", space.name);
  await expect(header).toContainText(second.name);
  await choose(page, "项目", first.name);
  await page.reload();
  await expect(header).toContainText(first.name);
  await choose(page, "工作空间", "测试空间");
  await choose(page, "工作空间", space.name);
  await expect(header).toContainText(second.name);
  await page.goto("/#/doc/" + doc.id);
  await expect(page.locator("main article")).toBeVisible();
  await expect(header).toContainText(first.name);
  // 模拟另一台设备取消默认项，已有标签页重新进入空间时须读取最新值。
  const other = await browser.newPage({ baseURL });
  await signIn(other);
  await other.goto("/#/settings/workspaces");
  await choose(other, "管理空间", space.name);
  await expect(toggle(other, second.name)).toBeChecked();
  await toggle(other, second.name).click();
  await expect(toggle(other, second.name)).not.toBeChecked();
  await other.close();
  await choose(page, "工作空间", "测试空间");
  await choose(page, "工作空间", space.name);
  await expect(header).toContainText(first.name);
});
