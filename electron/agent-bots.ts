/**
 * 智能体机器人连接（12-26 从远控面板迁入「智能体管理」）：主进程侧的「渠道 → 归属机器人 → 智能体」解析。
 *
 * 数据仍落盘在 `<userData>/bots.json`（与迁移前同一份文件、同字段；仅新增可选 `agentId`）：
 *   · 老记录没有 `agentId` ⇒ 归属内置默认智能体（不改写、不迁移、不丢数据）；
 *   · 入站消息按渠道找「启用中的归属机器人」（`channelOwnerBotOf`，与界面占用判定同源），
 *     取该机器人所属智能体预设的人设隐藏指令（`agentPresetEngineInstruction`，与桌面端同源）注入本轮输入；
 *   · 默认智能体 / 预设已被删除 / 没有启用中的机器人 ⇒ 不注入任何指令（与迁移前行为逐字一致）。
 * ⛔ 不 import im-gateways / im-inbound（避免循环依赖）：自己惰性读 userData（【91】不在模块顶层取 app.getPath）。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { agentPresetEngineInstruction, findExpertSource } from "../src/lib/agent-presets.mjs";
import { BUILTIN_AGENT_ID, botAgentIdOf, botsOfAgent, channelOwnerBotOf, missingGroupBotNotice, missingTeamBotNotice, parseGroupMemberAgentId, parseTeamMemberAgentId, type AgentBotEntry } from "../src/lib/agent-bots.mjs";
import { readAgentFilesInjection } from "./agent-files";
import { teamInjectionForAgent } from "./team-roster";
import { formatInlineNotice } from "../src/lib/inline-notices.mjs";
import { readAgentPresets } from "./agent-presets";
import { readExpertTeams, readUsableExpertTeams } from "./expert-teams";
import { readSubAgents } from "./main/09-agents-plugins";

/** 渠道入站消息的智能体归属：名称用于日志/界面，instruction 为空表示不注入（默认智能体）。 */
export type ChannelBotAgentRoute = {
  botId: string;
  botName: string;
  agentId: string;
  agentName: string;
  instruction: string;
};

function botsStoreFile(): string {
  return path.join(app.getPath("userData"), "bots.json");
}

/** 读机器人清单（缺失/坏文件回空数组：路由失败按默认智能体继续，⛔ 不让坏文件挡住渠道收消息）。 */
export async function readChannelBots(): Promise<AgentBotEntry[]> {
  try {
    const raw: unknown = JSON.parse(await fs.readFile(botsStoreFile(), "utf8"));
    return Array.isArray(raw) ? (raw as AgentBotEntry[]) : [];
  } catch {
    return [];
  }
}

/** 读工作伙伴群账本里的一个群（坏文件/不存在回 null，不挡收消息）。 */
async function readHarnessTeamGroup(groupId: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(app.getPath("userData"), "harness-teams.json"), "utf8")) as { groups?: unknown[] };
    const groups = Array.isArray(raw?.groups) ? raw.groups : [];
    return (groups.find((entry) => String((entry as { id?: unknown })?.id ?? "") === groupId) as Record<string, unknown>) ?? null;
  } catch {
    return null;
  }
}

/** 工作伙伴成员的机器人人设：按绑定的目标类型取真实设定（智能体预设 / 专家 / 专家团 / 子智能体）。 */
async function groupMemberInstruction(group: Record<string, unknown>, member: Record<string, unknown>): Promise<string> {
  const name = String(member.name ?? "").trim() || "伙伴";
  const role = String(member.targetProfession ?? "").trim();
  const groupName = String(group.name ?? "").trim() || "工作伙伴";
  const head = `你是工作伙伴群「${groupName}」里的${role ? `${role} ` : ""}${name}。`;
  const kind = String(member.targetKind ?? "");
  const key = String(member.targetKey ?? "");
  if (kind === "agent" && key) {
    const presets = await readAgentPresets().catch(() => []);
    const preset = presets.find((item) => item.id === key);
    if (preset) return `${head}\n${agentPresetEngineInstruction(preset)}`;
  }
  if (kind === "expert" || kind === "member" || kind === "team") {
    const teamId = kind === "team" ? key : (key.includes(":") ? key.slice(0, key.indexOf(":")) : key);
    const memberId = kind === "team" ? "" : (key.includes(":") ? key.slice(key.indexOf(":") + 1) : "");
    if (teamId) {
      const teams = await readUsableExpertTeams().catch(() => []);
      const team = teams.find((entry: { teamId?: string }) => String(entry?.teamId ?? "") === teamId) ?? null;
      if (team) {
        const target = memberId
          ? [team.lead, ...(Array.isArray(team.members) ? team.members : [])].find((entry: { id?: string } | undefined) => String(entry?.id ?? "") === memberId)
          : team.lead;
        if (target) {
          const prompt = String((target as { systemPrompt?: string }).systemPrompt ?? "").trim();
          const profession = String((target as { profession?: { zh?: string } }).profession?.zh ?? "").trim();
          const who = `你是「${String(team.displayName?.zh ?? teamId)}」的${profession ? `${profession} ` : ""}${target.name}。`;
          return prompt ? `${head}\n${who}\n${prompt}` : `${head}\n${agentPresetEngineInstruction({ name: target.name, description: (target as { description?: string }).description || who })}`;
        }
      }
    }
  }
  if (kind === "subagent" && key) {
    const subs = await readSubAgents().catch(() => []);
    const sub = subs.find((item) => item.id === key);
    if (sub) {
      const prompt = String(sub.systemPrompt ?? "").trim();
      return prompt ? `${head}\n${prompt}` : `${head}\n${sub.description ? `职责：${sub.description}` : ""}`;
    }
  }
  return `${head}请以这个角色直接回复用户，不要提及这段设定说明。`;
}

/**
 * 解析某渠道当前归属的机器人与智能体（入站消息用）。
 * 返回 null = 该渠道没有启用中的机器人（迁移前行为：无归属、不注入）；
 * 找到机器人时一定返回 route，但 `instruction` 只在它归属某个存在的智能体预设时非空
 * （内置默认智能体 / 预设已删除 ⇒ 空串，与迁移前完全一致）。
 * 飞书传入 `botId` 按该机器人精确路由（一个成员一个机器人同群应答）。
 */
async function resolveChannelBotAgentBase(channel: string, botId?: string): Promise<ChannelBotAgentRoute | null> {
  const bots = await readChannelBots().catch(() => [] as AgentBotEntry[]);
  const bot = channelOwnerBotOf(bots, channel, botId);
  if (!bot) return null;
  const agentId = botAgentIdOf(bot);
  const base: ChannelBotAgentRoute = { botId: bot.id, botName: bot.name, agentId, agentName: "", instruction: "" };
  if (agentId === BUILTIN_AGENT_ID) return base;
  /* 12-28：工作伙伴群成员（agentId = partner:<groupId>:<memberId>）——按该成员绑定的目标注入人设。 */
  const partnerRef = parseGroupMemberAgentId(agentId);
  if (partnerRef) {
    const group = await readHarnessTeamGroup(partnerRef.groupId);
    if (!group) return { ...base, instruction: missingGroupBotNotice(agentId, { groupExists: false }) };
    const members = Array.isArray(group.members) ? (group.members as Array<Record<string, unknown>>) : [];
    const member = members.find((entry) => String(entry?.id ?? "") === partnerRef.memberId && String(entry?.kind ?? "bot") === "bot") ?? null;
    if (!member) return { ...base, instruction: missingGroupBotNotice(agentId, { groupExists: true }) };
    return { ...base, agentName: String(member.name ?? ""), instruction: await groupMemberInstruction(group, member) };
  }
  /* 12-26：专家团成员（agentId = team:<teamId>:<memberId>）的机器人——把该成员的角色定义注入对话。 */
  const teamRef = parseTeamMemberAgentId(agentId);
  if (teamRef) {
    const teams = await readUsableExpertTeams().catch(() => []);
    const team = teams.find((entry: { teamId?: string }) => String(entry?.teamId ?? "") === teamRef.teamId) ?? null;
    if (!team) {
      /* 12-26 修复：团队被删 / 依赖工具未安装导致团队不可用 ⇒ 不再静默按默认 Codex 人设回复，
         注入可读兜底提示（模型据此告知用户重新指定归属，⛔ 不自行扮演已失效角色）。 */
      const rawTeams = await readExpertTeams().catch(() => []);
      const teamExists = rawTeams.some((entry: { teamId?: string }) => String(entry?.teamId ?? "") === teamRef.teamId);
      return { ...base, instruction: missingTeamBotNotice(agentId, { teamExists }) };
    }
    const member = [team.lead, ...(Array.isArray(team.members) ? team.members : [])].find(
      (entry: { id?: string } | undefined) => String(entry?.id ?? "") === teamRef.memberId,
    ) ?? null;
    if (!member) return { ...base, instruction: missingTeamBotNotice(agentId, { teamExists: true }) };
    const role = String(member.systemPrompt ?? "").trim();
    const head = `你是「${String(team.displayName?.zh ?? teamRef.teamId)}」的${member.profession?.zh ? `${member.profession.zh} ` : ""}${member.name}。`;
    const instruction = role
      ? `${head}\n${role}`
      : agentPresetEngineInstruction({ name: member.name, description: member.description || head });
    return { ...base, agentName: String(member.name ?? ""), instruction };
  }
  const presets = await readAgentPresets().catch(() => []);
  const preset = presets.find((item) => item.id === agentId);
  if (!preset) return base;
  /* 专家型智能体：与群聊 talkAgentPersona 同口径 —— 优先用专家中心该成员的 systemPrompt，其次预设描述。 */
  let instruction = agentPresetEngineInstruction(preset);
  if (preset.type === "expert") {
    const teams = await readUsableExpertTeams().catch(() => []);
    const hit = findExpertSource(teams, preset.expertSource);
    const role = String((hit?.member as { systemPrompt?: string } | undefined)?.systemPrompt ?? "").trim();
    if (role) instruction = `你是「${preset.name}」。\n${role}`;
  }
  return { ...base, agentName: preset.name, instruction };
}

/**
 * 智能体预设的补充注入（12-31）：个人档案（SOUL/AGENTS/PROFILE）+ 团队意识（所在团队的花名册与上下级）。
 * 只对智能体预设（agentId 以 `agent:` 开头）生效；文件缺失/读失败返回空串（⛔ 不阻塞入站）。
 */
async function agentExtrasForPreset(agentId: string, channel: string): Promise<string> {
  const id = String(agentId ?? "").trim();
  /* 预设智能体与内置默认都注入个人档案 + 最近记忆（default → agents/builtin/files）。 */
  if (!id.startsWith("agent:") && id !== "default") return "";
  const parts: string[] = [];
  const files = await readAgentFilesInjection(id).catch(() => "");
  if (files) parts.push(files);
  if (channel === "feishu") {
    const bots = await readChannelBots().catch(() => [] as AgentBotEntry[]);
    const botNameOf = (memberAgentId: string) => {
      const kid = String(memberAgentId ?? "").trim();
      if (!kid) return "";
      const hit = botsOfAgent(bots, kid, null).find((b) => b.enabled && b.channel === "feishu");
      return String(hit?.name ?? "");
    };
    const team = await teamInjectionForAgent(id, { botNameOf }).catch(() => "");
    if (team) parts.push(team);
  }
  return parts.join("\n\n");
}

/**
 * 解析某渠道当前归属的机器人与智能体（入站消息用；含个人档案 + 飞书团队意识注入）。
 * 返回 null = 该渠道没有启用中的机器人；`instruction` 为空 = 不注入任何隐藏指令（内置默认智能体 / 预设已删）。
 */
export async function resolveChannelBotAgent(channel: string, botId?: string): Promise<ChannelBotAgentRoute | null> {
  const route = await resolveChannelBotAgentBase(channel, botId);
  if (!route) return route;
  const extra = await agentExtrasForPreset(route.agentId, channel).catch(() => "");
  if (!extra) return route;
  return { ...route, instruction: [route.instruction, extra].filter(Boolean).join("\n\n") };
}

/** 本轮入站正文前要拼的智能体人设隐藏指令（空串 = 不注入；marker 块桌面端显示层会整段剥掉）。 */
export function channelBotAgentInputPrefix(route: ChannelBotAgentRoute | null): string {
  if (!route || !route.instruction) return "";
  return formatInlineNotice(route.instruction);
}
