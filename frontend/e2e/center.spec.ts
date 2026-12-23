import { expect, test } from "@playwright/test";
test("设置：创建用户、配置角色、检查授权来源、审计及撤权", async ({
  page,
  browser,
}) => {
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const post = async (path: string, body: object) =>
    page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data: body,
    });
  const credentials = { username: "admin", password: "test-password" };
  const ready = (await (await page.request.get("/api/v1/auth/status")).json())
    .initialized;
  if (ready) {
    expect((await post("auth/login", credentials)).ok()).toBeTruthy();
  } else {
    await page.goto("/#/settings/basic");
    await expect(page.locator(".signin input:visible")).toHaveCount(2);
    await expect(page.getByText("从全站迁移包还原")).toBeVisible();
    await page.getByPlaceholder("输入用户名").fill(credentials.username);
    await page
      .locator(".signin input[type=password]")
      .fill(credentials.password);
    await page.locator("button[type=submit]").click();
    await expect(page.getByRole("main")).toContainText("还没有可用的工作空间");
    for (const name of ["工作空间", "项目"]) {
      const select = page.getByRole("combobox", { name, exact: true });
      await select.click();
      await expect(select).toHaveAttribute("aria-expanded", "true");
      const listId = await select.getAttribute("aria-controls");
      const empty = page.locator(`[id="${listId}"] .ant-empty-description`);
      await expect(empty).toHaveText("暂无数据");
      expect(
        await empty.evaluate(
          (el) =>
            el.clientHeight <=
            Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
        ),
      ).toBeTruthy();
      await select.press("Escape");
      await expect(select).toHaveAttribute("aria-expanded", "false");
    }
    await page.getByText("前往空间设置").click();
    const modal = page.getByRole("dialog");
    for (const [action, name] of [
      ["新建工作空间", "测试空间"],
      ["新建项目", "测试项目"],
    ]) {
      await page.getByText(action, { exact: true }).click();
      await modal.getByPlaceholder("名称").fill(name);
      await modal.locator("button[type=submit]").click();
      await expect(modal).toBeHidden();
    }
    await page.getByText("返回工作台").click();
    await expect(page.locator("main h1")).toHaveText("知识库");
  }
  await post("workspaces", { name: "研发资料" });
  await page.goto("/");
  const button = (name: string) =>
    page.locator("button").filter({ hasText: name });
  const nav = (name: string) =>
    page.locator(".center nav button").filter({ hasText: name });
  await expect(page.locator("aside > .tree")).toBeVisible();
  await expect(page).toHaveURL(/\/library$/);
  for (const [label, path] of [
    ["备忘录", "memos"],
    ["最近更新", "recent"],
    ["标签", "tags"],
    ["附件", "files"],
    ["回收站", "trash"],
    ["知识库", "library"],
  ]) {
    await page.locator("aside nav button").filter({ hasText: label }).click();
    await expect(page).toHaveURL(new RegExp("#/" + path + "$"));
    await expect(page.locator("main small").first()).toHaveText(
      "测试项目 / " + label,
    );
    const expected = path === "library" ? 1 : 0;
    await expect(page.getByText("导入 Markdown", { exact: true })).toHaveCount(
      expected,
    );
    await expect(page.getByRole("button", { name: /导出/ })).toHaveCount(
      expected,
    );
    if (path === "files") {
      const info = await (await page.request.get("/api/v1/system/info")).json();
      await expect(page.locator("#attachment-hint")).toContainText("PDF");
      await expect(page.locator("#attachment-hint")).toContainText(
        info.max_upload_size_mb + " MB",
      );
      await expect(page.locator("main input[type=file]")).toHaveAttribute(
        "accept",
        info.attachment_extensions.join(","),
      );
    }
  }
  const workbench = page.url();
  await page.locator("header .account").click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "个人主页",
    "系统设置",
    "关于知迹",
    "退出登录",
  ]);
  await page.getByRole("menuitem", { name: "系统设置", exact: true }).click();
  await expect(page).toHaveURL(/#\/settings\/profile$/);
  await expect(page.locator(".center header > span").last()).toHaveText(
    "系统设置",
  );
  await expect(page.locator(".center-page > small")).toHaveText(
    "系统设置 / 个人资料",
  );
  await nav("用户管理").click();
  await button("新建用户").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("用户名").fill("陈晓");
  await dialog.getByLabel("初始密码").fill("test-account-2026");
  await button("创建用户").click();
  await expect(page.locator("tbody")).toContainText("陈晓");
  await nav("角色权限").click();
  await button("新建角色").click();
  await dialog.getByLabel("角色名称").fill("测试团队");
  await dialog.getByText("编辑者", { exact: true }).first().click();
  await dialog.getByText("只读", { exact: true }).last().click();
  await button("保存角色").click();
  await expect(page.locator("tbody")).toContainText("测试空间 · 编辑者");
  await nav("用户管理").click();
  await page
    .locator("tr")
    .filter({ hasText: "陈晓" })
    .getByText("分配角色", { exact: true })
    .click();
  await dialog.getByText("测试团队", { exact: true }).click();
  await button("保存分配").click();
  await expect(page.locator("tbody")).toContainText("测试团队");
  const row = page.locator("tbody tr").filter({ hasText: "陈晓" });
  await row.getByText("查看权限来源").click();
  await expect(row.getByText("角色「测试团队」 · 编辑者")).toBeVisible();
  await expect(row.getByText("角色「测试团队」 · 只读")).toBeVisible();
  await nav("空间设置").click();
  await expect(page.locator("tbody")).toContainText("测试团队 · 编辑者");
  await nav("审计日志").click();
  await expect(page).toHaveURL(/#\/settings\/audit$/);
  await expect(page.locator("tbody")).toContainText("陈晓 / 测试团队");
  const loginRow = page
    .locator("tbody tr")
    .filter({ hasText: "登录成功" })
    .first();
  await expect(loginRow.locator("td").nth(4)).toHaveText("admin");
  await expect(loginRow.locator("td").first()).toHaveText(
    /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/,
  );
  await expect(loginRow).toContainText("127.0.0.1");
  await loginRow.getByRole("button", { name: "查看" }).click();
  await expect(dialog).toContainText("请求 ID");
  await expect(dialog).toContainText("对象 ID");
  await expect(dialog.locator("code").first()).toHaveText(/[a-f0-9-]{36}/);
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByText("返回工作台").click();
  await expect(page).toHaveURL(workbench);
  const spaces = await (await page.request.get("/api/v1/workspaces")).json();
  await page.goto("/#/settings/audit");
  await expect(page).toHaveURL(/#\/settings\/audit$/);
  await nav("空间设置").click();
  await expect(page).toHaveURL(/#\/settings\/workspaces$/);
  await expect(page.locator("tbody")).toContainText("陈晓");
  await nav("附件设置").click();
  await expect(page.getByLabel("单个附件大小上限（MB）")).toBeVisible();
  await nav("数据管理").click();
  await page.getByRole("tab", { name: "全站迁移" }).click();
  const download = page.waitForEvent("download");
  await button("导出全站数据").click();
  expect((await download).suggestedFilename()).toMatch(/^KnowTrace-.*\.zip$/);
  const member = await browser.newPage({ baseURL: new URL(page.url()).origin });
  const r = await member.request.post("/api/v1/auth/login", {
    headers: { "X-KnowTrace": "1" },
    data: { username: "陈晓", password: "test-account-2026" },
  });
  expect(r.ok()).toBeTruthy();
  await member.goto("/#/settings/workspaces");
  const picker = member.getByRole("combobox", { name: "管理空间" });
  await picker.click();
  const options = member.locator(".ant-select-dropdown:visible");
  await expect(options).toContainText("测试空间");
  await expect(options).toContainText("研发资料");
  await picker.press("Escape");
  await expect(member.locator("nav")).not.toContainText("用户管理");
  await nav("角色权限").click();

  await page.locator("tbody button").first().click();
  await expect(dialog).toContainText("陈晓");
  await dialog.getByText("无权限", { exact: true }).first().click();
  await dialog.getByText("无权限", { exact: true }).last().click();
  await button("保存角色").click();
  await expect(page.locator("tbody")).toContainText("未授权空间");
  await member.reload();
  await expect(member.getByRole("main")).toContainText("尚未加入工作空间");
  await member.close();
  const other = spaces.find((s: { name: string }) => s.name === "研发资料");
  const target = await (
    await post("workspaces/" + other.id + "/projects", { name: "跨空间项目" })
  ).json();
  const doc = await (
    await post("projects/" + target.id + "/documents", { title: "跨空间链接" })
  ).json();
  const tab = await page.context().newPage();
  await tab.goto("/#/doc/" + doc.id);
  await expect(tab.getByRole("main")).toContainText("跨空间链接");
  await tab.locator("aside nav button").filter({ hasText: "知识库" }).click();
  await expect(tab).toHaveURL(/#\/library$/);
  await tab.reload();
  await expect(tab.getByRole("main")).toContainText("跨空间项目 / 知识库");
  await tab.getByRole("combobox", { name: "工作空间", exact: true }).click();
  await tab
    .locator(".ant-select-item-option")
    .getByText("测试空间", { exact: true })
    .click();
  await expect(tab.locator("header")).toContainText("测试项目");
  await tab.goBack();
  await expect(tab.getByRole("main")).toContainText("跨空间项目 / 知识库");
  await tab.close();
  expect(errors).toEqual([]);
});
