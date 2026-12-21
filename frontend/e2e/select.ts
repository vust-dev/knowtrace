import { expect, type Page } from "@playwright/test";

/** 只在当前选择框的弹层内查找，通过方向键滚动虚拟列表，直到目标选项挂载。 */
export async function choose(page: Page, label: string, name: string) {
  const input = page.getByRole("combobox", { name: label, exact: true });
  await input.click();
  const list = await input.getAttribute("aria-controls");
  const popup = page
    .locator(".ant-select-dropdown")
    .filter({ has: page.locator(`[id="${list}"]`) });
  await expect(popup).toBeVisible();
  const option = popup.getByTitle(name, { exact: true });
  const visited = new Set<string>();
  while (!(await option.count())) {
    const active = await input.getAttribute("aria-activedescendant");
    if (active && visited.has(active)) {
      throw new Error(`在「${label}」中找不到选项「${name}」`);
    }
    if (active) visited.add(active);
    await input.press("ArrowDown");
  }
  await option.click();
}
