import { signIn } from "./session";
import { expect, test } from "@playwright/test";

test("Mermaid 泳道图、分屏纠错、阅读和历史版本", async ({ page }) => {
  await signIn(page);
  const scripts: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("mermaid.min")) scripts.push(r.url());
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/#/new");
  await page.getByPlaceholder("输入知识标题").fill("研发流程");
  await page.getByTitle("插入 Mermaid 图表").click();
  await page.getByRole("menuitem", { name: "泳道图" }).click();
  const editor = page.locator("textarea");
  const lane = await editor.inputValue();
  expect(lane).toContain("swimlane-beta");
  expect(scripts).toHaveLength(0);
  await page.getByText("分屏", { exact: true }).click();
  const images = page.locator("article .diagram img");
  await expect(images).toHaveCount(1);
  await images.first().evaluate((el: HTMLImageElement) => el.decode());
  const svg = await images
    .first()
    .evaluate(async (el: HTMLImageElement) => (await fetch(el.src)).text());
  expect(svg).toContain("提出需求");
  expect(svg).toContain("验证功能");
  expect(svg).toContain("font-family:DiagramSans");
  const samples = [
    "sequenceDiagram\n用户->>系统: 申请\n系统-->>用户: 响应",
    "classDiagram\nUser --> Role",
    "stateDiagram-v2\n[*] --> Ready",
    "erDiagram\nUSER ||--o{ POST : creates",
    "mindmap\n  root((项目))\n    计划\n    测试",
    "gantt\n  dateFormat YYYY-MM-DD\n  开发 :2026-01-01, 3d",
  ];
  await editor.fill(
    samples.map((source) => "```mermaid\n" + source + "\n```").join("\n\n"),
  );
  await expect(images).toHaveCount(samples.length);
  await images.evaluateAll((list) =>
    Promise.all(list.map((el) => (el as HTMLImageElement).decode())),
  );
  await editor.fill(lane + "\n```mermaid\nflowchart LR\nA[\n```");
  await expect(page.locator(".diagram [role=alert]")).toContainText("语法");
  await expect(page.locator(".diagram pre")).toContainText("A[");
  await editor.fill(
    lane +
      "\n```mermaid\nflowchart LR\nA[登录] --> B[完成]\n```\n\n```js\nconst a = 1\n```",
  );
  await expect(images).toHaveCount(2);
  await expect(page.locator("article pre code")).toHaveText("const a = 1");
  await page.getByText("预览", { exact: true }).click();
  await expect(images).toHaveCount(2);
  await page.getByText("保存版本", { exact: true }).click();
  await expect(page).toHaveURL(/#\/doc\//);
  await expect(images).toHaveCount(2);
  await images.first().click();
  await expect(page.locator(".ant-image-preview-img")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByText("历史版本", { exact: true }).click();
  await page.getByText("查看 R1 正文").click();
  await expect(images).toHaveCount(2);
  expect(scripts).toHaveLength(1);
  expect(new URL(scripts[0]).origin).toBe(new URL(page.url()).origin);
  expect(errors).toEqual([]);
});

test("分享页重复中文图表复用字体，按需加载阅读模块", async ({ page }) => {
  const fonts: string[] = [];
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "fetch" && request.url().endsWith(".woff2"))
      fonts.push(request.url());
    if (request.resourceType() === "script") scripts.push(request.url());
  });
  const diagram =
    "```mermaid\ngraph LR\n A[用户登录] --> B[查看知识库文章]\n```";
  await page.route("**/api/v1/public/read", (route) =>
    route.fulfill({
      json: {
        title: "项目说明",
        content: diagram + "\n\n" + diagram,
        revision_number: 1,
        created_at: "2026-12-10T11:12:00Z",
        expires_at: "2099-12-10T10:11:00Z",
        downloads: false,
      },
    }),
  );
  await page.goto("/#/s/sample");
  await expect(page.locator("article .diagram img")).toHaveCount(2);
  expect(fonts.length).toBeGreaterThan(0);
  expect(new Set(fonts).size).toBe(fonts.length);
  expect(
    scripts.some((url) =>
      /\/(Workspace|Writing|Center|ContributionPage)-/.test(url),
    ),
  ).toBe(false);
});
