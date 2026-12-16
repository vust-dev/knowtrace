import { expect, type Page } from "@playwright/test";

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
