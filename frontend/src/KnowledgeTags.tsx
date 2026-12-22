import { Select } from "antd";
import { useMemo, useState } from "react";
import type { Doc } from "./api";
import { fieldError } from "./fieldLimits";

/** 忽略大小写匹配，但保存时沿用已有拼写。历史数据有多个变体时优先完全相同的写法。 */
function suggestions(tags: string[], selected: string[], input: string) {
  const key = input.toLowerCase();
  const used = new Set(selected.map((tag) => tag.toLowerCase()));
  if (!key || used.has(key)) return [];
  const matches = new Map<string, string>();
  for (const tag of tags) {
    const normalized = tag.toLowerCase();
    if (
      !used.has(normalized) &&
      normalized.includes(key) &&
      (!matches.has(normalized) || tag === input)
    ) {
      matches.set(normalized, tag);
    }
  }
  const exact = matches.get(key);
  const rank = (tag: string) =>
    tag === exact ? 0 : tag.toLowerCase().startsWith(key) ? 1 : 2;
  const options = [...matches.values()]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "zh-CN"))
    .slice(0, 8)
    .map((value) => ({ value, label: value, create: false }));
  if (!exact) options.push({ value: input, label: input, create: true });
  return options;
}

/** 只在有输入时展示项目内的候选，显式选择后才创建新标签。 */
export function KnowledgeTags({
  docs,
  value,
  onChange,
  invalid,
}: {
  docs: Doc[];
  value: string[];
  onChange: (tags: string[]) => void;
  invalid: boolean;
}) {
  const tags = useMemo(
    () => Array.from(new Set(docs.flatMap((doc) => doc.tags))),
    [docs],
  );
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const input = search.trim();
  const error = input && fieldError("标签", input);
  const options = useMemo(
    () => (error ? [] : suggestions(tags, value, input)),
    [tags, value, input, error],
  );
  return (
    <Select
      mode="multiple"
      autoComplete="off"
      components={{ input: <input data-bwignore="true" /> }}
      aria-label="标签（选填）"
      data-ui="knowledge-tags"
      placeholder="标签（选填，回车添加）"
      className="knowledge-tags"
      status={invalid || error ? "error" : undefined}
      maxTagCount="responsive"
      suffix={null}
      showSearch={{
        searchValue: search,
        filterOption: false,
        onSearch: (text) => {
          setSearch(text);
          setOpen(true);
        },
      }}
      open={open && !!input}
      onOpenChange={setOpen}
      onBlur={() => setSearch("")}
      onInputKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229)
          event.stopPropagation();
      }}
      virtual={false}
      options={options}
      optionRender={({ data }) =>
        data.create ? (
          <span data-ui="create-tag">＋ 创建标签「{data.value}」</span>
        ) : (
          data.label
        )
      }
      notFoundContent={error || "已添加该标签"}
      value={value}
      onChange={(next) => {
        setSearch("");
        setOpen(false);
        onChange(next);
      }}
    />
  );
}
