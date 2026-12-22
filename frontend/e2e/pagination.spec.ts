import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("审计分页显示筛选总数、页码、范围和本页条数", async ({ page }) => {
  await signIn(page);
  const logs = Array.from({ length: 23 }, (_, i) => ({
    id: String(i),
    actor: i < 12 ? "admin" : "test",
    action: "login",
    target: "admin",
    created_at: "2026-12-15T01:00:00Z",
  }));
  await page.route("**/api/v1/system/audit?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const offset = Number(params.get("offset"));
    const limit = Number(params.get("limit"));
    const filtered = logs.filter((row) =>
      row.actor.includes(params.get("q") || ""),
    );
    return route.fulfill({
      headers: { "X-Total-Count": String(filtered.length) },
      json: filtered.slice(offset, offset + limit),
    });
  });
  await page.goto("/#/settings/audit");
  const footer = page.locator(".audit-pagination");
  await expect(footer).toContainText("共 23 条 · 第 1–20 条（本页 20 条）");
  await expect(page.locator("tbody tr.ant-table-row")).toHaveCount(20);
  await footer.locator(".ant-pagination-item-2").click();
  await expect(footer).toContainText("共 23 条 · 第 21–23 条（本页 3 条）");
  await expect(footer.locator(".ant-pagination-next")).toHaveClass(
    /ant-pagination-disabled/,
  );
  await footer.locator(".ant-select").click();
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: /^10\s*条/ })
    .click();
  await expect(footer).toContainText("共 23 条 · 第 1–10 条（本页 10 条）");
  const jump = footer.locator(".ant-pagination-options-quick-jumper input");
  await expect(jump).toHaveAttribute("autocomplete", "off");
  await expect(jump).toHaveAttribute("data-bwignore", "true");
  await jump.fill("3");
  await jump.press("Enter");
  await expect(footer).toContainText("第 21–23 条");
  const search = page.getByPlaceholder(
    "搜索操作人、IP、请求 ID、记录编号或对象",
  );
  await search.fill("admin");
  await search.press("Enter");
  await expect(footer).toContainText("共 12 条 · 第 1–10 条");
  await search.fill("无匹配记录");
  await search.press("Enter");
  await expect(footer).toContainText("共 0 条");
});

test("匿名分享失败可按 IP 查询、复制并查看审计快照", async ({ page }) => {
  await signIn(page);
  const ip = "2001:db8:1234:5678:1234:5678:1234:5678";
  const requestId = "10b395a6-003d-453c-a742-411c20458a42";
  await page.route("**/api/v1/system/audit?*", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    const rows =
      q === ip
        ? [
            {
              id: "test",
              actor: "-",
              actor_id: null,
              action: "share_failed",
              created_at: "2026-12-16T09:11:42Z",
              target: "发布说明 R2",
              target_id: "share-id",
              request_id: requestId,
              client_ip: ip,
              context: {
                workspace: "研发中心",
                project: "知识库项目",
                title: "发布说明",
                revision_number: 2,
              },
            },
          ]
        : [];
    return route.fulfill({
      headers: { "X-Total-Count": String(rows.length) },
      json: rows,
    });
  });
  await page.goto("/#/settings/audit");
  const search = page.getByPlaceholder(
    "搜索操作人、IP、请求 ID、记录编号或对象",
  );
  await search.fill(ip);
  await search.press("Enter");
  const row = page.getByRole("row").filter({ hasText: "匿名访客" });
  await expect(row).toContainText(/:\d\d:42/);
  const copy = row.getByRole("button", { name: "复制客户端 IP " + ip });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(copy).toBeVisible();
    expect(
      await row
        .locator(".audit-time")
        .evaluate((cell) => cell.scrollWidth <= cell.clientWidth),
    ).toBe(true);
    expect(
      await copy.evaluate((button) => button.scrollWidth <= button.clientWidth),
    ).toBe(true);
  }
  await copy.hover();
  await expect(page.getByRole("tooltip")).toContainText(ip);
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(ip);
  await row.getByRole("button", { name: "查看" }).click();
  const dialog = page.getByRole("dialog");
  for (const value of [
    requestId,
    ip,
    "研发中心",
    "知识库项目",
    "发布说明",
    "R2",
    "share-id",
    "分享密码验证失败",
  ])
    await expect(dialog).toContainText(value);
});
