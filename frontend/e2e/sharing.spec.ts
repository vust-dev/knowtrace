import { signIn, waitForDialogReady } from "./session";
import { test, expect, type Page } from "@playwright/test";

const homepage = "https://vust-dev.github.io/knowtrace/";

async function previewScreenshot(page: Page) {
  const image = page
    .locator("article .ant-image")
    .filter({ has: page.getByAltText("截图") });
  await image.click();
  const preview = page.locator(".ant-image-preview-img");
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty("naturalWidth", 1);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
}

test("固定版本引用与免登录分享", async ({ page, browser }) => {
  page.setDefaultTimeout(6500);
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const target = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers,
      data: { title: "功能说明书", content: "详细信息" },
    })
  ).json();
  expect(space.sharing_enabled).toBe(false);
  await page.goto("/#/doc/" + target.id);
  const actions = page.locator(".actions").filter({ hasText: "历史版本" });
  await expect(actions).toContainText("编辑");
  await expect(actions).not.toContainText(/0|分享/);
  await page.request.put("/api/v1/workspaces/" + space.id + "/sharing", {
    headers,
    data: { enabled: true },
  });
  await page.goto("/#/new");
  await page.reload();
  await page.getByPlaceholder("输入知识标题").fill("本次发布");
  await page.locator("textarea").pressSequentially("内容[[");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "引用文章标题" }).click();
  await dialog
    .getByRole("combobox", { name: "引用文章标题" })
    .fill("功能说明书");
  await page.locator(".ant-select-item-option").getByText("功能说明书").click();
  await dialog.getByRole("combobox", { name: "阅读版本" }).click();
  await page
    .locator(".ant-select-item-option")
    .getByText(/固定 R1/)
    .click();
  await dialog.getByText("插入引用").click();
  await expect(page.locator("textarea")).toHaveValue(
    "内容[功能说明书 · R1](/#/doc/" +
      target.id +
      "?revision=" +
      target.current_revision_id +
      ")",
  );
  const upload = await page.request.post(
    "/api/v1/projects/" + project.id + "/attachments",
    {
      headers,
      multipart: {
        file: {
          name: "pixel.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
            "base64",
          ),
        },
      },
    },
  );
  const image = await upload.json();
  const editor = page.locator("textarea");
  await editor.fill(
    (await editor.inputValue()) + "\n\n![截图](" + image.url + ")",
  );
  await page.getByText("保存版本", { exact: true }).click();
  await previewScreenshot(page);
  const popup = page.waitForEvent("popup");
  await page.locator("article a").click();
  const tab = await popup;
  await expect(tab.locator("article")).toHaveText("详细信息");
  await tab.close();
  await page.getByRole("button", { name: /分\s*享/ }).click();
  await dialog.getByPlaceholder(/任何获得链接/).fill("hello");
  await dialog.getByText("创建分享链接").click();
  const url = await dialog.getByLabel("分享链接").inputValue();
  expect(url).toContain(new URL(page.url()).origin + "/#/s/");
  expect(new URL(url).hash).toMatch(/^#\/s\/[a-zA-Z0-9]{16}$/);
  await dialog.getByRole("button", { name: /完\s*成/ }).click();
  await page.getByRole("button", { name: /分\s*享/ }).click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const copy = dialog.getByRole("button", { name: "复制链接" });
  const rotate = dialog.getByRole("button", { name: "重新生成" });
  const revoke = dialog.getByRole("button", { name: "撤销链接" });
  const buttons = copy.or(rotate).or(revoke);
  await expect(copy).toBeVisible();
  await expect(buttons).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 850 });
    // Measure all three buttons in the same frame while the dialog animates.
    const tops = await buttons.evaluateAll((elements) =>
      elements.map((el) => el.getBoundingClientRect().top),
    );
    expect(tops).toEqual([tops[0], tops[0], tops[0]]);
    const expiry = dialog.locator("td.share-expiry");
    expect(
      await expiry.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 850 });
  await waitForDialogReady(dialog);
  await rotate.hover();
  await expect(
    page.getByRole("tooltip").filter({ hasText: "重新生成" }),
  ).toBeVisible();
  await rotate.click();
  await expect(page.getByText(/重新生成后原链接立即失效/)).toBeVisible();
  await page
    .locator(".ant-popconfirm")
    .getByRole("button", { name: /取\s*消/ })
    .click();
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(url);
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
  const sourceUrl = page.url();
  await page.locator("header .account").click();
  await page.getByRole("menuitem", { name: "系统设置" }).click();
  await page.getByRole("button", { name: "文章分享" }).click();
  await expect(page).toHaveURL(/#\/settings\/shares$/);
  await page.reload();
  await page.evaluate(() => navigator.clipboard.writeText("cleared"));
  await page
    .getByRole("row")
    .filter({ hasText: "本次发布" })
    .getByRole("button", { name: "复制链接" })
    .click();
  await expect(page.getByText("失效记录")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(url);
  const guest = await browser.newPage();
  const external: string[] = [];
  guest.on("request", (r) => {
    if (new URL(r.url()).origin !== new URL(url).origin) external.push(r.url());
  });
  await guest.goto(url);
  const password = guest.getByPlaceholder("请输入访问密码");
  await expect(password).toBeVisible();
  await expect(guest.getByRole("link", { name: "KnowTrace" })).toHaveAttribute(
    "href",
    homepage,
  );
  await expect(guest.locator('[data-ui="share-promotion"]')).toHaveCount(0);
  await expect(guest.locator('[data-ui="share-password-brand"]')).toHaveText(
    "知迹 · 开源自托管知识库",
  );
  await expect(guest.getByRole("link")).toHaveCount(1);
  await expect(password).toHaveAttribute("autocomplete", "off");
  await expect(password).toHaveAttribute("data-bwignore", "true");
  for (const width of [1280, 390]) {
    await guest.setViewportSize({ width, height: 850 });
    const input = await guest
      .locator(".share-password .ant-input-affix-wrapper")
      .boundingBox();
    const button = await guest
      .getByRole("button", { name: "查看文章" })
      .boundingBox();
    expect(button).toMatchObject({
      width: input!.width,
      height: input!.height,
      x: input!.x,
    });
  }
  await guest.setViewportSize({ width: 1280, height: 850 });
  await password.fill("incorrect");
  await guest.getByText("查看文章").click();
  await expect(guest.getByText("访问密码错误")).toBeVisible();
  await expect(guest.locator('[data-page="share-unavailable"]')).toHaveCount(0);
  await password.fill("hello");
  await guest.getByText("查看文章").click();
  await expect(guest.locator("article")).toContainText("功能说明书");
  for (const [name, href] of [
    ["KnowTrace", homepage],
    ["知迹 · KnowTrace", homepage],
    ["GitHub", "https://github.com/vust-dev/knowtrace"],
  ]) {
    const link = guest.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
  }
  expect(external).toEqual([]);
  await expect(guest.getByAltText("截图")).toHaveJSProperty("naturalWidth", 1);
  await previewScreenshot(guest);
  await expect(guest.locator("aside,article a")).toHaveCount(0);
  await page
    .getByRole("row")
    .filter({ hasText: "本次发布" })
    .getByRole("button", { name: "撤销链接" })
    .click();
  await page.getByRole("button", { name: "确认撤销" }).click();
  await expect(
    page.getByRole("row").filter({ hasText: "本次发布" }),
  ).toHaveCount(0);
  await guest.reload();
  await expect(
    guest.getByRole("heading", { name: "书页轻合，余韵未尽" }),
  ).toBeVisible();
  await expect(guest.locator("article, form")).toHaveCount(0);
  await expect(guest.getByText("本次发布")).toHaveCount(0);
  await guest.close();
  await page.goto(sourceUrl);
  await page.getByRole("button", { name: /分\s*享/ }).click();
  await expect(dialog.getByText("暂无有效链接")).toBeVisible();
  await expect(dialog.getByText("失效记录")).toHaveCount(0);
  await expect(dialog.getByText("已撤销")).toHaveCount(0);
  await expect(rotate).toHaveCount(0);
});

test("系统设置可以切换当前页打开文章引用，外部链接仍在新标签页打开", async ({
  page,
}) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const info = await (await page.request.get("/api/v1/system/info")).json();
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  async function article(title: string, content: string) {
    return (
      await page.request.post("/api/v1/projects/" + project.id + "/documents", {
        headers,
        data: { title, content },
      })
    ).json();
  }
  const target = await article("当前页目标", "目标内容");
  const to = "/#/doc/" + target.id + "?revision=" + target.current_revision_id;
  const source = await article(
    "当前页来源",
    "[引用](" + to + ") [外部](https://example.org/)",
  );
  try {
    await page.goto("/#/settings/basic");
    await expect(page.getByRole("radio", { name: "新标签页" })).toBeChecked();
    await page.getByRole("radio", { name: "当前页" }).check();
    await page.getByText("保存设置").click();
    await expect(page.getByText("系统配置已保存")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("radio", { name: "当前页" })).toBeChecked();
    await page.goto("/#/doc/" + source.id);
    await expect(page.getByRole("link", { name: "外部" })).toHaveAttribute(
      "target",
      "_blank",
    );
    await page.getByRole("link", { name: "引用", exact: true }).click();
    await expect(page).toHaveURL(to);
    await expect(page.locator("article")).toHaveText("目标内容");
    await page.getByText("查看最新版").click();
    const backlinks = page.getByRole("region", { name: "以下文章引用了本文" });
    await expect(
      backlinks.getByRole("link", { name: "当前页来源" }),
    ).toHaveAttribute("target", "_self");
    await backlinks.getByRole("link", { name: "当前页来源" }).click();
    await expect(page).toHaveURL("/#/doc/" + source.id);
    await expect(page.locator("article")).toContainText("引用");
    await expect(backlinks).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL("/#/doc/" + target.id);
  } finally {
    await page.request.put("/api/v1/system/settings", { headers, data: info });
  }
});

test("失效页面适配窄屏与减少动态效果，网络异常保留重试提示", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/s/invalid-preview");
  const end = page.locator('[data-page="share-unavailable"]');
  await expect(end.getByText(/联系分享者获取新的链接/)).toBeVisible();
  await expect(end.locator("button, article")).toHaveCount(0);
  await expect(end.locator('[data-ui="share-heading"] a .brand')).toBeVisible();
  await expect(end.locator("footer a")).toHaveCount(0);
  await expect(end.locator("a")).toHaveAttribute("href", homepage);
  await expect(end.locator(".book-volume")).toHaveCSS("animation-name", "none");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.route("**/api/v1/public/read", (route) => route.abort());
  await page.goto("/#/s/network-test");
  await expect(page.getByText("读取失败，请刷新重试")).toBeVisible();
  await expect(end).toHaveCount(0);
});

test("阅读期间到期后清除正文并显示失效插画", async ({ page }) => {
  await page.clock.install();
  await page.route("**/api/v1/public/read", (route) =>
    route.fulfill({
      json: {
        title: "限时文章",
        content: "这段内容应在到期时隐藏",
        revision_number: 1,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        proof: "test",
        downloads: false,
      },
    }),
  );
  await page.goto("/#/s/reading");
  await expect(page.locator("article")).toContainText("这段内容应在到期时隐藏");
  await page.clock.fastForward(65_000);
  await expect(
    page.getByRole("heading", { name: "书页轻合，余韵未尽" }),
  ).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  await expect(page.getByText("限时文章")).toHaveCount(0);
});

test("多图正文预留尺寸，滚动加载预览，放大才取原图", async ({
  page,
  browser,
}) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const root = "/api/v1/projects/" + project.id;
  const buffer = await page.screenshot({
    clip: { x: 0, y: 0, width: 800, height: 400 },
  });
  const urls: string[] = [];
  for (const name of ["first.png", "last.png"]) {
    const upload = await page.request.post(root + "/attachments", {
      headers,
      multipart: { file: { name, mimeType: "image/png", buffer } },
    });
    urls.push((await upload.json()).url);
  }
  const doc = await (
    await page.request.post(root + "/documents", {
      headers,
      data: {
        title: "多图预览",
        content:
          "![首图](" +
          urls[0] +
          ")\n\n" +
          "间隔段落\n\n".repeat(80) +
          "![尾图](" +
          urls[1] +
          ")",
      },
    })
  ).json();
  await page.request.put("/api/v1/workspaces/" + space.id + "/sharing", {
    headers,
    data: { enabled: true },
  });
  const share = await (
    await page.request.post("/api/v1/documents/" + doc.id + "/shares", {
      headers,
      data: { revision_id: doc.current_revision_id, hours: 1 },
    })
  ).json();
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  for (const [reader, route, width] of [
    [page, "/doc/" + doc.id, 1080],
    [guest, "/s/" + share.token, 640],
  ] as const) {
    const requests: string[] = [];
    reader.on("request", (r) => {
      const url = new URL(r.url());
      if (
        url.pathname.includes("/public/files/") ||
        url.pathname.endsWith("/content")
      )
        requests.push(url.search);
    });
    await reader.goto("/#" + route);
    const images = reader.locator('[data-ui="article-image"]');
    await expect(images).toHaveCount(2);
    await expect(reader.getByAltText("首图")).toBeVisible();
    expect(
      await images.last().evaluate((el) => el.clientHeight),
    ).toBeGreaterThan(100);
    await expect(images.last().locator("img")).toHaveCount(0);
    expect(requests).toEqual(["?preview=" + width]);
    await images.last().scrollIntoViewIfNeeded();
    await reader.getByAltText("尾图").click();
    await expect(reader.locator(".ant-image-preview-img")).toHaveJSProperty(
      "naturalWidth",
      800,
    );
    await expect
      .poll(() => requests)
      .toEqual(["?preview=" + width, "?preview=" + width, ""]);
    await reader.keyboard.press("Escape");
  }
  await guest.close();
});

test("管理员关闭推广后，分享正文、密码和失效页面都不再显示品牌外链", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.goto("/#/settings/basic");
  const toggle = page.getByRole("switch", { name: "分享页面品牌推广" });
  await expect(toggle).toBeChecked();
  const guest = await browser.newPage({
    viewport: { width: 320, height: 720 },
  });
  try {
    await toggle.click();
    await page.getByText("保存设置").click();
    await expect(page.getByText("系统配置已保存")).toBeVisible();
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await guest.route("**/api/v1/public/read", (route) => {
      const { token } = route.request().postDataJSON();
      if (token === "invalid")
        return route.fulfill({ status: 404, json: { message: "已失效" } });
      return route.fulfill({
        json:
          token === "password"
            ? { locked: true }
            : {
                title: "阅读测试",
                content: "保留正文",
                revision_number: 1,
                created_at: new Date().toISOString(),
                expires_at: new Date(Date.now() + 60_000).toISOString(),
                proof: "test",
                downloads: false,
              },
      });
    });
    for (const [token, text] of [
      ["reading", "保留正文"],
      ["password", "此文章需要访问密码"],
      ["invalid", "书页轻合，余韵未尽"],
    ]) {
      const status = guest.waitForResponse("**/api/v1/auth/status");
      await guest.goto("/#/s/" + token);
      expect((await (await status).json()).share_branding_enabled).toBe(false);
      await expect(guest.getByText(text)).toBeVisible();
      await expect(guest.getByRole("link")).toHaveCount(0);
      await expect(guest.locator(".brand")).toBeVisible();
      await expect(
        guest.locator(".share-promotion, .share-password-brand"),
      ).toHaveCount(0);
    }
  } finally {
    await guest.close();
    await page.request.put("/api/v1/system/settings", {
      headers: { "X-KnowTrace": "1" },
      data: { share_branding_enabled: true },
    });
  }
});
