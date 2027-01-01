import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  AGENT_PRESET_TYPES,
  AGENT_PRESET_TYPE_LABELS,
  agentPresetAvailability,
  agentPresetEngineInstruction,
  agentPresetEngineLabel,
  agentPresetFallbackDecision,
  agentPresetPersonaPrompt,
  expertSourceKeyOf,
  expertSourceKeysOf,
  expertSourceOptions,
  filterExpertTeamsByPresets,
  findExpertSource,
  normalizeAgentPreset,
  parseExpertSourceKey,
  validateAgentPreset,
} from "../src/lib/agent-presets.mjs";

const TEAMS = [
  {
    teamId: "t1",
    displayName: { zh: "研发交付" },
    lead: { id: "lead-1", name: "承枢", profession: { zh: "主理人" }, systemPrompt: "lead prompt" },
    members: [{ id: "m-1", name: "问需", profession: { zh: "需求分析" } }],
  },
];
const CLI_IDS = ["builtin-qwenpaw", "cli-abc"];
const EXPERTS = expertSourceKeysOf(TEAMS);

test("三类智能体定义与中文标签齐全", () => {
  assert.deepEqual(AGENT_PRESET_TYPES.map((entry) => entry.id), ["codex", "expert", "cli"]);
  assert.equal(AGENT_PRESET_TYPE_LABELS.codex, "Codex 引擎智能体");
  assert.equal(AGENT_PRESET_TYPE_LABELS.expert, "专家智能体");
  assert.equal(AGENT_PRESET_TYPE_LABELS.cli, "CLI 引擎智能体");
});

test("专家来源 key 与专家中心查找（头像同步的数据源）", () => {
  assert.equal(expertSourceKeyOf({ teamId: "t1", memberId: "m-1" }), "t1:m-1");
  assert.deepEqual(parseExpertSourceKey("t1:m-1"), { teamId: "t1", memberId: "m-1" });
  assert.equal(parseExpertSourceKey("bad"), null);
  assert.deepEqual(EXPERTS, ["t1:lead-1", "t1:m-1"]);
  const lead = findExpertSource(TEAMS, { teamId: "t1", memberId: "lead-1" });
  assert.equal(lead?.isLead, true);
  assert.equal(lead?.member.name, "承枢");
  const member = findExpertSource(TEAMS, { teamId: "t1", memberId: "m-1" });
  assert.equal(member?.isLead, false);
  assert.equal(findExpertSource(TEAMS, { teamId: "t1", memberId: "gone" }), null);
  const opts = expertSourceOptions(TEAMS);
  assert.equal(opts.length, 2);
  assert.match(opts[0].label, /研发交付 · 承枢（主理人）/);
  assert.match(opts[1].label, /研发交付 · 问需（需求分析）/);
});

test("必填项校验：名称 / 专家来源 / 引擎合法性", () => {
  assert.equal(validateAgentPreset({ type: "codex", name: "" }, { cliIds: CLI_IDS, experts: EXPERTS }).field, "name");
  assert.equal(validateAgentPreset({ type: "nope", name: "x" }, { cliIds: CLI_IDS, experts: EXPERTS }).field, "type");
  // 专家智能体：必须选来源且来源在专家中心里
  const noSource = validateAgentPreset({ type: "expert", name: "专家甲", engine: "codex" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(noSource.ok, false);
  assert.equal(noSource.field, "expertSource");
  const badSource = validateAgentPreset({ type: "expert", name: "专家甲", expertSource: { teamId: "t1", memberId: "gone" } }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(badSource.field, "expertSource");
  assert.match(badSource.error, /专家来源/);
  // CLI 引擎智能体：必须选 CLI 引擎（不能是 codex），且引擎存在
  const cliNoEngine = validateAgentPreset({ type: "cli", name: "小Q", engine: "codex" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(cliNoEngine.field, "engine");
  const cliBadEngine = validateAgentPreset({ type: "cli", name: "小Q", engine: "gone-cli" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(cliBadEngine.field, "engine");
  // 01-01 类型即引擎：codex 型固定 Codex 引擎（传 CLI 引擎 id 也归一为 codex、不生效）；expert 可 codex 或现有 CLI，选不存在的 CLI 要报引擎错
  const codexCli = validateAgentPreset({ type: "codex", name: "通用助手", engine: "builtin-qwenpaw" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(codexCli.ok, true);
  assert.equal(codexCli.preset.engine, "codex");
  const expertBad = validateAgentPreset({ type: "expert", name: "专家甲", expertSource: { teamId: "t1", memberId: "m-1" }, engine: "gone-cli" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(expertBad.field, "engine");
  const okCodex = validateAgentPreset({ type: "codex", name: "通用助手", description: "帮我写文档" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(okCodex.ok, true);
  assert.equal(okCodex.preset.engine, "codex");
  const okExpert = validateAgentPreset({ type: "expert", name: "问需分身", expertSource: { teamId: "t1", memberId: "m-1" }, engine: "builtin-qwenpaw" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(okExpert.ok, true);
  assert.equal(okExpert.preset.engine, "builtin-qwenpaw");
  const okCli = validateAgentPreset({ type: "cli", name: "小Q", engine: "cli-abc" }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(okCli.ok, true);
  // 名称/描述裁剪到上限
  const clipped = validateAgentPreset({ type: "codex", name: "  x".repeat(60), description: "y".repeat(400) }, { cliIds: CLI_IDS, experts: EXPERTS });
  assert.equal(clipped.preset.name.length, 40);
  assert.equal(clipped.preset.description.length, 300);
  assert.equal(normalizeAgentPreset({ type: "unknown", name: "x" }), null);
  // 01-01 类型即引擎：type 缺省按 engine 推断（CLI 引擎 id ⇒ cli；否则 codex）；旧数据 codex 型挂的 CLI 引擎读出自愈为 codex
  assert.equal(normalizeAgentPreset({ name: "甲", engine: "cli-abc" }).type, "cli");
  assert.equal(normalizeAgentPreset({ name: "甲" }).type, "codex");
  assert.equal(normalizeAgentPreset({ type: "codex", name: "甲", engine: "cli-abc" }).engine, "codex");
});

test("可用性与切换器回落判定（来源失效 / CLI 引擎未装 / 已删除）", () => {
  const expertAgent = normalizeAgentPreset({ type: "expert", name: "专家甲", expertSource: { teamId: "t1", memberId: "m-1" }, engine: "codex" });
  assert.equal(agentPresetAvailability(expertAgent, { experts: EXPERTS }).ok, true);
  const gone = agentPresetAvailability(expertAgent, { experts: [] });
  assert.equal(gone.ok, false);
  assert.match(gone.reason, /专家来源/);
  const cliAgent = normalizeAgentPreset({ type: "cli", name: "小Q", engine: "cli-abc" });
  assert.equal(agentPresetAvailability(cliAgent, { cliInstalled: { "cli-abc": false } }).ok, false);
  assert.equal(agentPresetAvailability(cliAgent, { cliInstalled: { "cli-abc": true } }).ok, true);
  const active = { kind: "agent", id: "agent:1" };
  assert.equal(agentPresetFallbackDecision({ loadOk: false, active, agents: [] }).fallback, false);
  assert.equal(agentPresetFallbackDecision({ loadOk: true, active, agents: [] }).fallback, true);
  assert.equal(agentPresetFallbackDecision({ loadOk: true, active, agents: [{ ...cliAgent, id: "agent:1" }], cliInstalled: { "cli-abc": false } }).reason, "engine-missing");
  assert.equal(agentPresetFallbackDecision({ loadOk: true, active, agents: [{ ...cliAgent, id: "agent:1" }], cliInstalled: { "cli-abc": true } }).fallback, false);
  assert.equal(agentPresetFallbackDecision({ active: { kind: "cli", id: "x" }, loadOk: true }).fallback, false);
});

test("引擎标签 / 人设提示词 / 引擎隐藏指令", () => {
  assert.equal(agentPresetEngineLabel("codex", []), "Codex 引擎");
  assert.equal(agentPresetEngineLabel("cli-abc", [{ id: "cli-abc", name: "QwenPaw" }]), "QwenPaw");
  assert.equal(agentPresetEngineLabel("gone", []), "gone");
  const persona = agentPresetPersonaPrompt({ name: "专家甲", description: "负责架构评审", type: "expert" });
  assert.match(persona, /你是「专家甲」（专家智能体）/);
  assert.match(persona, /负责架构评审/);
  const inst = agentPresetEngineInstruction({ name: "通用助手", description: "帮我写文档" });
  assert.match(inst, /本会话的智能体是「通用助手」：帮我写文档/);
});

test("接线：新建智能体（IPC 域 / 切换器入口 / 弹窗 / 设置页管理 / 执行链路）", () => {
  const manifest = fs.readFileSync("electron/ipc-channels.manifest.json", "utf8");
  assert.match(manifest, /"channel": "agentpresets:list"/);
  assert.match(manifest, /"channel": "agentpresets:save"/);
  assert.match(manifest, /"channel": "agentpresets:remove"/);
  const registry = fs.readFileSync("electron/ipc-registry.ts", "utf8");
  assert.match(registry, /prefix: "agentpresets", count: 3/);
  const preload = fs.readFileSync("electron/preload.ts", "utf8");
  assert.match(preload, /listAgentPresets/);
  assert.match(preload, /saveAgentPreset/);
  assert.match(preload, /removeAgentPreset/);
  const comp = fs.readFileSync("electron/composition.json", "utf8");
  assert.match(comp, /"id": "agentpresets"/);
  const mainStore = fs.readFileSync("electron/agent-presets.ts", "utf8");
  assert.match(mainStore, /agent-presets\.json/);
  assert.match(mainStore, /validateAgentPreset/);
  assert.match(mainStore, /agent-presets-changed/);
  const switcher = fs.readFileSync("src/features/agent-switcher/TaskAgentSwitcher.tsx", "utf8");
  assert.match(switcher, /新建智能体/);
  assert.match(switcher, /我的智能体/);
  assert.match(switcher, /AgentPresetDialog/);
  assert.match(switcher, /agentPresetFallbackDecision/);
  assert.match(switcher, /taskAgentOfPreset/);
  const dialog = fs.readFileSync("src/features/agent-presets/AgentPresetDialog.tsx", "utf8");
  assert.match(dialog, /AGENT_PRESET_TYPES/);
  assert.match(dialog, /validateAgentPreset/);
  assert.match(dialog, /专家来源/);
  assert.match(dialog, /头像/);
  const section = fs.readFileSync("src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx", "utf8");
  assert.match(section, /removeAgentPreset/);
  assert.match(section, /AgentPresetDialog/);
  assert.match(section, /编辑/);
  assert.match(section, /删除/);
  const types = fs.readFileSync("src/features/app-view/types.ts", "utf8");
  assert.match(types, /"agent-presets"/);
  const hub = fs.readFileSync("src/features/settings-agentteam/AgentTeamSettingsSection.tsx", "utf8");
  assert.match(hub, /智能体管理/);
  assert.match(hub, /agent-presets/);
  const composer = fs.readFileSync("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx", "utf8");
  assert.match(composer, /startCliAgentDirect/);
  assert.match(composer, /CLI 智能体/);
  const send = fs.readFileSync("src/features/app-state/parts/part08/02-seg/send.tsx", "utf8");
  assert.match(send, /agentPresetPersonaPrompt/);
  assert.match(send, /customAgentId/);
  const sessions = fs.readFileSync("electron/cli-sessions.ts", "utf8");
  assert.match(sessions, /customAgentId/);
  const store = fs.readFileSync("src/lib/cli-session-store.mjs", "utf8");
  assert.match(store, /activeAgent\.kind === "agent"/);
});

test("专家团成员的机器人连接：已创建的智能体不重复展示，只留团内未单独建智能体的成员", () => {
  const teams = [
    { teamId: "t1", displayName: { zh: "研发交付" }, lead: { id: "lead-1", name: "承枢" }, members: [{ id: "m-1", name: "问需" }, { id: "m-2", name: "画帧" }] },
    { teamId: "t2", displayName: { zh: "未创建团" }, lead: { id: "lead-2", name: "甲" }, members: [{ id: "m-3", name: "乙" }] },
    { teamId: "t3", displayName: { zh: "全员已创建团" }, lead: { id: "zhiwei", name: "知微" }, members: [] },
  ];
  /* t1 只把成员 m-1 创建成专家智能体：整团保留（有创建记录），但 m-1 已在上方卡片里 ⇒ 下方不重复，只留 lead-1 与 m-2 */
  const one = filterExpertTeamsByPresets(teams, [{ id: "agent:1", type: "expert", expertSource: { teamId: "t1", memberId: "m-1" } }]);
  assert.equal(one.length, 1);
  assert.equal(one[0].teamId, "t1");
  assert.equal(one[0].lead.id, "lead-1");
  assert.deepEqual(one[0].members.map((m) => m.id), ["m-2"]);
  /* t3 只有主理人且已创建智能体 ⇒ 空了，整团不显示（不再与上方「知微」卡片重复） */
  const full = filterExpertTeamsByPresets(teams, [{ id: "agent:2", type: "expert", expertSource: { teamId: "t3", memberId: "zhiwei" } }]);
  assert.deepEqual(full, []);
  /* 一个都没创建 → 空数组（整块不展示）；非专家类型预设不算 */
  assert.deepEqual(filterExpertTeamsByPresets(teams, [{ id: "agent:3", type: "codex", expertSource: null }]), []);
  /* 不改原数组 */
  assert.equal(teams[0].lead.id, "lead-1");
  assert.equal(teams[0].members.length, 2);
  /* 界面接线：按已创建智能体过滤后再喂「专家团成员的机器人连接」区块 */
  const section = fs.readFileSync("src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx", "utf8");
  assert.match(section, /filterExpertTeamsByPresets\(snapshot\.experts, items\)/);
  assert.match(section, /<AgentTeamBotsSection teams=\{botTeams\}/);
});

/* 01-01：让智能体帮忙批量创建智能体（agent_preset_save 宿主工具 + 批量落盘 + 个人文件/常用技能）。 */
test("常用技能段写入：追加 / 幂等 / 原位替换 / 清空删段 / 技能名归一", async () => {
  const { upsertAgentSkillsSection, normalizeAgentSkillNames, AGENT_SKILLS_SECTION_HEAD } = await import("../src/lib/agent-presets.mjs");
  assert.deepEqual(normalizeAgentSkillNames("a, b、a\nc"), ["a", "b", "c"]);
  assert.deepEqual(normalizeAgentSkillNames(["x", " x ", ""]), ["x"]);
  assert.equal(normalizeAgentSkillNames(Array.from({ length: 60 }, (_, i) => `s${i}`)).length, 40, "上限 40 个");

  const base = "# 小析 · 行为规范\n\n## 职责范围\n- 做数据\n";
  const once = upsertAgentSkillsSection(base, ["code-video", "frontend-design"]);
  assert.ok(once.includes(AGENT_SKILLS_SECTION_HEAD));
  assert.match(once, /- code-video\n- frontend-design/);
  assert.equal(upsertAgentSkillsSection(once, ["code-video", "frontend-design"]), once, "重复写同内容幂等");

  /* 原位替换：段在中间、后面还有别的 ## 段 → 位置不动、后面的段保留 */
  const middle = `# 规范\n\n${AGENT_SKILLS_SECTION_HEAD}\n- old\n\n## 工作流程\n1. 先弄清目标\n`;
  const replaced = upsertAgentSkillsSection(middle, ["new-skill"]);
  assert.ok(replaced.indexOf(AGENT_SKILLS_SECTION_HEAD) < replaced.indexOf("## 工作流程"), "常用技能段位置不变");
  assert.ok(!replaced.includes("- old"));
  assert.ok(replaced.includes("- new-skill"));
  assert.ok(replaced.includes("1. 先弄清目标"));

  /* 空 skills → 删段，其余正文保留 */
  const cleared = upsertAgentSkillsSection(replaced, []);
  assert.ok(!cleared.includes(AGENT_SKILLS_SECTION_HEAD));
  assert.match(cleared, /## 工作流程/);
});

test("批量创建智能体：宿主工具 agent_preset_save 接线（schema / 执行 / 网关描述 / 批量落盘与扩展写入）", () => {
  const core = fs.readFileSync("electron/features/dispatch-core.ts", "utf8");
  assert.match(core, /name: "agent_preset_save"/);
  assert.match(core, /agents: \{\s*\n\s*type: "array", minItems: 1, maxItems: 20/);
  assert.match(core, /type: \{ type: "string", enum: \["codex", "expert", "cli"\]/);
  assert.match(core, /engine: \{ type: "string"/);
  assert.match(core, /expertSource: \{ type: "string"/);
  assert.match(core, /skills: \{ type: "array"/);
  assert.match(core, /persona: \{ type: "string"/);

  const rpc = fs.readFileSync("electron/features/dispatch-rpc.ts", "utf8");
  assert.match(rpc, /if \(name === "agent_preset_save"\)/);
  assert.match(rpc, /saveAgentPresetsBatch\(rawAgents\)/);
  assert.match(rpc, /import \{ saveAgentPresetsBatch \} from "\.\.\/agent-presets"/);

  /* 渲染层 harness_tools 描述必须列出新工具名（守卫 11i 同源要求） */
  const seg08 = fs.readFileSync("src/features/app-state/parts/part08/01-seg.tsx", "utf8");
  assert.ok(seg08.includes("agent_preset_save"), "harness_tools 描述列出 agent_preset_save");

  /* 主进程：批量（同 name+type upsert、一次写盘、逐条校验）+ 扩展写入（files / skills / 拒覆盖 CONTACTS） */
  const presets = fs.readFileSync("electron/agent-presets.ts", "utf8");
  assert.match(presets, /export async function saveAgentPresetsBatch/);
  assert.match(presets, /export async function applyAgentPresetExtras/);
  assert.match(presets, /opts\.upsertByName !== false/);
  assert.match(presets, /AGENT_PRESET_BATCH_MAX/);
  assert.match(presets, /rel === "CONTACTS\.md"/);
  assert.match(presets, /upsertAgentSkillsSection\(cur\?\.body \?\? "", skills\)/);
  assert.match(presets, /listInstalledPluginAssets\(codexHome\)/);
  assert.match(presets, /writeAgentFile\(agentId, rel, \{ body: String\(bodyRaw \?\? ""\) \}\)/);
  /* ⛔ 单条保存不吃 upsertByName（保持「编辑弹窗保存」原语义） */
  assert.match(presets, /saveAgentPreset[\s\S]{0,400}upsertByName: false/);
});

/* 01-01 用户令：「选 codex 引擎就是 codex 引擎 其他就是 cli 引擎，创建出来后，也是识别到是什么」
   ⇒ 新建弹窗切类型时引擎强制归位（codex 型只读固定 Codex 引擎、不再给下拉）；归一层与批量 upsert 同口径。 */
test("类型即引擎（01-01）：新建弹窗引擎随类型归位 + 归一/批量按引擎识别类型", () => {
  const dialog = fs.readFileSync("src/features/agent-presets/AgentPresetDialog.tsx", "utf8");
  assert.match(dialog, /function defaultEngineFor\(type: AgentPresetType, current: string/);
  assert.match(dialog, /if \(type === "codex"\) return "codex"/);
  assert.match(dialog, /const \[engine, setEngine\] = useState\(\(\) => defaultEngineFor\(/);
  assert.match(dialog, /setEngine\(\(cur\) => defaultEngineFor\(next, cur, cliAgents, cliIds\)\)/);
  /* codex 型渲染只读引擎位（cli-agent-form-locked），引擎下拉只在非 codex 类型出现 */
  assert.match(dialog, /type === "codex" \? \(\s*\n\s*<div className="cli-agent-form-field">[\s\S]{0,500}cli-agent-form-locked/);
  assert.match(dialog, /\) : \(\s*\n\s*<label>\s*\n\s*<span>引擎<em>\{type === "cli" \? "必选 CLI 引擎" : "默认 Codex 引擎；可改选 CLI"\}<\/em><\/span>\s*\n\s*<AppSelect/);
  assert.match(dialog, /engine: type === "codex" \? "codex" : engine/);
  const css = fs.readFileSync("src/styles/57-cli-agents.css", "utf8");
  assert.match(css, /\.cli-agent-form-grid \.cli-agent-form-field\s*\{/);
  assert.match(css, /\.cli-agent-form-locked\s*\{/);

  const mjs = fs.readFileSync("src/lib/agent-presets.mjs", "utf8");
  assert.match(mjs, /export function agentPresetTypeOf\(rawType, engine\)/);
  assert.match(mjs, /const type = agentPresetTypeOf\(raw\.type, engineRaw\)/);
  assert.match(mjs, /engine: type === "codex" \? "codex" :/);

  const presets = fs.readFileSync("electron/agent-presets.ts", "utf8");
  assert.match(presets, /const wantType = agentPresetTypeOf\(input\?\.type, input\?\.engine\)/);
  const rpc = fs.readFileSync("electron/features/dispatch-rpc.ts", "utf8");
  assert.match(rpc, /row\.item\.type === "cli" \? "CLI 引擎智能体"/);
  const core = fs.readFileSync("electron/features/dispatch-core.ts", "utf8");
  assert.match(core, /type 不填会自动识别为 cli/);
});
