import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";
import mermaidLicenses from "./licenses/mermaid-12.4.1.json" with { type: "json" };

/** Mermaid 以单文件分发，使用其源码映射核对内嵌包，不能用本地安装的同名版本替代。 */
function bundledNotices(version: string) {
  if (version !== "12.4.1")
    throw new Error("升级 Mermaid 后需重新核对预打包依赖和许可");
  const map = JSON.parse(
    readFileSync("node_modules/mermaid/dist/mermaid.min.js.map", "utf8"),
  );
  const keys = new Set<string>();
  for (const source of map.sources as string[]) {
    const pkg = source.match(/\.pnpm\/([^/]+)\/node_modules\//)?.[1];
    if (pkg) keys.add(pkg.split("_")[0].replace("+", "/"));
    else if (source.startsWith("../../parser/"))
      keys.add("@mermaid-js/parser@2.0.1");
    else if (!source.startsWith("../src/"))
      throw new Error("无法识别 Mermaid 源文件 " + source);
  }
  const entries = Object.entries(mermaidLicenses);
  if (entries.length !== keys.size || entries.some(([key]) => !keys.has(key)))
    throw new Error("Mermaid 预打包组件与许可清单不一致");
  return entries.map(([key, terms]) => {
    const split = key.lastIndexOf("@");
    const name = key.slice(0, split),
      version = key.slice(split + 1);
    return {
      name,
      version,
      url: "https://www.npmjs.com/package/" + name + "/v/" + version,
      ...terms,
    };
  });
}

/** 从打包模块定位所属包，跳过子目录中仅指定模块格式的 package.json。 */
function packageRoot(id: string) {
  const file = id.replace(/^\0/, "").split("?")[0];
  if (!file.includes("/node_modules/") || !existsSync(file)) return;
  let dir = dirname(realpathSync(file));
  while (dir !== dirname(dir) && !dir.endsWith("/node_modules")) {
    const path = join(dir, "package.json");
    if (existsSync(path)) {
      const { name, version } = JSON.parse(readFileSync(path, "utf8"));
      if (name && version) return dir;
    }
    dir = dirname(dir);
  }
}

/** 读取发布包中的原始署名和授权条款，不用 SPDX 名称代替原文。 */
function notice(dir: string) {
  const { name, version, license, homepage, repository } = JSON.parse(
    readFileSync(join(dir, "package.json"), "utf8"),
  );
  const repo = typeof repository === "string" ? repository : repository?.url;
  const url = homepage || repo?.replace(/^git\+/, "").replace(/\.git$/, "");
  const files = readdirSync(dir, { withFileTypes: true }).filter(
    (f) =>
      f.isFile() &&
      /^(licen[cs]e|copying|notice|unlicense|copyright)([.\-_]|$)/i.test(
        f.name,
      ),
  );
  let text = files
    .map((f) => readFileSync(join(dir, f.name), "utf8"))
    .join("\n\n");
  // icons-svg 的许可来自 ant-design/ant-design-icons@7f2516ac，is-mobile 将许可放在自述文档末尾。
  if (name === "@ant-design/icons-svg" && version === "4.6.0")
    text = readFileSync("scripts/licenses/icons-svg-4.6.0.MIT", "utf8");
  if (name === "is-mobile" && !text)
    text =
      readFileSync(join(dir, "README.md"), "utf8")
        .split("## License")[1]
        ?.trim() ?? "";
  if (!text.trim() || typeof license !== "string" || !license)
    throw new Error("缺少许可原文或标识：" + name + "@" + version);
  return {
    name,
    version,
    license,
    url: url?.startsWith("https://")
      ? url
      : "https://www.npmjs.com/package/" + name,
    text,
  };
}

/** 按最终输出收集直接和间接依赖，包含懒加载的编辑器及图表模块。 */
export function notices(): Plugin {
  return {
    name: "knowtrace-notices",
    apply: "build",
    generateBundle(_, bundle) {
      const roots = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const id of Object.keys(chunk.modules)) {
          const dir = packageRoot(id);
          if (dir) roots.add(dir);
        }
      }
      // CSS 所引用的字体不一定出现在 JavaScript 模块列表中。
      if (Object.keys(bundle).some((name) => name.includes("noto-sans-sc-")))
        roots.add(
          realpathSync("node_modules/@fontsource-variable/noto-sans-sc"),
        );
      const packages = Array.from(roots, notice);
      const diagram = packages.find((p) => p.name === "mermaid");
      const all = diagram
        ? [...bundledNotices(diagram.version), ...packages]
        : packages;
      const entries = Array.from(
        new Map(all.map((p) => [p.name + "@" + p.version, p])).values(),
      ).sort(
        (a, b) =>
          a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
      );
      this.emitFile({
        type: "asset",
        fileName: "web-notices.json",
        source: JSON.stringify(entries),
      });
    },
  };
}
