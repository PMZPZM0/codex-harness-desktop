/** agent-bots.mjs 的类型声明（12-26 智能体机器人连接管理：按智能体归属 / 占用 / 连接状态）。 */

export type AgentBotEntry = {
  id: string;
  name: string;
  channel: string;
  enabled: boolean;
  /** 缺省 = 内置默认智能体（兼容迁移前无 agentId 的老记录）。 */
  agentId?: string;
  granularity?: string;
  scope?: string;
  [key: string]: unknown;
};

export type AgentBotChannel = {
  id: string;
  label: string;
  desc: string;
  region: string;
  icon: string;
};

export type BotConnectionState = "connected" | "enabled" | "disabled" | "unconfigured" | "occupied";

export const BUILTIN_AGENT_ID: string;
export const BUILTIN_AGENT_NAME: string;
export const BOT_CHANNELS: readonly AgentBotChannel[];
export const BOT_CHANNEL_IDS: readonly string[];
export const BOT_CHANNEL_STATUS_KEY: Readonly<Record<string, string>>;

export function botChannelLabel(channel: unknown): string;
export function normalizeBotChannel(raw: unknown): string;
export function botChannelStatusKeyOf(channel: unknown): string;
export function botAgentIdOf(bot: unknown): string;
export function normalizeBotEntry(raw: unknown): AgentBotEntry | null;
export function botsOfAgent(bots: unknown, agentId: string, knownAgentIds?: Iterable<string> | null): AgentBotEntry[];
export function channelOwnerBotOf(bots: unknown, channel: unknown, botId?: string): AgentBotEntry | null;
export function channelOccupantFor(bots: unknown, channel: unknown, exceptBotId?: string): AgentBotEntry | null;
export function botChannelOnlineKeyOf(bot: unknown): string;
export function botChannelOnlineOf(bot: unknown, channelOnline: Record<string, boolean | undefined> | null | undefined): boolean;
/** 飞书按机器人分绑定键 `feishu:<botId>`，其它渠道为渠道名。 */
export function botBindKeyOf(bot: unknown): string;
/** 飞书绑定键 → 机器人 id（`feishu`→default；`feishu:<botId>` / `feishu:<botId>:<chatId>`→botId）。 */
export function feishuBotIdOfBindKey(key: unknown): string;
export function botConnectionStateOf(bot: unknown, bots: unknown, channelOnline: Record<string, boolean | undefined> | null | undefined): BotConnectionState;
export function botConnectionLabel(state: string): string;
export function botConnectionIsOnline(state: string): boolean;

/* 12-26 专家团成员机器人连接：归属 id 与成员清单。 */
export type TeamBotAgent = {
  agentId: string;
  teamId: string;
  teamName: string;
  memberId: string;
  name: string;
  profession: string;
  isLead: boolean;
  description: string;
  /** 12-28：该成员在专家团配置里的执行引擎（空 = Codex 引擎；CLI id = 该 CLI）—— 工作伙伴引擎选择器显默认值用 */
  cliAgentId: string;
};
export function teamMemberAgentId(teamId: unknown, memberId: unknown): string;
export function parseTeamMemberAgentId(agentId: unknown): { teamId: string; memberId: string } | null;
export function teamBotAgentsOf(teams: unknown): TeamBotAgent[];
/** 专家团删除 / 成员移除时迁移成员机器人到内置默认智能体（返回新数组）。 */
export function reassignTeamBots(bots: unknown, teamId: unknown, removedMemberIds?: unknown[] | null): AgentBotEntry[];
/** 入站消息遇到失效的团队机器人归属时的隐藏提示文本。 */
export function missingTeamBotNotice(agentId: unknown, info?: { teamExists?: boolean }): string;

/* 12-28 工作伙伴群成员机器人连接：归属 id partner:<groupId>:<memberId>。 */
export function groupMemberAgentId(groupId: unknown, memberId: unknown): string;
export function parseGroupMemberAgentId(agentId: unknown): { groupId: string; memberId: string } | null;
/** 群解散 / 成员移除时迁移该成员的机器人到内置默认智能体（返回新数组）。 */
export function reassignGroupMemberBots(bots: unknown, groupId: unknown, removedMemberIds?: unknown[] | null): AgentBotEntry[];
/** 入站消息遇到失效的工作伙伴成员机器人归属时的隐藏提示文本。 */
export function missingGroupBotNotice(agentId: unknown, info?: { groupExists?: boolean }): string;
