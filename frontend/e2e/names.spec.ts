import { expect, test, type APIRequestContext } from "@playwright/test";
import { signIn } from "./session";

const headers = { "X-KnowTrace": "1" };

/** 通过登录账号准备独立的命名范围，不依赖已有项目的排序。 */
async function create(client: APIRequestContext, path: string, data: object) {
  const response = await client.post("/api/v1/" + path, { headers, data });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

test("空间、项目和目录名称冲突均保留表单，用户可就地修正", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/workspaces");
  const editor = page.locator('[data-ui="scope-editor"]');
  const name = editor.getByPlaceholder("名称");
  const submit = editor.locator('[type="submit"]');
  await page.getByText("新建工作空间", { exact: true }).click();
  await name.fill("Vust 团队");
  await submit.click();
  await expect(editor).toBeHidden();
  await page.getByText("新建工作空间", { exact: true }).click();
  await name.fill(" vUST 团队 ");
  await submit.click();
  await expect(editor).toContainText("工作空间名称不可用");
  await expect(name).toHaveValue(" vUST 团队 ");
  await expect(name).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await page.getByText("新建项目", { exact: true }).click();
  await name.fill("vust");
  await submit.click();
  await expect(editor).toBeHidden();
  await page.getByText("新建项目", { exact: true }).click();
  await name.fill("Vust");
  await editor.locator("textarea").fill("保留这段描述");
  await submit.click();
  await expect(editor).toContainText("当前工作空间已有同名项目");
  await expect(editor.locator("textarea")).toHaveValue("保留这段描述");
  await name.fill("Vust UI");
  await submit.click();
  await expect(editor).toBeHidden();
  await expect(
    page.locator('[data-ui="project-row"]').filter({ hasText: "Vust UI" }),
  ).toContainText("保留这段描述");
  const spaces = await (await page.request.get("/api/v1/workspaces")).json();
  const w = spaces.find((s: { name: string }) => s.name === "Vust 团队");
  const [p] = await (
    await page.request.get("/api/v1/workspaces/" + w.id + "/projects")
  ).json();
  const root = "projects/" + p.id + "/";
  await create(page.request, root + "folders", { name: "API" });
  const doc = await create(page.request, root + "documents", {
    title: "目录判重",
  });
  await page.goto("/#/doc/" + doc.id);
  await page.getByTitle("新建目录").click();
  const form = page.locator('[data-ui="folder-editor"]');
  const folder = form.getByLabel("目录名", { exact: true });
  await folder.fill("api");
  await form.getByText("保存目录").click();
  await expect(form).toContainText("同级已有同名目录");
  await expect(folder).toHaveValue("api");
  await form.getByRole("combobox").click();
  await page
    .locator(".ant-select-item-option")
    .getByText("API", { exact: true })
    .click();
  await expect(form).not.toContainText("同级已有同名目录");
  await form.getByText("保存目录").click();
  await expect(form).toBeHidden();
  await expect(page.locator(".tree-label")).toHaveText([
    "API",
    "api",
    "目录判重",
  ]);
});

test("同名空间按标识区分，交接重名不丢失接手人选择", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const account = { username: "同名空间所有者", password: "viewer-password" };
  await create(page.request, "users", account);
  const member = await browser.newPage({ baseURL });
  await create(member.request, "auth/login", account);
  const data = { name: "同名研发组" };
  const a = await create(page.request, "workspaces", data);
  const b = await create(member.request, "workspaces", data);
  expect(
    (
      await member.request.put("/api/v1/workspaces/" + b.id + "/members", {
        headers,
        data: { username: "admin", role: "viewer" },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto("/#/library");
  await page.getByRole("combobox", { name: "工作空间", exact: true }).click();
  for (const id of [a.id, b.id])
    await expect(
      page.getByTitle(data.name + " · " + id, { exact: true }),
    ).toBeVisible();
  await page.goto("/#/settings/ai?tab=tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  const dialog = page.getByRole("dialog");
  for (const id of [a.id, b.id])
    await expect(dialog).toContainText(data.name + " · " + id);
  await page.keyboard.press("Escape");
  await page.goto("/#/settings/users");
  await page.getByPlaceholder("搜索用户名").fill(account.username);
  await page
    .locator("tr")
    .filter({ hasText: account.username })
    .getByText("交接空间")
    .click();
  await dialog.getByRole("combobox").click();
  await page.getByText("admin（系统管理员）", { exact: true }).click();
  await dialog.getByText("确认交接").click();
  await expect(page.getByText(/工作空间名称不可用/)).toBeVisible();
  await expect(dialog).toContainText("admin（系统管理员）");
  await expect(dialog.getByText("确认交接")).toBeVisible();
  await member.close();
});
