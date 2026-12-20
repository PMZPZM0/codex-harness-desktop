import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/**
 * Rattle / AnTT 内置技能（12-20，方案 A：知识/技能层，不装编译器）。
 * 判据：两份技能注册进 entries + 中文导读 + # 面板保底名单 + 第三方声明；
 * 落盘后 SKILL.md 带「使用边界」且正文完整；⛔ 不假装本机有编译器/工具。
 * 落盘测试跑编译产物（npm run build:electron 后才跑；缺产物则跳过）。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const compiled = path.join(root, "dist-electron", "builtin-skills.js");
const enabled = existsSync(compiled);
const require = createRequire(import.meta.url);

test("rattle / antt 注册：entries、中文导读、# 面板保底名单、第三方声明四处齐全", () => {
  const reg = read("electron/builtin-skills.ts");
  assert.match(reg, /\["rattle", RATTLE_SKILL\]/, "entries 缺 rattle");
  assert.match(reg, /\["antt", ANTT_SKILL\]/, "entries 缺 antt");
  const notes = read("electron/builtin-skills/00-skill-zh-notes.ts");
  assert.match(notes, /^  "rattle": `/m, "中文导读缺 rattle");
  assert.match(notes, /^  "antt": `/m, "中文导读缺 antt");
  const labels = read("src/features/app-view/constants/01-notices-labels.tsx");
  assert.match(labels, /"rattle",[\s\S]{0,60}"antt",/, "# 面板保底名单缺 rattle/antt");
  const notices = read("THIRD_PARTY_NOTICES.md");
  assert.match(notices, /anthropics\/rattle/, "第三方声明缺 Rattle 来源");
  assert.match(notices, /Apache-2\.0/, "第三方声明缺 Apache-2.0 许可");
});

test("rattle / antt 技能正文：带本应用使用边界（不随包编译器、本机不能编译运行、非 3D 软件）", () => {
  const rattle = read("electron/builtin-skills/37-skill-rattle.ts");
  const antt = read("electron/builtin-skills/38-skill-antt.ts");
  assert.match(rattle, /本应用\*\*不随包 Rattle 编译器 \/ AnTT 检查器\*\*/);
  assert.match(rattle, /本机不能编译运行/);
  assert.match(rattle, /Rattle 不是 3D 建模软件/);
  assert.match(rattle, /官方技能正文：Writing and proving Rattle/);
  assert.match(rattle, /Messages and open goals/);
  assert.match(rattle, /Lemmas to import/);
  assert.match(antt, /不随包 AnTT 证明检查器/);
  assert.match(antt, /# AnTT/);
  for (const [name, src] of [["rattle", rattle], ["antt", antt]]) {
    const fm = /description:\s*(.+)/.exec(src);
    assert.ok(fm, `${name} 缺 description`);
    assert.ok([...fm[1].trim()].length <= 60, `${name} description 超过 60 字（每轮清单会变长）`);
    assert.match(src, /---\nname: (rattle|antt)\n/, `${name} name 需与目录一致`);
    assert.match(src, /^license: Apache-2\.0$/m, `${name} 需标许可`);
  }
});

test("rattle / antt 落盘：ensureBuiltinSkills 写出 SKILL.md + 中文导读", { skip: !enabled }, async () => {
  const { ensureBuiltinSkills } = require(compiled);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "rattle-skills-"));
  try {
    await ensureBuiltinSkills(tmp);
    for (const name of ["rattle", "antt"]) {
      const dir = path.join(tmp, name);
      const files = readdirSync(dir);
      assert.ok(files.includes("SKILL.md"), `${name} SKILL.md 未落盘`);
      assert.ok(files.includes("README.zh-CN.md"), `${name} 中文导读未落盘`);
      const body = readFileSync(path.join(dir, "SKILL.md"), "utf8");
      assert.match(body, /使用边界（本应用）/, `${name} 落盘正文缺使用边界`);
      assert.match(readFileSync(path.join(dir, "README.zh-CN.md"), "utf8"), /中文导读/, `${name} 导读内容不对`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
