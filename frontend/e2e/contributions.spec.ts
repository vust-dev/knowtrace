import { test, expect } from "@playwright/test";
import { signIn } from "./session";
test("贡献主页、勋章展示与只读成员反馈", async ({ page, browser, baseURL }) => {
  await signIn(page);
  const api = "/api/v1/",
    headers = { "X-KnowTrace": "1" };
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const [project] = await (
    await page.request.get(api + "workspaces/" + space.id + "/projects")
  ).json();
  const doc = await (
    await page.request.post(api + "projects/" + project.id + "/documents", {
      headers,
      data: { title: "勋章验收", content: "文档正文" },
    })
  ).json();
  const account = { username: "反馈成员", password: "test-password" };
  await page.request.post(api + "users", { headers, data: account });
  await page.request.put(api + "workspaces/" + space.id + "/members", {
    headers,
    data: { username: account.username, role: "viewer" },
  });
  await page.goto("/#/doc/" + doc.id);
  await expect(page.getByText("作者不能评价自己的文章")).toBeVisible();
  await page.locator("header .account").click();
  await page.getByRole("menuitem", { name: "个人主页" }).click();
  await expect(page.locator(".heat-day")).toHaveCount(365);
  await expect(page.locator(".medal-grid>div")).toHaveCount(15);
  const positions = await page
    .locator(".medal-grid>div")
    .evaluateAll((cards) =>
      cards.map((card) => [
        card.getBoundingClientRect().x,
        card.getBoundingClientRect().y,
      ]),
    );
  expect(new Set(positions.map(([x]) => x)).size).toBe(5);
  expect(new Set(positions.map(([, y]) => y)).size).toBe(3);
  await page.getByRole("button", { name: "展示初次落笔" }).click();
  await expect(page.locator(".contributor .medal")).toHaveCount(1);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "取消展示初次落笔" }),
  ).toBeVisible();
  const member = await browser.newPage({ baseURL });
  await member.request.post(api + "auth/login", { headers, data: account });
  await member.goto("/#/doc/" + doc.id);
  await member.getByRole("button", { name: "有帮助 0" }).click();
  await expect(
    member.getByRole("button", { name: "有帮助 1" }),
  ).toHaveAttribute("aria-pressed", "true");
  await member.getByRole("button", { name: "需要改进 0" }).click();
  await expect(member.getByRole("button", { name: "有帮助 0" })).toBeVisible();
  await member.getByRole("button", { name: "需要改进 1" }).click();
  await expect(
    member.getByRole("button", { name: "需要改进 0" }),
  ).toBeVisible();
  await member.locator(".author-link").click();
  await expect(member.locator(".contributor .medal")).toHaveCount(1);
  await expect(member.locator(".locked")).toHaveCount(0);
  await member.close();
});
