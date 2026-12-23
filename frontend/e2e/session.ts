import { expect, type Locator, type Page } from "@playwright/test";

/** 等待弹窗完成缩放，避免悬停后选项随入场动画移出鼠标位置。 */
export async function waitForDialogReady(dialog: Locator) {
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS("opacity", "1");
  await expect(dialog).not.toHaveClass(/ant-zoom-(appear|enter)/);
}

/** 整理目录的场景需要空目录可见，保留已有的文章状态筛选。 */
export async function showEmptyFolders(page: Page) {
  await page.locator('[data-ui="filter-knowledge-tree"]').click();
  await page.getByLabel("隐藏空目录").uncheck();
  await page.keyboard.press("Escape");
}

export async function signIn(page: Page) {
  const post = async (path: string, data: object) => {
    const result = await page.request.post("/api/v1/" + path, {
      headers: { "X-KnowTrace": "1" },
      data,
    });
    expect(result.ok()).toBeTruthy();
    return result.json();
  };
  const { initialized } = await (
    await page.request.get("/api/v1/auth/status")
  ).json();
  await post(initialized ? "auth/login" : "auth/setup", {
    username: "admin",
    password: "test-password",
  });
  if (!initialized) {
    const space = await post("workspaces", { name: "测试空间" });
    await post("workspaces/" + space.id + "/projects", { name: "测试项目" });
  }
}
