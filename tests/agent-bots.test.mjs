import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  BOT_CHANNELS,
  BOT_CHANNEL_STATUS_KEY,
  BUILTIN_AGENT_ID,
  BUILTIN_AGENT_NAME,
  botAgentIdOf,
  botBindKeyOf,
  feishuBotIdOfBindKey,
  botChannelLabel,
  botChannelOnlineOf,
  botChannelStatusKeyOf,
  botConnectionLabel,
  botConnectionStateOf,
  botsOfAgent,
  channelOccupantFor,
  channelOwnerBotOf,
  groupMemberAgentId,
  missingGroupBotNotice,
  missingTeamBotNotice,
  normalizeBotChannel,
  normalizeBotEntry,
  parseGroupMemberAgentId,
  parseTeamMemberAgentId,
  reassignGroupMemberBots,
  reassignTeamBots,
  teamBotAgentsOf,
  teamMemberAgentId,
} from "../src/lib/agent-bots.mjs";

const LEGACY = { id: "b-legacy", name: "老微信机器人", channel: "wechat", enabled: true };
const AGENT_A = { id: "b-a", name: "A 微信", channel: "wechat", enabled: false, agentId: "agent:a" };
const AGENT_B = { id: "b-b", name: "B 飞书", channel: "feishu", enabled: true, agentId: "agent:b" };
const BOTS = [LEGACY, AGENT_A, AGENT_B];
const ONLINE = { weixin: true, telegram: false, feishu: true, dingtalk: false, qq: false, "wecom-webhook": false };

test("飞书绑定键解析：feishu / feishu:<botId> / feishu:<botId>:<chatId>（单聊与群聊各一条会话）", () => {
  assert.equal(feishuBotIdOfBindKey("feishu"), "default");
  assert.equal(feishuBotIdOfBindKey("feishu:b-b"), "b-b");
  assert.equal(feishuBotIdOfBindKey("feishu:b-b:oc_123"), "b-b");
  assert.equal(feishuBotIdOfBindKey("feishu:default:oc_123"), "default");
  assert.equal(feishuBotIdOfBindKey("wechat"), "");
  assert.equal(feishuBotIdOfBindKey(""), "");
});

test("渠道目录齐全（微信/Telegram/飞书/钉钉/QQ/企微推送）与状态键映射", () => {
  assert.deepEqual(BOT_CHANNELS.map((entry) => entry.id), ["wechat", "telegram", "feishu", "dingtalk", "qq", "wecom-webhook"]);
  assert.equal(botChannelLabel("wechat"), "微信");
  assert.equal(botChannelLabel("feishu"), "飞书");
  assert.equal(botChannelLabel(""), "");
  assert.equal(normalizeBotChannel("weixin"), "wechat");
  assert.equal(normalizeBotChannel("unknown"), "");
  assert.equal(botChannelStatusKeyOf("wechat"), "weixin");
  assert.equal(BOT_CHANNEL_STATUS_KEY.feishu, "feishu");
});

test("agentId 归一：老数据缺省归内置默认智能体（不改写原对象）", () => {
  assert.equal(botAgentIdOf(LEGACY), BUILTIN_AGENT_ID);
  assert.equal(botAgentIdOf({ id: "x", agentId: "  " }), BUILTIN_AGENT_ID);
  assert.equal(botAgentIdOf({ id: "x", agentId: "agent:a" }), "agent:a");
  assert.equal(BUILTIN_AGENT_ID, "default");
  assert.match(BUILTIN_AGENT_NAME, /Codex（默认）/);
  const normalized = normalizeBotEntry(LEGACY);
  assert.equal(normalized.agentId, BUILTIN_AGENT_ID);
  assert.equal(normalized.channel, "wechat");
  assert.equal(normalizeBotEntry({ name: "缺 id" }), null);
  assert.equal(normalizeBotEntry({ id: "x", channel: "weixin" }).channel, "wechat");
});

test("按智能体隔离：每个智能体只看到自己的机器人；默认视图兼容老数据并收容孤儿", () => {
  const known = ["agent:a", "agent:b"];
  assert.deepEqual(botsOfAgent(BOTS, "agent:a", known).map((b) => b.id), ["b-a"]);
  assert.deepEqual(botsOfAgent(BOTS, "agent:b", known).map((b) => b.id), ["b-b"]);
  // 默认视图：老数据（无 agentId）在，别的智能体的机器人不在
  assert.deepEqual(botsOfAgent(BOTS, BUILTIN_AGENT_ID, known).map((b) => b.id), ["b-legacy"]);
  // 已不在预设列表里的孤儿机器人归到默认视图（不隐身，仍可断开/删除）
  const orphan = { id: "b-orphan", name: "孤儿", channel: "qq", enabled: false, agentId: "agent:gone" };
  assert.deepEqual(botsOfAgent([...BOTS, orphan], BUILTIN_AGENT_ID, known).map((b) => b.id), ["b-legacy", "b-orphan"]);
  assert.deepEqual(botsOfAgent([...BOTS, orphan], "agent:gone", known).map((b) => b.id), ["b-orphan"]);
  /* 工作伙伴 / 专家团成员的机器人归各自入口，不被默认智能体收容 */
  const partnerBot = { id: "b-partner", name: "伙伴飞书", channel: "feishu", enabled: true, agentId: groupMemberAgentId("grp_1", "m1") };
  const teamBot = { id: "b-team", name: "团成员飞书", channel: "feishu", enabled: false, agentId: teamMemberAgentId("t1", "m2") };
  assert.deepEqual(botsOfAgent([...BOTS, partnerBot, teamBot], BUILTIN_AGENT_ID, known).map((b) => b.id), ["b-legacy"]);
});

test("渠道占用：同一渠道只认第一条启用中的机器人；停用/别的机器人不影响", () => {
  const owner = channelOwnerBotOf(BOTS, "wechat");
  assert.equal(owner.id, "b-legacy");
  assert.equal(channelOwnerBotOf(BOTS, "feishu").id, "b-b");
  assert.equal(channelOwnerBotOf(BOTS, "qq"), null);
  // 占用检查：排除自己后仍找到另一个启用的同渠道机器人
  const busy = [...BOTS, { id: "b-a2", name: "A2 微信", channel: "wechat", enabled: true, agentId: "agent:a" }];
  assert.equal(channelOccupantFor(busy, "wechat", "b-a2").id, "b-legacy");
  assert.equal(channelOccupantFor(busy, "wechat", "b-legacy").id, "b-a2");
  // 停用的同渠道机器人不算占用
  const idle = [AGENT_A, AGENT_B];
  assert.equal(channelOccupantFor(idle, "wechat", "someone-else"), null);
  /* 12-31 飞书多机器人：每个成员各自一个机器人同群应答 ⇒ 不判渠道占用；按 botId 精确取归属。 */
  assert.equal(channelOccupantFor(idle, "feishu", "b-a"), null);
  const feishuB = { id: "b-f2", name: "B2 飞书", channel: "feishu", enabled: true, agentId: "agent:b2" };
  const twoFeishu = [...BOTS, feishuB];
  assert.equal(channelOwnerBotOf(twoFeishu, "feishu", "b-b")?.id, "b-b");
  assert.equal(channelOwnerBotOf(twoFeishu, "feishu", "b-f2")?.id, "b-f2");
  assert.equal(channelOwnerBotOf(twoFeishu, "feishu")?.id, "b-b");
  assert.equal(botBindKeyOf(AGENT_B), "feishu:b-b");
  assert.equal(botBindKeyOf(LEGACY), "wechat");
});

test("连接状态判定：已连接 / 已启用未连接 / 未启用 / 未选择渠道 / 渠道被占用", () => {
  assert.equal(botConnectionStateOf({ id: "x", channel: "", enabled: false }, [], ONLINE), "unconfigured");
  assert.equal(botConnectionStateOf(AGENT_A, BOTS, ONLINE), "disabled");
  assert.equal(botConnectionStateOf(LEGACY, BOTS, ONLINE), "connected");
  assert.equal(botConnectionStateOf(AGENT_B, BOTS, ONLINE), "connected");
  assert.equal(botConnectionStateOf(AGENT_B, BOTS, { ...ONLINE, feishu: false }), "enabled");
  /* 飞书按机器人级在线键（feishu:<botId>）判定，缺省回退渠道级 feishu；两个飞书成员可同时在线。 */
  const perBot = { ...ONLINE, "feishu:b-b": true, "feishu:b-f2": false };
  const twoFeishu = [...BOTS, { id: "b-f2", name: "B2 飞书", channel: "feishu", enabled: true, agentId: "agent:b2" }];
  assert.equal(botConnectionStateOf(AGENT_B, twoFeishu, perBot), "connected");
  assert.equal(botConnectionStateOf(twoFeishu[3], twoFeishu, perBot), "enabled");
  assert.equal(botChannelOnlineOf(AGENT_B, { feishu: true, "feishu:b-b": false }), false);
  // 同一渠道被第一条启用机器人占用 ⇒ 后面的同渠道启用机器人显示「渠道被占用」
  const dup = { id: "b-dup", name: "重复微信", channel: "wechat", enabled: true, agentId: "agent:c" };
  const withDup = [...BOTS, dup];
  assert.equal(botConnectionStateOf(dup, withDup, ONLINE), "occupied");
  assert.equal(botConnectionStateOf(LEGACY, withDup, ONLINE), "connected");
  assert.equal(botConnectionLabel("connected"), "已连接");
  assert.equal(botConnectionLabel("occupied"), "渠道被占用");
  // 状态查询键映射：微信在 channels:status 里叫 weixin
  assert.equal(botChannelOnlineOf(LEGACY, ONLINE), true);
  assert.equal(botChannelOnlineOf(AGENT_A, ONLINE), true);
  assert.equal(botChannelOnlineOf(AGENT_B, ONLINE), true);
});

test("接线：机器人连接迁入智能体管理（弹窗 / 每卡机器人连接 / 旧入口移除 / 入站归属智能体）", () => {
  const dialog = fs.readFileSync("src/features/agent-bots/AgentBotsDialog.tsx", "utf8");
  assert.match(dialog, /SettingsDialog/);
  assert.match(dialog, /机器人连接/);
  assert.match(dialog, /新增机器人/);
  assert.match(dialog, /断开连接/);
  assert.match(dialog, /BotBindCard/);
  assert.match(dialog, /channelOccupantFor/);
  /* 12-26 修复：刷新配对码后重拉配对状态，更新弹窗里显示的 6 位码。 */
  assert.match(dialog, /await ctx\.loadPairStates\(\)/, "刷新配对码后未更新显示码");
  const section = fs.readFileSync("src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx", "utf8");
  assert.match(section, /机器人连接/);
  assert.match(section, /AgentBotsDialog/);
  assert.match(section, /BUILTIN_AGENT_NAME/);
  assert.match(section, /botsOfAgent/);
  const pages = fs.readFileSync(
    "src/features/app-view/AppView/08-settings-sheet/01-settings-layout/pages/automation-agents.tsx",
    "utf8",
  );
  assert.match(pages, /AgentPresetsSettingsSection[\s\S]{0,200}botCtx/);
  const remote = fs.readFileSync("src/features/app-view/AppView/04-remote-approval.tsx", "utf8");
  assert.doesNotMatch(remote, /setBotManagerOpen\(true\)/);
  assert.match(remote, /前往智能体管理/);
  const appView = fs.readFileSync("src/features/app-view/AppView.tsx", "utf8");
  assert.doesNotMatch(appView, /05-remote-console/);
  const mainRoute = fs.readFileSync("electron/agent-bots.ts", "utf8");
  assert.match(mainRoute, /resolveChannelBotAgent/);
  assert.match(mainRoute, /bots\.json/);
  const inbound = fs.readFileSync("electron/features/im-inbound.ts", "utf8");
  assert.match(inbound, /resolveChannelBotAgent/);
  assert.match(inbound, /channelBotAgentInputPrefix/);
  assert.match(mainRoute, /formatInlineNotice/);
  assert.match(mainRoute, /agentPresetEngineInstruction/);
});

test("专家团成员机器人归属：team:<teamId>:<memberId>、teamBotAgentsOf 展开主理人与成员、默认视图不误收容", async () => {
  assert.equal(teamMemberAgentId("software-dev-team", "engineer"), "team:software-dev-team:engineer");
  assert.equal(teamMemberAgentId("", "engineer"), "");
  assert.deepEqual(parseTeamMemberAgentId("team:software-dev-team:engineer"), { teamId: "software-dev-team", memberId: "engineer" });
  assert.equal(parseTeamMemberAgentId("agent:zhiwei"), null);
  assert.equal(parseTeamMemberAgentId("default"), null);
  const teams = [
    {
      teamId: "software-dev-team",
      displayName: { zh: "软件开发专家团" },
      lead: [{ id: "software-dev-team-lead", name: "承枢", profession: { zh: "交付总监" } }][0],
      members: [{ id: "engineer", name: "键客", profession: { zh: "开发工程师" } }],
    },
  ];
  const entries = teamBotAgentsOf(teams);
  assert.deepEqual(entries.map((entry) => entry.agentId), ["team:software-dev-team:software-dev-team-lead", "team:software-dev-team:engineer"]);
  assert.equal(entries[0].isLead, true);
  assert.equal(entries[1].isLead, false);
  assert.equal(entries[1].profession, "开发工程师");
  /* 成员名下的机器人：只在成员自己视图出现；成员 id 进 known 后不会被内置默认视图误收容 */
  const bots = [
    LEGACY,
    { id: "b-eng", name: "键客飞书", channel: "feishu", enabled: true, agentId: "team:software-dev-team:engineer" },
  ];
  const known = entries.map((entry) => entry.agentId);
  assert.deepEqual(botsOfAgent(bots, "team:software-dev-team:engineer", known).map((b) => b.id), ["b-eng"]);
  assert.deepEqual(botsOfAgent(bots, BUILTIN_AGENT_ID, known).map((b) => b.id), ["b-legacy"]);
  /* 接线：成员机器人 UI 组件与主进程入站注入（成员 systemPrompt）已接通 */
  const section = fs.readFileSync("src/features/agent-bots/AgentTeamBotsSection.tsx", "utf8");
  assert.match(section, /teamBotAgentsOf/);
  assert.match(section, /AgentBotsDialog/);
  assert.match(section, /机器人连接/);
  const presets = fs.readFileSync("src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx", "utf8");
  assert.match(presets, /AgentTeamBotsSection/);
  const teamsUi = fs.readFileSync("src/features/settings-teams/TeamsSettingsSection.tsx", "utf8");
  assert.match(teamsUi, /AgentTeamBotsSection/);
  const mainRoute = fs.readFileSync("electron/agent-bots.ts", "utf8");
  assert.match(mainRoute, /parseTeamMemberAgentId/);
  assert.match(mainRoute, /systemPrompt/);
});

test("专家团删除/成员移除：成员机器人迁移到内置默认智能体（只动本团/指定成员）", () => {
  const bots = [
    { id: "lead-bot", name: "主理人机器人", channel: "wechat", enabled: true, agentId: "team:t1:lead" },
    { id: "dev-bot", name: "成员机器人", channel: "feishu", enabled: true, agentId: "team:t1:dev" },
    { id: "other-bot", name: "别团机器人", channel: "qq", enabled: true, agentId: "team:t2:dev" },
    { id: "legacy", name: "老机器人", channel: "telegram", enabled: true },
  ];
  /* 删整个团：该团全部成员机器人 → default；别团 / 老记录原样 */
  const all = reassignTeamBots(bots, "t1");
  assert.equal(all.find((b) => b.id === "lead-bot").agentId, BUILTIN_AGENT_ID);
  assert.equal(all.find((b) => b.id === "dev-bot").agentId, BUILTIN_AGENT_ID);
  assert.equal(all.find((b) => b.id === "other-bot").agentId, "team:t2:dev");
  assert.equal(all.find((b) => b.id === "legacy").agentId, undefined);
  /* 只移除 dev 成员：只迁移 dev 的机器人，主理人机器人保留 team:t1:lead */
  const partial = reassignTeamBots(bots, "t1", ["dev"]);
  assert.equal(partial.find((b) => b.id === "dev-bot").agentId, BUILTIN_AGENT_ID);
  assert.equal(partial.find((b) => b.id === "lead-bot").agentId, "team:t1:lead");
  /* 不改入参 */
  assert.equal(bots[0].agentId, "team:t1:lead");
});

test("入站兜底：团队机器人归属失效时给出可读提示（不静默按默认人设）", () => {
  const deleted = missingTeamBotNotice("team:t1:dev", { teamExists: false });
  assert.match(deleted, /已被删除/);
  assert.match(deleted, /智能体管理/);
  const unavailable = missingTeamBotNotice("team:t1:dev", { teamExists: true });
  assert.match(unavailable, /不可用/);
  /* 接线：主进程命中失效团队时注入该提示；应用层删除/保存时迁移机器人 */
  const mainRoute = fs.readFileSync("electron/agent-bots.ts", "utf8");
  assert.match(mainRoute, /missingTeamBotNotice/);
  assert.match(mainRoute, /teamExists/);
  const appTeams = fs.readFileSync("src/features/app-state/parts/part07/02-seg/01-connectors-subagents-teams.tsx", "utf8");
  assert.match(appTeams, /reassignTeamBots\(cur, teamId\)/);
  assert.match(appTeams, /reassignTeamBots\(cur, savedId, removedMemberIds\)/);
});

test("工作伙伴成员机器人归属：partner:<groupId>:<memberId>（memberId 含冒号可反解）", () => {
  const id = groupMemberAgentId("grp_1", "tgt:agent:preset-a");
  assert.equal(id, "partner:grp_1:tgt:agent:preset-a");
  assert.deepEqual(parseGroupMemberAgentId(id), { groupId: "grp_1", memberId: "tgt:agent:preset-a" });
  assert.equal(parseGroupMemberAgentId("team:t1:m1"), null);
  assert.equal(parseGroupMemberAgentId("partner:grp_1:"), null);
  assert.equal(groupMemberAgentId("", "m"), "");
});

test("工作伙伴解散/移除成员：成员机器人转交内置默认智能体（其它群不动）", () => {
  const bots = [
    { id: "g1-a", channel: "feishu", enabled: true, agentId: groupMemberAgentId("g1", "m-a") },
    { id: "g1-b", channel: "wechat", enabled: false, agentId: groupMemberAgentId("g1", "m-b") },
    { id: "g2-a", channel: "telegram", enabled: true, agentId: groupMemberAgentId("g2", "m-a") },
    { id: "legacy", channel: "wechat", enabled: true },
  ];
  const whole = reassignGroupMemberBots(bots, "g1");
  assert.equal(whole.find((b) => b.id === "g1-a").agentId, BUILTIN_AGENT_ID);
  assert.equal(whole.find((b) => b.id === "g1-b").agentId, BUILTIN_AGENT_ID);
  assert.equal(whole.find((b) => b.id === "g2-a").agentId, "partner:g2:m-a");
  assert.equal(whole.find((b) => b.id === "legacy").agentId, undefined);
  const one = reassignGroupMemberBots(bots, "g1", ["m-b"]);
  assert.equal(one.find((b) => b.id === "g1-a").agentId, "partner:g1:m-a");
  assert.equal(one.find((b) => b.id === "g1-b").agentId, BUILTIN_AGENT_ID);
  assert.equal(bots[0].agentId, "partner:g1:m-a");
  /* 失效提示与主进程 / 面板接线 */
  assert.match(missingGroupBotNotice("partner:g1:m-a", { groupExists: false }), /已被解散/);
  assert.match(missingGroupBotNotice("partner:g1:m-a", { groupExists: true }), /已被移除/);
  const route = fs.readFileSync("electron/agent-bots.ts", "utf8");
  assert.match(route, /parseGroupMemberAgentId/);
  assert.match(route, /harness-teams\.json/);
  assert.match(fs.readFileSync("src/features/harness-team/index.tsx", "utf8"), /reassignGroupMemberBots\(cur, active\.id/);
  const button = fs.readFileSync("src/features/harness-team/31-partner-feishu.tsx", "utf8");
  assert.match(button, /groupMemberAgentId\(groupId, member\.id\)/);
  assert.match(button, /initialChannel="feishu"/);
  assert.match(fs.readFileSync("src/features/harness-team/03-team-settings.tsx", "utf8"), /PartnerFeishuButton/);
  assert.match(button, /TeamPartnerMembers/);
  assert.match(button, /teamBotAgentsOf/);
  assert.match(fs.readFileSync("src/features/harness-team/03-team-settings.tsx", "utf8"), /TeamPartnerMembers/);
});
