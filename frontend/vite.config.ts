import contract from "../backend/openapi.json" with { type: "json" };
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

// 从请求模型提取输入上限，避免把整个契约打入客户端。
const schema = contract.components.schemas;
const fields = {
  用户名: schema.NewUser.properties.username.maxLength,
  角色名称: schema.RoleInput.properties.name.maxLength,
  工作空间名称: schema.Named.properties.name.maxLength,
  项目名称: schema.Named.properties.name.maxLength,
  描述: schema.Named.properties.description.maxLength,
  目录名称: schema.FolderData.properties.name.maxLength,
  访问令牌名称: schema.Grant.properties.name.maxLength,
  文章标题: schema.Save.properties.title.maxLength,
  备忘标题: schema.Note.properties.title.maxLength,
  标签: schema.Save.properties.tags.items.maxLength,
  产品版本号: schema.Save.properties.product_version.maxLength,
  变更摘要: schema.Save.properties.change_summary.maxLength,
  资源名称: schema.Link.properties.name.maxLength,
  协作室名称: schema.RoomCreate.properties.name.maxLength,
  协作室消息: schema.RoomPost.properties.content.maxLength,
  整理正文: schema.RoomPublish.properties.content.maxLength,
  记忆摘要: schema.ContextAdd.properties.summary.maxLength,
  批注摘录: schema.CreateAnnotation.properties.quote.maxLength,
  批注正文: schema.CreateAnnotation.properties.content.maxLength,
};

export default defineConfig({
  define: {
    __FIELD_LIMITS__: JSON.stringify(fields),
    __FESTIVAL_DATES__: JSON.stringify(dates),
  },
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
