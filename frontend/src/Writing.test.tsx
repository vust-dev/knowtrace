import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Preview } from "./Writing";
it("支持中文、表格和本地截图", () => {
  const html = renderToStaticMarkup(
    <Preview
      text={
        "| 中文 |\n| --- |\n| 正文 |\n\n![截图](/api/v1/attachments/abc-123/content)"
      }
    />,
  );
  expect(html).toContain("<table>");
  expect(html).toContain("中文");
  expect(html).toContain('src="/api/v1/attachments/abc-123/content"');
});
it("屏蔽内嵌 HTML、脚本和外部图片请求", () => {
  const html = renderToStaticMarkup(
    <Preview
      text={
        "<script>alert(1)</script>\n\n[链接](javascript:bad)\n\n![外部](https://example.org/test)"
      }
    />,
  );
  expect(html).not.toMatch(/<script|javascript:|<img|example.org/);
});
