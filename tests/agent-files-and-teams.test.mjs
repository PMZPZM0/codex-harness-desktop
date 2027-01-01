import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  AGENT_FILE_INJECT_MAX,
  AGENT_FILE_SPECS,
  AGENT_MEMORY_AUTO_HEADER,
  agentFileKindOf,
  agentFileSpecOf,
  agentFileTemplates,
  appendAutoMemoryLine,
  buildAgentFilesInjection,
  extractAutoMemory,
  parseFrontmatter,
  safeAgentFileRelPath,
  serializeFrontmatter,
} from "../src/lib/agent-files.mjs";
import {
  defaultTeamSharedAcl,
  matchTeamSharedPattern,
  normalizeTeamSharedAcl,
  safeTeamSharedRelPath,
  teamSharedAclAllows,
  teamSharedTemplate,
  teamSharedUseSummaries,
} from "../src/lib/team-shared.mjs";
import {
  CONTACTS_AUTO_END,
  CONTACTS_AUTO_START,
  agentIdOfTeamMember,
  buildTeamRoster,
  contactsAutoBlock,
  replaceContactsAutoBlock,
  teamOrgTreeLines,
  teamRosterInjection,
} from "../src/lib/team-roster.mjs";

test("个人文件：六个固定模板齐全，kind/group 正确，自定义文件归 custom", () => {
  assert.deepEqual(AGENT_FILE_SPECS.map((s) => s.name), ["SOUL.md", "AGENTS.md", "PROFILE.md", "MEMORY.md", "CONTACTS.md", "HEARTBEAT.md"]);
  const templates = agentFileTemplates("小析");
  assert.deepEqual(Object.keys(templates).sort(), [...AGENT_FILE_SPECS.map((s) => s.name)].sort());
  assert.match(templates["SOUL.md"], /^---\ntitle: 身份\nsummary: .+\nreadWhen: .+\n---\n/);
  assert.match(templates["AGENTS.md"], /群聊发言纪律/);
  assert.match(templates["CONTACTS.md"], new RegExp(CONTACTS_AUTO_START));
  assert.equal(agentFileSpecOf("SOUL.md")?.kind, "identity");
  assert.equal(agentFileKindOf("checklists/交付.md"), "custom");
  assert.equal(agentFileSpecOf("unknown.md"), null);
});

test("frontmatter 往返解析：只认单行 key: value，冒号值保留，无 frontmatter 原样返回", () => {
  const text = serializeFrontmatter({ title: "标题", summary: "一句话: 带冒号", readWhen: "常驻" }, "# 正文\n内容");
  const { meta, body } = parseFrontmatter(text);
  assert.equal(meta.title, "标题");
  assert.equal(meta.summary, "一句话: 带冒号");
  assert.equal(meta.readWhen, "常驻");
  assert.equal(body, "# 正文\n内容");
  assert.deepEqual(parseFrontmatter("没有头").meta, {});
  assert.equal(parseFrontmatter("没有头").body, "没有头");
});

test("路径安全：拒绝 .. / 绝对路径 / 盘符 / 非 .md / 控制字符，允许子目录", () => {
  assert.equal(safeAgentFileRelPath("SOUL.md"), "SOUL.md");
  assert.equal(safeAgentFileRelPath("checklists\\交付前.md"), "checklists/交付前.md");
  assert.equal(safeAgentFileRelPath("../secret.md"), null);
  assert.equal(safeAgentFileRelPath("/etc/a.md"), null);
  assert.equal(safeAgentFileRelPath("C:/a.md"), null);
  assert.equal(safeAgentFileRelPath("a.txt"), null);
  assert.equal(safeAgentFileRelPath("a/../../b.md"), null);
  assert.equal(safeAgentFileRelPath("a\u0000.md"), null);
  assert.equal(safeAgentFileRelPath(""), null);
});

test("注入拼装：只取 SOUL/AGENTS/PROFILE，按上限截断并标注", () => {
  const files = [
    { name: "SOUL.md", body: "我是小析" + "很长的正文".repeat(60) },
    { name: "AGENTS.md", body: "先结论后依据" },
    { name: "PROFILE.md", body: "擅长数据分析" },
    { name: "MEMORY.md", body: "不该进注入" },
    { name: "custom/x.md", body: "也不该进注入" },
  ];
  const out = buildAgentFilesInjection(files);
  assert.match(out, /【SOUL\.md】\n我是小析/);
  assert.match(out, /【AGENTS\.md】\n先结论后依据/);
  assert.match(out, /【PROFILE\.md】\n擅长数据分析/);
  assert.doesNotMatch(out, /不该进注入/);
  assert.ok(out.length < AGENT_FILE_INJECT_MAX + 100);
  const small = buildAgentFilesInjection(files, { maxChars: 200 });
  assert.ok(small.length <= 200);
  assert.match(small, /已截断/);
  assert.equal(buildAgentFilesInjection([{ name: "MEMORY.md", body: "x" }]), "");
});

test("跨会话记忆：自动沉淀区追加（最新在前/超限裁剪/保留用户补充）+ 注入带最近记忆", () => {
  const tpl = agentFileTemplates("小析")["MEMORY.md"];
  const { body } = parseFrontmatter(tpl);
  assert.equal(extractAutoMemory(body), "");
  let next = appendAutoMemoryLine(body, "- [01-01 09:00 · 飞书群] 用户：把报告发给甲 → 我：已发送");
  next = appendAutoMemoryLine(next, "- [01-01 09:05 · 飞书私聊] 用户：刚才那个报告呢 → 我：已发给甲");
  const auto = extractAutoMemory(next);
  assert.match(auto.split("\n")[0], /飞书私聊/);
  assert.match(auto, /飞书群/);
  assert.match(next, /## 用户补充/);
  /* 超 maxLines 裁旧：只留最新的 */
  let capped = agentFileTemplates("小析")["MEMORY.md"];
  for (let i = 1; i <= 5; i += 1) capped = appendAutoMemoryLine(capped, `- 第${i}条`, { maxLines: 3 });
  const lines = extractAutoMemory(capped).split("\n").filter((l) => l.startsWith("- "));
  assert.deepEqual(lines, ["- 第5条", "- 第4条", "- 第3条"]);
  /* 注入：SOUL/AGENTS/PROFILE 之外带 MEMORY 自动沉淀；无自动段时不加 */
  const injected = buildAgentFilesInjection([
    { name: "SOUL.md", body: "我是小析" },
    { name: "AGENTS.md", body: "先结论后依据" },
    { name: "PROFILE.md", body: "擅长数据分析" },
    { name: "MEMORY.md", body: next },
  ]);
  assert.match(injected, /【最近记忆（MEMORY\.md 自动沉淀 · 跨群聊\/单聊共享）】/);
  assert.match(injected, /飞书群/);
  assert.match(injected, /飞书私聊/);
  const noAuto = buildAgentFilesInjection([{ name: "SOUL.md", body: "x" }, { name: "MEMORY.md", body: "## 用户补充\n- 手写" }]);
  assert.doesNotMatch(noAuto, /最近记忆/);
});

test("团队共享：通配匹配与 ACL 判定（user/lead 恒可；member 默认可读不可改；norms/SOP 可 use；deny 优先）", () => {
  assert.equal(matchTeamSharedPattern("norms/**", "norms/协作规范.md"), true);
  assert.equal(matchTeamSharedPattern("SOP/*.md", "SOP/index.md"), true);
  assert.equal(matchTeamSharedPattern("SOP/*.md", "SOP/sub/a.md"), false);
  assert.equal(matchTeamSharedPattern("norms/**", "SOP/index.md"), false);
  const acl = defaultTeamSharedAcl();
  assert.equal(teamSharedAclAllows(acl, "norms/协作规范.md", "member", "read"), true);
  assert.equal(teamSharedAclAllows(acl, "norms/协作规范.md", "member", "edit"), false);
  assert.equal(teamSharedAclAllows(acl, "norms/协作规范.md", "member", "use"), true);
  assert.equal(teamSharedAclAllows(acl, "SOP/index.md", "agent:agent-x", "use"), true);
  assert.equal(teamSharedAclAllows(acl, "templates/任务卡模板.md", "member", "use"), false);
  assert.equal(teamSharedAclAllows(acl, "README.md", "member", "edit"), false);
  assert.equal(teamSharedAclAllows(acl, "README.md", "user", "edit"), true);
  assert.equal(teamSharedAclAllows(acl, "README.md", "lead", "edit"), true);
  assert.equal(teamSharedAclAllows(acl, "archive/old.md", "member", "edit"), false);
  /* 精确规则覆盖通配（更具体优先）：给单个 agent 在 SOP 下开 edit */
  const acl2 = normalizeTeamSharedAcl({ ...acl, rules: [...acl.rules, { path: "SOP/交付.md", subject: "agent:agent-x", actions: { edit: true } }] });
  assert.equal(teamSharedAclAllows(acl2, "SOP/交付.md", "agent:agent-x", "edit"), true);
  assert.equal(teamSharedAclAllows(acl2, "SOP/其他.md", "agent:agent-x", "edit"), false);
  /* 同具体度 deny 优先 */
  const acl3 = normalizeTeamSharedAcl({ ...acl, rules: [...acl.rules, { path: "norms/**", subject: "member", actions: { use: false } }] });
  assert.equal(teamSharedAclAllows(acl3, "norms/协作规范.md", "member", "use"), false);
  /* 非法路径拒绝 */
  assert.equal(teamSharedAclAllows(acl, "../x.md", "member", "read"), false);
  assert.equal(safeTeamSharedRelPath("SOP/index.md"), "SOP/index.md");
  const tpl = teamSharedTemplate("交付组");
  assert.ok(tpl["norms/协作规范.md"] && tpl["SOP/index.md"] && tpl["README.md"]);
  const entries = Object.keys(tpl).map((path) => ({ path, summary: path }));
  const uses = teamSharedUseSummaries(entries, acl, "member").map((e) => e.path);
  assert.ok(uses.includes("norms/协作规范.md") && uses.includes("SOP/index.md"));
  assert.ok(!uses.includes("README.md") && !uses.includes("templates/任务卡模板.md"));
});

test("团队花名册：上下级派生、CONTACTS 自动段替换保留手写段、花名册注入", () => {
  const group = {
    id: "g1",
    name: "交付组",
    leadId: "m1",
    members: [
      { id: "m1", kind: "bot", name: "负责人甲", managerId: "", targetKind: "agent", targetKey: "agent:a", targetProfession: "负责人" },
      { id: "m2", kind: "bot", name: "成员乙", managerId: "m1", targetKind: "agent", targetKey: "agent:b", targetProfession: "数据分析" },
      { id: "m3", kind: "bot", name: "成员丙", managerId: "m2", targetKind: "agent", targetKey: "agent:c", targetProfession: "质检" },
      { id: "h1", kind: "human", name: "人类", managerId: "" },
    ],
  };
  assert.equal(agentIdOfTeamMember(group.members[1]), "agent:b");
  assert.equal(agentIdOfTeamMember(group.members[3]), "");
  const roster = buildTeamRoster([group]);
  assert.deepEqual(Object.keys(roster).sort(), ["agent:a", "agent:b", "agent:c"]);
  assert.equal(roster["agent:a"].teams[0].isLead, true);
  assert.deepEqual(roster["agent:a"].teams[0].reports.map((r) => r.agentId), ["agent:b"]);
  assert.equal(roster["agent:b"].teams[0].managerId, "m1");
  assert.equal(roster["agent:c"].teams[0].managerName, "成员乙");
  const block = contactsAutoBlock(roster["agent:b"]);
  assert.match(block, /「交付组」：直属上级：负责人甲；我的下级：成员丙/);
  const withAuto = replaceContactsAutoBlock(`# 乙 · 联系人\n\n## 手写\n- 老朋友\n\n${CONTACTS_AUTO_START}\n旧内容\n${CONTACTS_AUTO_END}\n`, block);
  assert.match(withAuto, /手写\n- 老朋友/);
  assert.match(withAuto, /直属上级：负责人甲/);
  assert.doesNotMatch(withAuto, /旧内容/);
  const appended = replaceContactsAutoBlock("# 乙 · 联系人\n\n## 手写\n- 老朋友", block);
  assert.match(appended, /老朋友[\s\S]*AUTO:team START/);
  const tree = teamOrgTreeLines(group);
  assert.deepEqual(tree, ["- 负责人甲（负责人） · 负责人", "  - 成员乙（数据分析）", "    - 成员丙（质检）"]);
  const inj = teamRosterInjection(group, "agent:b", { botNameOf: (id) => (id === "agent:a" ? "甲的飞书机器人" : "") });
  assert.match(inj, /负责人：负责人甲/);
  assert.match(inj, /你的直属上级：负责人甲/);
  assert.match(inj, /成员乙｜数据分析（你）/);
  assert.match(inj, /甲的飞书机器人/);
  assert.match(inj, /成员丙｜质检/);
  assert.equal(teamRosterInjection(group, "agent:b").includes("负责人甲"), true);
});

test("接线：两个新域 IPC 登记、主进程注入点、智能体保存/删除钩子、能力清单", () => {
  const manifest = JSON.parse(fs.readFileSync("electron/ipc-channels.manifest.json", "utf8"));
  const names = new Set(manifest.channels.map((c) => c.channel));
  for (const ch of ["agentfiles:list", "agentfiles:read", "agentfiles:write", "agentfiles:remove", "agentfiles:ensure", "agentfiles:injection",
    "teamshared:list", "teamshared:read", "teamshared:write", "teamshared:remove", "teamshared:ensure", "teamshared:acl-get", "teamshared:audit"]) {
    assert.ok(names.has(ch), `manifest 缺 ${ch}`);
  }
  for (const ch of ["teamsetup:create-feishu-chat", "teamsetup:link-feishu", "teamsetup:refresh-contacts"]) {
    assert.ok(names.has(ch), `manifest 缺 ${ch}`);
  }
  const reg = fs.readFileSync("electron/ipc-registry.ts", "utf8");
  assert.match(reg, /prefix: "agentfiles", count: 7/);
  assert.match(reg, /prefix: "teamshared", count: 7/);
  assert.match(reg, /prefix: "teamsetup", count: 3/);
  const comp = JSON.parse(fs.readFileSync("electron/composition.json", "utf8"));
  const ids = comp.domains.map((d) => d.id);
  assert.ok(ids.includes("agentfiles") && ids.includes("teamshared") && ids.includes("teamsetup"));
  const presets = fs.readFileSync("electron/agent-presets.ts", "utf8");
  assert.match(presets, /ensureAgentFiles\(id, item\.name\)/);
  assert.match(presets, /archiveAgentFiles\(target\)/);
  const bots = fs.readFileSync("electron/agent-bots.ts", "utf8");
  assert.match(bots, /readAgentFilesInjection/);
  assert.match(bots, /teamInjectionForAgent/);
  const talk = fs.readFileSync("electron/features/group-talk/06-agent.ts", "utf8");
  assert.match(talk, /readAgentFilesInjection/);
  const dialog = fs.readFileSync("src/features/agent-files/AgentFilesDialog.tsx", "utf8");
  assert.match(dialog, /listAgentFiles/);
  assert.match(dialog, /writeAgentFile/);
  assert.match(dialog, /agentFilesInjection/);
  /* 01-01 单聊 + 跨会话记忆接线 */
  const gw = fs.readFileSync("electron/feishu-gateway.ts", "utf8");
  assert.match(gw, /chat_type/);
  assert.match(gw, /chatType/);
  const inbound = fs.readFileSync("electron/features/im-inbound.ts", "utf8");
  assert.match(inbound, /feishuIsP2p/);
  assert.ok(inbound.includes("feishu:${feishuBotId}:${feishuChatKey}"));
  assert.match(inbound, /appendAgentMemoryDigest/);
  assert.match(inbound, /source: feishuIsP2p \? "飞书私聊" : "飞书群"/);
  const af = fs.readFileSync("electron/agent-files.ts", "utf8");
  assert.match(af, /export async function appendAgentMemoryDigest/);
  assert.match(af, /appendAutoMemoryLine/);
  const bindIpc = fs.readFileSync("electron/features/bot-binding-ipc.ts", "utf8");
  assert.ok(bindIpc.includes("/^feishu:[A-Za-z0-9._-]+(?::[A-Za-z0-9._-]+)?$/.test(rawKey)"), "bot-binding 键正则需接受 feishu:<botId>:<chatId>");
  const bindCard = fs.readFileSync("src/features/bot/BotBindCard.tsx", "utf8");
  assert.match(bindCard, /im:message\.p2p_msg:readonly/);
  assert.match(bindCard, /im:message\.group_at_msg:readonly/);
  assert.match(fs.readFileSync("electron/agent-bots.ts", "utf8"), /id !== "default"/);
  const section = fs.readFileSync("src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx", "utf8");
  assert.match(section, /AgentFilesDialog/);
  assert.match(fs.readFileSync("src/styles.css", "utf8"), /76-agent-files/);
  /* 一键组团 + 团队共享弹窗接线 */
  assert.match(section, /TeamSetupWizard/);
  assert.match(section, /TeamSharedDialog/);
  assert.match(section, /一键组团/);
  const wiz = fs.readFileSync("src/features/team-setup/TeamSetupWizard.tsx", "utf8");
  assert.match(wiz, /harnessTeamCreate/);
  assert.match(wiz, /ensureTeamShared/);
  assert.match(wiz, /createFeishuTeamChat/);
  assert.match(wiz, /linkTeamFeishu/);
  assert.match(wiz, /refreshTeamContacts/);
  const shared = fs.readFileSync("src/features/team-setup/TeamSharedDialog.tsx", "utf8");
  assert.match(shared, /listTeamShared/);
  assert.match(shared, /writeTeamShared/);
  assert.match(shared, /readTeamSharedAudit/);
  const setupTs = fs.readFileSync("electron/team-setup.ts", "utf8");
  assert.match(setupTs, /createTeamChat/);
  assert.match(setupTs, /addChatMembersByAppIds/);
  assert.match(setupTs, /members\[\]\.botId|botId/);
  assert.match(fs.readFileSync("src/styles.css", "utf8"), /77-team-setup/);
});

test("12-31 多智能体 + CLI 适配：用户人格 / 智能体人格 / 记忆注入与写回", async () => {
  const { userProfilePrompt } = await import("../src/lib/user-personas.mjs");
  const { normalizeAgentPreset, agentPresetEngineInstruction, agentPresetPersonaPrompt, agentPresetSoulBlock } = await import("../src/lib/agent-presets.mjs");

  /* 用户人格 → 用户档案提示（CLI / 渠道入站等看不到 AGENTS.md 的会话共用） */
  assert.equal(userProfilePrompt(null), "");
  assert.equal(userProfilePrompt({}), "");
  const profile = userProfilePrompt({ nickname: "小析", occupation: "数据分析师", wishlist: "x", habits: "先给结论", replyStyle: "结论先行", customInstructions: "中文回复" });
  assert.match(profile, /用户档案/);
  assert.match(profile, /小析/);
  assert.match(profile, /数据分析师/);
  assert.match(profile, /结论先行/);
  assert.match(profile, /自定义指令/);
  assert.ok(userProfilePrompt({ about: "很长".repeat(400) }, { maxChars: 300 }).length <= 320);

  /* 智能体人格：预设立场（soulSlug/persona）+ 两个提示词函数都拼上人格块 */
  const preset = normalizeAgentPreset({
    id: "agent:t1", type: "codex", name: "数据助手", description: "做数据",
    soulSlug: "built-in:analyst", persona: "你是数据严谨派：口径先行，数字可复算。",
  });
  assert.equal(preset.soulSlug, "built-in:analyst");
  assert.match(preset.persona, /数据严谨派/);
  assert.match(agentPresetSoulBlock(preset), /智能体人格/);
  assert.match(agentPresetEngineInstruction(preset), /数据严谨派/);
  assert.match(agentPresetPersonaPrompt(preset), /数据严谨派/);
  assert.equal(agentPresetSoulBlock({ name: "x" }), "");
  assert.doesNotMatch(agentPresetEngineInstruction({ name: "x" }), /智能体人格/);

  /* 接线：主进程按智能体写人格（预设 + 已安装 CLI）/ 人格市场 IPC 支持多选批量与 "*" 全部 / UI 多选下拉 */
  const presetsTs = fs.readFileSync("electron/agent-presets.ts", "utf8");
  assert.match(presetsTs, /export async function updateAgentPresetSoul/);
  assert.match(presetsTs, /soulSlug: input\?\.soulSlug === undefined/);
  const cliTs = fs.readFileSync("electron/cli-agents.ts", "utf8");
  assert.match(cliTs, /export async function updateCliAgentSoul/);
  assert.match(cliTs, /"soulSlug", "persona"\] as const/);
  const soulsTs = fs.readFileSync("electron/skillhub-souls.ts", "utf8");
  assert.match(soulsTs, /updateAgentPresetSoul\(t, \{ soulSlug: soul\.slug, persona: soul\.content \}\)/);
  assert.match(soulsTs, /updateCliAgentSoul\(cliIdOfSoulTarget\(t\)/);
  assert.match(soulsTs, /export async function expandSoulTargets/);
  assert.match(soulsTs, /export async function applySkillHubSoulTargets/);
  assert.match(soulsTs, /t === SOUL_TARGET_ALL/);
  assert.match(soulsTs, /scope: "global" \| "agent"/);
  const soulIpc = fs.readFileSync("electron/features/soul-market-ipc.ts", "utf8");
  assert.match(soulIpc, /input: \{ slug: string \| null; agentId\?: string; agentIds\?: string\[\] \}/);
  assert.match(soulIpc, /applySkillHubSoulTargets\(slug, codexHome, targets\)/);
  const soulUi = fs.readFileSync("src/features/soul-market/SoulMarketSection.tsx", "utf8");
  assert.match(soulUi, /soul-target-picker/);
  assert.match(soulUi, /aria-multiselectable="true"/);
  assert.match(soulUi, /agentIds: targets/);
  assert.match(soulUi, /SOUL_TARGET_ALL/);
  assert.match(soulUi, /一键应用到全部智能体/);
  assert.match(soulUi, /全部还原默认/);
  assert.match(soulUi, /已安装 CLI 智能体/);
  assert.match(soulUi, /全局（Codex 主引擎）/);
  assert.match(soulUi, /CLI 引擎会话都会带上这套人格/);
  /* CLI 直连会话：已安装 CLI 自己的人格块每轮现读并拼在角色提示词之后 */
  assert.match(fs.readFileSync("electron/cli-sessions.ts", "utf8"), /const cliSoulBlock = workerPreset \? "" : agentPresetSoulBlock\(activeCli\)/);

  /* 桌面智能体会话：绑定快照保留人格，send 实时按预设目录补全 */
  const taskStore = fs.readFileSync("src/lib/task-agent-store.mjs", "utf8");
  assert.match(taskStore, /persona: String\(raw\.persona \?\? ""\)/);
  assert.match(taskStore, /agentPresetEngineInstruction\(\{ name: a\.name, description: a\.description, persona: a\.persona, soulSlug: a\.soulSlug \}\)/);
  const sendTsx = fs.readFileSync("src/features/app-state/parts/part08/02-seg/send.tsx", "utf8");
  assert.match(sendTsx, /agentPersona: String\(presetRow\?\.persona \?\? ""\)\.trim\(\)/);
  assert.match(sendTsx, /agentPresetPersonaPrompt\(presetRow \?\? \{ name: active\.name/);

  /* CLI 通路：用户档案 / 智能体人格 / 个人文件 + 记忆召回注入；回合结束写回 MEMORY.md */
  const sharedTs = fs.readFileSync("electron/cli-shared-context.ts", "utf8");
  assert.match(sharedTs, /userProfile\?: string/);
  assert.match(sharedTs, /agentMemory\?: string/);
  assert.match(sharedTs, /recall\?: string/);
  const cliSessions = fs.readFileSync("electron/cli-sessions.ts", "utf8");
  assert.match(cliSessions, /userProfilePrompt\(personalizationSnap, \{ maxChars: 420 \}\)/);
  assert.match(cliSessions, /personalNormsPrompt\(personalizationSnap/);
  assert.match(cliSessions, /readAgentFilesInjection\(cliFileId, \{ maxChars: 600 \}\)/);
  assert.match(cliSessions, /agentPresetPersonaPrompt\(workerPreset\)/);
  assert.match(cliSessions, /kinds: \["log", "project", "background", "lesson", "user"\]/);
  assert.match(cliSessions, /appendAgentMemoryDigest\(cliFileId/);

  /* 记忆设置页：智能体记忆卡片 + 面板 */
  const memCenter = fs.readFileSync("src/features/settings-memory/MemoryCenterSection.tsx", "utf8");
  assert.match(memCenter, /AgentMemoryPanel/);
  assert.match(memCenter, /智能体记忆/);
  assert.match(memCenter, /key: "agentmem"/);
  const panel = fs.readFileSync("src/features/settings-memory/AgentMemoryPanel.tsx", "utf8");
  assert.match(panel, /listAgentFiles\(agent\.id\)/);
  assert.match(panel, /AgentFilesDialog/);
  assert.match(panel, /AGENT_MEMORY_AUTO_HEADER/);
  assert.match(fs.readFileSync("src/styles/76-agent-files.css", "utf8"), /agent-memory-row/);
});

test("12-31 后续两项：桌面智能体回合回写 MEMORY.md + 全局/按智能体人格对已开会话下次发送生效", () => {
  /* 桌面 → 智能体映射镜像（主进程） + 回合完成回写 */
  const mapTs = fs.readFileSync("electron/thread-agent-map.ts", "utf8");
  assert.match(mapTs, /export async function bindThreadAgentPreset/);
  assert.match(mapTs, /export async function agentPresetOfThread/);
  assert.match(mapTs, /export async function clearThreadAgentBindings/);
  assert.match(mapTs, /thread-agents\.json/);
  const ipc = fs.readFileSync("electron/features/agent-files-ipc.ts", "utf8");
  assert.match(ipc, /agentfiles:bind-thread/);
  assert.match(ipc, /bindThreadAgentPreset\(String\(threadId \?\? ""\), agentId \?\? null\)/);
  const presetsTs = fs.readFileSync("electron/agent-presets.ts", "utf8");
  assert.match(presetsTs, /clearThreadAgentBindings\(target\)/);
  const bootTs = fs.readFileSync("electron/features/boot.ts", "utf8");
  assert.match(bootTs, /agentPresetOfThread\(threadId\)/);
  assert.match(bootTs, /appendAgentMemoryDigest\(presetAgentId, \{ source: "桌面", question: buffer\.user, answer: buffer\.assistant \}\)/);
  /* 渲染层：绑定/发送时登记主进程映射；新会话记录人格指纹 */
  const sendTsx = fs.readFileSync("src/features/app-state/parts/part08/02-seg/send.tsx", "utf8");
  assert.match(sendTsx, /agentFilesBindThread\?\.\(tid, picked\.id\)/);
  assert.match(sendTsx, /agentFilesBindThread\?\.\(active\.id, boundForMap\.id\)/);
  assert.match(sendTsx, /thread-soul-rev:\$\{active\.id\}/);

  /* 人格热更新注记：指纹比较 + 三种文案（已更新 / 补发 / 还原默认）+ 新会话仅预设人格注入 */
  assert.match(sendTsx, /thread-soul-rev:\$\{tid\}/);
  assert.match(sendTsx, /【人格已更新（覆盖此前会话中的人格设定，从现在起按这套新人设回复）】/);
  assert.match(sendTsx, /【人格设定（补发：本会话此前未带过人格设定；以本段为当前生效人设）】/);
  assert.match(sendTsx, /【人格已还原默认】/);
  assert.match(sendTsx, /currentSoulMarket\(\)/);
  assert.match(sendTsx, /soulNotice \? formatInlineNotice\(soulNotice\) : ""/);
  /* 按智能体人格不再每轮拼全文（taskAgentInstruction 调用不再传 persona） */
  const callBlock = sendTsx.slice(sendTsx.indexOf("taskAgentInstruction({"), sendTsx.indexOf("taskAgentNoticeForThread(tid)"));
  assert.ok(callBlock.length > 0 && !/persona:/.test(callBlock), "桌面发送不应每轮把 persona 全文拼进任务智能体指令（改为人格注记一次）");
});

test("12-31 已安装 CLI 智能体与默认 Codex 同台展示：卡片（文件 / 机器人连接 / 编辑）+ 个人文件归属 cli:<id>", () => {
  const section = fs.readFileSync("src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx", "utf8");
  assert.ok(section.includes("listDispatchCatalog"));
  assert.ok(section.includes("installed === true"));
  assert.ok(section.includes("本机 CLI 智能体（已安装）"));
  assert.ok(section.includes("data-cli-agent-id"));
  assert.ok(section.includes("saveCliAgent"));
  assert.ok(section.includes("cli:${row.key}"));
  assert.ok(section.includes("setFilesAgent({ id: fileId, name: row.name })"));
  assert.ok(section.includes("setCliEditing"));
  assert.ok(section.includes("setBotAgent({ id: fileId, name: row.name"));
  /* 01-01：页面开着时也跟随 `cli-agents-changed` 自动刷新（新装 CLI 立刻出现在「已安装」区块） */
  assert.ok(section.includes("onHarnessEvent"));
  assert.ok(section.includes("cli-agents-changed"));
  const cliSessions = fs.readFileSync("electron/cli-sessions.ts", "utf8");
  assert.ok(cliSessions.includes("const cliFileId = workerAgentId || `cli:${activeCli.id}`;"));
  assert.ok(cliSessions.includes("readAgentFilesInjection(cliFileId, { maxChars: 600 })"));
  assert.ok(cliSessions.includes("appendAgentMemoryDigest(cliFileId"));
  assert.ok(cliSessions.includes("ensureAgentFiles(cliFileId"));
  const panel = fs.readFileSync("src/features/settings-memory/AgentMemoryPanel.tsx", "utf8");
  assert.ok(panel.includes("listDispatchCatalog"));
  assert.ok(panel.includes("cli:${String(t.key)}"));
  /* agentId → 目录名：冒号等非法字符转义（cli:<id> → agents/cli_<id>/files） */
  const af = fs.readFileSync("electron/agent-files.ts", "utf8");
  assert.ok(af.includes("agentDirName"));
  assert.ok(af.includes("replace(/[^A-Za-z0-9._-]/g"));
});

test("01-01 人格应用对象多选（soul-targets 纯函数）：全局 / 预设 / CLI / 全部", async () => {
  const { SOUL_TARGET_ALL, SOUL_TARGET_GLOBAL, soulTargetKindOf, cliIdOfSoulTarget, soulTargetLabel } = await import("../src/lib/soul-targets.mjs");
  assert.equal(SOUL_TARGET_GLOBAL, "");
  assert.equal(SOUL_TARGET_ALL, "*");
  assert.equal(soulTargetKindOf(""), "global");
  assert.equal(soulTargetKindOf("*"), "all");
  assert.equal(soulTargetKindOf("cli:claude"), "cli");
  assert.equal(soulTargetKindOf("agent:agent-1"), "preset");
  assert.equal(cliIdOfSoulTarget("cli:qoder"), "qoder");
  assert.equal(cliIdOfSoulTarget("agent:agent-1"), "");
  assert.equal(soulTargetLabel(""), "全局（Codex 主引擎）");
  assert.match(soulTargetLabel("*"), /全部/);
  assert.equal(soulTargetLabel("cli:claude", (id) => (id === "cli:claude" ? "Claude Code" : "")), "Claude Code");
  assert.equal(soulTargetLabel("agent:x", () => ""), "agent:x");
});
