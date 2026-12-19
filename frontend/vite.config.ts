import { notices } from "./scripts/notices.ts";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { Lunar } from "lunar-typescript";
import { rules, firstCalendarYear } from "./src/festivals/rules.ts";

// Compute lunar dates and solar terms once at build time, offline.
const dates: Record<string, number[]> = {};
for (let year = firstCalendarYear; year <= 2100; year++) {
  const terms = Lunar.fromYmd(year, 1, 1).getJieQiTable();
  for (const rule of rules) {
    if (rule.calendar === "solar") continue;
    // The Chinese key 冬至 refers to the preceding December in this table.
    const solar =
      rule.calendar === "term"
        ? terms[rule.name === "冬至" ? "DONG_ZHI" : rule.name]
        : Lunar.fromYmd(year, rule.month, rule.day).getSolar();
    if (!solar || solar.getYear() !== year)
      throw new Error(`Missing date for ${rule.name} ${year}`);
    (dates[rule.id] ??= []).push(Date.parse(solar.toYmd()) / 86400000);
  }
}

export default defineConfig({
  define: { __FESTIVAL_DATES__: JSON.stringify(dates) },
  plugins: [react(), notices()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react",
              test: /node_modules\/(react|react-dom|react-router|scheduler|@tanstack)\//,
            },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      "/about.json": "http://127.0.0.1:8000",
      "/server-notices.json": "http://127.0.0.1:8000",
      "/web-notices.json": "http://127.0.0.1:8000",
      "/api": "http://127.0.0.1:8000",
    },
  },
});
