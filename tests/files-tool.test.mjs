import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { resolveToolPath, runFilesRead, runFilesSearch } from "../src/lib/files-tool-core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function bundledRg() {
  const win = path.join(ROOT, "resources", "tools", "rg", "rg.exe");
  if (process.platform === "win32" && fs.existsSync(win)) return win;
  const posix = path.join(ROOT, "resources", "tools", "rg", "rg");
  return fs.existsSync(posix) ? posix : "rg";
}
const RG = bundledRg();
const rgReady = (() => {
  try { return spawnSync(RG, ["--version"], { windowsHide: true, encoding: "utf8" }).status === 0; } catch { return false; }
})();

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "files-tool-"));
  fs.mkdirSync(path.join(dir, "strategies"), { recursive: true });
  fs.writeFileSync(path.join(dir, "strategies", "GoldTrendEA_v7n_f_f.ex5"), "binary-placeholder\n", "utf8");
  fs.writeFileSync(path.join(dir, "strategies", "GoldTrendEA_v7n_f_f.mq5"), "// mq5 source\nint OnInit() { return 0; }\n", "utf8");
  fs.writeFileSync(path.join(dir, "notes.md"), "# 备注\n最大回撤 12.5%\n然后回升\n最大回撤 8%\n", "utf8");
  fs.writeFileSync(path.join(dir, "bin.dat"), Buffer.from([0, 1, 2, 3, 0, 4, 5]));
  fs.writeFileSync(path.join(dir, "big.txt"), Array.from({ length: 30 }, (_, i) => `line-${i + 1}`).join("\n"), "utf8");
  return dir;
}

test("files_search：按文件名 glob 查文件（默认会话目录 / 相对子目录）", { skip: !rgReady }, async () => {
  const dir = makeFixture();
  const r1 = await runFilesSearch({ name: "*.ex5" }, dir, RG);
  assert.equal(r1.ok, true, r1.error || "");
  assert.match(r1.output || "", /strategies[\\/]GoldTrendEA_v7n_f_f\.ex5/);
  const r2 = await runFilesSearch({ name: "*GoldTrend*", path: "strategies" }, dir, RG);
  assert.equal(r2.ok, true, r2.error || "");
  assert.match(r2.output || "", /GoldTrendEA_v7n_f_f\.ex5/);
  assert.match(r2.output || "", /GoldTrendEA_v7n_f_f\.mq5/);
});

test("files_search：按内容正则搜内容（返回 路径:行号: 文本）+ 数量上限", { skip: !rgReady }, async () => {
  const dir = makeFixture();
  const r = await runFilesSearch({ content: "最大回撤", path: dir }, dir, RG);
  assert.equal(r.ok, true, r.error || "");
  assert.match(r.output || "", /notes\.md:2:最大回撤 12\.5%/);
  assert.match(r.output || "", /notes\.md:4:最大回撤 8%/);
  const capped = await runFilesSearch({ content: "line-", maxResults: 2 }, dir, RG);
  assert.equal(capped.ok, true, capped.error || "");
  assert.match(capped.output || "", /已达上限 2/);
});

test("files_search：参数/目录校验（缺 name+content、目录不存在、不是目录）", async () => {
  const dir = makeFixture();
  const missing = await runFilesSearch({}, dir, RG);
  assert.equal(missing.ok, false);
  assert.match(missing.error || "", /至少提供 name/);
  const noDir = await runFilesSearch({ name: "*.ex5", path: "no-such-dir" }, dir, RG);
  assert.equal(noDir.ok, false);
  assert.match(noDir.error || "", /目录不存在/);
  const notDir = await runFilesSearch({ name: "*.txt", path: "notes.md" }, dir, RG);
  assert.equal(notDir.ok, false);
  assert.match(notDir.error || "", /不是目录/);
});

test("接线：工具 schema / 网关分流 / 能力清单 / 开发者指令都指向 files_search 与 files_read", () => {
  const core = fs.readFileSync(path.join(ROOT, "electron", "features", "dispatch-core.ts"), "utf8");
  const rpc = fs.readFileSync(path.join(ROOT, "electron", "features", "dispatch-rpc.ts"), "utf8");
  const seg = fs.readFileSync(path.join(ROOT, "src", "features", "app-state", "parts", "part08", "01-seg.tsx"), "utf8");
  const dev = fs.readFileSync(path.join(ROOT, "electron", "developer-instructions.ts"), "utf8");
  assert.match(core, /name: "files_search"/);
  assert.match(core, /name: "files_read"/);
  assert.match(rpc, /name === "files_search" \|\| name === "files_read"/);
  assert.match(rpc, /await import\("\.\.\/files-tool"\)/);
  assert.match(seg, /files_search（按文件名 glob 找文件 \/ 按内容正则搜内容）/);
  assert.match(seg, /files_read（按行读文件片段）/);
  assert.match(dev, /tool-efficiency-hint\.mjs/);
  assert.match(dev, /\$\{efficiencyHint\("engine"\)\}/);
  assert.match(dev, /files_search/);
});

test("12-31 同步 CLI 智能体：效率纪律单一真相源同时进引擎指令与 CLI 共享上下文", () => {
  const dev = fs.readFileSync(path.join(ROOT, "electron", "developer-instructions.ts"), "utf8");
  const shared = fs.readFileSync(path.join(ROOT, "electron", "cli-shared-context.ts"), "utf8");
  const reg = fs.readFileSync(path.join(ROOT, "electron", "cli-agents.ts"), "utf8");
  const hint = fs.readFileSync(path.join(ROOT, "src", "lib", "tool-efficiency-hint.mjs"), "utf8");
  assert.match(hint, /export function efficiencyHint/);
  assert.match(hint, /禁止用 Get-ChildItem -Recurse/);
  assert.match(hint, /导出\/复制文件：用 files_search 定位/);
  assert.match(hint, /导出\/复制文件：定位到确切路径后/);
  assert.match(shared, /from "\.\.\/src\/lib\/tool-efficiency-hint\.mjs"/);
  assert.match(shared, /sections\.push\(efficiencyHint\("cli"\)\)/);
  assert.match(shared, /harness-tool files_search/);
  assert.match(shared, /harness-tool files_read/);
  assert.match(reg, /harness-tool files_search/);
  assert.doesNotMatch(dev, /禁止用 Get-ChildItem -Recurse/, "引擎指令不得再自留一份（统一走 tool-efficiency-hint.mjs）");
});

test("files_search 增强（12-31）：带大小与修改时间、最新在前、跳过依赖目录", { skip: !rgReady }, async () => {
  const dir = makeFixture();
  const oldFile = path.join(dir, "strategies", "OldEA.ex5");
  const newFile = path.join(dir, "strategies", "NewEA.ex5");
  fs.writeFileSync(oldFile, "old\n");
  fs.writeFileSync(newFile, "new-file-content\n");
  fs.utimesSync(oldFile, new Date("2026-12-01T10:00:00"), new Date("2026-12-01T10:00:00"));
  fs.utimesSync(newFile, new Date("2026-12-30T21:05:00"), new Date("2026-12-30T21:05:00"));
  fs.mkdirSync(path.join(dir, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "pkg", "Hidden.ex5"), "x");
  const r = await runFilesSearch({ name: "*.ex5" }, dir, RG);
  assert.equal(r.ok, true, r.error || "");
  const out = r.output || "";
  assert.match(out, /按修改时间最新在前/);
  assert.match(out, /NewEA\.ex5 ｜ 17 B ｜ 12-30 21:05/);
  assert.match(out, /OldEA\.ex5 ｜ 4 B ｜ 12-01 10:00/);
  assert.ok(out.indexOf("NewEA.ex5") < out.indexOf("OldEA.ex5"), "结果应按修改时间最新在前");
  assert.doesNotMatch(out, /Hidden\.ex5/, "默认应跳过 node_modules");
  // 明确指定在 node_modules 内搜索时不跳过
  const inner = await runFilesSearch({ name: "*.ex5", path: path.join(dir, "node_modules") }, dir, RG);
  assert.equal(inner.ok, true, inner.error || "");
  assert.match(inner.output || "", /Hidden\.ex5/);
  // files_read 头部带大小
  const read = await runFilesRead({ path: "strategies/NewEA.ex5" }, dir);
  assert.equal(read.ok, true, read.error || "");
  assert.match(read.output || "", /17 B/);
});

test("同义参数兼容（12-31 实测模型会传 root/pattern/limit/start/end）", { skip: !rgReady }, async () => {
  const dir = makeFixture();
  const r = await runFilesSearch({ pattern: "*.md", root: dir, limit: 5 }, path.dirname(dir), RG);
  assert.equal(r.ok, true, r.error || "");
  assert.match(r.output || "", /notes\.md/);
  assert.ok((r.output || "").includes(dir), "结果头部应显示实际搜索的 root 目录（不是会话目录）");
  const read = await runFilesRead({ file: "big.txt", start: 3, end: 4 }, dir);
  assert.equal(read.ok, true, read.error || "");
  assert.match(read.output || "", /3\| line-3/);
  assert.match(read.output || "", /4\| line-4/);
  assert.doesNotMatch(read.output || "", /5\| line-5/);
});

test("12-31 批量：files_search 多 globe（数组/逗号）一次查完、files_read paths 一次读多文件", { skip: !rgReady }, async () => {
  const dir = makeFixture();
  const r = await runFilesSearch({ names: ["*.ex5", "*.mq5"] }, dir, RG);
  assert.equal(r.ok, true, r.error || "");
  assert.match(r.output || "", /GoldTrendEA_v7n_f_f\.ex5/);
  assert.match(r.output || "", /GoldTrendEA_v7n_f_f\.mq5/);
  const r2 = await runFilesSearch({ name: "*.md,*.mq5" }, dir, RG);
  assert.equal(r2.ok, true, r2.error || "");
  assert.match(r2.output || "", /notes\.md/);
  assert.match(r2.output || "", /GoldTrendEA_v7n_f_f\.mq5/);
  assert.doesNotMatch(r2.output || "", /\.ex5/, "逗号分隔也应只匹配给定 glob");
  const read = await runFilesRead({ paths: ["notes.md", "strategies/GoldTrendEA_v7n_f_f.mq5"] }, dir);
  assert.equal(read.ok, true, read.error || "");
  assert.match(read.output || "", /notes\.md（/);
  assert.match(read.output || "", /GoldTrendEA_v7n_f_f\.mq5（/);
  assert.match(read.output || "", /最大回撤/);
  assert.match(read.output || "", /int OnInit/);
  const missing = await runFilesRead({ paths: ["notes.md", "nope.txt"] }, dir);
  assert.equal(missing.ok, true, missing.error || "");
  assert.match(missing.output || "", /\[读取失败\] nope\.txt/);
  const allFail = await runFilesRead({ paths: ["nope1.txt", "nope2.txt"] }, dir);
  assert.equal(allFail.ok, false);
});

test("12-31 空结果附该目录第一层（少一次列目录）与 CLI 垫片 -S", { skip: !rgReady }, async () => {
  const dir = makeFixture();
  const r = await runFilesSearch({ name: "*.xyz" }, dir, RG);
  assert.equal(r.ok, true, r.error || "");
  assert.match(r.output || "", /没有匹配/);
  assert.match(r.output || "", /该目录第一层：/);
  assert.match(r.output || "", /strategies\//);
  assert.match(r.output || "", /notes\.md/);
  const cmd = fs.readFileSync(path.join(ROOT, "resources", "tools", "cli-shims", "harness-tool.cmd"), "utf8");
  const sh = fs.readFileSync(path.join(ROOT, "resources", "tools", "cli-shims", "harness-tool"), "utf8");
  assert.match(cmd, /python\.exe" -S "%TOOLS%\\harness-tool-bridge\.py"/);
  assert.match(sh, /exec "\$PY" -S "\$DIR\/\.\.\/harness-tool-bridge\.py"/);
});

test("files_read：按行读片段（offset/limit + 行号）并拒绝二进制/不存在文件", async () => {
  const dir = makeFixture();
  const r = await runFilesRead({ path: "big.txt", offset: 5, limit: 3 }, dir);
  assert.equal(r.ok, true, r.error || "");
  assert.match(r.output || "", /5\| line-5/);
  assert.match(r.output || "", /7\| line-7/);
  assert.doesNotMatch(r.output || "", /8\| line-8/);
  assert.match(r.output || "", /后面还有内容/);

  const bin = await runFilesRead({ path: "bin.dat" }, dir);
  assert.equal(bin.ok, false);
  assert.match(bin.error || "", /二进制/);

  const gone = await runFilesRead({ path: "nope.txt" }, dir);
  assert.equal(gone.ok, false);
  assert.match(gone.error || "", /文件不存在/);
  const noPath = await runFilesRead({}, dir);
  assert.equal(noPath.ok, false);
  assert.match(noPath.error || "", /缺参数/);
  assert.equal(resolveToolPath(dir, "notes.md"), path.normalize(path.join(dir, "notes.md")));
});
