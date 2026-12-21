import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("项目转移须确认来源，成功后仅在目标空间可见", async ({ page }) => {
  await signIn(page);
  const create = async (path: string, name: string) => {
    const r = await page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data: { name },
    });
    expect(r.ok()).toBeTruthy();
    return r.json();
  };
  const a = await create("workspaces", "转移源");
  const b = await create("workspaces", "转移目标");
  const occupied = await create("workspaces/" + b.id + "/projects", "产品资料");
  await create("workspaces/" + a.id + "/projects", "产品资料");
  await page.goto("/#/settings/workspaces");
  const choose = async (label: string, name: string) => {
    const input = page.getByRole("combobox", { name: label });
    await input.click();
    const list = await input.getAttribute("aria-controls");
    await page
      .locator(".ant-select-dropdown")
      .filter({ has: page.locator('[id="' + list + '"]') })
      .getByTitle(name, { exact: true })
      .click();
  };
  await choose("管理空间", "转移源");
  const row = page.locator(".center-line").filter({ hasText: "产品资料" });
  const action = row.locator('[data-ui="transfer-project"]');
  await action.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("公开分享链接将失效");
  await dialog.getByRole("button", { name: /取\s*消/ }).click();
  await expect(dialog).toBeHidden();
  await action.click();
  const confirm = dialog.getByRole("button", { name: "确认转移" });
  await choose("目标工作空间", "转移目标");
  await dialog.getByRole("textbox").fill("产品资料");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("转移源/产品资料");
  await confirm.click();
  await expect(dialog).toContainText("目标工作空间已有同名项目");
  await expect(dialog.getByRole("textbox")).toHaveValue("转移源/产品资料");
  await expect(row).toHaveCount(1);
  const renamed = await page.request.patch("/api/v1/projects/" + occupied.id, {
    headers: { "X-KnowTrace": "1" },
    data: { name: "旧版资料" },
  });
  expect(renamed.ok()).toBeTruthy();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
  await choose("管理空间", "转移目标");
  await expect(row).toBeVisible();
  await page.goto("/#/settings/audit");
  await page
    .getByRole("row")
    .filter({ hasText: "转移源/产品资料" })
    .getByRole("button", { name: "查看" })
    .click();
  await expect(dialog).toContainText("转移目标");
  await expect(dialog).toContainText("撤销分享数");
});
