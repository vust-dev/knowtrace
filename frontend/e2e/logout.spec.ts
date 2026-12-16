import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./session";

async function login(page: Page) {
  await page.getByPlaceholder("输入用户名").fill("admin");
  await page.locator(".signin input[type=password]").fill("test-password");
  await page.locator('button[type="submit"]').click();
}

test("直接打开文章可在登录后继续阅读，主动退出后再次登录回到知识库", async ({
  page,
}) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const doc = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers: { "X-KnowTrace": "1" },
      data: { title: "退出后导航", content: "登录后继续阅读" },
    })
  ).json();
  await page.context().clearCookies();
  await page.goto("/#/doc/" + doc.id);
  await login(page);
  await expect(page.locator("article")).toContainText("登录后继续阅读");
  await page.locator("header .account").click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await expect(page.getByText("欢迎回来")).toBeVisible();
  await expect(page).toHaveURL("/");
  await login(page);
  await expect(page).toHaveURL("/#/library");
  await expect(page.locator("article")).toHaveCount(0);
});
