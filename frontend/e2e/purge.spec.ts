import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("所有者核对删除范围和名称后彻底删除项目及最后一个空空间", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const data = { username: "空空间测试", password: "test-password" };
  expect(
    (await page.request.post("/api/v1/users", { headers, data })).ok(),
  ).toBeTruthy();
  const owner = await browser.newPage({ baseURL });
  await owner.request.post("/api/v1/auth/login", { headers, data });
  const post = async (path: string, name: string) => {
    const r = await owner.request.post("/api/v1/" + path, {
      headers,
      data: { name },
    });
    expect(r.ok()).toBeTruthy();
    return r.json();
  };
  const space = await post("workspaces", "待清理空间");
  const project = await post(
    "workspaces/" + space.id + "/projects",
    "待清理项目",
  );
  const root = "/api/v1/projects/" + project.id;
  await owner.request.post(root + "/documents", {
    headers,
    data: { title: "示例文章", content: "正文" },
  });
  await owner.request.post(root + "/attachments", {
    headers,
    multipart: {
      file: {
        name: "a.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("123"),
      },
    },
  });
  await owner.goto("/#/settings/workspaces");
  const forbidden: string[] = [];
  owner.on("response", (r) => {
    if (r.status() === 403) forbidden.push(r.url());
  });
  const spaceButton = owner.getByRole("button", { name: "彻底删除空间" });
  await expect(spaceButton).toBeDisabled();
  const trash = async () => {
    await owner
      .locator(".center-line")
      .filter({ hasText: project.name })
      .getByRole("button", { name: /删\s*除/ })
      .click();
    await owner.locator(".ant-popconfirm .ant-btn-primary").click();
  };
  await trash();
  await owner.getByText("恢复项目").click();
  await trash();
  await expect(spaceButton).toBeDisabled();
  await owner.getByRole("button", { name: "彻底删除", exact: true }).click();
  const dialog = owner.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "彻底删除", exact: true });
  const input = dialog.getByRole("textbox");
  await expect(dialog).toContainText("1 篇");
  await expect(dialog).toContainText("1 个（3 B）");
  await input.fill(project.name + " ");
  await expect(confirm).toBeDisabled();
  await input.fill(project.name);
  await confirm.click();
  await expect(spaceButton).toBeEnabled();
  await spaceButton.click();
  await expect(confirm).toBeDisabled();
  await input.fill(project.name);
  await expect(confirm).toBeDisabled();
  await input.fill(space.name);
  await confirm.click();
  await expect(owner.locator("main")).toContainText("尚未加入工作空间");
  await owner.getByText("返回工作台").click();
  await expect(owner.locator("main")).toContainText("还没有可用的工作空间");
  expect(forbidden).toEqual([]);
  await owner.close();
});
