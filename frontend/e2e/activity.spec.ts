import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("操作记录区分登录和令牌写入，按对象筛选并可追溯修订", async ({ page }) => {
  await signIn(page);
  await signIn(page);
  const api = "/api/v1/";
  const headers = { "X-KnowTrace": "1" };
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const [project] = await (
    await page.request.get(api + "workspaces/" + space.id + "/projects")
  ).json();
  const token = await (
    await page.request.post(api + "tokens", {
      headers,
      data: {
        name: "联调工具",
        project_ids: [project.id],
        scopes: ["doc:create"],
      },
    })
  ).json();
  const doc = await (
    await page.request.post(api + "projects/" + project.id + "/documents", {
      headers: { ...headers, Authorization: "Bearer " + token.token },
      data: { title: "操作记录验收" },
    })
  ).json();
  await page.goto("/#/settings/activity");
  const panel = page.locator('[data-page="personal-activity"]');
  await expect(panel.getByText("全部记录")).toBeVisible();
  await panel.getByRole("tab", { name: "登录记录" }).click();
  await expect(panel.getByText("127.0.0.1").first()).toBeVisible();
  await panel.getByRole("tab", { name: "智能体操作" }).click();
  await panel
    .getByRole("button", { name: /联调工具/ })
    .first()
    .click();
  await expect(panel.getByText("重置筛选")).toBeVisible();
  await panel
    .getByRole("row")
    .filter({ hasText: "操作记录验收" })
    .first()
    .getByRole("button", { name: "详情" })
    .click();
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText(token.id);
  await expect(modal.getByText("查看固定修订")).toHaveAttribute(
    "href",
    "#/doc/" + doc.id + "?revision=" + doc.current_revision_id,
  );
  await page.keyboard.press("Escape");
  const search = panel.getByPlaceholder("搜索对象名称");
  await search.fill("找不到这条操作");
  await search.press("Enter");
  await expect(panel.getByText("没有符合条件的记录")).toBeVisible();
  await panel.getByText("重置筛选").click();
  await expect(panel.getByText(/操作记录验收/).first()).toBeVisible();
});
