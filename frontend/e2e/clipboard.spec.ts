import { expect, test } from "@playwright/test";
import { signIn } from "./session";

test("局域网 HTTP 下复制弹窗链接并粘贴，浏览器未触发复制时保留选区", async ({
  page,
}) => {
  await signIn(page);
  const headers = { "X-KnowTrace": "1" };
  const space = await (
    await page.request.post("/api/v1/workspaces", {
      headers,
      data: { name: "局域网分享" },
    })
  ).json();
  const ws = "/api/v1/workspaces/" + space.id;
  await page.request.put(ws + "/sharing", { headers, data: { enabled: true } });
  const project = await (
    await page.request.post(ws + "/projects", {
      headers,
      data: { name: "复制测试" },
    })
  ).json();
  const doc = await (
    await page.request.post("/api/v1/projects/" + project.id + "/documents", {
      headers,
      data: { title: "复制分享测试" },
    })
  ).json();
  // Keep all requests on the isolated test server while exercising an insecure HTTP origin.
  const origin = "http://192.168.1.100:18763";
  await page.route(origin + "/**", async (route) => {
    const req = route.request();
    const response = await page.request.fetch(new URL(req.url()).pathname, {
      method: req.method(),
      headers: { "X-KnowTrace": "1", "Content-Type": "application/json" },
      data: req.postDataBuffer() ?? undefined,
    });
    await route.fulfill({ response });
  });
  await page.goto(origin + "/#/doc/" + doc.id);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await page.getByRole("button", { name: /分\s*享/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("创建分享链接").click();
  const link = dialog.getByLabel("分享链接");
  const url = await link.inputValue();
  expect(url).toContain(origin + "/#/s/");
  await dialog.evaluate((el) => {
    const input = document.createElement("input");
    input.id = "paste-test";
    el.querySelector(".ant-modal-body")!.append(input);
  });
  const paste = page.locator("#paste-test");
  await paste.fill("old");
  await paste.selectText();
  await paste.press("ControlOrMeta+c");
  const button = dialog.getByText("复制链接");
  await button.click();
  await paste.fill("");
  await paste.press("ControlOrMeta+v");
  await expect(paste).toHaveValue(url, { timeout: 1000 });
  await page.evaluate(() => {
    document.execCommand = () => true;
  });
  await button.click();
  await expect(page.getByText(/请手动复制/)).toBeVisible();
  await expect(link).toBeFocused();
  expect(
    await link.evaluate((el: HTMLInputElement) =>
      el.value.slice(el.selectionStart!, el.selectionEnd!),
    ),
  ).toBe(url);
});
