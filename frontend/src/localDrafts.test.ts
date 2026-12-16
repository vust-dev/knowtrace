import { expect, it } from "vitest";
import { stripUpload } from "./localDrafts";

it("移除同一附件的所有图片与链接，保留周围正文和其他附件", () => {
  const url = "/api/v1/attachments/abc-123/content";
  const other = "[附件](/api/v1/attachments/def-456/content)";
  expect(
    stripUpload(`正文![截图](${url})和[链接](${url})\n${other}`, "abc-123"),
  ).toBe("正文和\n" + other);
});
