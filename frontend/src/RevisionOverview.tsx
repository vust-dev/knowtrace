/** 历史版本的变更概览。标记和正文使用同一组行差异。 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "antd";
import { ArrowDownOutlined, ArrowUpOutlined } from "@ant-design/icons";
import type { ChangeObject } from "diff";

/** 相邻的删除与新增属于同一次替换，导航时只停一次。 */
function groupChanges(parts: ChangeObject<string>[]) {
  const groups = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.added && !part.removed) continue;
    const start = i;
    const removed = part.removed ? part.count : 0;
    if (removed && parts[i + 1]?.added) i++;
    const added = parts[i].added ? parts[i].count : 0;
    const kind = removed && added ? "modified" : removed ? "removed" : "added";
    const label =
      removed && added
        ? `修改（删除 ${removed} 行，新增 ${added} 行）`
        : removed
          ? `删除 ${removed} 行`
          : `新增 ${added} 行`;
    groups.push({ start, end: i, kind, label });
  }
  return groups;
}

/** 将正文中的变更区间映射到右侧轨道，滚动时只更新视口位置。 */
export function RevisionOverview({
  parts,
  children,
}: {
  parts: ChangeObject<string>[];
  children: ReactNode;
}) {
  const groups = useMemo(() => groupChanges(parts), [parts]);
  const container = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLSpanElement>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const count = groups.length;

  useLayoutEffect(() => {
    const root = container.current!;
    const body = root.querySelector("pre")!;
    if (!viewport.current) return;
    const thumb = viewport.current;
    const marks = root.querySelectorAll<HTMLButtonElement>(
      '[data-slot="change"]',
    );
    /** 不依赖固定行高，长行折行、字体加载或切换页签后重新定位。 */
    function measure() {
      const height = body.scrollHeight;
      if (!height) return;
      const origin = body.getBoundingClientRect().top - body.scrollTop;
      // 先批量读取正文布局，再更新标记，避免大量变更导致反复布局。
      const bounds = groups.map(({ start, end }) => {
        const top = body.children[start].getBoundingClientRect().top - origin;
        const bottom =
          body.children[end].getBoundingClientRect().bottom - origin;
        return { top, bottom };
      });
      const visible = body.clientHeight;
      bounds.forEach(({ top, bottom }, i) => {
        marks[i].style.top =
          Math.min(top / height, Math.max(0, 1 - 5 / visible)) * 100 + "%";
        marks[i].style.height = ((bottom - top) / height) * 100 + "%";
      });
      thumb.style.height = (visible / height) * 100 + "%";
      updateViewport();
    }
    /** 使用正文实际滚动距离，确保滚到底部时滑块也到达末端。 */
    function updateViewport() {
      if (body.scrollHeight)
        thumb.style.top = (body.scrollTop / body.scrollHeight) * 100 + "%";
    }
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    for (const block of body.children) observer.observe(block);
    body.addEventListener("scroll", updateViewport);
    return () => {
      observer.disconnect();
      body.removeEventListener("scroll", updateViewport);
    };
  }, [groups]);

  /** 短变更居中显示，超出一屏时从变更开头读起。 */
  function jump(index: number) {
    const body = container.current!.querySelector("pre")!;
    const { start, end } = groups[index];
    const top = body.children[start].getBoundingClientRect().top;
    const height = body.children[end].getBoundingClientRect().bottom - top;
    body.scrollTop +=
      top -
      body.getBoundingClientRect().top -
      Math.max(12, (body.clientHeight - height) / 2);
    setCurrent(index);
    for (let i = start; i <= end; i++) {
      body.children[i].animate(
        [
          { boxShadow: "inset 4px 0 #146cbd, inset 0 0 0 2px #146cbd" },
          { boxShadow: "none" },
        ],
        { duration: 1200 },
      );
    }
  }

  return (
    <section data-ui="revision-overview">
      <div className="revision-navigation">
        <span aria-live="polite" data-slot="progress">
          {!count
            ? "暂无变更"
            : current === null
              ? `共 ${count} 处变更`
              : `${current + 1} / ${count} · ${groups[current].label}`}
        </span>
        {count > 0 && (
          <>
            <Button
              size="small"
              icon={<ArrowUpOutlined />}
              onClick={() => jump(((current ?? 0) + count - 1) % count)}
            >
              上一处
            </Button>
            <Button
              size="small"
              icon={<ArrowDownOutlined />}
              onClick={() => jump(((current ?? -1) + 1) % count)}
            >
              下一处
            </Button>
          </>
        )}
      </div>
      <div className="revision-body" ref={container}>
        {children}
        {count > 0 && (
          <div data-slot="overview" className="revision-track">
            <span ref={viewport} data-slot="viewport" />
            {groups.map(({ kind, label }, i) => {
              const title = `第 ${i + 1} 处 · ${label}`;
              return (
                <button
                  key={i}
                  type="button"
                  data-slot="change"
                  data-kind={kind}
                  aria-label={title}
                  title={title}
                  aria-current={i === current}
                  onClick={() => jump(i)}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
