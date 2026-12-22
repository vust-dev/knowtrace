/** 只导入带内容哈希的地址，浏览器按当前场景下载对应尺寸。 */
const art = import.meta.glob<string>("./achievements/*/*.webp", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

/** 只允许资源表中存在的标识，未知勋章不拼接外部地址。 */
export function achievementArt(
  key: string,
  kind: "medal" | "frame",
  compact: boolean,
) {
  return art[`./achievements/${key}/${kind}${compact ? "-compact" : ""}.webp`];
}
