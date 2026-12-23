import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("管理员配置清理策略，关闭自动清理后仍可确认手动执行", async ({ page }) => {
  await signIn(page);
  const endpoint = "/api/v1/system/cleanup";
  const before = await (await page.request.get(endpoint)).json();
  try {
    await page.goto("/#/settings/data");
    await page.getByRole("tab", { name: "数据清理" }).click();
    const time = page.getByLabel("每天执行时间（北京时间）");
    const tokenDays = page.getByLabel("失效令牌保留天数");
    const shareDays = page.getByLabel("失效分享保留天数");
    const run = page.getByRole("button", { name: "立即清理" });
    const save = page.getByRole("button", { name: "保存清理策略" });
    await expect(time).toHaveValue("03:00");
    await expect(tokenDays).toHaveValue("30");
    await time.fill("04:25");
    await tokenDays.fill("14");
    await shareDays.fill("45");
    await expect(run).toBeDisabled();
    await page.getByRole("button", { name: "基础设置" }).click();
    await page.getByText("继续编辑").click();
    await page.getByRole("switch", { name: "自动清理" }).click();
    await save.click();
    await expect(page.getByText("清理策略已保存")).toBeVisible();
    await page.reload();
    await page.getByRole("tab", { name: "数据清理" }).click();
    await expect(time).toHaveValue("04:25");
    await expect(time).toBeDisabled();
    await expect(tokenDays).toHaveValue("14");
    await expect(shareDays).toHaveValue("45");
    await expect(page.getByText("已关闭", { exact: true })).toBeVisible();
    await run.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("无法撤销");
    await dialog.getByRole("button", { name: /取\s*消/ }).click();
    await expect(dialog).toBeHidden();
    expect((await (await page.request.get(endpoint)).json()).last).toEqual(
      before.last,
    );
    await run.click();
    await dialog.getByRole("button", { name: "确认清理" }).click();
    await expect(page.getByText(/已清理访问令牌.*耗时/)).toBeVisible();
    await expect(page.getByText(/· 手动/)).toBeVisible();
  } finally {
    expect(
      (
        await page.request.put(endpoint, {
          headers: { "X-KnowTrace": "1" },
          data: before.policy,
        })
      ).ok(),
    ).toBeTruthy();
  }
});
