import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signIn } from "./session";

/** 用户在 Web 发言，智能体用显式项目和成员身份回复，浏览器通过 SSE 接收。 */
test("协作室跨端提及、引用与整理为知识", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/rooms");
  const ui = page.locator('[data-page="rooms"]');
  await ui.getByRole("button", { name: "新建协作室" }).click();
  const name = "SDK 联调 " + Date.now();
  await page.getByLabel("协作室名称").fill(name);
  await page.getByRole("button", { name: "创建并加入" }).click();
  await expect(
    ui.locator('[data-ui="conversation"]').getByText(name, { exact: true }),
  ).toBeVisible();
  await expect(
    ui.locator('[data-ui="room-connection"][data-status="connected"]'),
  ).toBeVisible();
  const input = ui.getByRole("textbox", { name: "发送消息" });
  await input.fill("请确认契约版本");
  await ui.getByRole("button", { name: /发\s*送/ }).click();
  const item = ui.locator('[data-ui="room-message"]');
  await expect(item).toHaveCount(1);
  const api = page.request;
  const base = "/api/v1/";
  const ws = (await (await api.get(base + "workspaces")).json())[0];
  const project = (
    await (await api.get(base + "workspaces/" + ws.id + "/projects")).json()
  )[0];
  const root = base + "projects/" + project.id + "/rooms";
  const room = (await (await api.get(root)).json()).find(
    (r: { name: string }) => r.name === name,
  );
  const path = root + "/" + room.id + "/";
  const headers: Record<string, string> = { "X-KnowTrace": "1" };
  const post = async (url: string, data: object) => {
    const r = await api.post(url, { headers, data });
    expect(r.ok(), await r.text()).toBeTruthy();
    return r.json();
  };
  const t = await post(base + "tokens", {
    name: "联调助手",
    project_ids: [project.id],
    scopes: ["room:read", "room:send"],
  });
  headers.Authorization = "Bearer " + t.token;
  const helper = await post(path + "join", { name: "SDK", duty: "契约验证" });
  const first = (await (await api.get(path + "messages?after=0")).json())
    .items[0];
  await post(path + "messages", {
    member_id: helper.id,
    operation_id: randomUUID(),
    content: "已确认 v1",
    mentions: [room.member_id],
    reply_to: first.id,
  });
  await expect(item).toHaveCount(2);
  await expect(item.last().locator("blockquote")).toHaveText(
    "admin：请确认契约版本",
  );
  await expect(item.last()).toContainText("已确认 v1");
  await expect(item.last().getByRole("checkbox")).toHaveCount(0);
  await item.last().hover();
  await item.last().getByText("多选").click();
  await expect(item.last().getByRole("checkbox")).toBeChecked();
  await ui.getByText(/整理为知识/).click();
  const draft = page.getByLabel("审核后的结论");
  await expect(draft).toHaveValue(/SDK · admin[\s\S]*已确认 v1/);
  await expect(draft).not.toHaveValue(/请确认契约版本/);
  await draft.fill("客户端继续使用 v1");
  await page.getByText("交给智能体", { exact: true }).click();
  const prompt = page.getByLabel("智能体任务指令");
  await expect(prompt).toHaveValue(/--positions 2 /);
  await expect(prompt).not.toHaveValue(/已确认 v1/);
  await page.getByText("复制任务指令", { exact: true }).click();
  await expect(page.getByText("已复制任务指令")).toBeVisible();
  await page.getByText("手动整理", { exact: true }).click();
  await expect(draft).toHaveValue("客户端继续使用 v1");
  await page.getByRole("button", { name: "确认创建" }).click();
  const receipt = ui.locator('[data-ui="room-receipt"]');
  await expect(receipt).toContainText("admin 已整理 1 条消息");
  await expect(receipt.getByText("回复")).toHaveCount(0);
  await expect(item).toHaveCount(2);
  await item.last().hover();
  await item.last().getByText("多选").click();
  await expect(receipt.getByRole("checkbox")).toHaveCount(0);
  await expect(ui.getByRole("checkbox")).toHaveCount(2);
  await ui.getByText("取消选择").click();
  await input.fill("尚未发送的内容");
  const [article] = await Promise.all([
    page.waitForEvent("popup"),
    receipt.getByRole("link").click(),
  ]);
  await expect(input).toHaveValue("尚未发送的内容");
  await expect(article.getByText("客户端继续使用 v1")).toBeVisible();
  const link = article.getByRole("link", { name: "协作室讨论 · 消息 2" });
  const [source] = await Promise.all([
    article.waitForEvent("popup"),
    link.click(),
  ]);
  const view = source.locator('[data-ui="room-sources"]');
  await expect(view).toContainText("已确认 v1");
  await expect(view).not.toContainText("请确认契约版本");
  await view.getByText("查看完整讨论").click();
  await expect(source.locator('[data-ui="room-receipt"]')).toHaveCount(1);
  await source.close();

  // 旧名称的提及仍只高亮一次，新提及沿用同一个成员 ID。
  const agent = await post(path + "join", {
    name: "admin 助手",
    duty: "验证提及",
  });
  await post(path + "messages", {
    member_id: helper.id,
    operation_id: randomUUID(),
    content: "@admin 助手（admin） 请检查",
    mentions: [agent.id],
  });
  await expect(item.last().locator("mark")).toHaveText([
    "@admin 助手（admin）",
  ]);
  await expect(ui.locator('[data-slot="member-count"]')).toHaveText("(3)");
  await expect(
    ui.locator('nav [aria-current=true] [data-slot="portrait"]'),
  ).toHaveCount(3);
  await ui.getByRole("button", { name: "协作室详情" }).click();
  const drawer = page.locator('[data-ui="room-details"]');
  await expect(drawer.getByText("用户", { exact: true })).toHaveCount(0);
  await expect(drawer.getByText("验证提及")).toBeVisible();
  await expect(drawer.locator('[data-ui="agent-avatar"] svg')).toHaveCount(2);
  await page.getByRole("button", { name: "关闭详情" }).click();
  await expect(drawer).toBeHidden();
  await input.fill("@");
  await ui.getByRole("option", { name: /AI 助手 · admin/ }).click();
  await input.press("Enter");
  await expect(item.last().locator("mark")).toHaveText(["@AI 助手（admin）"]);
  const latest = await (await api.get(path + "messages?after=4")).json();
  expect(latest.items.at(-1).mentions).toEqual([agent.id]);
  await input.fill("连续消息");
  await input.press("Enter");
  await expect(item.last()).toContainText("连续消息");
  await item.last().hover();
  await item.last().getByText("多选").click();
  await expect(item.last().locator(".room-tools small")).toHaveText("#6");
  await expect(item.last().locator(".room-tools small")).toHaveAttribute(
    "title",
    /:/,
  );
});

/** 两个浏览器上下文分别登录，不能靠共享会话或同页本地回显通过。 */
test("空间所有者与编辑者实时互发，撤权后停止接收", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const root = "/api/v1/",
    headers = { "X-KnowTrace": "1" };
  const [space] = await (await page.request.get(root + "workspaces")).json();
  const [project] = await (
    await page.request.get(root + "workspaces/" + space.id + "/projects")
  ).json();
  const account = {
    username: "联调成员" + Date.now(),
    password: "member-password",
  };
  const users = root + "workspaces/" + space.id + "/members";
  expect(
    (await page.request.post(root + "users", { headers, data: account })).ok(),
  ).toBeTruthy();
  const grant = async (role: string) =>
    expect(
      (
        await page.request.put(users, {
          headers,
          data: { username: account.username, role },
        })
      ).ok(),
    ).toBeTruthy();
  await grant("editor");
  const name = "多用户验收" + Date.now();
  const path = root + "projects/" + project.id + "/rooms";
  const room = await (
    await page.request.post(path, { headers, data: { name } })
  ).json();
  const other = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  try {
    expect(
      (
        await other.request.post(root + "auth/login", {
          headers,
          data: account,
        })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await other.request.put(root + "auth/me/avatar", {
          headers,
          data: { avatar: "panda" },
        })
      ).ok(),
    ).toBeTruthy();
    for (const p of [page, other]) {
      await p.goto("/#/rooms");
      await p.getByRole("button", { name: new RegExp(name) }).click();
      await p.getByRole("button", { name: "加入协作室" }).click();
      await expect(
        p.locator('[data-ui="room-connection"][data-status="connected"]'),
      ).toBeVisible();
    }
    const speak = async (p: typeof page, value: string) => {
      await p.getByRole("textbox", { name: "发送消息" }).fill(value);
      await p.getByRole("button", { name: /发\s*送/ }).click();
    };
    await speak(page, "接口已部署，请验证");
    await expect(other.getByText("接口已部署，请验证")).toBeVisible();
    await other.getByLabel("消息操作").click();
    await other.getByRole("menuitem", { name: "回复" }).click();
    await speak(other, "前端验证通过");
    await expect(page.getByText("前端验证通过")).toBeVisible();
    await expect(page.locator('[data-ui="room-message"]').last()).toContainText(
      account.username,
    );
    expect(
      await other
        .locator('[data-ui="conversation"]')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBeTruthy();
    const avatar = page.locator(".room-message .ant-avatar svg").last();
    await avatar.hover();
    await expect(page.locator('[data-ui="profile-card"]')).toContainText(
      account.username,
    );
    const input = page.getByRole("textbox", { name: "发送消息" });
    await input.fill("@联调");
    await expect(
      page.getByRole("option", { name: account.username }),
    ).toBeVisible();
    await input.press("Enter");
    await expect(input).toHaveValue("@" + account.username + " ");
    await input.press("Shift+Enter");
    await input.pressSequentially("OK");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(input).toHaveValue("@" + account.username + " \nOK");
    await input.press("Enter");
    await expect(other.locator(".room-message.mentioned mark")).toHaveText(
      "@" + account.username,
    );
    await page.getByLabel("插入提及").click();
    await page.getByRole("option", { name: account.username }).click();
    await input.fill("继续联调");
    await input.press("Enter");
    await expect(other.locator(".room-message.grouped")).toHaveText(/继续联调/);
    await expect(
      page.locator(".room-message .ant-avatar").first(),
    ).toBeVisible();
    await expect(other.locator(".room-message.mentioned")).toHaveCount(1);
    // 在当前房间阅读时不弹窗，切回知识库后按提及对象实时提醒。
    const toast = other.locator('[data-ui="room-mention-notice"]');
    const count = other.locator('[data-ui="room-unread"]');
    const mentions = other.locator('[data-ui="room-mentions"]');
    await expect(toast).toHaveCount(0);
    await expect(count).toHaveCount(0);
    await other.goto("/#/library");
    await expect(other.locator(".shell")).toBeVisible();
    const navigation = other.locator('[data-ui="toggle-workbench-nav"]');
    const shortcut = other.locator(
      '[data-ui="navigation-notice"][data-target="rooms"]',
    );
    await other.locator("header .mobile").click();
    await navigation.click();
    // 模拟浏览器隐藏页签，并在恢复可见时触发列表补读。
    await other.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await speak(page, "普通消息只计未读");
    await expect(shortcut).toHaveAccessibleName("协作室 · 1 条未读消息");
    await expect(shortcut).toHaveText("1");
    await expect(shortcut).toBeVisible();
    await expect(count).toHaveText("1");
    await expect(mentions).toHaveCount(0);
    await expect(toast).toHaveCount(0);
    await input.fill("@联调");
    await input.press("Enter");
    await input.pressSequentially("请复测");
    await input.press("Enter");
    await expect(toast).toContainText(name);
    await expect(shortcut).toHaveAccessibleName(
      "协作室 · 2 条未读消息，含 1 条提及",
    );
    await expect(shortcut).toHaveText("@1");
    await navigation.click();
    await expect(shortcut).toHaveCount(0);
    await expect(count).toBeVisible();
    await expect(count).toHaveText("2");
    await expect(mentions).toHaveText("@1");
    await expect(other).toHaveTitle(/^\(2\) KnowTrace/);
    await other.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(other).toHaveTitle(/^KnowTrace/);
    await expect(toast).toHaveCount(1);
    await expect(page.locator('[data-ui="room-mention-notice"]')).toHaveCount(
      0,
    );
    await other.getByText("查看消息", { exact: true }).click();
    await expect(navigation).toBeHidden();
    await expect(other.locator('[data-ui="conversation"]')).toContainText(
      "请复测",
    );
    await expect(count).toHaveCount(0);
    await expect(toast).toHaveCount(0);
    await other.goto("/#/library");
    await expect(other.locator('[data-ui="conversation"]')).toHaveCount(0);
    await input.fill("@联调");
    await input.press("Enter");
    await input.pressSequentially("离线补读");
    await input.press("Enter");
    await expect(toast).toContainText(name);
    await other.reload();
    await expect(count).toHaveText("1");
    await expect(mentions).toHaveText("@1");
    await expect(toast).toHaveCount(0);
    await other.goto("/#/rooms/" + room.id);
    await expect(
      other.locator('[data-ui="room-connection"][data-status="connected"]'),
    ).toBeVisible();
    await expect(count).toHaveCount(0);
    await expect(mentions).toHaveCount(0);
    await grant("remove");
    await speak(page, "仅授权成员可见");
    await expect(other.locator('[data-ui="conversation"]')).toHaveCount(0);
    await expect(other.getByText("仅授权成员可见")).toHaveCount(0);
    expect(
      (await other.request.get(path + "/" + room.id + "/messages")).status(),
    ).toBe(403);
  } finally {
    await other.close();
  }
});

/** 创建者退出后仍可管理，删除要求归档和名称确认。 */
test("退出后归档、恢复和永久删除", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/rooms");
  const name = "短期讨论" + Date.now() + "联调".repeat(16);
  await page.getByRole("button", { name: "新建协作室" }).click();
  await page.getByLabel("协作室名称").fill(name);
  await page.getByText("创建并加入").click();
  await expect(page.getByLabel("发送消息")).toBeVisible();
  const act = async (label: string) => {
    const details = page.getByRole("button", { name: "协作室详情" });
    if (await details.isVisible()) {
      await details.click();
      await page
        .locator('[data-ui="room-details"]')
        .getByRole("button", { name: label })
        .click();
    } else {
      await page.getByLabel("协作室操作").click();
      await page.getByRole("menuitem", { name: label }).click();
    }
    const dialog = page.getByRole("dialog");
    if (label === "永久删除") {
      await expect(dialog.getByText("永久删除").last()).toBeDisabled();
      await dialog.getByLabel("确认协作室名称").fill(name);
    }
    await dialog
      .getByRole("button", { name: label === "永久删除" ? label : /确\s*认/ })
      .click();
    await expect(dialog).toHaveCount(0);
  };
  await act("退出协作室");
  await expect(page.getByText("加入协作室", { exact: true })).toBeVisible();
  const title = page.locator('[data-ui="room-entry-title"]');
  const viewport = page.viewportSize()!;
  for (const size of [viewport, { width: 360, height: 740 }]) {
    await page.setViewportSize(size);
    const row = (await title.boundingBox())!;
    const heading = (await title.getByRole("heading", { name }).boundingBox())!;
    const menu = (await title.getByLabel("协作室操作").boundingBox())!;
    expect(heading.x + heading.width / 2).toBeCloseTo(row.x + row.width / 2, 0);
    expect(menu.y + menu.height / 2).toBeCloseTo(
      heading.y + heading.height / 2,
      0,
    );
    expect(menu.x).toBeGreaterThan(heading.x + heading.width);
    expect(menu.x + menu.width).toBeLessThanOrEqual(row.x + row.width);
  }
  await page.setViewportSize(viewport);
  await act("归档协作室");
  await expect(page.getByText("加入并查看历史")).toBeVisible();
  await expect(
    page.locator("nav button").filter({ hasText: name }),
  ).toHaveCount(0);
  await act("取消归档");
  await expect(page.getByText("加入协作室", { exact: true })).toBeVisible();
  await act("归档协作室");
  await act("永久删除");
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
});

/** 文章引用在服务端发送时锁定，历史链接不随文档更新而变化。 */
test("协作室文章引用、新页签与键盘行为", async ({ page }) => {
  await signIn(page);
  const api = page.request,
    base = "/api/v1/",
    headers = { "X-KnowTrace": "1" };
  const [space] = await (await api.get(base + "workspaces")).json();
  const [project] = await (
    await api.get(base + "workspaces/" + space.id + "/projects")
  ).json();
  const root = base + "projects/" + project.id + "/";
  const title = "引用文章" + Date.now();
  const doc = await (
    await api.post(root + "documents", {
      headers,
      data: { title, content: "原始版本" },
    })
  ).json();
  const name = "文章讨论" + Date.now();
  const room = await (
    await api.post(root + "rooms", { headers, data: { name } })
  ).json();
  await page.goto("/#/rooms");
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.getByRole("button", { name: "加入协作室" }).click();
  const input = page.getByLabel("发送消息");
  await input.fill("😀 参考 ");
  await input.press("Tab");
  await expect(input).toBeFocused();
  await input.press("#");
  const search = page.getByRole("combobox", { name: "搜索文章标题" });
  await expect(search).toBeFocused();
  await search.fill(title);
  await expect(input).toHaveValue("😀 参考 #");
  await search.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("😀 参考 #" + title + " ");
  const revised = await (
    await api.patch(base + "documents/" + doc.id, {
      headers,
      data: {
        title,
        content: "发送时版本",
        base_revision_id: doc.current_revision_id,
      },
    })
  ).json();
  const url = new URL("/#/doc/" + doc.id, page.url()).href;
  const paste = async (value: string) =>
    input.evaluate((el, v) => {
      const data = new DataTransfer();
      data.setData("text/plain", v);
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, value);
  await paste(url + "?revision=" + doc.current_revision_id);
  await expect(input).toHaveValue(/固定版本/);
  await input.press("Enter");
  const links = page.locator(".room-reference");
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute(
    "href",
    "/#/doc/" + doc.id + "?revision=" + revised.current_revision_id,
  );
  await expect(links.last()).toContainText("R1");
  await page.getByLabel("引用文章", { exact: true }).click();
  await page.getByRole("option", { name: new RegExp(title) }).click();
  await expect(input).toHaveValue("#" + title + " ");
  await input.fill("");
  await paste(url);
  await expect(input).toHaveValue("#" + title + " ");
  await input.press("Enter");
  await expect(links).toHaveCount(3);
  await input.fill("保留的草稿");
  const [fixed] = await Promise.all([
    page.waitForEvent("popup"),
    links.nth(1).click(),
  ]);
  await expect(fixed.getByText("原始版本")).toBeVisible();
  await expect(input).toHaveValue("保留的草稿");
  await fixed.close();
  const first = page.locator('[data-ui="room-message"]').first();
  await first.hover();
  await first.getByText("多选").click();
  await page.getByText(/整理为知识/).click();
  await expect(page.getByLabel("审核后的结论")).toHaveValue(
    new RegExp("revision=" + revised.current_revision_id),
  );
  await page.keyboard.press("Escape");
  await page.getByText("取消选择").click();
  const feed = page.locator('[data-slot="messages"]');
  const add = async (content: string) =>
    expect(
      (
        await api.post(root + "rooms/" + room.id + "/messages", {
          headers,
          data: { operation_id: randomUUID(), content },
        })
      ).ok(),
    ).toBeTruthy();
  await add("较长消息\n".repeat(70));
  await expect
    .poll(() => feed.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(100);
  await feed.evaluate((el) => {
    el.scrollTop = 0;
  });
  // 浏览器异步派发 scroll，等会话退出自动跟随后再模拟新消息。
  const conversation = page.locator('[data-ui="conversation"]');
  await expect(conversation).toHaveAttribute("data-reading", "false");
  await add("不打断阅读");
  await expect(page.getByText("不打断阅读")).toHaveCount(1);
  expect(await feed.evaluate((el) => el.scrollTop)).toBe(0);
  await feed.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(conversation).toHaveAttribute("data-reading", "true");
  await add("继续跟随");
  await expect(page.getByText("继续跟随")).toBeInViewport();
});

/** 长列表只滚动候选区，独立搜索和取消操作保留原有草稿与选区。 */
test("协作室文章面板固定搜索栏并适配窄屏", async ({ page }) => {
  await signIn(page);
  const api = page.request,
    base = "/api/v1/",
    headers = { "X-KnowTrace": "1" };
  const [space] = await (await api.get(base + "workspaces")).json();
  const [project] = await (
    await api.get(base + "workspaces/" + space.id + "/projects")
  ).json();
  const root = base + "projects/" + project.id + "/";
  const name = "搜索验收" + Date.now();
  const long = "跨平台文档" + "与技术说明".repeat(14);
  for (let i = 0; i < 14; i++) {
    const result = await api.post(root + "documents", {
      headers,
      data: { title: long + " " + i, content: "测试正文" },
    });
    expect(result.ok()).toBeTruthy();
  }
  await api.post(root + "rooms", { headers, data: { name } });
  await page.goto("/#/rooms");
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.getByRole("button", { name: "加入协作室" }).click();
  const input = page.getByLabel("发送消息");
  await input.fill("保留草稿");
  const open = page.getByRole("button", { name: "引用文章" });
  await open.click();
  const panel = page.locator('[data-ui="room-article-picker"]');
  const search = panel.getByRole("combobox");
  const list = panel.getByRole("listbox");
  await expect(search).toBeFocused();
  await search.fill("跨平台文档");
  await expect(list.getByRole("option")).toHaveCount(14);
  expect((await panel.boundingBox())!.width).toBe(560);
  const top = (await search.boundingBox())!.y;
  await search.press("ArrowUp");
  await expect(list.getByRole("option").last()).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect((await search.boundingBox())!.y).toBe(top);
  expect(
    await list
      .locator("span[title]")
      .last()
      .evaluate((el) => el.scrollWidth > el.clientWidth),
  ).toBeTruthy();
  await search.fill("没有对应的文章名");
  await expect(panel.getByText("没有匹配的文章")).toBeVisible();
  await search.press("Escape");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("保留草稿");
  await page.setViewportSize({ width: 390, height: 844 });
  await open.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  expect(
    await panel.evaluate(
      (el) =>
        el.getBoundingClientRect().right <= innerWidth &&
        el.scrollWidth === el.clientWidth,
    ),
  ).toBeTruthy();
  await search.fill("跨平台文档");
  await search.press("ArrowDown");
  const selected = await list
    .getByRole("option")
    .nth(1)
    .locator("span[title]")
    .innerText();
  await search.press("Enter");
  await expect(input).toHaveValue("保留草稿#" + selected + " ");
});

test("协作室发送原图、查看预览并转存附件", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/rooms");
  const ui = page.locator('[data-page="rooms"]');
  await ui.getByRole("button", { name: "新建协作室" }).click();
  await page.getByLabel("协作室名称").fill("图片验收" + Date.now());
  await page.getByRole("button", { name: "创建并加入" }).click();
  await expect(
    ui.locator('[data-ui="room-connection"][data-status="connected"]'),
  ).toBeVisible();
  const file = await page.screenshot({
    clip: { x: 0, y: 0, width: 540, height: 200 },
  });
  await ui
    .locator('[data-ui="room-image-input"]')
    .setInputFiles([{ name: "test.png", mimeType: "image/png", buffer: file }]);
  await ui.getByRole("button", { name: /发\s*送$/ }).click();
  const picture = ui.locator('[data-ui="room-images"] img').first();
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await picture.locator("../..").click({ button: "right" });
  await page.getByText("保存到项目附件", { exact: true }).click();
  await expect(page.getByText("已保存到项目附件")).toBeVisible();
});

/** 用户设定跨刷新保留，窄屏收起列表分隔条并改用抽屉。 */
test("协作室分隔条限制尺寸、记忆偏好并支持双击恢复", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await signIn(page);
  await page.goto("/#/rooms");
  await page.getByRole("button", { name: "新建协作室" }).click();
  const name = "分栏验证" + Date.now();
  await page.getByLabel("协作室名称").fill(name);
  await page.getByRole("button", { name: "创建并加入" }).click();
  await expect(
    page.locator('[data-ui="conversation"] strong').first(),
  ).toHaveText(name);
  const list = page.locator('[data-axis="list"]');
  const input = page.locator('[data-axis="composer"]');
  const nav = page.locator('[data-slot="room-list"]');
  const composer = page.locator('[data-slot="composer"]');
  const drag = async (handle: typeof list, x: number, y: number) => {
    await handle.hover();
    const box = (await handle.boundingBox())!;
    const cx = box.x + box.width / 2,
      cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + x, cy + y, { steps: 5 });
    await page.mouse.up();
  };
  await drag(list, 80, 0);
  await drag(input, 0, -60);
  await expect(nav).toHaveCSS("width", "340px");
  await expect(composer).toHaveCSS("height", "180px");
  await page.reload();
  await expect(nav).toHaveCSS("width", "340px");
  await expect(composer).toHaveCSS("height", "180px");
  await drag(list, -200, 0);
  await drag(input, 0, 110);
  await expect(nav).toHaveCSS("width", "200px");
  await expect(composer).toHaveCSS("height", "100px");
  await drag(list, 300, 0);
  await expect(nav).toHaveCSS("width", "420px");
  await list.dblclick();
  await input.dblclick();
  await expect(nav).toHaveCSS("width", "260px");
  await expect(composer).toHaveCSS("height", "120px");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list).toBeHidden();
  await page.getByRole("button", { name: "协作室详情" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator('[data-ui="room-details"]')).toContainText(name);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
