import { expect, test } from "@playwright/test";
import { showEmptyFolders, signIn } from "./session";

test("知识树跨层移动和组内排序刷新后仍生效", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 950 });
  const api = "/api/v1/";
  const spaces = await (await page.request.get(api + "workspaces")).json();
  const projects = await (
    await page.request.get(api + "workspaces/" + spaces[0].id + "/projects")
  ).json();
  const root = api + "projects/" + projects[0].id + "/";
  /** 使用真实数据检查保存后的父目录与排序。 */
  async function create(path: string, data: object) {
    const r = await page.request.post(root + path, {
      data,
      headers: { "X-KnowTrace": "1" },
    });
    expect(r.ok()).toBeTruthy();
    return r.json();
  }
  const ids = new Map<string, string>();
  for (const name of ["接口文档", "运维文档", "API"]) {
    ids.set(name, (await create("folders", { name })).id);
  }
  await create("folders", { name: "api", parent_id: ids.get("运维文档") });
  // 确保起点与目标不能同时出现在可视区，覆盖长树跨屏移动。
  for (let i = 0; i < 14; i++)
    await create("documents", { title: "长树示例 " + i });
  for (const title of ["连接说明", "授权说明"]) {
    ids.set(title, (await create("documents", { title })).id);
  }
  await page.goto("/#/library");
  await showEmptyFolders(page);
  const node = (label: string) =>
    page.locator('[data-ui="tree-node"]').filter({ hasText: label }).first();
  // 模拟起拖前滚屏后原鼠标坐标落在另一行，浏览器必须取消该次拖动。
  await node("授权说明").dispatchEvent("mousedown", { button: 0 });
  const canceled = await node("连接说明").evaluate(
    (el) =>
      !el.dispatchEvent(
        new DragEvent("dragstart", {
          bubbles: true,
          cancelable: true,
          dataTransfer: new DataTransfer(),
        }),
      ),
  );
  expect(canceled).toBe(true);
  await expect(page.locator('[data-ui="tree-root-drop"]')).toHaveCount(0);
  /** 在同类节点上沿排序，在目录中间放入子项。 */
  async function drag(a: string, b: string, y: number, status = 200) {
    const source = node(a);
    const destination = node(b);
    await source.hover();
    await page.mouse.down();
    // 原生拖动确立后才滚动到目标，避免 dragTo 先滚屏再在原坐标触发 dragstart。
    const box = (await source.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 8, { steps: 5 });
    await expect(page.locator('[data-ui="tree-root-drop"]')).toBeVisible();
    await destination.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const dest = (await destination.boundingBox())!;
    await page.mouse.move(dest.x + 20, dest.y + y);
    await page.mouse.move(dest.x + 18, dest.y + y);
    await expect(destination).toHaveAttribute(
      "data-drop",
      y === 1 ? "before" : "inside",
    );
    const saved = page.waitForResponse((r) => r.url().endsWith("/move"), {
      timeout: 5000,
    });
    await page.mouse.up();
    const r = await saved;
    expect(r.url()).toContain("/" + ids.get(a) + "/move");
    expect(r.status(), await r.text()).toBe(status);
    await expect(node(a)).toHaveAttribute("draggable", "true");
  }
  await drag("授权说明", "连接说明", 1);
  await drag("运维文档", "接口文档", 1);
  await page.reload();
  const labels = page.locator(".tree-label");
  await expect
    .poll(() => labels.allTextContents())
    .toEqual(expect.arrayContaining(["授权说明", "连接说明"]));
  const order = await labels.allTextContents();
  expect(order.indexOf("授权说明")).toBeLessThan(order.indexOf("连接说明"));
  expect(order.indexOf("运维文档")).toBeLessThan(order.indexOf("接口文档"));
  // 目标中已有 api，拒绝移动后应恢复整棵树的可见顺序，仍能继续拖动。
  await drag("API", "运维文档", 10, 409);
  await expect(page.getByText(/同级已有同名目录/)).toBeVisible();
  await expect(labels).toHaveText(order);
  await drag("授权说明", "接口文档", 10);
  await drag("接口文档", "运维文档", 10);
  await page
    .getByRole("treeitem", { name: /运维文档/ })
    .locator(".ant-tree-switcher")
    .click();
  await expect(node("接口文档")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "全部展开", exact: true }).click();
  await expect(node("授权说明")).toBeVisible();
  expect((await node("授权说明").boundingBox())!.x).toBeGreaterThan(
    (await node("接口文档").boundingBox())!.x,
  );
});
