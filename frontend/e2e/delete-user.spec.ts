import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("交接后删除成员，保留历史并隔离同名账号", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const credentials = { username: "待交接成员", password: "member-password" };
  const user = await (
    await page.request.post("/api/v1/users", { headers, data: credentials })
  ).json();
  const member = await browser.newPage({ baseURL });
  await member.request.post("/api/v1/auth/login", {
    headers,
    data: credentials,
  });
  const space = await (
    await member.request.post("/api/v1/workspaces", {
      headers,
      data: { name: "交接中的空间" },
    })
  ).json();
  await member.goto("/");
  await expect(member.getByRole("main")).toContainText("当前空间还没有项目");
  const draft = "knowtrace:" + user.id + ":projects/test/";
  await member.evaluate((key) => sessionStorage.setItem(key, "private"), draft);
  await page.goto("/#/settings/users");
  const row = page
    .locator("tbody tr")
    .filter({ hasText: credentials.username });
  const dialog = page.getByRole("dialog");
  const remove = row.getByRole("button", { name: /删\s*除/ });
  await row.getByText("交接空间").click();
  await expect(dialog).toContainText(space.name);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await row.getByRole("button", { name: /禁\s*用/ }).click();
  await expect(dialog).toContainText("才能禁用用户「待交接成员」");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await remove.click();
  await expect(dialog).toContainText(
    "请先为工作空间「交接中的空间」指定接手人，才能删除用户「待交接成员」",
  );
  const confirm = dialog.getByRole("button", { name: "确认交接" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("combobox", { name: space.name + "的接手人" }).click();
  await page.getByText("admin（系统管理员）", { exact: true }).click();
  await confirm.click();
  await expect(dialog).toContainText("0 项空间直接授权");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(row).toBeVisible();
  await expect(row.getByText("交接空间")).toHaveCount(0);
  const spaces = await (await page.request.get("/api/v1/workspaces")).json();
  expect(spaces).toContainEqual(
    expect.objectContaining({ id: space.id, role: "owner" }),
  );
  expect(await (await member.request.get("/api/v1/workspaces")).json()).toEqual(
    [],
  );
  await remove.click();
  const input = dialog.getByPlaceholder("输入完整用户名");
  await input.fill("不匹配");
  await expect(dialog.getByRole("button", { name: "确认删除" })).toBeDisabled();
  await input.fill(credentials.username);
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(row).toHaveCount(0);
  await member.reload();
  await expect(member.getByText("欢迎回来")).toBeVisible();
  expect(
    await member.evaluate((key) => sessionStorage.getItem(key), draft),
  ).toBeNull();
  const next = await (
    await page.request.post("/api/v1/users", { headers, data: credentials })
  ).json();
  expect(next.id).toBeTruthy();
  expect(next.id).not.toBe(user.id);
  await page.goto("/#/settings/audit");
  await expect(page.locator("tbody")).toContainText("删除用户");
  await expect(page.locator("tbody")).toContainText("已删除");
  await member.close();
});
