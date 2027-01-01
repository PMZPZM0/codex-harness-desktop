/**
 * 01-01 B/A/C 项：技能原生目录镜像（CLI /skills 可见）+ 共享技能目录两档排版 + 共享段预算顺序。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  CLI_SKILL_MIRROR_TARGETS,
  isMirrorDestAllowed,
  planCliSkillMirror,
} from "../src/lib/cli-skill-mirror.mjs";
import { formatSkillCatalog } from "../src/lib/cli-skill-catalog.mjs";

test("镜像计划：只建不存在的；foreign（用户自己的 / 第三方如 ego-browser）绝不覆盖；源变更才重建；清单内多余项才清理", () => {
  const targets = ["/home/u/.claude/skills", "/home/u/.qoder/skills"];
  const skills = [{ name: "blender", dir: "/data/codex-home/skills/blender" }, { name: "code-review", dir: "/data/codex-home/skills/code-review" }];
  /* 第一次：全空 → 全部新建 */
  const first = planCliSkillMirror({ skills, targets, existing: {}, manifest: { entries: {} }, now: 111 });
  assert.equal(first.create.length, 4);
  assert.equal(first.remove.length, 0);
  assert.equal(Object.keys(first.entries).length, 4);
  assert.equal(first.entries["/home/u/.claude/skills/blender"].target, "/data/codex-home/skills/blender");
  /* 第二次：已存在且清单匹配 → 无事可做 */
  const existing = { "/home/u/.claude/skills/blender": "ours", "/home/u/.claude/skills/code-review": "ours", "/home/u/.qoder/skills/blender": "ours", "/home/u/.qoder/skills/code-review": "ours" };
  const second = planCliSkillMirror({ skills, targets, existing, manifest: { entries: first.entries }, now: 222 });
  assert.equal(second.create.length, 0);
  assert.equal(second.remove.length, 0);
  /* 第三方链接（ego-browser 等）在目标里已存在但不是我们的 → 跳过，且清单不留记录 */
  const withForeign = planCliSkillMirror({
    skills: [...skills, { name: "ego-browser", dir: "/data/codex-home/skills/ego-browser" }],
    targets: ["/home/u/.claude/skills"],
    existing: { "/home/u/.claude/skills/ego-browser": "foreign" },
    manifest: { entries: {} },
    now: 333,
  });
  assert.equal(withForeign.create.some((item) => item.dest.endsWith("ego-browser")), false);
  assert.equal("/home/u/.claude/skills/ego-browser" in withForeign.entries, false);
  /* 技能停用 / 删除：清单里有、wanted 里没有、且确实还存在我们的镜像 → remove */
  const shrunk = planCliSkillMirror({ skills: [skills[0]], targets, existing, manifest: { entries: first.entries }, now: 444 });
  assert.equal(shrunk.remove.length, 2);
  assert.ok(shrunk.remove.every((dest) => dest.endsWith("/code-review")));
  assert.equal(Object.keys(shrunk.entries).length, 2);
  /* 源路径变更（换 profile / 目录搬迁）→ 重建（create 含该条） */
  const moved = planCliSkillMirror({
    skills: [{ name: "blender", dir: "/data/other-codex-home/skills/blender" }],
    targets: ["/home/u/.claude/skills"],
    existing: { "/home/u/.claude/skills/blender": "ours" },
    manifest: { entries: { "/home/u/.claude/skills/blender": { target: "/data/codex-home/skills/blender", mode: "symlink", at: 1 } } },
    now: 555,
  });
  assert.equal(moved.create.length, 1);
  assert.equal(moved.entries["/home/u/.claude/skills/blender"].target, "/data/other-codex-home/skills/blender");
});

test("清理安全闸：只允许目标目录的直接子项（防清单被改坏后误删任意路径）", () => {
  const allowed = ["/home/u/.claude/skills", "C:/Users/u/.qoder/skills"];
  assert.equal(isMirrorDestAllowed("/home/u/.claude/skills/blender", allowed), true);
  assert.equal(isMirrorDestAllowed("C:/Users/u/.qoder/skills/blender", allowed), true);
  assert.equal(isMirrorDestAllowed("/home/u/.claude/skills/a/b", allowed), false, "嵌套路径拒绝");
  assert.equal(isMirrorDestAllowed("/home/u/.claude/other/blender", allowed), false, "不在目标目录下拒绝");
  assert.equal(isMirrorDestAllowed("/home/u/.claude/skills", allowed), false, "目标目录自身拒绝");
  assert.equal(isMirrorDestAllowed("/etc/passwd", allowed), false);
});

test("共享技能目录排版三档：带描述 → 只列名字 → 截断标余数（90 个真实技能名能全列）", () => {
  const few = [{ name: "blender", description: "3D 建模与渲染", scope: "global" }];
  const rich = formatSkillCatalog(few, "【技能】", 400);
  assert.equal(rich.mode, "rich");
  assert.match(rich.text, /blender：3D 建模/);
  const many = Array.from({ length: 90 }, (_, i) => ({ name: `skill-${String(i).padStart(2, "0")}`, description: "一段比较长的说明文字".repeat(3), scope: "global" }));
  const lean = formatSkillCatalog(many, "【技能】", 1500);
  assert.equal(lean.mode, "lean");
  assert.ok(lean.text.includes("skill-89"), "紧凑档应能列全 90 个名字");
  assert.ok(lean.text.length <= 1500);
  const tiny = formatSkillCatalog(many, "【技能】", 200);
  assert.equal(tiny.mode, "truncated");
  assert.match(tiny.text, /共 90 个，另 \d+ 个未列出/);
  /* 插件技能有标记（rich 用 [插件]，lean 后缀 ※） */
  const withPlugin = formatSkillCatalog([{ name: "p-skill", description: "", scope: "plugin" }, ...many], "【技能】", 1500);
  assert.equal(withPlugin.mode, "lean");
  assert.match(withPlugin.text, /p-skill※/);
  assert.match(withPlugin.text, /※=已装插件技能/);
});

test("接线：隔离 profile 不写真实 home；按已安装判定投影；启动 / 会话 / 安装三处触发；共享段按优先级", () => {
  const mirror = fs.readFileSync("electron/cli-skill-mirror.ts", "utf8");
  assert.ok(mirror.includes("CODEX_HARNESS_USER_DATA"), "隔离 profile（e2e）不往真实用户 home 写镜像");
  assert.ok(mirror.includes("symlinkSync"), "链接优先（零拷贝）");
  assert.ok(mirror.includes("\"junction\""), "Windows 用 junction（免管理员）");
  assert.ok(mirror.includes("cpSync"), "链接失败回退复制");
  assert.ok(mirror.includes("binOnPath"), "按「已安装（bin 在 PATH）」判定投影目标 ⇒ 用户自己装的 CLI 也会投");
  assert.ok(mirror.includes("cli-skill-mirror.json"));
  assert.ok(mirror.includes("isMirrorDestAllowed"), "清理走安全闸");
  assert.ok(mirror.includes("FORCE_EVERY_MS"), "已安装集合定期重算（新装 CLI 自动跟进）");
  assert.ok(CLI_SKILL_MIRROR_TARGETS.some((t) => t.rel === ".claude/skills"));
  assert.ok(CLI_SKILL_MIRROR_TARGETS.some((t) => t.rel === ".qwen/skills"));
  assert.ok(CLI_SKILL_MIRROR_TARGETS.some((t) => t.rel === ".qoder/skills"));
  assert.ok(CLI_SKILL_MIRROR_TARGETS.some((t) => t.rel === ".codebuddy/skills"));

  const sessions = fs.readFileSync("electron/cli-sessions.ts", "utf8");
  assert.ok(sessions.includes("ensureCliSkillMirror()"), "CLI 会话前触发镜像");
  assert.ok(sessions.includes("userProfilePrompt(personalizationSnap, { maxChars: 420 })"));
  assert.ok(sessions.includes("readAgentFilesInjection(cliFileId, { maxChars: 600 })"));
  assert.ok(sessions.includes("maxChars: 280"));
  const boot = fs.readFileSync("electron/features/boot.ts", "utf8");
  assert.ok(boot.includes("ensureCliSkillMirror()"), "启动时触发镜像");
  const cliIpc = fs.readFileSync("electron/features/cli-agents-ipc.ts", "utf8");
  assert.ok(cliIpc.includes("invalidateCliSkillMirror()") && cliIpc.includes("ensureCliSkillMirror()"), "CLI 安装完成后立刻触发");

  /* A 项：共享段按优先级（用户档案 → 宿主工具提示 → 效率纪律 → 技能目录 → 引用正文 → 档案 → 召回 → 指令 → 插件） */
  const shared = fs.readFileSync("electron/cli-shared-context.ts", "utf8");
  const pos = (needle) => shared.indexOf(needle);
  assert.ok(pos("formatSkillCatalog") > pos("efficiencyHint(\"cli\")"), "技能目录在固定段之后");
  assert.ok(pos("input?.agentMemory") > pos("formatSkillCatalog"), "智能体档案在技能目录之后（预算紧时先让位）");
  assert.ok(pos("input?.recall") > pos("input?.agentMemory"));
  assert.ok(shared.includes("CLI_SHARED_CONTEXT_MAX_WIN = 3900"));
  assert.ok(shared.includes("listInstalledPluginAssets"), "C 项：插件 skills/commands 并入共享库");
  const catalogSrc = fs.readFileSync("src/lib/cli-skill-catalog.mjs", "utf8");
  assert.ok(catalogSrc.includes("mode: \"lean\""), "两档：放不下描述时退只列名字");
});
