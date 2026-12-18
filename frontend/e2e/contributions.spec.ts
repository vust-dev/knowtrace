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

test("悬浮卡片延迟加载、短时复用并保留个人主页导航", async ({ page }) => {
  await signIn(page);
  const api = "/api/v1/";
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const [project] = await (
    await page.request.get(api + "workspaces/" + space.id + "/projects")
  ).json();
  const doc = await (
    await page.request.post(api + "projects/" + project.id + "/documents", {
      headers: { "X-KnowTrace": "1" },
      data: { title: "作者卡片", content: "文章正文" },
    })
  ).json();
  let requests = 0;
  page.on("request", (req) => {
    if (req.url().endsWith("/summary")) requests++;
  });
  await page.goto("/#/doc/" + doc.id);
  const trigger = page.locator("main .author-link").first();
  const card = page.locator('[data-ui="profile-card"]');
  await trigger.hover();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  expect(requests).toBe(0);
  await trigger.hover();
  await expect(card).toBeVisible();
  await card.hover();
  await page.waitForTimeout(300);
  await expect(card).toContainText("admin");
  await expect(card).toContainText("加入");
  await expect(card.locator("dt")).toHaveText([
    "创建文章",
    "提交修订",
    "被引用",
  ]);
  await expect(card.locator(".medal").first()).toBeVisible();
  await card.locator(".profile-medals > span").first().hover();
  await expect(
    page.getByRole("tooltip").filter({ hasText: "初次落笔 · 创建 1 篇文章" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await page.mouse.move(2, 2);
  await page.keyboard.press("Tab");
  await trigger.focus();
  await expect(card).toBeVisible();
  expect(requests).toBe(1);
  await card.getByRole("link", { name: "查看个人主页" }).click();
  await expect(page).toHaveURL(/#\/user\//);
  await expect(page.locator(".contributor h1")).toHaveText("admin");
});
