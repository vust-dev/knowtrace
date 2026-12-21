/** 持久化文章状态和空目录偏好，临时定位只在当前页面生效。 */
import { useState } from "react";
import type { Doc } from "./api";

type Status = Doc["status"];
export const allStatuses: Status[] = [
  "active",
  "draft",
  "deprecated",
  "archived",
];
export const defaultStatuses: Status[] = ["active", "draft"];

/** 按界面顺序去重并忽略未知状态，损坏或为空的偏好回到默认值。 */
export function parseStatuses(raw: string | null): Status[] {
  try {
    const saved: unknown = JSON.parse(raw ?? "null");
    if (Array.isArray(saved)) {
      const valid = allStatuses.filter((status) => saved.includes(status));
      if (valid.length) return valid;
    }
  } catch {
    // 本地数据损坏时仍可重新选择。
  }
  return defaultStatuses;
}

/** 隐私模式可能禁止访问本地存储。 */
function load(key: string) {
  try {
    return {
      key,
      selected: parseStatuses(localStorage.getItem(key + ":statuses")),
      hideEmpty: localStorage.getItem(key + ":hide-empty") !== "false",
    };
  } catch {
    return { key, selected: defaultStatuses, hideEmpty: true };
  }
}

/** 从匹配文章和临时保留的目录向上收集路径，共享祖先只需遍历一次。 */
export function matchingFolderIds(
  parents: Map<string, string | null>,
  visible: Pick<Doc, "folder_id">[],
  created: string[],
) {
  const keep = new Set<string>();
  /** 碰到已有路径时其上级也已收集，避免重复向上遍历。 */
  function includePath(id?: string | null) {
    while (id && !keep.has(id)) {
      keep.add(id);
      id = parents.get(id);
    }
  }
  for (const doc of visible) includePath(doc.folder_id);
  for (const id of created) if (parents.has(id)) includePath(id);
  return keep;
}

/** 在渲染新项目之前切换偏好，避免短暂套用上个项目的条件。 */
export function useTreeFilter(key: string, page: string) {
  const [preference, setPreference] = useState(() => load(key));
  if (preference.key !== key) setPreference(load(key));
  const [created, setCreated] = useState<{
    page: string;
    key: string;
    ids: string[];
  }>();
  if (created && (created.page !== page || created.key !== key))
    setCreated(undefined);

  /** 仅在用户主动切换时写入，写入失败仍保留本页选择。 */
  function change(selected: Status[], hideEmpty = preference.hideEmpty) {
    if (!selected.length) return;
    setCreated(undefined);
    setPreference({ key, selected, hideEmpty });
    try {
      localStorage.setItem(key + ":statuses", JSON.stringify(selected));
      localStorage.setItem(key + ":hide-empty", String(hideEmpty));
    } catch {
      // 存储不可用不影响本次浏览。
    }
  }
  return {
    ...preference,
    change,
    showAll: () => change(allStatuses, false),
    created: created?.ids ?? [],
    revealFolder: (id: string) =>
      setCreated({ page, key, ids: [...(created?.ids ?? []), id] }),
  };
}

export type TreeFilter = ReturnType<typeof useTreeFilter>;
