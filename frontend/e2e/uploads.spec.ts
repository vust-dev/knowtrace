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

test("项目附件多选时保留成功项，并显示逐项失败原因", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/files");
  const input = page.locator('[data-ui="project-attachment-input"]');
  await expect(input).toHaveAttribute("multiple", "");
  await input.setInputFiles(
    ["第一份.txt", "空文件.txt", "第二份.md"].map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(name === "空文件.txt" ? "" : name),
    })),
  );
  const alert = page.locator('[data-ui="upload-failures"]');
  await expect(alert).toContainText("上传成功 2 个，失败 1 个");
  await expect(alert).toContainText("空文件.txt · 文件为空");
  for (const name of ["第一份.txt", "第二份.md"])
    await expect(
      page.locator(".attachment-name").filter({ hasText: name }),
    ).toHaveCount(1);
  await alert.getByText("关闭").click();
  await expect(alert).toHaveCount(0);
});

test("多附件共用草稿，并发上限为三，失败重试按原序补齐引用", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("多选附件");
  const editor = page.locator("textarea");
  const requests: string[] = [];
  const batches = new Set<string | null>();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failed = false;
  await page.route(
    /\/projects\/[^/]+\/attachments\?draft_id=/,
    async (route) => {
      const req = route.request();
      const name = req
        .postDataBuffer()!
        .toString()
        .match(/filename="([^"]+)"/)![1];
      requests.push(name);
      batches.add(new URL(req.url()).searchParams.get("draft_id"));
      await gate;
      if (name === "two.txt" && !failed) {
        failed = true;
        await route.fulfill({ status: 503, json: { message: "稍后重试" } });
        return;
      }
      await route.continue();
    },
  );
  const names = ["one.txt", "two.txt", "three.png", "four.md", "five.txt"];
  const png = await page.screenshot({
    clip: { x: 0, y: 0, width: 16, height: 16 },
  });
  await page
    .locator('[data-ui="editor-attachment-input"]')
    .setInputFiles(
      names.map((name) =>
        name.endsWith(".png")
          ? { name, mimeType: "image/png", buffer: png }
          : { name, mimeType: "text/plain", buffer: Buffer.from(name) },
      ),
    );
  try {
    await expect.poll(() => requests.length).toBe(3);
    await expect(page.locator('[data-ui="upload-progress"]')).toContainText(
      "0/5",
    );
    await expect(page.getByText("保存版本", { exact: true })).toBeDisabled();
    await editor.fill("上传过程中继续输入");
    await editor.press("End");
  } finally {
    release();
  }
  const alert = page.locator('[data-ui="upload-failures"]');
  await expect(alert).toContainText("two.txt · 稍后重试");
  await expect(editor).toHaveValue(
    /上传过程中继续输入\n\[one.txt\].*\n!\[three.png\]/,
  );
  await alert.getByText("重试失败项").click();
  await expect(alert).toHaveCount(0);
  await expect(editor).toHaveValue(/\[two.txt\]/);
  expect(requests.sort()).toEqual([...names, "two.txt"].sort());
  expect(batches.size).toBe(1);
  expect(
    (await editor.inputValue())
      .split("\n")
      .slice(1)
      .map((s) => s.match(/\[([^\]]+)\]/)?.[1]),
  ).toEqual(names);
  await page.getByText("保存版本", { exact: true }).click();
  await expect(page.locator("article img")).toHaveCount(1);
  await expect(page.locator("article a")).toHaveCount(4);
  await page.locator("main button").filter({ hasText: "编辑" }).first().click();
  await editor.press("Control+End");
  await editor.evaluate((el) => {
    const data = new DataTransfer();
    for (const name of ["a.png", "b.png"])
      data.items.add(
        new File(
          [
            Uint8Array.from(
              atob(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
              ),
              (x) => x.charCodeAt(0),
            ),
          ],
          name,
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
  await expect(editor).toHaveValue(/!\[a.png\].*\n!\[b.png\]/);
  await page.getByText("保存版本", { exact: true }).click();
  await expect(page.locator("article img")).toHaveCount(3);
});

test("附件说明在选项卡下方，切换时桌面与窄屏选项卡均保持原位", async ({
  page,
}) => {
  await signIn(page);
  // 固定项目有附件、草稿为空，确保单独运行也会切换空状态布局。
  const filename = "布局验证.txt";
  await page.route(
    /\/api\/v1\/projects\/[^/]+\/attachments(\?draft=true)?$/,
    (route) =>
      route.fulfill({
        json: route.request().url().endsWith("?draft=true")
          ? []
          : [
              {
                id: "layout-file",
                original_filename: filename,
                content_type: "text/plain",
                size: 12,
                created_at: "2026-01-01T00:00:00Z",
              },
            ],
      }),
  );
  await page.goto("/#/files");
  const file = page.getByText(filename, { exact: true });
  const tabs = page.locator('[data-ui="attachment-tabs"]');
  const hint = page.locator("#attachment-hint");
  const upload = page.locator('[data-ui="attachment-header"] .upload');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(hint).toContainText("单个文件");
    await expect(upload).toBeVisible();
    await expect(file).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const before = await tabs.boundingBox();
    const projectHint = await hint.boundingBox();
    expect(projectHint!.y).toBeGreaterThanOrEqual(before!.y + before!.height);
    await tabs.getByText("我的草稿附件").click();
    await expect(hint).toContainText("仅自己可见");
    await expect(upload).toBeHidden();
    await expect(page.getByText("暂无草稿附件")).toBeVisible();
    expect(await tabs.boundingBox()).toEqual(before);
    if (width === 1440) expect(await hint.boundingBox()).toEqual(projectHint);
    await tabs.getByText("项目附件").click();
    await expect(hint).toContainText("单个文件");
    await expect(file).toBeVisible();
    expect(await tabs.boundingBox()).toEqual(before);
    expect(
      await hint.evaluate(
        (el) =>
          el.scrollHeight <= el.clientHeight &&
          el.scrollWidth <= el.clientWidth,
      ),
    ).toBe(true);
  }
});
