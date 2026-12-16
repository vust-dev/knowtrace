import { Tag } from "antd";
import type { Item } from "../api";
export const levels = { viewer: "只读", editor: "编辑者", owner: "所有者" };
export type Level = keyof typeof levels;
export const levelOptions = Object.entries(levels).map(([value, label]) => ({
  value,
  label,
}));
export type Role = {
  id: string;
  name: string;
  version: number;
  user_ids: string[];
  grants: Record<string, Level>;
};
export const colors = { viewer: "default", editor: "cyan", owner: "gold" };
export function Grants({
  role,
  spaces,
}: {
  role: Pick<Role, "grants">;
  spaces: Item[];
}) {
  const grants = Object.entries(role.grants);
  return grants.length ? (
    <div className="grant-tags">
      {grants.map(([id, level]) => (
        <Tag key={id} color={colors[level]}>
          {spaces.find((s) => s.id === id)?.name || "未授权空间"} ·{" "}
          {levels[level]}
        </Tag>
      ))}
    </div>
  ) : (
    <small>未授权空间</small>
  );
}
