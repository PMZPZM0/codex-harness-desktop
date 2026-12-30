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
  assert.match(dev, /files_search/);
  assert.match(dev, /禁止用 Get-ChildItem -Recurse/);
  assert.match(dev, /导出\/复制文件：用 files_search 定位/);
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
