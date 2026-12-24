import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("只补充产品版本也生成可对比的修订，刷新后保留", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("产品版本验证");
  await page.locator("textarea").fill("正文未变");
  const save = page.getByText("保存版本", { exact: true });
  const edit = page.locator("main button").filter({ hasText: "编辑" });
  await save.click();
  await edit.click();
  const version = page.getByPlaceholder("产品版本");
  await version.fill("v3.2.1");
  await save.click();
  await expect(
    page.locator("main small").filter({ hasText: "R2" }),
  ).toContainText("v3.2.1");
  await page.reload();
  await edit.click();
  await expect(version).toHaveValue("v3.2.1");
  await save.click();
  await page.getByText("历史版本", { exact: true }).click();
  await expect(page.locator(".diff .added")).toContainText("产品版本：v3.2.1");
  await expect(page.locator(".diff .removed")).toContainText(
    "产品版本：未填写",
  );
  await expect(page.locator(".entryRow")).toHaveCount(2);
});

test("对比多行内容与版本列对齐，窄屏可查看完整信息", async ({ page }) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const headers = { "X-KnowTrace": "1" };
  const title = "测试标题".repeat(10);
  const original = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers,
      data: { title, content: "测试内容", change_summary: "测试变更摘要" },
    })
  ).json();
  await page.request.patch("/api/v1/documents/" + original.id, {
    headers,
    data: {
      title,
      content: "测试修改内容",
      change_summary: "摘要：测试修改",
      base_revision_id: original.current_revision_id,
    },
  });
  await page.goto("/#/history/" + original.id);
  const blocks = page.locator(".diff > span > span:last-child");
  await expect(blocks).toHaveCount(3);
  const starts = await blocks.evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects())
        .filter((rect) => rect.width > 0)
        .map((rect) => rect.x);
    }),
  );
  expect(starts.length).toBeGreaterThanOrEqual(5);
  expect(new Set(starts).size).toBe(1);
  const rows = page.locator(".revision-list tbody tr");
  await expect(rows).toHaveCount(2);
  const columns = await rows.evaluateAll((rows) =>
    rows.map((row) =>
      Array.from(row.children, (cell) => cell.getBoundingClientRect().x),
    ),
  );
  expect(columns[0]).toEqual(columns[1]);
  await page.setViewportSize({ width: 390, height: 840 });
  await expect(rows.last().getByText("恢复版本")).toBeVisible();
  await expect(rows.first().getByText("当前版本")).toBeVisible();
  expect(
    await page
      .locator("main")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
});

test("最近更新和操作记录解释关联变更，版本保持 R1", async ({ page }) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const headers = { "X-KnowTrace": "1" };
  const title = "关联变更追踪";
  const doc = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers,
      data: { title, content: "正文" },
    })
  ).json();
  const result = await page.request.patch("/api/v1/documents/" + doc.id, {
    headers,
    data: {
      title,
      base_revision_id: doc.current_revision_id,
      links: [{ name: "示例资源", url: "https://example.org" }],
    },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto("/#/recent");
  const row = page.locator(".entryRow").filter({ hasText: title });
  const last = row.locator('[data-ui="last-activity"]');
  await expect(last).toContainText("新增外部资源关联");
  await expect(last).not.toContainText("修订作者");
  const actor = last.getByRole("link", { name: "admin" });
  await expect(actor).toHaveAttribute("href", "#/user/" + doc.created_by);
  await expect(actor.locator(".ant-avatar")).toBeVisible();
  await row.getByText(title).click();
  await page.getByText("历史版本", { exact: true }).click();
  await page.getByRole("tab", { name: "操作记录" }).click();
  const entries = page.locator('[data-slot="activity"]');
  await expect(entries).toHaveCount(2);
  await expect(
    entries.first().getByRole("link", { name: "admin" }),
  ).toHaveAttribute("href", "#/user/" + doc.created_by);
  await expect(entries.first()).toContainText("新增外部资源关联《示例资源》");
  await page.getByRole("tab", { name: "版本历史" }).click();
  await expect(page.locator(".revision-list .entryRow")).toHaveCount(1);
});

test("外部地址校验失败保留输入，修正后可添加和保存", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("资源地址校验");
  await page.locator("textarea").fill("正文");
  const save = page.getByText("保存版本", { exact: true });
  await save.click();
  await page.locator("main button").filter({ hasText: "编辑" }).click();
  const summary = page
    .locator("summary")
    .filter({ hasText: "知识与外部资源关联" });
  await summary.click();
  const name = page.getByPlaceholder("资源名称");
  const url = page.getByPlaceholder("https://", { exact: true });
  const add = page.getByRole("button", { name: "添加关联" });
  const error = page.getByText("请输入有效的 HTTP(S) 地址");
  const drafts: unknown[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname.endsWith("/draft") &&
      request.method() === "PUT"
    )
      drafts.push(request.postDataJSON().links);
  });
  await name.fill("参考资料");
  for (const invalid of [
    "abc",
    "ftp://example.org",
    "https://",
    "http://bad host",
    "http://bad%20host",
    "https://example.org:99999",
  ]) {
    await url.fill(invalid);
    await add.click();
    await expect(error, invalid).toBeVisible();
    await expect(url).toHaveValue(invalid);
    await expect(name).toHaveValue("参考资料");
    await expect(summary).toContainText("（0）");
  }
  // 在地址仍有错误时触发一次正文草稿保存，确认无效关联没有进入请求。
  await page.locator("textarea").fill("编辑正文");
  await expect(page.getByText("个人草稿已保存")).toBeVisible();
  // 只修改正文时不发送关联字段，避免清空其他设备的修改。
  expect(drafts).toEqual([undefined]);
  await url.fill("  https://example.org/docs  ");
  await expect(error).toBeHidden();
  await add.click();
  await expect(summary).toContainText("（1）");
  await save.click();
  await expect(page.getByRole("link", { name: "参考资料" })).toHaveAttribute(
    "href",
    "https://example.org/docs",
  );
});

test("最近更新为缺少操作记录的旧文章标明修订作者", async ({ page }) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const doc = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers: { "X-KnowTrace": "1" },
      data: { title: "旧版迁移文章", content: "旧版正文" },
    })
  ).json();
  // 模拟旧迁移包还原后的文章列表，保留真实修订作者及版本信息。
  await page.route("**/api/v1/projects/*/documents", async (route) => {
    const response = await route.fetch();
    const rows = await response.json();
    const source = rows.find((row: { id: string }) => row.id === doc.id);
    expect(source).toBeDefined();
    const legacy = {
      ...source,
      last_action: null,
      last_actor: null,
      last_actor_id: null,
      last_actor_avatar: null,
    };
    await route.fulfill({ response, json: [legacy] });
  });
  await page.goto("/#/recent");
  const row = page.locator(".entryRow").filter({ hasText: "旧版迁移文章" });
  const last = row.locator('[data-ui="last-activity"]');
  await expect(last).toContainText("（修订作者）");
  const author = last.getByRole("link", { name: "admin" });
  await expect(author).toHaveAttribute("href", "#/user/" + doc.created_by);
  await expect(author.locator(".ant-avatar")).toBeVisible();
  await expect(row).toContainText("R1");
});

test("长文概览按实际折行定位，逐处导航并在切换修订后重置", async ({ page }) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  const [project] = await (
    await page.request.get("/api/v1/workspaces/" + space.id + "/projects")
  ).json();
  const headers = { "X-KnowTrace": "1" };
  const title = "长文版本对比";
  const lines = Array.from(
    { length: 150 },
    (_, i) => "第 " + i + " 段  项目实施记录",
  );
  lines[18] = "自动换行的长段落".repeat(180);
  const doc = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers,
      data: { title, content: lines.join("\n") },
    })
  ).json();
  lines.splice(145, 1);
  lines[70] = "更新中段的实施说明";
  lines.splice(3, 0, "新增一行", "新增第二行");
  const result = await page.request.patch("/api/v1/documents/" + doc.id, {
    headers,
    data: {
      title,
      content: lines.join("\n"),
      base_revision_id: doc.current_revision_id,
    },
  });
  expect(result.ok()).toBeTruthy();
  await page.goto("/#/history/" + doc.id);
  const overview = page.locator('[data-ui="revision-overview"]');
  const marks = overview.locator('[data-slot="change"]');
  await expect(marks).toHaveCount(3);
  await expect(marks.first()).toHaveAttribute("title", "第 1 处 · 新增 2 行");
  await expect(marks.nth(1)).toHaveAttribute("data-kind", "modified");
  await expect(marks.last()).toHaveAttribute("title", "第 3 处 · 删除 1 行");
  const body = overview.locator("pre");
  const thumb = overview.locator('[data-slot="viewport"]');
  await marks.last().click();
  await expect(overview.getByText("3 / 3 · 删除 1 行")).toBeVisible();
  await expect(body.locator(".removed").last()).toBeInViewport();
  await expect
    .poll(() => thumb.evaluate((el) => parseFloat(el.style.top)))
    .toBeGreaterThan(80);
  await overview.getByText("上一处").click();
  await expect(body.getByText("更新中段的实施说明")).toBeInViewport();
  const desktop = await marks.nth(1).evaluate((el) => parseFloat(el.style.top));
  await page.setViewportSize({ width: 390, height: 840 });
  await expect
    .poll(() => marks.nth(1).evaluate((el) => parseFloat(el.style.top)))
    .toBeGreaterThan(desktop + 3);
  await overview.getByText("下一处").click();
  await overview.getByText("下一处").click();
  await expect(body.locator(".added").first()).toBeInViewport();
  await expect(overview.getByText("1 / 3 · 新增 2 行")).toBeVisible();
  await page
    .locator(".entryRow")
    .first()
    .getByRole("button", { name: /R2/ })
    .click();
  await expect(overview.getByText("暂无变更")).toBeVisible();
  await expect(marks).toHaveCount(0);
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(0);
});
