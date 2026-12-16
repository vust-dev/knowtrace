import { rules, firstCalendarYear, launchYear, type Rule } from "./rules";
declare const __FESTIVAL_DATES__: Record<string, number[]>;
const dayMs = 86400000;
const beijingOffset = 8 * 3600000;
export function untilMidnight(serverTime: string) {
  return dayMs - ((Date.parse(serverTime) + beijingOffset) % dayMs);
}
export function calendarYear(serverTime: string) {
  return new Date(Date.parse(serverTime) + beijingOffset).getUTCFullYear();
}
function anchor(rule: Rule, year: number) {
  if (rule.since && year < rule.since) return;
  if (rule.calendar === "solar")
    return Date.UTC(year, rule.month - 1, rule.day) / dayMs;
  return __FESTIVAL_DATES__[rule.id]?.[year - firstCalendarYear];
}
export function festivalAt(serverTime: string, schedule: Rule[] = rules) {
  const today = Math.floor((Date.parse(serverTime) + beijingOffset) / dayMs);
  const year = calendarYear(serverTime);
  for (const rule of schedule) {
    for (const y of [year, year - 1, year + 1]) {
      const day = anchor(rule, y);
      if (
        day !== undefined &&
        today - day >= (rule.from ?? 0) &&
        today - day <= (rule.to ?? 0)
      )
        return { rule, key: rule.id + ":" + y };
    }
  }
}

export function calendarFor(year: number) {
  const format = (day: number) =>
    new Date(day * dayMs).toISOString().slice(5, 10);
  return rules
    .map((rule) => {
      const day = anchor(rule, year);
      if (day === undefined)
        return { rule, range: "本年未启用", overlap: "", order: Infinity };
      const start = day + (rule.from ?? 0),
        end = day + (rule.to ?? 0);
      const conflicts = [];
      for (let d = start; d <= end; d++) {
        const selected = festivalAt(new Date(d * dayMs).toISOString())?.rule;
        if (selected && selected !== rule)
          conflicts.push(format(d) + " 优先展示" + selected.name);
      }
      return {
        rule,
        range:
          start === end ? format(start) : format(start) + " 至 " + format(end),
        overlap: conflicts.join("，"),
        order: start,
      };
    })
    .sort((a, b) => a.order - b.order);
}
export function festivalName(rule: Rule, year: number) {
  if (rule.id !== "anniversary") return rule.name;
  return year <= launchYear
    ? "KnowTrace 正式发布"
    : "KnowTrace " + (year - launchYear) + " 周年";
}
