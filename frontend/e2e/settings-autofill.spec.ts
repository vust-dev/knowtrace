import { expect, test, type Locator } from "@playwright/test";
import { signIn } from "./session";

/** 直接检查可聚焦的原生控件，防止属性只落在组件容器上。 */
async function expectNoAutofill(input: Locator) {
  await expect(input).toHaveJSProperty("tagName", "INPUT");
  await expect(input).toHaveAttribute("autocomplete", "off");
  await expect(input).toHaveAttribute("data-bwignore", "true");
}

test("设置表单排除自动填充，保留选择框搜索", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/settings/users");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "新建用户" }).click();
  await expectNoAutofill(dialog.getByLabel("用户名"));
  await expectNoAutofill(dialog.getByLabel("所属角色（选填）"));
  await expectNoAutofill(dialog.getByLabel("初始密码"));
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/#/settings/roles");
  await page.getByRole("button", { name: "新建角色" }).click();
  await expectNoAutofill(dialog.getByLabel("角色名称"));
  const members = dialog.getByLabel("角色成员");
  await expectNoAutofill(members);
  await members.fill("测试");
  await expect(members).toHaveValue("测试");
  await members.press("Escape");
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/#/settings/security");
  await expectNoAutofill(page.getByLabel("密码最少字符数"));
  await page.goto("/#/settings/attachments");
  await expectNoAutofill(page.getByLabel("允许上传的附件格式"));
  await page.goto("/#/settings/data");
  await page.getByRole("tab", { name: "数据备份" }).click();
  await expectNoAutofill(page.getByLabel("应用密码", { exact: true }));
  await page.getByLabel("备份加密", { exact: true }).click();
  await expectNoAutofill(page.getByLabel("加密密码", { exact: true }));
  await expectNoAutofill(page.getByLabel("确认加密密码", { exact: true }));
});

test("登录和初始化保留凭据提示，工作台、编辑器和个人设置关闭自动填充", async ({
  page,
}) => {
  const { initialized } = await (
    await page.request.get("/api/v1/auth/status")
  ).json();
  await page.goto("/");
  const username = page.getByPlaceholder("输入用户名");
  const password = page.locator(".signin input[type=password]");
  await expect(username).toHaveAttribute("autocomplete", "username");
  await expect(password).toHaveAttribute(
    "autocomplete",
    initialized ? "current-password" : "new-password",
  );
  await expect(page.locator(".signin input[data-bwignore]")).toHaveCount(0);
  await signIn(page);
  await page.goto("/#/new");
  await page.reload();
  await expectNoAutofill(page.getByPlaceholder("输入知识标题"));
  await expectNoAutofill(page.locator("header input[type=search]"));
  await expectNoAutofill(page.getByLabel("生效时间"));
  await expect(page.locator("textarea")).toHaveAttribute(
    "data-bwignore",
    "true",
  );
  await expect(page.locator("textarea")).toHaveAttribute("autocomplete", "off");
  await page.goto("/#/settings/profile");
  await expectNoAutofill(page.getByLabel("当前密码"));
  await expectNoAutofill(page.getByLabel("新密码", { exact: true }));
  await page.goto("/#/settings/activity");
  await expectNoAutofill(page.getByPlaceholder("开始日期"));
  await expectNoAutofill(page.getByPlaceholder("结束日期"));
  await expectNoAutofill(page.getByPlaceholder("搜索对象名称"));
  await page.goto("/#/settings/audit");
  await expect(page.locator(".audit-pagination")).toBeVisible();
  await expect(
    page.locator(
      '.audit-pagination input:not([data-bwignore="true"][autocomplete="off"])',
    ),
  ).toHaveCount(0);
});

test("大表格的分页选择器和备忘正文也关闭自动填充", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/v1/users", async (route) => {
    const response = await route.fetch();
    const [user] = await response.json();
    await route.fulfill({
      response,
      json: Array.from({ length: 51 }, (_, i) => ({
        ...user,
        id: String(i),
        username: "test" + i,
      })),
    });
  });
  await page.goto("/#/settings/users");
  await expectNoAutofill(page.locator(".ant-pagination input"));
  await page.getByPlaceholder("搜索用户名").fill("test5");
  await expect(page.locator(".ant-pagination input")).toHaveCount(0);
  await page.goto("/#/memos");
  await page.getByRole("button", { name: "新建备忘" }).click();
  const memo = page.getByPlaceholder("记录想法…");
  await expect(memo).toHaveAttribute("autocomplete", "off");
  await expect(memo).toHaveAttribute("data-bwignore", "true");
});
