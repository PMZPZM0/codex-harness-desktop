import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 可交互卡片（OpenUI Lang）接入守卫（12-20）。
 * 判据：
 *  ① 内置技能 openui-cards 四处登记齐全（entries / 中文导读 / # 面板保底 / developer_instructions 围栏契约）；
 *  ② 技能里的组件签名表与 src/features/openui/library.tsx 的组件名双向一致（改库不重生技能会打红）；
 *  ③ 接线：Markdown 识别 ```openui 围栏 → 懒加载 OpenUiCard → Renderer；AppView 注入发回助手桥。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("openui-cards 技能四处登记 + 第三方声明", () => {
  const reg = read("electron/builtin-skills.ts");
  assert.match(reg, /import \{ OPENUI_CARDS_SKILL \} from "\.\/builtin-skills\/39-skill-openui-cards"/, "builtin-skills.ts 未导入技能");
  assert.match(reg, /\["openui-cards", OPENUI_CARDS_SKILL\]/, "entries 缺 openui-cards");
  const notes = read("electron/builtin-skills/00-skill-zh-notes.ts");
  assert.match(notes, /^  "openui-cards": `/m, "中文导读缺 openui-cards");
  const labels = read("src/features/app-view/constants/01-notices-labels.tsx");
  const block = /export const BUILTIN_DISTRIBUTED_SKILLS: string\[\] = \[([\s\S]*?)\];/.exec(labels)?.[1] ?? "";
  assert.match(block, /"openui-cards"/, "# 面板保底名单缺 openui-cards");
  const notices = read("THIRD_PARTY_NOTICES.md");
  assert.match(notices, /thesysdev\/openui/, "第三方声明缺 OpenUI 上游来源");
});

test("developer_instructions：精简段与全量段都写了 ```openui 围栏契约（指向 openui-cards 技能）", () => {
  const src = read("electron/developer-instructions.ts");
  assert.match(src, /可交互卡片：[^\n]{0,160}openui 围栏[^\n]{0,120}openui-cards/, "lean 指令缺卡片围栏契约");
  assert.match(src, /const OPENUI_CARDS_INSTRUCTIONS =[\s\S]*?```openui[\s\S]*?openui-cards/, "全量指令常量缺失");
  assert.match(src, /text \+= OPENUI_CARDS_INSTRUCTIONS;/, "buildDevInstructions 未挂上卡片指令段");
});

test("技能签名表与组件库组件名双向一致（19 个）", () => {
  const lib = read("src/features/openui/library.tsx");
  const libNames = [...lib.matchAll(/defineComponent\(\{\s*name: "([A-Za-z0-9]+)"/g)].map((m) => m[1]);
  assert.ok(libNames.length >= 15, `组件库组件数异常：${libNames.length}`);
  const skill = read("electron/builtin-skills/39-skill-openui-cards.ts");
  const sigNames = [...new Set([...skill.matchAll(/^([A-Z][A-Za-z0-9]*)\(/gm)].map((m) => m[1]))];
  assert.deepEqual(libNames.filter((n) => !sigNames.includes(n)), [], "组件库里这些组件在技能签名表中缺席（改了库要重生成本节）");
  assert.deepEqual(sigNames.filter((n) => !libNames.includes(n)), [], "技能签名表里有组件库里不存在的组件");
  // 根组件与围栏名必须写死在技能里
  assert.match(skill, /name: openui-cards/);
  assert.match(skill, /root = Card\(\[...\]\)/);
  assert.match(skill, /```openui/);
  assert.match(skill, /@ToAssistant/);
});

test("技能描述不超过 60 字（常驻技能清单的预算）", () => {
  const skill = read("electron/builtin-skills/39-skill-openui-cards.ts");
  const desc = /^description: (.+)$/m.exec(skill)?.[1] ?? "";
  assert.ok(desc.length > 0 && [...desc].length <= 60, `description 长度 ${[...desc].length} 越界: ${desc}`);
});

test("渲染层接线：Markdown 识别围栏 → 懒加载 OpenUiCard → 原样文本照旧", () => {
  const md = read("src/features/markdown/Markdown.tsx");
  assert.match(md, /import \{ hasOpenUiFence, extractStreamingOpenUi \} from "\.\.\/\.\.\/lib\/openui-blocks"/);
  assert.match(md, /const OpenUiCard = lazy\(\(\) => import\("\.\.\/openui\/OpenUiCard"\)\)/);
  assert.match(md, /function buildMdParts\(text: string\)/);
  assert.match(md, /<OpenUiCard source=\{part\.source\} streaming=\{part\.streaming\} \/>/);
  // 既有 widget 通路不能丢
  assert.match(md, /hasWidgetFence\(text\)/);
  const css = read("src/styles.css");
  assert.match(css, /70-openui-cards/);
  // 70 必须在 59-motion 之前
  assert.ok(css.indexOf('"./styles/70-openui-cards"') < css.indexOf('"./styles/59-motion"'), "70-openui-cards 必须排在 59-motion 之前");
});

test("动作桥：AppView 注入 sendToAssistant → app.sendPrefilled；卡片把 @ToAssistant 走该桥", () => {
  const view = read("src/features/app-view/AppView.tsx");
  assert.match(view, /import \{ OpenUiHostProvider \} from "\.\.\/openui\/host"/);
  assert.match(view, /<OpenUiHostProvider value=\{openUiHost\}>/);
  assert.match(view, /sendToAssistant: \(text: string\) => openUiSendRef\.current\(\{ text \}\)/);
  assert.match(view, /openUiSendRef\.current = app\.sendPrefilled/);
  const card = read("src/features/openui/OpenUiCard.tsx");
  assert.match(card, /BuiltinActionType\.ContinueConversation/);
  assert.match(card, /actionToAssistantText\(event\)/);
  assert.match(card, /BuiltinActionType\.OpenUrl/);
  assert.match(card, /publishObservability=\{false\}/);
  const lib = read("src/features/openui/library.tsx");
  assert.match(lib, /root: OPENUI_ROOT/);
  assert.match(lib, /export const OPENUI_ROOT = "Card"/);
});
