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
import { agentPresetEngineInstruction } from "../src/lib/agent-presets.mjs";
import { BUILTIN_AGENT_ID, botAgentIdOf, channelOwnerBotOf, missingTeamBotNotice, parseTeamMemberAgentId, type AgentBotEntry } from "../src/lib/agent-bots.mjs";
import { formatInlineNotice } from "../src/lib/inline-notices.mjs";
import { readAgentPresets } from "./agent-presets";
import { readExpertTeams, readUsableExpertTeams } from "./expert-teams";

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

/**
 * 解析某渠道当前归属的机器人与智能体（入站消息用）。
 * 返回 null = 该渠道没有启用中的机器人（迁移前行为：无归属、不注入）；
 * 找到机器人时一定返回 route，但 `instruction` 只在它归属某个存在的智能体预设时非空
 * （内置默认智能体 / 预设已删除 ⇒ 空串，与迁移前完全一致）。
 */
export async function resolveChannelBotAgent(channel: string): Promise<ChannelBotAgentRoute | null> {
  const bots = await readChannelBots().catch(() => [] as AgentBotEntry[]);
  const bot = channelOwnerBotOf(bots, channel);
  if (!bot) return null;
  const agentId = botAgentIdOf(bot);
  const base: ChannelBotAgentRoute = { botId: bot.id, botName: bot.name, agentId, agentName: "", instruction: "" };
  if (agentId === BUILTIN_AGENT_ID) return base;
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
  return { ...base, agentName: preset.name, instruction: agentPresetEngineInstruction(preset) };
}

/** 本轮入站正文前要拼的智能体人设隐藏指令（空串 = 不注入；marker 块桌面端显示层会整段剥掉）。 */
export function channelBotAgentInputPrefix(route: ChannelBotAgentRoute | null): string {
  if (!route || !route.instruction) return "";
  return formatInlineNotice(route.instruction);
}
