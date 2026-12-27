import { test, expect, type Locator, type Page } from "@playwright/test";
import { signIn, waitForDialogReady } from "./session";

/** 提示覆盖复选框及文字，不改变选项的可访问名称。 */
async function checkProjectHint(page: Page) {
  const dialog = page.getByRole("dialog");
  const checkbox = dialog.getByRole("checkbox", {
    name: "创建项目",
    exact: true,
  });
  await waitForDialogReady(dialog);
  await checkbox.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "仅工作空间所有者可创建项目",
  );
  await page.mouse.move(0, 0);
}

test("个人令牌只显示一次，可撤销", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/ai?tab=tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  await checkProjectHint(page);
  const pictures = page.getByRole("checkbox", { name: "读取文章图片" });
  await expect(pictures).not.toBeChecked();
  await pictures.check();
  await expect(page.locator('[data-ui="document-image-grant"]')).toBeVisible();
  await pictures.uncheck();
  const readNotes = page.getByRole("checkbox", { name: "读取个人批注" });
  const manageNotes = page.getByRole("checkbox", { name: "管理个人批注" });
  await expect(readNotes).not.toBeChecked();
  await manageNotes.check();
  await expect(readNotes).toBeChecked();
  await readNotes.uncheck();
  await expect(manageNotes).not.toBeChecked();
  await page.getByLabel("令牌名称").fill("开发机");
  await page
    .getByRole("checkbox", { name: /测试项目/ })
    .first()
    .check();
  await page.getByText("90 天", { exact: true }).click();
  await page.getByText("永不过期", { exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /创\s*建/ })
    .click();
  const token = await page.getByLabel("新令牌").inputValue();
  expect(token).toMatch(/^kt_/);
  await page.getByText("已保存").click();
  await page.reload();
  await expect(page.getByText("开发机")).toBeVisible();
  await expect(page.getByLabel("新令牌")).toHaveCount(0);
  await page
    .getByRole("row", { name: /开发机/ })
    .getByRole("button", { name: /^撤\s*销$/ })
    .click();
  await page.getByText("确认撤销").click();
  await expect(page.getByText("开发机")).toHaveCount(0);
  await expect(page.getByText("失效记录")).toHaveCount(0);
  await expect(page.getByText("已撤销")).toHaveCount(0);
});

test("仅显示有效令牌，宽屏和窄屏下每个时间各占一行", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/v1/tokens", async (route) => {
    const token = {
      created_at: "2025-12-16T09:05:00Z",
      last_used_at: "2026-12-18T09:05:00Z",
      workspace_ids: [],
      version: 1,
      access_workspace_ids: [],
      project_ids: [],
      scopes: ["read"],
    };
    await route.fulfill({
      json: {
        workspaces: [],
        projects: [],
        tokens: [
          {
            ...token,
            id: "1",
            name: "有效工具",
            expires_at: "2099-12-28T09:05:00Z",
          },
          {
            ...token,
            id: "2",
            name: "过期工具",
            expires_at: "2025-02-01T00:00:00Z",
          },
          {
            ...token,
            id: "3",
            name: "撤销工具",
            revoked_at: "2025-01-02T00:00:00Z",
          },
        ],
      },
    });
  });
  await page.goto("/#/settings/ai?tab=tokens");
  await expect(page.getByText("有效工具")).toBeVisible();
  await expect(page.getByText(/过期工具|撤销工具|失效记录/)).toHaveCount(0);
  const times = page.getByRole("cell", { name: /创建.*最近.*到期/ });
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1500, 390]) {
    await page.setViewportSize({ width, height: 850 });
    const layout = await times.evaluate((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const lines = new Set(Array.from(range.getClientRects(), (r) => r.top));
      return { lines: lines.size, fits: cell.scrollWidth <= cell.clientWidth };
    });
    expect(layout).toEqual({ lines: 3, fits: true });
  }
});

test("仅授权新空间和新项目，不授权已有项目", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/ai?tab=tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  await page.getByLabel("令牌名称").fill("初始化工具");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /创\s*建/ })
    .click();
  await expect(page.getByText(/请选择已有项目/)).toBeVisible();
  for (const name of ["创建工作空间", "创建项目"]) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /创\s*建/ })
    .click();
  const token = await page.getByLabel("新令牌").inputValue();
  const headers = { Authorization: "Bearer " + token };
  const info = await (
    await page.request.get("/api/v1/tokens/current", { headers })
  ).json();
  expect(info.projects).toEqual([]);
  expect(info.workspaces).toEqual([]);
  expect(info.scopes).toEqual(["read", "workspace:create", "project:create"]);
  await page.getByText("已保存").click();
});

test("编辑访问令牌时确认动态授权，原密钥可访问后续项目", async ({ page }) => {
  await signIn(page);
  const api = page.request;
  const post = async (path: string, data: object) => {
    const response = await api.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data,
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const w = await post("workspaces", { name: "动态测试空间" });
  const projects = "workspaces/" + w.id + "/projects";
  const a = await post(projects, { name: "指定甲" });
  const token = await post("tokens", { name: "授权助手", project_ids: [a.id] });
  await page.goto("/#/settings/ai?tab=tokens");
  const row = page.getByRole("row").filter({ hasText: "授权助手" });
  await row.locator('[data-ui="edit-token"]').click();
  await checkProjectHint(page);
  const access = page.getByRole("checkbox", {
    name: /动态测试空间 · 全部项目/,
  });
  await expect(
    page.getByRole("checkbox", { name: /动态测试空间 \/ 指定甲/ }),
  ).toBeChecked();
  await access.check();
  const save = page.getByRole("button", { name: /^保\s*存$/ });
  await save.click();
  await page.getByText("返回修改").click();
  await expect(access).toBeChecked();
  await save.click();
  await page.getByText("确认授权").click();
  await expect(row).toContainText("全部项目");
  await expect(page.getByLabel("新令牌")).toHaveCount(0);
  const b = await post(projects, { name: "新增乙" });
  const visible = async () =>
    (
      await (
        await api.get("/api/v1/tokens/current", {
          headers: { Authorization: "Bearer " + token.token },
        })
      ).json()
    ).projects.map((p: { id: string }) => p.id);
  expect(await visible()).toContain(b.id);
  await row.locator('[data-ui="edit-token"]').click();
  await access.uncheck();
  await save.click();
  await expect(row).not.toContainText("全部项目");
  expect(await visible()).toEqual([a.id]);
});

test("按空间汇总授权，详情保留重叠授权和不可用提示", async ({ page }) => {
  await signIn(page);
  const spaces = ["Alpha", "Beta", "Gamma", "Delta", "Zeta"].map((name) => ({
    id: name,
    name,
    role: "owner",
  }));
  const projects = ["KnowTrace", "KnowTrace App", "Wiki"].map(
    (name, index) => ({
      id: "p" + index,
      name,
      workspace_name: index === 2 ? "Beta" : "Alpha",
      workspace_id: index === 2 ? "Beta" : "Alpha",
      role: "owner",
    }),
  );
  await page.route("**/api/v1/tokens", (route) =>
    route.fulfill({
      json: {
        workspaces: spaces,
        access_workspaces: spaces,
        projects,
        tokens: [
          {
            id: "test",
            name: "Codex",
            created_at: "2026-12-16T09:05:00Z",
            version: 1,
            workspace_ids: [...spaces.map((s) => s.id), "lost"],
            access_workspace_ids: ["Beta", "lost"],
            project_ids: ["p0", "p1", "p2", "removed"],
            scopes: [
              "read",
              "workspace:create",
              "project:create",
              "doc:update",
              "doc:create",
              "memo:manage",
            ],
          },
        ],
      },
    }),
  );
  await page.goto("/#/settings/ai?tab=tokens");
  const summary = page.locator('[data-ui="token-summary"]');
  await expect(summary.locator(".token-space")).toHaveCount(3);
  await expect(summary).toContainText("授权不可用 · 1 个空间、1 个项目");
  await summary.getByText("2 个项目", { exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText("KnowTrace App");
  await summary.getByRole("button", { name: /另有 2 个工作空间/ }).click();
  const details = page.locator('[data-ui="token-details"]');
  await expect(details).toContainText("5 个工作空间 · 3 个指定项目");
  await expect(details).toContainText("管理备忘");
  const beta = details.locator("details").filter({ hasText: "Beta" });
  await expect(beta).toContainText("全部项目");
  await expect(beta.getByText("Wiki")).toBeVisible();
  await beta.locator("summary").click();
  await expect(beta.getByText("Wiki")).toBeHidden();
  const search = details.getByPlaceholder("搜索工作空间或指定项目");
  await search.fill("wiki");
  await expect(details.locator("details")).toHaveCount(1);
  await expect(beta.getByText("Wiki")).toBeVisible();
  await search.fill("zeta");
  await expect(details.locator("details")).toHaveText([/Zeta/]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /另有 3 项权限/ }).click();
  await expect(details.locator("details")).toHaveCount(5);
  await expect(details.locator('[data-slot="operations"]')).toBeInViewport();
  await page.getByRole("button", { name: "编辑授权" }).click();
  await expect(page.getByLabel("令牌名称")).toHaveValue("Codex");
});

test("AI 接入提供示例登录命令、跨端示例与可刷新的令牌入口", async ({
  page,
  context,
}) => {
  await signIn(page);
  await page.goto("/#/settings/profile");
  await page.getByRole("button", { name: "AI 接入" }).click();
  const guide = page.locator('[data-page="ai-access"]');
  await expect(guide.getByRole("tab")).toHaveCount(6);
  const menuLabel = page.locator('[data-ui="ai-menu-label"]');
  await expect(menuLabel).toBeVisible();
  expect(
    await menuLabel.evaluate(
      (node) =>
        node.getBoundingClientRect().width /
        parseFloat(getComputedStyle(node).fontSize),
    ),
  ).toBeCloseTo(4);
  await expect(guide.getByText(/请将示例地址替换/)).toBeVisible();
  await expect(guide.locator('[data-slot="chat-project"]')).toContainText(
    "在对话中选择项目无需 Git",
  );
  await expect(guide.locator('[data-slot="optional-binding"]')).toContainText(
    "绑定 Git 仓库（可选）",
  );
  await expect(guide.getByText(/--allow-http/)).not.toBeVisible();
  await expect(guide.locator('[data-slot="version-command"]')).toHaveText(
    "python3 knowtrace.py --version",
  );
  await expect(
    guide.getByText("python3 knowtrace.py status", { exact: true }),
  ).toBeVisible();
  const command = "python3 knowtrace.py login https://knowtrace.example.com";
  await expect(guide.locator('[data-slot="login-command"]')).toHaveText(
    command,
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await guide.getByRole("button", { name: "复制登录命令" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(command);
  await guide.getByText("前往访问令牌").click();
  await page.reload();
  await expect(guide.getByRole("button", { name: "创建令牌" })).toBeVisible();
  await expect(
    guide.getByText(/令牌需同时覆盖当前项目和来源项目/),
  ).toBeVisible();
  await guide.getByRole("tab", { name: "项目记忆" }).click();
  await guide.getByText("了解知识共享").click();
  await expect(page).toHaveURL(/ai\?tab=sharing$/);
  await page.reload();
  const sharing = guide.locator('[data-ui="ai-sharing"]');
  await expect(guide.getByRole("tab", { name: "知识共享" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(sharing.locator('[data-slot="search-status"]')).toContainText(
    "默认只搜索有效文章",
  );
  await expect(sharing.locator('[data-slot="search-scopes"] p')).toHaveCount(4);
  await expect(sharing.locator('[data-ui="copy-example"]')).toHaveCount(5);
  await sharing.getByRole("button", { name: "复制查询关联知识" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("关联知识中查询接口兼容性规范");
  await sharing.getByRole("button", { name: "核对访问令牌" }).click();
  await expect(guide.getByRole("button", { name: "创建令牌" })).toBeVisible();
  await guide.getByRole("tab", { name: "跨端协作" }).click();
  await expect(guide.getByText("一次完整的联调")).toBeVisible();
  await guide.getByRole("tab", { name: "常见问题" }).click();
  await guide.getByText("为什么配置了共享却搜索不到？").click();
  await expect(guide.getByText(/文章仍有效且在共享范围内/)).toBeVisible();
  await guide.getByText("登录失败怎么办？").click();
  await expect(guide.getByText(/核对服务地址/)).toBeVisible();
  await guide.getByText("局域网可以使用 HTTP 登录吗？").click();
  await expect(guide.getByText(/--allow-http/)).toBeVisible();
  await page.goto("/#/memory");
  await page.locator('[data-ui="memory-guide"]').click();
  await expect(guide.getByRole("tab", { name: "项目记忆" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByText("返回工作台").click();
  await expect(page.locator('[data-page="project-memory"]')).toBeVisible();
});

/** 大量授权对象下，筛选、折叠、换栏不丢失未显示的授权，也不扩大项目范围。 */
test("令牌编辑器固定操作栏并独立管理单独授权和动态覆盖", async ({ page }) => {
  await signIn(page);
  const spaces = Array.from({ length: 20 }, (_, i) => ({
    id: "s" + i,
    name: "研发空间 " + i,
    role: "owner",
  }));
  const projects = spaces.flatMap((w) =>
    Array.from({ length: 10 }, (_, i) => ({
      id: w.id + "-" + i,
      name: "服务 " + w.id + "-" + i,
      workspace_id: w.id,
      workspace_name: w.name,
      role: "owner",
    })),
  );
  const token = {
    id: "sample",
    name: "联调助手",
    created_at: "2026-12-01T00:00:00Z",
    version: 1,
    workspace_ids: spaces.map((w) => w.id),
    access_workspace_ids: ["s0"],
    project_ids: ["s0-0", "s19-9"],
    scopes: ["read", "project:create", "doc:image", "doc:update", "room:read"],
  };
  await page.route("**/api/v1/tokens", (route) =>
    route.fulfill({
      json: {
        workspaces: spaces,
        access_workspaces: spaces,
        projects,
        tokens: [token],
      },
    }),
  );
  await page.goto("/#/settings/ai?tab=tokens");
  await page.locator('[data-ui="edit-token"]').click();
  const dialog = page.getByRole("dialog");
  await waitForDialogReady(dialog);
  const editor = dialog.locator('[data-ui="token-editor"]');
  const total = editor.locator('[data-slot="grant-count"]');
  const list = editor.locator('[data-slot="access-list"]');
  const save = editor.getByRole("button", { name: /保\s*存/ });
  await expect(total).toContainText("2 个空间 · 11 个项目 · 5 项权限");
  for (const [width, height] of [
    [2560, 1440],
    [1920, 1080],
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(dialog).toBeInViewport({ ratio: 1 });
    if (width > 800) await checkBasicRow(editor);
    const hint = editor.locator('[data-slot="access-hint"]');
    expect(
      await hint.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.clientHeight <=
            Math.ceil(parseFloat(getComputedStyle(el).lineHeight)) + 1,
      ),
    ).toBe(true);
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
      true,
    );
    expect(
      await editor.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight,
      ),
    ).toBe(true);
  }
  const search = editor.getByPlaceholder("搜索工作空间或项目");
  await editor.getByText("全部折叠").click();
  await expect(list.locator("details[open]")).toHaveCount(0);
  await editor.getByText("全部展开").click();
  await expect(list.locator("details[open]")).toHaveCount(20);
  await list.locator("summary").first().click();
  await expect(list.locator('[data-slot="covered"]').first()).toBeHidden();
  await search.fill("S0-0");
  await expect(list.locator("details")).toHaveCount(1);
  await expect(list.getByText("已覆盖")).toBeVisible();
  await list.getByRole("checkbox", { name: /全部项目/ }).uncheck();
  await expect(list.getByRole("checkbox", { name: /服务 s0-0/ })).toBeChecked();
  await expect(total).toContainText("2 个空间 · 2 个项目");
  await editor
    .getByText("操作权限", { exact: true })
    .filter({ visible: true })
    .click();
  await editor.getByRole("checkbox", { name: "更新文章" }).uncheck();
  await expect(total).toContainText("4 项权限");
  await editor
    .getByText("授权范围", { exact: true })
    .filter({ visible: true })
    .click();
  await expect(search).toHaveValue("S0-0");
  await page.route("**/api/v1/tokens/sample", (route) =>
    route.fulfill({ json: {} }),
  );
  const pending = page.waitForRequest(
    (r) => r.method() === "PATCH" && r.url().endsWith("/tokens/sample"),
  );
  await save.click();
  expect((await pending).postDataJSON()).toEqual({
    name: token.name,
    version: 1,
    project_ids: token.project_ids,
    workspace_ids: token.workspace_ids,
    access_workspace_ids: [],
    scopes: token.scopes.filter((s) => s !== "doc:update"),
  });
});

/** 窄屏创建时，校验错误自动切到权限面板，创建项目与访问已有项目分别提交。 */
test("窄屏创建令牌可搜索建项目空间并保留有效期", async ({ page }) => {
  await signIn(page);
  const [space] = await (await page.request.get("/api/v1/workspaces")).json();
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto("/#/settings/ai?tab=tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  const dialog = page.getByRole("dialog");
  await waitForDialogReady(dialog);
  await dialog.getByLabel("令牌名称").fill("建项目工具");
  const create = dialog.getByRole("button", { name: /^创\s*建$/ });
  await create.click();
  await expect(dialog.getByText(/请选择已有项目/)).toBeInViewport();
  await dialog.getByRole("checkbox", { name: "创建项目", exact: true }).check();
  const choice = dialog.getByRole("combobox", { name: "允许创建项目的空间" });
  await choice.fill(space.name);
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText(space.name, { exact: true })
    .click();
  await choice.press("Escape");
  await expect(create).toBeInViewport({ ratio: 1 });
  const submitted = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/tokens"),
  );
  await create.click();
  const request = (await submitted).postDataJSON();
  expect(request).toMatchObject({
    workspace_ids: [space.id],
    access_workspace_ids: [],
    project_ids: [],
    scopes: ["read", "project:create"],
  });
  expect(Date.parse(request.expires_at)).toBeGreaterThan(
    Date.now() + 89 * 86400000,
  );
  await expect(page.getByLabel("新令牌")).toBeVisible();
});

/** 检查标签、输入框、有效期和附加日期控件在同一行垂直居中。 */
async function checkBasicRow(editor: Locator) {
  const row = editor.locator('[data-slot="token-basics"]');
  const centers = await row
    .locator(
      'label, input[placeholder="例如，研发知识库助手"], .ant-select, .ant-picker, p, .ant-alert',
    )
    .evaluateAll((items) =>
      items.map((el) => {
        const box = el.getBoundingClientRect();
        return box.y + box.height / 2;
      }),
    );
  expect(centers.length).toBeGreaterThanOrEqual(3);
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(3);
  expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
}

test("桌面创建令牌时切换自定义日期和永不过期仍保持单行", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/ai?tab=tokens");
  await page.getByRole("button", { name: "创建令牌" }).click();
  const dialog = page.getByRole("dialog");
  await waitForDialogReady(dialog);
  const row = dialog.locator('[data-slot="token-basics"]');
  await checkBasicRow(dialog);
  for (const option of ["自定义日期", "永不过期"]) {
    await row.locator(".ant-select").click();
    await page
      .locator(".ant-select-dropdown:visible")
      .getByText(option, { exact: true })
      .click();
    await expect(
      row.locator(option === "自定义日期" ? ".ant-picker" : ".ant-alert"),
    ).toBeVisible();
    await checkBasicRow(dialog);
  }
});
