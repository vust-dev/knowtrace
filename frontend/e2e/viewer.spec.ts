import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("只读成员可下载单个附件，不能进入回收站或导出项目", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const account = { username: "只读成员", password: "viewer-password" };
  const api = "/api/v1/";
  const [space] = await (await page.request.get(api + "workspaces")).json();
  const path = api + "workspaces/" + space.id;
  const [project] = await (await page.request.get(path + "/projects")).json();
  expect(
    (await page.request.post(api + "users", { headers, data: account })).ok(),
  ).toBeTruthy();
  expect(
    (
      await page.request.put(path + "/members", {
        headers,
        data: { username: account.username, role: "viewer" },
      })
    ).ok(),
  ).toBeTruthy();
  const upload = await page.request.post(
    api + "projects/" + project.id + "/attachments",
    {
      headers,
      multipart: {
        file: {
          name: "可查阅.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("read me"),
        },
      },
    },
  );
  const file = await upload.json();
  const member = await browser.newPage({ baseURL });
  expect(
    (
      await member.request.post(api + "auth/login", { headers, data: account })
    ).ok(),
  ).toBeTruthy();
  await member.goto("/#/trash");
  await expect(member).toHaveURL(/#\/library$/);
  await expect(member.locator("aside nav")).not.toContainText("回收站");
  await expect(member.getByRole("button", { name: /导出/ })).toHaveCount(0);
  await member.locator("aside nav button").filter({ hasText: "附件" }).click();
  await expect(
    member.getByRole("link", { name: "可查阅.txt" }),
  ).toHaveAttribute("href", file.url);
  expect(await (await member.request.get(file.url)).text()).toBe("read me");
  await expect(member.getByText("复制引用")).toHaveCount(0);
  await member.close();
});
