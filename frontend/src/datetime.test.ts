import { expect, test } from "vitest";
import { beijingTime, date, dateOnly } from "./datetime";

test("本地日期和时间使用补零的 24 小时制", () => {
  const instant = new Date(2026, 1, 3, 0, 4, 5).toISOString();
  expect(dateOnly(instant)).toBe("2026-02-03");
  expect(date(instant)).toBe("2026-02-03 00:04:05");
});

test("清理计划按北京时间跨日", () => {
  expect(beijingTime("2026-12-31T16:01:00Z")).toBe("2027-01-01 00:01:00");
});
