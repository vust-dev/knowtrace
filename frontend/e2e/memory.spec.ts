import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("项目记忆：文章加入、全文预览、编辑提示和撤回", async ({ page }) => {
  await signIn(page);
  const api = "/api/v1/";
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const [project] = await (
    await page.request.get(api + "workspaces/" + space.id + "/projects")
  ).json();
  const doc = await (
    await page.request.post(api + "projects/" + project.id + "/documents", {
      headers: { "X-KnowTrace": "1" },
      data: { title: "项目协作约定", content: "变更接口前先核对契约。" },
    })
  ).json();
  await page.goto("/#/doc/" + doc.id);
  await page.locator('[data-ui="article-memory"]').click();
  const form = page.getByRole("dialog");
  await expect(form.getByText("保存记忆")).toBeVisible();
  await form.getByLabel("记忆摘要").fill("修改接口时核对跨端约定");
  await form.getByText("始终读取", { exact: true }).click();
  await form.getByText("保存记忆").click();
  await expect(page.locator('[data-ui="memory-badge"]')).toContainText(
    "始终读取",
  );
  await page.goto("/#/edit/" + doc.id);
  await expect(page.locator('[data-ui="memory-warning"]')).toBeVisible();
  await page.goto("/#/memory");
  const view = page.locator('[data-page="project-memory"]');
  const entry = view
    .locator('[data-ui="memory-entry"]')
    .filter({ hasText: doc.title });
  await expect(entry).toContainText("修改接口时核对跨端约定");
  await view.getByText("上下文预览").click();
  await expect(page.locator('[data-ui="memory-preview"]')).toContainText(
    doc.content,
  );
  await page.keyboard.press("Escape");
  await entry.getByRole("button", { name: /停\s*用/ }).click();
  await expect(entry).toContainText("已停用");
  await entry.getByRole("button", { name: /启\s*用/ }).click();
  await expect(entry).toContainText("始终读取");
  await entry.getByText("移除").click();
  await page.locator(".ant-popconfirm .ant-btn-primary").click();
  await expect(entry).toHaveCount(0);
  await view.getByText("变更记录").click();
  await expect(page.locator('[data-ui="memory-history"]')).toContainText(
    "移出记忆",
  );
});

test("空间所有者配置公共来源后可检索及取消共享", async ({ page }) => {
  await signIn(page);
  const api = "/api/v1/";
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const headers = { "X-KnowTrace": "1" };
  const src = await (
    await page.request.post(api + "workspaces/" + space.id + "/projects", {
      headers,
      data: { name: "公共技术规范" },
    })
  ).json();
  await page.request.post(api + "projects/" + src.id + "/documents", {
    headers,
    data: {
      title: "通用字段规范",
      content: "统一字段语义",
      product_version: "v1.2.0",
    },
  });
  await page.goto("/#/memory");
  await page.locator('[data-ui="knowledge-sharing"]').click();
  await page.locator('[data-ui="add-sharing"]').click();
  const form = page.locator('[data-ui="sharing-form"]');
  await form.getByLabel("来源项目").click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText("公共技术规范", { exact: true })
    .click();
  await page
    .getByRole("dialog")
    .last()
    .getByRole("button", { name: /保\s*存/ })
    .click();
  await expect(page.locator('[data-ui="sharing-panel"]')).toContainText(
    "公共技术规范",
  );
  await page.goto("/#/search?q=通用字段规范");
  await page.getByLabel("检索范围").click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText("工作空间公共知识")
    .click();
  await expect(page.locator('[data-slot="result-meta"] > span')).toHaveText([
    "项目：公共技术规范",
    "路径：根目录",
    "版本：v1.2.0",
    /共享只读/,
  ]);
  await page.goto("/#/memory");
  await page.locator('[data-ui="knowledge-sharing"]').click();
  await page.getByText("取消共享", { exact: true }).click();
  await page
    .locator(".ant-popconfirm")
    .getByRole("button", { name: /确\s*定/ })
    .click();
  await expect(page.locator('[data-ui="sharing-panel"]')).toContainText(
    "未配置共享来源",
  );
});
