import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("个人头像可预设、上传、恢复，上传的头像仅登录可见", async ({
  page,
  request,
}) => {
  await signIn(page);
  await page.goto("/#/settings/profile");
  await expect(page).toHaveTitle("KnowTrace · 知识库");
  const choice = page.getByRole("button", { name: "狐狸" });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  const png = await choice.screenshot();
  await page
    .getByLabel("选择头像文件")
    .setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
  const image = page.locator(".center-user img");
  await expect(image).toHaveJSProperty("naturalWidth", 128);
  const src = (await image.getAttribute("src"))!;
  expect((await request.get(src)).status()).toBe(401);
  await page.reload();
  await expect(image).toHaveJSProperty("naturalWidth", 128);
  await page.getByText("恢复首字母").click();
  await expect(image).toHaveCount(0);
  expect((await page.request.get(src)).status()).toBe(404);
});
