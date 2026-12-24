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

/** 两种来源共用待复核计数，核对共享规则后只保留尚未处理的引用。 */
test("项目记忆显示跨项目复核原因并直达对应规则", async ({ page }) => {
  await signIn(page);
  const api = "/api/v1/";
  const headers = { "X-KnowTrace": "1" };
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const projects = api + "workspaces/" + space.id + "/projects";
  const [target] = await (await page.request.get(projects)).json();
  const src = await (
    await page.request.post(projects, {
      headers,
      data: { name: "复核规范来源" },
    })
  ).json();
  const root = api + "projects/" + target.id;
  const sharing = root + "/knowledge-sharing";
  const button = page.locator('[data-ui="knowledge-sharing"]');
  const banner = page.locator('[data-ui="sharing-review-alert"]');
  const reviews = page.locator('[data-ui="sharing-reviews"]');
  const sidebar = page.locator('[data-ui="sharing-badge"]');
  for (const kind of ["memory", "document"]) {
    const title = kind === "memory" ? "界面加载规范" : "联调接口约定";
    const doc = await (
      await page.request.post(api + "projects/" + src.id + "/documents", {
        headers,
        data: { title, content: "初版" },
      })
    ).json();
    const rule = await page.request.post(sharing, {
      headers,
      data: {
        kind,
        source_id: src.id,
        resource_id: doc.id,
        reviewed_revision_id: doc.current_revision_id,
        strategy: "on_demand",
        summary: "初版",
        priority: 20,
        sort_order: 100,
        audience: "selected",
        project_ids: [target.id],
      },
    });
    expect(rule.ok(), await rule.text()).toBeTruthy();
    if (kind === "document") {
      const link = await page.request.post(root + "/documents", {
        headers,
        data: { title: "联调流程", content: "[约定](/#/doc/" + doc.id + ")" },
      });
      expect(link.ok()).toBeTruthy();
    }
    const update = await page.request.patch(api + "documents/" + doc.id, {
      headers,
      data: {
        title,
        content: "修订后",
        base_revision_id: doc.current_revision_id,
      },
    });
    expect(update.ok()).toBeTruthy();
  }
  await page.goto("/#/memory");
  await expect(sidebar).toHaveText("2");
  await expect(button.locator('[data-slot="review-count"]')).toHaveText("2");
  await expect(banner).toContainText("2 篇共享文章已更新");
  await banner.getByText("查看详情").click();
  await expect(reviews).toBeInViewport();
  await expect(reviews).toContainText("需要复核（2）");
  await expect(reviews).toContainText("引用的原文已更新至 R2");
  await expect(reviews).toContainText("记忆对应的原文已更新至 R2");
  await expect(reviews.getByRole("link", { name: "查看原文" })).toHaveCount(2);
  await reviews.getByText("调整规则").click();
  await expect(page.locator('[data-ui="sharing-form"]')).toContainText(
    "界面加载规范",
  );
  await page.getByText("核对并保存", { exact: true }).click();
  await expect(reviews).toContainText("需要复核（1）");
  await expect(sidebar).toHaveText("1");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(banner).toContainText("1 篇共享文章已更新");
  await button.click();
  await expect(reviews.getByText("联调接口约定")).toBeInViewport();
  await expect(reviews.getByText("调整规则")).toHaveCount(0);
  expect(await reviews.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  const state = await (await page.request.get(sharing)).json();
  const rule = state.rules.find((r: { kind: string }) => r.kind === "document");
  const removed = await page.request.post(sharing, {
    headers,
    data: { id: rule.id, version: rule.version, remove: true },
  });
  expect(removed.ok()).toBeTruthy();
  await page.reload();
  await expect(button).toBeVisible();
  await expect(banner).toHaveCount(0);
  await expect(sidebar).toHaveCount(0);
  await expect(button.locator('[data-slot="review-count"]')).toHaveCount(0);
});
