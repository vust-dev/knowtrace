import type { ReactNode } from "react";
import { ArrowUpOutlined } from "@ant-design/icons";

/** 外部项目在新标签中打开，保留当前文章或清单的阅读位置。 */
export function External({
  url,
  label,
  title,
  showArrow = true,
}: {
  url: string;
  label: ReactNode;
  showArrow?: boolean;
  title?: string;
}) {
  return (
    <a
      href={url}
      title={title}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
    >
      {label}
      {showArrow && (
        <>
          {" "}
          <ArrowUpOutlined aria-hidden="true" rotate={45} />
        </>
      )}
    </a>
  );
}
