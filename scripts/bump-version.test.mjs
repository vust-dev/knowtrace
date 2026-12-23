// 每个用例都在独立目录里运行真实命令，不依赖当前仓库的正式版本。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const repo = "https://github.com/vust-dev/knowtrace";
const cargo = "backend/Cargo.toml";
const lock = "backend/Cargo.lock";
const api = "backend/openapi.json";
const skill = "skills/knowtrace/manifest.json";
const log = "CHANGELOG.md";
const history = `## [1.2.3](${repo}/releases/tag/v1.2.3) - 2026-12-16\n\n- 首次发布\n`;

/** 模拟与主包同版本的依赖和其他 JSON 字段，验证替换范围。 */
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "knowtrace-version-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = join(cwd, "scripts/bump-version.mjs");
  for (const dir of ["scripts", "backend", "skills/knowtrace/scripts"]) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  copyFileSync(new URL("./bump-version.mjs", import.meta.url), script);
  const cli = join(cwd, "skills/knowtrace/scripts/knowtrace.py");
  copyFileSync(
    new URL("../skills/knowtrace/scripts/knowtrace.py", import.meta.url),
    cli,
  );
  /** 离线读取临时安装目录里的 Skill 版本，不接触登录配置。 */
  function skillVersion() {
    const result = spawnSync("python3", [cli, "--version"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  const initial = {
    [cargo]:
      '[package]\nname = "knowtrace"\nversion = "1.2.3"\n[dependencies.other]\nversion = "1.2.3"\n',
    [lock]:
      '[[package]]\nname = "knowtrace"\nversion = "1.2.3"\n[[package]]\nname = "other"\nversion = "1.2.3"\n',
    [api]: '{\n  "info": {\n    "version": "1.2.3"\n  }\n}\n',
    [skill]:
      '{\n  "name": "knowtrace",\n  "version": "1.2.3",\n  "description": "1.2.3"\n}\n',
    [log]: `## [Unreleased](${repo}/compare/v1.2.3...HEAD)\n\n- 新增\n\n${history}`,
  };
  const write = (file, value) => writeFileSync(join(cwd, file), value);
  const read = (file) => readFileSync(join(cwd, file), "utf8");
  const snapshot = () =>
    Object.fromEntries(Object.keys(initial).map((path) => [path, read(path)]));
  for (const [path, value] of Object.entries(initial)) write(path, value);
  /** 从子进程校验退出码，避免命令行解析失败被误判为成功。 */
  function run(args, status = 0, flags = []) {
    const result = spawnSync(process.execPath, [...flags, script, ...args], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(result.status, status, args.join(" ") + result.stderr);
    return result.stderr;
  }
  return { run, initial, snapshot, read, write, skillVersion };
}

test("仅接受带 v 前缀的明确版本，正式版本必须递增", (t) => {
  const { run, snapshot, initial } = fixture(t);
  for (const arg of [
    "major",
    "minor",
    "patch",
    "1.3.0",
    "1.3.0-rc.1",
    "v1.2.3",
    "v1.2.2",
    "v1.3",
    "v1.03.0",
    "v1.3.0-rc.01",
    "v1.3.0-dev.1",
    "v1.3.0-beta",
    "v1.3.0+build",
  ])
    run([arg], 1);
  for (const args of [
    [],
    ["--check", "--dry-run"],
    ["--restore", "v2.0.0"],
    ["--check", "--restore"],
  ])
    run(args, 1);
  run(["v2.0.0", "--dry-run"]);
  run(["v2.0.0-alpha.0", "--dry-run"]);
  assert.deepEqual(snapshot(), initial);
});

test("临时切换预发布版本，恢复时保留其他编辑", (t) => {
  const { run, snapshot, initial, write, read, skillVersion } = fixture(t);
  for (const label of ["alpha.0", "beta.1", "rc.2"]) {
    const version = "1.3.0-" + label;
    run(["v" + version]);
    const expected = { ...initial };
    for (const path of [cargo, lock, api, skill])
      expected[path] = initial[path].replace("1.2.3", version);
    assert.deepEqual(snapshot(), expected);
    assert.equal(skillVersion(), "KnowTrace Skill " + version);
  }
  run(["--check"], 1);
  write(cargo, read(cargo) + "# 本地编辑\n");
  const before = snapshot();
  run(["--restore", "--dry-run"]);
  assert.deepEqual(snapshot(), before);
  run(["--restore"]);
  assert.equal(skillVersion(), "KnowTrace Skill 1.2.3");
  run(["--check"]);
  run(["--restore"]);
  assert.deepEqual(snapshot(), {
    ...initial,
    [cargo]: initial[cargo] + "# 本地编辑\n",
  });
});

test("恢复前校验正式发布记录，损坏时保留预发布版本", (t) => {
  const { run, snapshot, initial, write } = fixture(t);
  run(["v1.3.0-beta.1"]);
  write(log, initial[log].replace(history, ""));
  const before = snapshot();
  run(["--restore"], 1);
  assert.deepEqual(snapshot(), before);
});

test("从预发布转正时沿用正式版比较链接并保留历史", (t) => {
  const { run, read, write, initial } = fixture(t);
  run(["v1.3.0-rc.1"]);
  run(["v1.3.0"]);
  run(["--check"]);
  assert.equal(read(skill), initial[skill].replace("1.2.3", "1.3.0"));
  assert.ok(
    read(log).startsWith(
      `## [Unreleased](${repo}/compare/v1.3.0...HEAD)\n\n## [1.3.0](${repo}/compare/v1.2.3...v1.3.0) - `,
    ),
  );
  assert.ok(read(log).endsWith("\n\n- 新增\n\n" + history));
  write(log, read(log).replace("v1.2.3...v1.3.0", "v1.0.0...v1.3.0"));
  run(["--check"], 1);
});

test("保留不带链接的 Unreleased 标题和 CRLF 换行", (t) => {
  const { run, read, write, initial } = fixture(t);
  initial[log] = initial[log].replace(/^## .+/, "## [Unreleased]");
  for (const [file, value] of Object.entries(initial))
    write(file, value.replaceAll("\n", "\r\n"));
  run(["v1.10.0"]);
  run(["--check"]);
  assert.ok(read(log).startsWith("## [Unreleased]\r\n\r\n## [1.10.0]"));
  assert.doesNotMatch(read(log), /(?<!\r)\n/);
});

test("元数据不一致或日期无效时拒绝写入", (t) => {
  const { run, initial, snapshot, write } = fixture(t);
  for (const file of [lock, api, skill, log]) {
    write(
      file,
      initial[file].replace(
        file === log ? "2026-12-16" : "1.2.3",
        file === log ? "2026-02-30" : "1.2.0",
      ),
    );
    const before = snapshot();
    run(["--check"], 1);
    run(["v1.3.0"], 1);
    assert.deepEqual(snapshot(), before);
    write(file, initial[file]);
  }
});

test("第二个文件写入失败时回滚第一个文件", (t) => {
  const { run, snapshot, initial } = fixture(t);
  const error = run(["v1.3.0"], 1, [
    "--permission",
    "--allow-fs-read=*",
    "--allow-fs-write=" + cargo,
  ]);
  assert.match(error, /Cargo\.lock/);
  assert.deepEqual(snapshot(), initial);
});
