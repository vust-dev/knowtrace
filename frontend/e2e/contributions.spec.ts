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
  const feedback = page.locator('[data-ui="article-feedback"]');
  const disabled = feedback.getByRole("button", { name: "有帮助 0" });
  await expect(disabled).toBeDisabled();
  await expect(disabled).toHaveCSS("height", "28px");
  await expect(feedback).not.toContainText("作者不能评价自己的文章");
  await expect(feedback).toHaveCSS("height", "49px");
  const reason = page
    .getByRole("tooltip")
    .filter({ hasText: "作者不能评价自己的文章" });
  const target = disabled.locator("..");
  await target.hover();
  await expect(reason).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(reason).toBeHidden();
  await target.focus();
  await expect(reason).toBeVisible();
  await target.blur();
  await expect(reason).toBeHidden();
  await target.click();
  await expect(reason).toBeVisible();
  await page.locator("header .account").click();
  await page.getByRole("menuitem", { name: "个人主页" }).click();
  await expect(page.locator(".heat-day")).toHaveCount(365);
  await expect(page.locator(".medal-grid>div")).toHaveCount(15);
  await page.getByRole("button", { name: "查看初次落笔详情" }).click();
  const detail = page.locator('[data-ui="frame-detail"]');
  await expect(detail).toContainText("初墨");
  await expect(detail.locator(".medal")).toHaveJSProperty("naturalWidth", 384);
  await page.getByRole("button", { name: "佩戴头像框" }).click();
  const overlay = '[data-slot="avatar-frame"]';
  await expect(page.locator(".contributor " + overlay)).toHaveJSProperty(
    "naturalWidth",
    384,
  );
  await expect(detail).toHaveCount(0);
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
  await expect(page.locator(".contributor " + overlay)).toBeVisible();
  await page.goto("/#/library");
  await expect(page.locator(".account " + overlay)).toHaveJSProperty(
    "naturalWidth",
    144,
  );
  await expect(page.locator(".account")).toHaveCSS("width", "32px");
  await page.goto("/#/settings/profile");
  await page.getByRole("button", { name: "选择头像框" }).click();
  await expect(detail.locator(".frame-options button")).toHaveCount(15);
  const action = page.locator('[data-ui="toggle-avatar-frame"]');
  const dialog = page.getByRole("dialog");
  const worn = detail.getByRole("button", { name: /初墨.*佩戴中/ });
  const locked = detail.getByRole("button", { name: /岁印.*未解锁/ });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await action.click({ trial: true });
    await expect(action).toBeInViewport({ ratio: 1 });
    // 确认按钮实际尺寸已恢复到布局尺寸，避免采到外层弹窗的缩放动画。
    await expect
      .poll(() =>
        action.evaluate(
          (el) =>
            el instanceof HTMLElement &&
            el.getBoundingClientRect().height === el.offsetHeight,
        ),
      )
      .toBe(true);
    const buttonBox = await action.boundingBox();
    const dialogBox = await dialog.boundingBox();
    await locked.click();
    await expect(detail).toContainText("一路同行");
    await expect(action).toHaveText("佩戴头像框");
    await expect(action).toBeDisabled();
    expect(await action.boundingBox()).toEqual(buttonBox);
    expect(await dialog.boundingBox()).toEqual(dialogBox);
    await worn.click();
    await expect(action).toBeEnabled();
  }
  await page.getByRole("button", { name: "卸下头像框" }).click();
  await expect(detail).toHaveCount(0);
  await expect(page.locator(".avatar-picker " + overlay)).toHaveCount(0);
  const member = await browser.newPage({ baseURL });
  await member.request.post(api + "auth/login", { headers, data: account });
  await member.goto("/#/doc/" + doc.id);
  const bar = member.locator('[data-ui="article-feedback"]');
  await expect(bar).toBeVisible();
  await member.getByRole("button", { name: "有帮助 0" }).click();
  await expect(
    member.getByRole("button", { name: "有帮助 1" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(bar.locator('[data-slot="helpful"]')).toHaveCSS(
    "color",
    "rgb(8, 121, 99)",
  );
  await member.setViewportSize({ width: 390, height: 844 });
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await member.getByRole("button", { name: "需要改进 0" }).click();
  await expect(member.getByRole("button", { name: "有帮助 0" })).toBeVisible();
  await expect(bar.locator('[data-slot="improve"]')).toHaveCSS(
    "color",
    "rgb(180, 83, 9)",
  );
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
  const frame = (avatar_frame: string | null) =>
    page.request.put(api + "auth/me/avatar-frame", {
      headers: { "X-KnowTrace": "1" },
      data: { avatar_frame },
    });
  expect((await frame("first")).ok()).toBeTruthy();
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
  await expect(card.locator('[data-slot="avatar-frame"]')).toHaveJSProperty(
    "naturalWidth",
    384,
  );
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
  expect((await frame(null)).ok()).toBeTruthy();
});
