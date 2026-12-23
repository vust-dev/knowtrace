// 在仓库根目录以外运行时，也只更新脚本所在仓库的版本信息。
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const repository = "https://github.com/vust-dev/knowtrace";
const number = "(?:0|[1-9][0-9]*)";
const versionPattern = new RegExp(
  `^(${number})[.](${number})[.](${number})(?:-(alpha|beta|rc)[.](${number}))?$`,
);

/** Cargo 版本各段均为无符号 64 位整数，比较时避免浮点精度损失。 */
function parseVersion(value) {
  const match = versionPattern.exec(value);
  if (!match) throw new Error(`版本格式错误：${value}`);
  const parts = match.slice(1, 4).map(BigInt);
  if (parts.some((part) => part > 0xffffffffffffffffn)) {
    throw new Error("版本号过大");
  }
  return { parts, prerelease: Boolean(match[4]) };
}

/** 正式发布以 CHANGELOG 中的最近一次发布为基准，允许从临时预发布版直接转正。 */
function isHigher(next, stable) {
  const index = next.findIndex((part, i) => part !== stable[i]);
  return index !== -1 && next[index] > stable[index];
}

/** 保留原文件的缩进、换行和版本字段之外的所有字节。 */
function read(path) {
  const url = new URL(`../${path}`, import.meta.url);
  const before = readFileSync(url, "utf8");
  return { path, url, before, after: before };
}

/** 只允许唯一匹配指定字段，防止误改依赖或 OpenAPI 示例中的版本。 */
function field(path, pattern, jsonVersion) {
  const file = read(path);
  const matches = [...file.before.matchAll(pattern)];
  const version = matches[0]?.[1];
  if (
    matches.length !== 1 ||
    (jsonVersion && jsonVersion(JSON.parse(file.before)) !== version)
  ) {
    throw new Error(`${path} 无法唯一定位版本字段`);
  }
  const [start, end] = matches[0].indices[1];
  return {
    ...file,
    version,
    replace(target) {
      this.after =
        this.before.slice(0, start) + target + this.before.slice(end);
    },
  };
}

/** 校验最近一次发布的比较链接和日期，正式发布时把待发布条目移入新标题。 */
function changelog(target) {
  const file = read("CHANGELOG.md");
  const newline = file.before.includes("\r\n") ? "\r\n" : "\n";
  const [header, latest, previous] = file.before.match(/^## .+$/gm) ?? [];
  const stable = latest?.match(/^## \[([^\]]+)\]\(/)?.[1];
  if (!stable || parseVersion(stable).prerelease) {
    throw new Error("CHANGELOG.md 缺少最近一次正式发布记录");
  }
  const pending = (v) => `## [Unreleased](${repository}/compare/v${v}...HEAD)`;
  const release = (v, prev) => {
    const link = prev ? `compare/v${prev}...v${v}` : `releases/tag/v${v}`;
    return `## [${v}](${repository}/${link}) - `;
  };
  const plain = header === "## [Unreleased]";
  if (!plain && header !== pending(stable)) {
    throw new Error("CHANGELOG.md 的 Unreleased 标题或比较链接错误");
  }
  const prev = previous?.match(/^## \[([^\]]+)\]\(/)?.[1];
  const prefix = release(stable, prev);
  if ((previous && !prev) || !latest?.startsWith(prefix)) {
    throw new Error(`请检查 CHANGELOG.md 的版本 ${stable} 及其链接`);
  }
  const date = latest.slice(prefix.length);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(date).toJSON()?.slice(0, 10) !== date
  ) {
    throw new Error("CHANGELOG.md 版本日期应为有效的 YYYY-MM-DD");
  }
  if (target) {
    const today = new Date().toLocaleDateString("sv-SE");
    file.after = file.before.replace(
      /^## .+$/m,
      [
        plain ? header : pending(target),
        "",
        release(target, stable) + today,
      ].join(newline),
    );
  }
  return { file, stable };
}

/** 先核对全部输入，再决定哪些文件需要写入。恢复时不依赖 Git 暂存区。 */
function plan({ check, restore }, target) {
  const cargo = field(
    "backend/Cargo.toml",
    /^\[package\]\r?\n(?:(?!\[).*\r?\n)*?version = "([^"]+)"$/dgm,
  );
  const lock = field(
    "backend/Cargo.lock",
    /^name = "knowtrace"\r?\nversion = "([^"]+)"$/dgm,
  );
  const api = field(
    "backend/openapi.json",
    /^    "version": "([^"]+)",?$/dgm,
    (json) => json.info.version,
  );
  const skill = field(
    "skills/knowtrace/manifest.json",
    /^  "version": "([^"]+)",$/dgm,
    (json) => json.version,
  );
  const parsed = target === undefined ? undefined : parseVersion(target);
  const releasing = parsed && !parsed.prerelease;
  const { file: log, stable } = changelog(releasing ? target : undefined);
  const current = parseVersion(cargo.version);
  if (
    skill.version !== cargo.version ||
    lock.version !== cargo.version ||
    api.version !== cargo.version ||
    (cargo.version !== stable && (!current.prerelease || check))
  ) {
    throw new Error(
      "版本不一致，请核对 Cargo、OpenAPI 和 Skill；临时预发布版可用 --restore 恢复",
    );
  }
  const next = target ?? stable;
  if (releasing && !isHigher(parsed.parts, parseVersion(stable).parts)) {
    throw new Error(`正式版本必须高于 v${stable}`);
  }
  if (check) {
    console.log(`版本一致 v${stable}`);
    return [];
  }
  if (restore && !current.prerelease) {
    console.log(`已是正式版本 v${stable}`);
    return [];
  }
  const files = [cargo, lock, api, skill];
  for (const file of files) file.replace(next);
  if (releasing) files.push(log);
  console.log(`v${cargo.version} → v${next}`);
  return files.filter((file) => file.before !== file.after);
}

/** 写入失败时连同可能只写入部分内容的当前文件一起回滚。 */
function apply(files) {
  for (const [index, file] of files.entries()) {
    try {
      writeFileSync(file.url, file.after);
    } catch (error) {
      for (const entry of files.slice(0, index + 1).reverse()) {
        try {
          writeFileSync(entry.url, entry.before);
        } catch (rollback) {
          console.error(`回滚 ${entry.path} 失败`, rollback.message);
        }
      }
      throw new Error(`写入 ${file.path} 失败：${error.message}`);
    }
  }
}

/** 检查、恢复和指定目标版本互斥，预览不写入任何文件。 */
function main() {
  const { values, positionals } = parseArgs({
    options: {
      check: { type: "boolean" },
      restore: { type: "boolean" },
      "dry-run": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  const usage =
    "用法：node scripts/bump-version.mjs --check | (--restore | vX.Y.Z[-alpha.N|-beta.N|-rc.N]) [--dry-run]";
  if (values.help) return console.log(usage);
  const [tag] = positionals;
  if (
    positionals.length + Number(!!values.check) + Number(!!values.restore) !==
      1 ||
    (values.check && values["dry-run"]) ||
    (tag !== undefined && !tag.startsWith("v"))
  ) {
    throw new Error(usage);
  }
  const files = plan(values, tag?.slice(1));
  for (const file of files) console.log(file.path);
  if (!values["dry-run"]) apply(files);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
