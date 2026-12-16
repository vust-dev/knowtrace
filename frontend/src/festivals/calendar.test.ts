import { test, expect } from "vitest";
import {
  calendarFor,
  festivalAt,
  festivalName,
  untilMidnight,
} from "./calendar";
import { rules } from "./rules";

test("按北京时间跨日，关闭本次不影响下一年", () => {
  const key = (t: string) => festivalAt(t)?.key;
  expect(key("2026-12-23T15:59:59Z")).toBeUndefined();
  expect(key("2026-12-23T16:00:00Z")).toBe("christmas:2026");
  expect(key("2026-12-25T15:59:59Z")).toBe("christmas:2026");
  expect(key("2026-12-25T16:00:00Z")).toBeUndefined();
  expect(key("2027-12-24T00:00:00Z")).toBe("christmas:2027");
  expect(key("2026-12-31T16:00:00Z")).toBe("new-year:2027");
  expect(key("2027-01-01T16:00:00Z")).toBeUndefined();
  expect(untilMidnight("2026-12-23T15:59:59Z")).toBe(1000);
});
test("春节覆盖除夕至正月初六，兼容大小月", () => {
  for (const date of ["2025-01-29", "2026-02-17", "2027-02-06", "2030-02-03"]) {
    for (let offset = -2; offset <= 6; offset++) {
      const instant = new Date(
        Date.parse(date) + offset * 86400000,
      ).toISOString();
      expect(festivalAt(instant)?.rule.id).toBe(
        offset >= -1 && offset <= 5 ? "spring" : undefined,
      );
    }
  }
});
test("节日标识唯一且均存在主题模块", () => {
  const themes = import.meta.glob("./themes/*.tsx");
  expect(new Set(rules.map((rule) => rule.id)).size).toBe(rules.length);
  for (const rule of rules) {
    expect(rule.id).toMatch(/^[a-z0-9-]+$/);
    expect(themes["./themes/" + rule.id + ".tsx"]).toBeDefined();
  }
});
test("首发和周年按北京时间区分", () => {
  expect(festivalAt("2025-12-16")).toBeUndefined();
  const release = festivalAt("2026-12-15T16:00:00Z")!;
  expect(release.key).toBe("anniversary:2026");
  expect(festivalName(release.rule, 2026)).toBe("KnowTrace 正式发布");
  expect(festivalName(release.rule, 2036)).toBe("KnowTrace 10 周年");
});
test("节气与农历重叠时按优先级展示，次年日期重新计算", () => {
  expect(festivalAt("2027-08-08")?.rule.id).toBe("qixi");
  expect(
    calendarFor(2027).find((x) => x.rule.id === "autumn")?.overlap,
  ).toContain("七夕节");
  expect(festivalAt("2028-10-02")?.rule.id).toBe("national");
  expect(festivalAt("2028-10-03")?.rule.id).toBe("moon");
  expect(festivalAt("2026-12-22")?.rule.id).toBe("solstice");
  expect(festivalAt("2028-12-21")?.rule.id).toBe("solstice");
  expect(festivalAt("2028-07-06")?.rule.id).toBe("summer");
  expect(festivalAt("2028-05-28")?.rule.id).toBe("dragon-boat");
});
test("首发起每年十二个月均有主题", () => {
  for (let y = 2026; y <= 2100; y++) {
    const calendar = calendarFor(y);
    expect(
      new Set(
        calendar.filter((r) => !r.overlap).map((r) => r.range.slice(0, 2)),
      ).size,
    ).toBe(12);
    expect(calendar.every((item) => Number.isFinite(item.order))).toBe(true);
  }
});
