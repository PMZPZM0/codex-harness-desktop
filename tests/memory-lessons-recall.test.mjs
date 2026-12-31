import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pickLessonsHits } from "../src/lib/lessons-recall.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLE = [
  "# 纪律与记忆",
  "## 任务经验",
  "- 2026-12-30 ⚠️ 坑：可以了，你看看apkstart你可以用了吗",
  "- 2026-12-30 ⚠️ 坑：你刚刚到底在干嘛啊，我电脑一直闪命令框",
  "- 2026-12-31 ⚠️ 坑：工具，功能自检一下",
].join("\n");

test("pickLessonsHits：中文 bigram 与英文词都能命中已有 lessons 行", () => {
  const a = pickLessonsHits(SAMPLE, "apkstart你可以用了吗");
  assert.match(a, /纪律与坑/);
  assert.match(a, /apkstart你可以用了吗/);
  /* 12-31：中文粘连的英文词（你看看apkstart你可以…）要能单独被英文词命中 */
  const single = pickLessonsHits(SAMPLE, "apkstart");
  assert.match(single, /apkstart你可以用了吗/);
  const b = pickLessonsHits(SAMPLE, "命令框");
  assert.match(b, /闪命令框/);
  assert.doesNotMatch(b, /功能自检/);
});

test("pickLessonsHits：无命中 / 空 query / 空文本返回空串", () => {
  assert.equal(pickLessonsHits(SAMPLE, "量子力学"), "");
  assert.equal(pickLessonsHits(SAMPLE, ""), "");
  assert.equal(pickLessonsHits("", "apkstart"), "");
});

test("pickLessonsHits：Markdown 标题行与引用提示行不算命中条目", () => {
  const doc = "# 纪律与记忆\n> 按分类分节：用户纠错（注入最前）\n## 任务经验\n- 2026-12-31 ⚠️ 坑：工具自检\n";
  assert.equal(pickLessonsHits(doc, "纪律 记忆"), "", "标题行不能被当成命中行输出");
  assert.doesNotMatch(pickLessonsHits(doc, "用户纠错 注入"), /注入最前/);
  assert.match(pickLessonsHits(doc, "工具自检"), /工具自检/);
});

test("接线（12-31）：memory:role-context 与 memory:recall 都接上 lessons 召回", () => {
  const src = fs.readFileSync(path.join(ROOT, "electron", "features", "memory-ipc.ts"), "utf8");
  assert.match(src, /import \{ pickLessonsHits \} from "\.\.\/\.\.\/src\/lib\/lessons-recall\.mjs"/);
  assert.match(src, /const lessons = await recallLessonsLines\(ws, String\(input\?\.query/);
  assert.match(src, /const lessons = await recallLessonsLines\(String\(workspace \?\? ""\), query\)/);
});
