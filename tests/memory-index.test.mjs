import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MEMORY_INDEX_DIR, MEMORY_INDEX_FILE, buildMemoryIndex, searchMemoryIndex,
  splitBlockEntries, splitLessonEntries, splitLogEntries, pickIndexEntries,
} from "../src/lib/memory-index.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const LOG_31 = "# 2026-12-31\n\n## 09:21\n用户要导出策略：把 GoldTrendEA_v7n_f_f.ex5 复制到桌面，已完成。\n\n## 10:05\n检查 ApkStart 闪命令框的问题，定位到窗口启动参数。\n";
const LOG_30 = "# 2026-12-30\n\n## 16:56\n排查策略筛选器的 7 个失败用例，修完 npm test 全过。\n";
const LESSONS = "# 纪律与坑\n## 任务经验\n- 2026-12-30 ⚠️ 坑：apkstart 调不起时先看命令框是否闪现\n- 2026-12-31 ⚠️ 坑：导出策略不要用 Get-ChildItem -Recurse 扫盘\n\n> ⚠️ 条目已超过 120 行\n";
const PROJECT = "# 项目记忆\n\n## 口径\n\n策略评分按回撤阶梯扣分，回撤超过 20% 先扣 400。\n\n## 约定\n\n所有输出文件写到桌面。\n";
const BACKGROUND = "# 项目背景\n\n这是一个 MT5 多开项目，主目录在 D:\\多开。\n";

function makeIndex() {
  return buildMemoryIndex({
    logs: [
      { date: "2026-12-30", file: "logs/2026-12-30.md", text: LOG_30 },
      { date: "2026-12-31", file: "logs/2026-12-31.md", text: LOG_31 },
    ],
    lessons: [{ file: "lessons/pitfalls.md", text: LESSONS }],
    project: { file: "project/MEMORY.md", text: PROJECT },
    background: { file: "project/BACKGROUND.md", text: BACKGROUND },
  }, 1_700_000_000_000);
}

test("条目切分：日志按 ## HH:MM 分段，lessons 按行去标题去引用，长文按段落", () => {
  const logs = splitLogEntries("2026-12-31", "logs/2026-12-31.md", LOG_31);
  assert.equal(logs.length, 2);
  assert.equal(logs[0].id, "log:2026-12-31:0");
  assert.equal(logs[0].anchor, "09:21");
  assert.match(logs[0].text, /GoldTrendEA/);
  assert.equal(logs[0].kind, "log");
  assert.equal(logs[0].date, "2026-12-31");

  const lessons = splitLessonEntries("lessons/pitfalls.md", LESSONS);
  assert.equal(lessons.length, 2, "标题行与引用提示行不算条目");
  assert.match(lessons[0].text, /^2026-12-30/);
  assert.doesNotMatch(lessons[0].text, /^- /);

  const blocks = splitBlockEntries("project", "project/MEMORY.md", PROJECT);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].kind, "project");
  assert.match(blocks[1].text, /输出文件写到桌面/);
});

test("buildMemoryIndex：条目与关键词倒排一一对应，两次构建同输入同结果", () => {
  const index = makeIndex();
  assert.equal(index.version, 1);
  assert.equal(index.builtAt, 1_700_000_000_000);
  // 3 条日志（12-31 两段 + 12-30 一段）+ 2 条纪律 + 2 条项目 + 1 条背景
  assert.equal(index.entries.length, 8);
  const ids = new Set(index.entries.map((e) => e.id));
  assert.equal(ids.size, index.entries.length, "条目 id 必须唯一");
  // 倒排指向真实存在的条目
  for (const list of Object.values(index.keywords)) {
    assert.ok(list.length > 0);
    for (const id of list) assert.ok(ids.has(id), `倒排指向不存在的条目 ${id}`);
  }
  // 中文 bigram 与英文词都要进倒排
  assert.ok(index.keywords["策略"]?.length > 0);
  assert.ok(index.keywords["apkstart"]?.length > 0);
  assert.ok(index.keywords["goldtrendea"]?.length > 0);
  // 无意义的停用词 / 过长 token 不进倒排
  assert.equal(index.keywords["的"], undefined);
});

test("searchMemoryIndex：中文 / 英文 / 中英混合查询都能从索引命中对应条目", () => {
  const index = makeIndex();
  const cn = searchMemoryIndex(index, "回撤超过20%怎么扣分");
  assert.match(cn, /相关记忆（按本轮问题命中记忆索引/);
  assert.match(cn, /项目记忆/);
  assert.match(cn, /回撤超过 20% 先扣 400/);

  const en = searchMemoryIndex(index, "apkstart");
  assert.match(en, /纪律与坑/);
  assert.match(en, /apkstart 调不起/);

  const mixed = searchMemoryIndex(index, "你看看apkstart能不能用");
  assert.match(mixed, /apkstart 调不起/);

  const logHit = searchMemoryIndex(index, "GoldTrendEA 导出到桌面");
  assert.match(logHit, /工作日志 · 2026-12-31 09:21/);
  assert.match(logHit, /GoldTrendEA/);
});

test("searchMemoryIndex：多条命中按分数与新日期排序，limit / maxChars / kinds 生效", () => {
  const index = makeIndex();
  const hits = searchMemoryIndex(index, "策略 桌面 回撤", { limit: 2 });
  const lines = hits.split("\n").filter((l) => l.startsWith("- "));
  assert.ok(lines.length <= 2, "limit 必须生效");
  // 只看日志类：同分时更新的日期排在前面
  const desktop = searchMemoryIndex(index, "策略", { limit: 10, kinds: ["log"] });
  const idx31 = desktop.indexOf("2026-12-31");
  const idx30 = desktop.indexOf("2026-12-30");
  assert.ok(idx31 >= 0 && idx30 >= 0 && idx31 < idx30, "同分时更新的日期排在前面");

  const onlyLesson = searchMemoryIndex(index, "apkstart 扫盘", { kinds: ["lesson"] });
  assert.match(onlyLesson, /纪律与坑/);
  assert.doesNotMatch(onlyLesson, /工作日志/);

  const capped = searchMemoryIndex(index, "策略 桌面", { maxChars: 220, limit: 10 });
  assert.ok(capped.length <= 320, `maxChars 应限制总长，实际 ${capped.length}`);
});

test("searchMemoryIndex：空 query / 无命中 / 空索引返回空串；pickIndexEntries 可按 id 取条目", () => {
  const index = makeIndex();
  assert.equal(searchMemoryIndex(index, ""), "");
  assert.equal(searchMemoryIndex(index, "   "), "");
  assert.equal(searchMemoryIndex(index, "量子纠缠超导"), "");
  assert.equal(searchMemoryIndex({ entries: [], keywords: {} }, "策略"), "");
  assert.equal(searchMemoryIndex(null, "策略"), "");
  const one = pickIndexEntries(index, ["log:2026-12-31:1"]);
  assert.equal(one.length, 1);
  assert.equal(one[0].file, "logs/2026-12-31.md");
});

test("长条目后半段的关键词同样进倒排（token 上限放大到 500，不被前 120 个词截断）", () => {
  /* 12-31 实测：400 字条目的 followups 在第 ~200 字之后，token 上限 120 时查「优先修复长期记忆功能」零命中。 */
  const long = `- ${"背景说明".repeat(60)} 最后提到超导量子芯片校准流程。`;
  const index = buildMemoryIndex({ lessons: [{ file: "lessons/pitfalls.md", text: long }] });
  assert.ok(index.entries[0].text.includes("超导量子芯片"));
  assert.ok(index.keywords["超导"]?.length > 0 || index.keywords["量子"]?.length > 0, "后半段关键词必须进倒排");
  const hit = searchMemoryIndex(index, "超导量子芯片");
  assert.match(hit, /超导量子芯片/);
});

test("弱相关过滤：相对命中门槛保留 maxHit 的 1/3 以上，单关键词查询仍保留 1 词命中", () => {
  const index = buildMemoryIndex({
    logs: [
      { date: "2026-12-30", file: "logs/2026-12-30.md", text: "## 01:00\n把最好策略导来放桌面，结论是 GoldTrendEA 最优版。" },
      { date: "2026-12-31", file: "logs/2026-12-31.md", text: "## 02:00\n今天桌面很乱，只整理了一下文件。" },
    ],
  });
  const hit = searchMemoryIndex(index, "把最好策略导到桌面");
  assert.match(hit, /GoldTrendEA/);
  assert.doesNotMatch(hit, /桌面很乱/, "1 词弱相关的条目应被相对门槛滤掉");

  const single = buildMemoryIndex({
    logs: [
      { date: "2026-12-30", file: "logs/b.md", text: "## 17:25\n可以了，你看看 apkstart 你可以用了吗" },
      { date: "2026-12-31", file: "logs/b.md", text: "## 09:59\n工具自检一切正常" },
    ],
  });
  assert.match(searchMemoryIndex(single, "apkstart"), /apkstart/, "单关键词查询 maxHit=1，仍应保留命中条目");
  const multi = searchMemoryIndex(single, "apkstart 闪命令框怎么修");
  assert.match(multi, /apkstart/, "核心词命中（apkstart）即使其余词没命中，也应保留");
  assert.doesNotMatch(multi, /工具自检/, "未命中任何词的条目不得被带出");
});

test("代码块（```followups [...]）内的词同样进倒排并可被查询命中", () => {
  const doc = "# 纪律与坑\n## 任务经验\n- 2026-12-31 ⚠️ 坑：工具自检一下 → ```followups [\"把异常项全部排查修复\",\"优先修复长期记忆功能\"] ```\n";
  const index = buildMemoryIndex({ lessons: [{ file: "lessons/pitfalls.md", text: doc }] });
  assert.ok(index.keywords["长期"]?.length > 0, "代码块内中文词必须进倒排");
  assert.ok(index.keywords["记忆"]?.length > 0);
  const hit = searchMemoryIndex(index, "优先修复长期记忆功能");
  assert.match(hit, /优先修复长期记忆功能/);
});

test("接线：记忆写入后重建索引、role-context / 委派召回查索引、常驻上下文透传本轮 query", () => {
  const layers = read("electron/memory-layers.ts");
  assert.match(layers, /import \{ MEMORY_INDEX_DIR, MEMORY_INDEX_FILE, buildMemoryIndex, searchMemoryIndex \} from "\.\.\/src\/lib\/memory-index\.mjs"/);
  assert.equal(MEMORY_INDEX_FILE, "memory-index.json");
  assert.equal(MEMORY_INDEX_DIR, "index");
  assert.match(layers, /async rebuildMemoryIndex\(workspace\?: string\)/);
  assert.match(layers, /async searchMemoryIndex\(workspace: string \| undefined, query: string/);
  // 写入即建索引：各落盘点末尾都要 reindexQuiet
  const reindexCount = (layers.match(/await this\.reindexQuiet\(workspace\)/g) ?? []).length;
  assert.ok(reindexCount >= 7, `reindexQuiet 调用点应覆盖 appendLog/writeProject/writeBackground/writeLessons/appendLesson/forgetLessons/tidyLessons/distill，实际 ${reindexCount}`);
  const appendLogAt = layers.indexOf("async appendLog(");
  assert.ok(appendLogAt > 0, "找不到 appendLog");
  const appendLogBlock = layers.slice(appendLogAt, appendLogAt + 1200);
  assert.match(appendLogBlock, /await this\.reindexQuiet\(workspace\)/);

  const ipc = read("electron/features/memory-ipc.ts");
  assert.match(ipc, /async function recallIndexLines/);
  assert.match(ipc, /memoryLayers\.searchMemoryIndex\(ws, query/);
  // 12-31 实测去重：role-context 已有 lessons 专段 ⇒ 索引命中排除 lesson（否则同一行出现两次）
  assert.match(ipc, /searchMemoryIndex\(ws, query, \{ limit: 6, maxChars: 1000, kinds: \["log", "project", "background", "user"\] \}\)/);
  const roleCtxBlock = ipc.slice(ipc.indexOf('ipcHost.handle("memory:role-context"'), ipc.indexOf('ipcHost.handle("memory:fabric-write"'));
  assert.match(roleCtxBlock, /recallIndexLines\(ws, String\(input\?\.query \?\? ""\)\)/);
  assert.match(roleCtxBlock, /\[built\.text, lessons, indexed\]/);
  // 同轮 send 路径 memory:recall 与 role-context 重复 ⇒ 索引命中只在 role-context
  const recallBlock = ipc.slice(ipc.indexOf('ipcHost.handle("memory:recall"'), ipc.indexOf('ipcHost.handle("memory:mode-read"'));
  assert.doesNotMatch(recallBlock, /recallIndexLines/, "memory:recall 不得重复追加索引命中");

  const delegate = read("electron/delegate-memory.ts");
  assert.match(delegate, /import \{ pickLessonsHits \} from "\.\.\/src\/lib\/lessons-recall\.mjs"/);
  assert.match(delegate, /memoryLayers\.searchMemoryIndex\(workspace, query, \{ limit: 6, maxChars: 1000, kinds: \["log", "project", "background", "user"\] \}\)/);
  assert.match(delegate, /pickLessonsHits\(lessonsRaw, query\)/);

  const send = read("src/features/app-state/parts/part08/02-seg/send.tsx");
  assert.match(send, /window\.codex\.readMemoryContext\(memWorkspace, bag\.workspaceMemoryEnabled, bag\.thread\?\.id \?\? "", messageText\.slice\(0, 400\)\)/);

  const manifest = read("electron/ipc-channels.manifest.json");
  assert.match(manifest, /"channel": "memory:layers:context"[\s\S]{0,700}?"invokeArgs": "workspace, includeWorkspace, threadId, query"/);
});

test("用户档案（USER.md）进索引：按行切条 + 可被「我的偏好」类查询命中 + kinds 可筛", () => {
  const user = { file: "USER.md", text: "# 用户档案\n- 2027-01-01 画像：偏好先给结论再给证据\n> 引用行不算\n- 常用技术栈：Electron + React\n" };
  const index = buildMemoryIndex({ user });
  const userEntries = index.entries.filter((entry) => entry.kind === "user");
  assert.equal(userEntries.length, 2);
  assert.equal(index.userChars, user.text.length);
  assert.match(searchMemoryIndex(index, "我的偏好 结论"), /用户档案/);
  assert.match(searchMemoryIndex(index, "Electron 技术栈"), /Electron/);
  assert.equal(searchMemoryIndex(index, "Electron", { kinds: ["log"] }), "");
  /* 接线：重建索引时读 USER.md 并传 user；老化（userChars 不一致）查询时重建 */
  const layers = fs.readFileSync("electron/memory-layers.ts", "utf8");
  assert.match(layers, /const user = \{ file: "USER\.md", text: await this\.readUser\(\) \};/);
  assert.match(layers, /buildMemoryIndex\(\{ logs, lessons, project, background, user \}\)/);
  assert.match(layers, /index\.userChars !== userChars/);
});
