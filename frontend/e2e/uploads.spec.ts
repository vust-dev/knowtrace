import { test, expect } from "@playwright/test";
import { signIn } from "./session";

test("新建草稿可保留或放弃，附件卡片预览并复制引用", async ({
  page,
  context,
}) => {
  await signIn(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/new");
  const editor = page.locator("textarea");
  const title = page.getByPlaceholder("输入知识标题");
  const back = page.locator("main button").filter({ hasText: /返\s*回/ });
  const files = page.locator("aside nav button").filter({ hasText: "附件" });
  const create = page.locator("aside button").filter({ hasText: "新建知识" });
  const paste = async () => {
    await editor.evaluate((el) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#087963";
      ctx.fillRect(0, 0, 300, 150);
      ctx.fillStyle = "#fff";
      ctx.font = "22px sans-serif";
      ctx.fillText("KnowTrace", 88, 85);
      const data = new DataTransfer();
      data.items.add(
        new File(
          [
            Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), (c) =>
              c.charCodeAt(0),
            ),
          ],
          "预览测试.png",
          { type: "image/png" },
        ),
      );
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect(editor).toHaveValue(/预览测试.png/);
    return (await editor.inputValue()).match(
      /\((\/api\/v1\/attachments\/[^)]+)\)/,
    )![1];
  };
  await title.fill("附件草稿");
  const url = await paste();
  await back.click();
  await page.getByRole("button", { name: "继续编辑" }).click();
  await back.click();
  await page.getByText("保留草稿", { exact: true }).click();
  await files.click();
  const card = page
    .locator(".attachment-card")
    .filter({ hasText: "预览测试.png" });
  /** 项目和草稿附件都要下载原始文件并保留中文文件名。 */
  async function downloadPicture(original: string) {
    await expect(card.locator("img")).toHaveAttribute(
      "src",
      original + "?preview=640",
    );
    await expect(card.locator("img")).toHaveAttribute("loading", "lazy");
    const pending = page.waitForEvent("download", { timeout: 5000 });
    await card.locator('[data-ui="download-attachment"]').click();
    const file = await pending;
    expect(new URL(file.url()).pathname + new URL(file.url()).search).toBe(
      original,
    );
    expect(file.suggestedFilename()).toBe("预览测试.png");
    expect(await file.failure()).toBeNull();
  }
  await expect(card).toHaveCount(0);
  await page.getByText("我的草稿附件").click();
  await expect(card.locator("img")).toBeVisible();
  await downloadPicture(url);
  await create.click();
  await page.reload();
  await expect(title).toHaveValue("附件草稿");
  await expect(editor).toHaveValue(new RegExp(url));
  await files.click();
  await page.getByText("我的草稿附件").click();
  await card.getByRole("button", { name: /删\s*除/ }).click();
  await page.locator(".ant-popconfirm .ant-btn-primary").click();
  await expect(card).toHaveCount(0);
  await create.click();
  await expect(title).toHaveValue("附件草稿");
  await expect(editor).toHaveValue("");
  const secondUrl = await paste();
  await back.click();
  await page.getByText("放弃草稿").click();
  await expect(page).toHaveURL(/#\/library$/);
  expect((await page.request.get(secondUrl)).status()).toBe(404);
  expect((await page.request.get(url)).status()).toBe(404);
  await create.click();
  await expect(editor).toHaveValue("");
  await expect(title).toHaveValue("");
  await title.fill("已保存的附件");
  const saved = await paste();
  await page.getByText("保存版本").click();
  await expect(page).toHaveURL(/#\/doc\//);
  await files.click();
  await expect(card.locator("img")).toBeVisible();
  await downloadPicture(saved);
  // 最小卡片宽度下，三个操作应同高、同排、居中且不溢出。
  await card.evaluate((el) => (el.style.width = "220px"));
  const actions = card.locator('[data-ui="attachment-actions"]');
  await expect(actions.locator(".ant-btn")).toHaveCount(3);
  await expect(actions.locator(".anticon")).toHaveCount(0);
  await expect(actions.locator('[data-ui="delete-attachment"]')).toHaveClass(
    /ant-btn-dangerous/,
  );
  expect(
    await actions.evaluate((el) => {
      const rects = Array.from(el.querySelectorAll(".ant-btn"), (b) =>
        b.getBoundingClientRect(),
      );
      const row = el.getBoundingClientRect();
      const leftGap = rects[0].left - row.left;
      const rightGap = row.right - rects[2].right;
      return (
        rects.every(
          (r) => r.top === rects[0].top && r.height === rects[0].height,
        ) &&
        Math.abs(leftGap - rightGap) < 1 &&
        el.scrollWidth <= el.clientWidth
      );
    }),
  ).toBe(true);
  await card.evaluate((el) => el.style.removeProperty("width"));
  await card.locator("img").evaluate((el: HTMLImageElement) => el.decode());
  await card.locator("img").click();
  await expect(page.locator(".ant-image-preview-img")).toBeVisible();
  await expect(page.locator(".ant-image-preview-img")).toHaveAttribute(
    "src",
    saved,
  );
  await page.keyboard.press("Escape");
  await card.getByText("复制引用").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("![预览测试.png](" + saved + ")");

  // HTTP can lack the Clipboard API. Check the synchronous copy independently.
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("old");
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
  });
  await card.getByText("复制引用").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(
    await page.evaluate(async () => {
      Reflect.deleteProperty(navigator, "clipboard");
      return navigator.clipboard.readText();
    }),
  ).toBe("![预览测试.png](" + saved + ")");
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("denied"));
    document.execCommand = () => false;
  });
  await card.getByText("复制引用").click();
  const manual = page.getByRole("dialog").locator("textarea");
  await expect(manual).toBeFocused();
  await expect
    .poll(() =>
      manual.evaluate((el: HTMLTextAreaElement) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    )
    .toBe("![预览测试.png](" + saved + ")");
  await page.keyboard.press("Escape");
  await expect(manual).toBeHidden();
  await page.locator("aside nav button").filter({ hasText: "知识库" }).click();
  await page.locator("main").getByText("已保存的附件", { exact: true }).click();
  await page.locator("main button:has(.anticon-delete)").click();
  await page.locator(".ant-popconfirm .ant-btn-primary").click();
  await expect(page).toHaveURL(/#\/library$/);
  await page.locator("aside nav button").filter({ hasText: "回收站" }).click();
  const row = page
    .locator("main .entryRow")
    .filter({ hasText: "已保存的附件" });
  await row.getByText("彻底删除").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await expect(dialog).toContainText("预览测试.png");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "彻底删除" }).click();
  await expect(row).toHaveCount(0);
  expect((await page.request.get(saved)).status()).toBe(404);
});

test("附件格式配置支持自定义、上传和恢复默认格式", async ({ page }) => {
  await signIn(page);
  const info = async () =>
    (await page.request.get("/api/v1/system/info")).json();
  const before = await info();
  const save = async () => {
    const done = page.waitForResponse(
      (r) =>
        r.url().endsWith("/system/settings") && r.request().method() === "PUT",
    );
    await page.getByText("保存设置").click();
    expect((await done).ok()).toBeTruthy();
  };
  try {
    await page.goto("/#/settings/attachments");
    const input = page.getByRole("combobox", { name: "允许上传的附件格式" });
    await input.fill("RPT");
    await input.press("Enter");
    await input.press("Escape");
    await save();
    expect((await info()).attachment_extensions).toContain(".rpt");
    await page.goto("/#/files");
    await expect(page.locator("#attachment-hint")).toContainText("RPT");
    const upload = page.locator("main input[type=file]");
    await expect(upload).toHaveAttribute("accept", /\.html/);
    await upload.setInputFiles({
      name: "自动化报告.HTML",
      mimeType: "text/html",
      buffer: Buffer.from("<h1>测试报告</h1>"),
    });
    await expect(
      page.getByText("自动化报告.HTML", { exact: true }).first(),
    ).toBeVisible();
    const downloading = page.waitForEvent("download", { timeout: 5000 });
    await page
      .locator(".attachment-card")
      .filter({ hasText: "自动化报告.HTML" })
      .locator('[data-ui="download-attachment"]')
      .click();
    const downloaded = await downloading;
    expect(downloaded.suggestedFilename()).toBe("自动化报告.HTML");
    expect(await downloaded.failure()).toBeNull();
    await page.goto("/#/settings/attachments");
    await page.getByText("恢复默认格式").click();
    await save();
    expect((await info()).attachment_extensions).toEqual(
      before.default_attachment_extensions,
    );
  } finally {
    expect(
      (
        await page.request.put("/api/v1/system/settings", {
          headers: { "X-KnowTrace": "1" },
          data: before,
        })
      ).ok(),
    ).toBeTruthy();
  }
});
