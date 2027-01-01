/**
 * 智能体机器人连接管理的纯函数层（12-26：机器人连接从「移动端远程控制」迁入「智能体管理」）。
 *
 * 机器人卡片仍落盘在 `<userData>/bots.json`（与迁移前同一份文件、同字段；只新增可选的 `agentId`）：
 *   · `agentId` 缺省 / 空串 = 内置默认智能体（`BUILTIN_AGENT_ID`）⇒ 迁移前的老记录**不改写、不丢失**，
 *     在「智能体管理」的内置默认智能体卡片下继续可见、可管理；
 *   · 同一渠道同一时间只允许一个「启用中」的机器人占用（网关按渠道单会话）：
 *     `channelOwnerBotOf` 决定渠道归谁（入站消息路由也读它），`channelOccupantFor` 用来拦「抢渠道」；
 *     ⇒ 一个智能体的机器人操作（新增/修改/断开）不会影响其它智能体的连接。
 *
 * ⛔ 不 import electron / React：渲染层（智能体管理 + 机器人连接弹窗）与主进程（入站消息归属智能体）共用本模块，
 *    可离线单测（tests/agent-bots.test.mjs）。
 */

/** 内置默认智能体的稳定 id（老数据无 agentId ⇒ 归属它；新建默认智能体下的机器人显式写它）。 */
export const BUILTIN_AGENT_ID = "default";

/** 内置默认智能体的展示名（与主界面切换器的「Codex（默认）」同口径）。 */
export const BUILTIN_AGENT_NAME = "Codex（默认）";

/** 渠道目录（顺序即「新增机器人 → 选择渠道」网格顺序；文案沿用迁移前的机器人面板）。 */
export const BOT_CHANNELS = Object.freeze([
  { id: "wechat", label: "微信", desc: "手机微信扫码登录，在微信里直接聊。", region: "中国", icon: "💬" },
  { id: "telegram", label: "Telegram", desc: "填 Bot Token 连接（@BotFather 创建）。", region: "", icon: "✈️" },
  { id: "feishu", label: "飞书", desc: "填 App ID/Secret，群里 @机器人对话。", region: "中国", icon: "🐦" },
  { id: "dingtalk", label: "钉钉", desc: "填 Client ID/Secret，群内 @机器人。", region: "中国", icon: "📌" },
  { id: "qq", label: "QQ 机器人", desc: "填 AppID/Secret（q.qq.com 实名创建）。", region: "中国", icon: "🐧" },
  { id: "wecom-webhook", label: "企微推送", desc: "群机器人 Webhook，推送任务通知。", region: "中国", icon: "📣" },
]);

/** 全部渠道 id（按目录顺序）。 */
export const BOT_CHANNEL_IDS = Object.freeze(BOT_CHANNELS.map((entry) => entry.id));

/**
 * 机器人卡片里的渠道名 → 主进程 `channels:status` 的状态键。
 * 微信的登录态键历史上叫 `weixin`（网关名），机器人卡片存的是 `wechat` —— 不映射会永远显示未连接。
 */
export const BOT_CHANNEL_STATUS_KEY = Object.freeze({
  wechat: "weixin",
  telegram: "telegram",
  feishu: "feishu",
  dingtalk: "dingtalk",
  qq: "qq",
  "wecom-webhook": "wecom-webhook",
});

/** 渠道中文名（未知渠道回原值；空值回空串）。 */
export function botChannelLabel(channel) {
  const id = normalizeBotChannel(channel);
  if (!id) return "";
  return BOT_CHANNELS.find((entry) => entry.id === id)?.label ?? id;
}

/** 归一渠道 id：`weixin` 兼容写成 `wechat`；未知值回空串（= 未选择渠道）。 */
export function normalizeBotChannel(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value) return "";
  if (value === "weixin") return "wechat";
  return BOT_CHANNEL_IDS.includes(value) ? value : "";
}

/** 渠道状态查询键（主进程 channels:status 的键；未知渠道回原值）。 */
export function botChannelStatusKeyOf(channel) {
  const id = normalizeBotChannel(channel);
  return id ? (BOT_CHANNEL_STATUS_KEY[id] ?? id) : "";
}

/** 机器人归属的智能体 id（缺省/空 = 内置默认智能体；⛔ 不改成写回，保护老数据）。 */
export function botAgentIdOf(bot) {
  const id = String(bot && typeof bot === "object" ? (bot.agentId ?? "") : "").trim();
  return id || BUILTIN_AGENT_ID;
}

/**
 * 归一一条机器人卡片（缺 id 的脏记录回 null）。
 * 保留全部扩展字段（granularity / scope 等）；`agentId` 归一为显式值（老记录缺省 → default）。
 */
export function normalizeBotEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  if (!id) return null;
  return {
    ...raw,
    id,
    name: String(raw.name ?? "").trim() || "机器人",
    channel: normalizeBotChannel(raw.channel),
    enabled: Boolean(raw.enabled),
    agentId: botAgentIdOf(raw),
  };
}

/**
 * 某智能体名下的机器人（只返回归属它的，其它智能体的一条不碰）。
 * `knownAgentIds`：当前存在的智能体预设 id（不含内置默认）；传入时，`agentId` 已不在其中的孤儿机器人
 * 归到内置默认智能体视图（预设被外部删掉时也不隐身，仍可断开/删除）。
 */
export function botsOfAgent(bots, agentId, knownAgentIds) {
  const want = String(agentId ?? "").trim() || BUILTIN_AGENT_ID;
  const list = (Array.isArray(bots) ? bots : []).map(normalizeBotEntry).filter(Boolean);
  const known = knownAgentIds == null ? null : new Set(Array.from(knownAgentIds).map((value) => String(value ?? "").trim()).filter(Boolean));
  return list.filter((bot) => {
    if (want !== BUILTIN_AGENT_ID) return bot.agentId === want;
    if (bot.agentId === BUILTIN_AGENT_ID) return true;
    /* 专家团成员 / 工作伙伴成员的机器人归各自入口管，⛔ 不因预设页没带全 id 就收容到默认视图。 */
    if (bot.agentId.startsWith("team:") || bot.agentId.startsWith("partner:")) return false;
    return known !== null && !known.has(bot.agentId);
  });
}

/** 某渠道当前「启用中」的归属机器人（列表顺序第一条；无则 null）。入站消息路由与占用判定共用。
 *  飞书放开多机器人同渠道：传入 `botId` 时按该机器人精确取（启用中才返回），不传回退第一条（老行为）。 */
export function channelOwnerBotOf(bots, channel, botId) {
  const want = normalizeBotChannel(channel);
  if (!want) return null;
  const wantId = String(botId ?? "").trim();
  for (const raw of Array.isArray(bots) ? bots : []) {
    const bot = normalizeBotEntry(raw);
    if (!bot || !bot.enabled || bot.channel !== want) continue;
    if (wantId && bot.id !== wantId) continue;
    return bot;
  }
  return null;
}

/** 某渠道是否已被**别的**启用中机器人占用（`exceptBotId` = 当前机器人，不算它自己）。
 *  飞书允许一个智能体一个机器人同群应答（各自应用、各自长连接）⇒ 不拦；其它渠道仍单机器人占用。 */
export function channelOccupantFor(bots, channel, exceptBotId) {
  const want = normalizeBotChannel(channel);
  if (!want || want === "feishu") return null;
  const except = String(exceptBotId ?? "").trim();
  for (const raw of Array.isArray(bots) ? bots : []) {
    const bot = normalizeBotEntry(raw);
    if (!bot || !bot.enabled) continue;
    if (bot.channel !== want) continue;
    if (except && bot.id === except) continue;
    return bot;
  }
  return null;
}

/** 某机器人的渠道状态查询键：飞书按机器人区分（`feishu:<botId>`，主进程 channels:status 同时下发），其它按渠道。 */
export function botChannelOnlineKeyOf(bot) {
  const id = String(bot && typeof bot === "object" ? (bot.id ?? "") : "").trim();
  if (normalizeBotChannel(bot && typeof bot === "object" ? bot.channel : "") === "feishu" && id) return `feishu:${id}`;
  return botChannelStatusKeyOf(bot && typeof bot === "object" ? bot.channel : "");
}

/** 该机器人所在渠道的网关是否在线（飞书优先按机器人级 `feishu:<botId>`，缺省回退渠道级 `feishu`）。 */
export function botChannelOnlineOf(bot, channelOnline) {
  if (!channelOnline) return false;
  const channel = normalizeBotChannel(bot && typeof bot === "object" ? bot.channel : "");
  if (channel === "feishu") {
    const perBot = channelOnline[botChannelOnlineKeyOf(bot)];
    if (perBot !== undefined) return Boolean(perBot);
    return Boolean(channelOnline.feishu);
  }
  const key = botChannelStatusKeyOf(channel);
  return key ? Boolean(channelOnline[key]) : false;
}

/** 飞书绑定键 → 机器人 id：`feishu`→default；`feishu:<botId>`→botId；`feishu:<botId>:<chatId>`→botId（聊天级绑定，单聊/群聊各一条会话）。 */
export function feishuBotIdOfBindKey(key) {
  const raw = String(key ?? "").trim();
  if (raw === "feishu") return "default";
  if (!raw.startsWith("feishu:")) return "";
  const rest = raw.slice("feishu:".length);
  const cut = rest.indexOf(":");
  const id = cut > 0 ? rest.slice(0, cut) : rest;
  return id || "default";
}

/** 机器人的会话绑定键：飞书按机器人分（`feishu:<botId>`，同群多成员各自会话不串台）；其它按渠道。 */
export function botBindKeyOf(bot) {
  const channel = normalizeBotChannel(bot && typeof bot === "object" ? bot.channel : "");
  if (channel === "feishu") {
    const id = String(bot && typeof bot === "object" ? (bot.id ?? "") : "").trim();
    return id ? `feishu:${id}` : "feishu";
  }
  return channel;
}

/**
 * 机器人连接状态（界面 chip / 状态行 / 断开按钮共用一套口径）：
 *   · unconfigured —— 还没选渠道
 *   · disabled     —— 已停用（未启用；网关即使还登着也不算这个机器人的连接）
 *   · occupied     —— 已启用但渠道被另一个启用中的机器人占用（同一渠道只生效一个）
 *   · connected    —— 已启用且渠道网关在线（本人是渠道归属者）
 *   · enabled      —— 已启用但渠道未连接/登录（等待扫码或填凭据）
 */
export function botConnectionStateOf(bot, bots, channelOnline) {
  const self = normalizeBotEntry(bot);
  if (!self || !self.channel) return "unconfigured";
  if (!self.enabled) return "disabled";
  /* 飞书每个成员各自一个机器人（同群多机器人并存）⇒ 不判占用，只看自己连上没有。 */
  if (self.channel !== "feishu") {
    const owner = channelOwnerBotOf(bots, self.channel);
    if (owner && owner.id !== self.id) return "occupied";
  }
  return botChannelOnlineOf(self, channelOnline) ? "connected" : "enabled";
}

/** 连接状态 → 中文短标签。 */
export function botConnectionLabel(state) {
  switch (state) {
    case "connected": return "已连接";
    case "enabled": return "已启用 · 未连接";
    case "disabled": return "未启用";
    case "occupied": return "渠道被占用";
    default: return "未选择渠道";
  }
}

/** 渠道状态点是否该点亮（仅 connected）。 */
export function botConnectionIsOnline(state) {
  return state === "connected";
}

/* ── 12-26：专家团成员的机器人连接（每个专家团角色可单独连机器人）────────────────── */

/**
 * 专家团成员机器人归属迁移（12-26 修复）：专家团被删除 / 某成员被移除后，
 * 把这些成员的机器人（`agentId = team:<teamId>:<memberId>`）显式转给内置默认智能体，
 * 避免它们变成孤儿被静默收容 / 入站时无声退回默认人设（与「删除智能体预设」同一迁移口径）。
 * `removedMemberIds` 缺省 = 迁移该团全部成员机器人；传入数组 = 只迁移列出的成员。
 * 返回新数组，不改入参；未命中的机器人原样保留。
 */
export function reassignTeamBots(bots, teamId, removedMemberIds = null) {
  const tid = String(teamId ?? "").trim();
  const prefix = tid ? `team:${tid}:` : "";
  if (!prefix) return Array.isArray(bots) ? bots : [];
  const only = Array.isArray(removedMemberIds)
    ? new Set(removedMemberIds.map((id) => String(id ?? "").trim()).filter(Boolean))
    : null;
  return (Array.isArray(bots) ? bots : []).map((raw) => {
    if (!raw || typeof raw !== "object") return raw;
    const agentId = String(raw.agentId ?? "").trim();
    if (!agentId.startsWith(prefix)) return raw;
    if (only && !only.has(agentId.slice(prefix.length))) return raw;
    return { ...raw, agentId: BUILTIN_AGENT_ID };
  });
}

/** 入站消息遇到「机器人原归属的专家团成员已失效」时的隐藏提示（模型据此告知用户，⛔ 不自行扮演该角色）。 */
export function missingTeamBotNotice(agentId, { teamExists = false } = {}) {
  const why = teamExists ? "所属专家团当前不可用（依赖工具未安装或已停用）" : "所属专家团或成员已被删除";
  return `【机器人连接提示】这个机器人原绑定的专家团成员（${String(agentId ?? "")}）已失效：${why}。`
    + "请直接告知用户到「设置 → 智能体管理」重新为该机器人指定归属；⛔ 不要自行扮演该角色，也不要假装仍在团队里。";
}

/** 专家团成员（主理人 / 成员）的机器人归属 id：`team:<teamId>:<memberId>`（与群聊合成成员 id 同形，可反解）。 */
export function teamMemberAgentId(teamId, memberId) {
  const t = String(teamId ?? "").trim();
  const m = String(memberId ?? "").trim();
  return t && m ? `team:${t}:${m}` : "";
}

/** 反解 `teamMemberAgentId` 的产物；不是这个形状（预设 id / 内置默认）返回 null。 */
export function parseTeamMemberAgentId(agentId) {
  const src = String(agentId ?? "");
  if (!src.startsWith("team:")) return null;
  const rest = src.slice(5);
  const cut = rest.indexOf(":");
  if (cut <= 0 || cut === rest.length - 1) return null;
  return { teamId: rest.slice(0, cut), memberId: rest.slice(cut + 1) };
}

/**
 * 专家团清单（`listExpertTeams` 结果）→ 可单独连接机器人的成员列表（主理人 + 成员）。
 * 每项带 `agentId`（= robots 的 agentId 字段）与展示信息；备选「机器人连接」界面与 knownAgentIds 用。
 */
export function teamBotAgentsOf(teams) {
  const out = [];
  for (const team of Array.isArray(teams) ? teams : []) {
    const teamId = String(team?.teamId ?? "").trim();
    if (!teamId) continue;
    const teamName = String(team?.displayName?.zh ?? "").trim() || teamId;
    const rows = [
      { member: team?.lead, isLead: true },
      ...(Array.isArray(team?.members) ? team.members : []).map((member) => ({ member, isLead: false })),
    ];
    for (const { member, isLead } of rows) {
      const memberId = String(member?.id ?? "").trim();
      const agentId = teamMemberAgentId(teamId, memberId);
      if (!memberId || !agentId) continue;
      out.push({
        agentId,
        teamId,
        teamName,
        memberId,
        name: String(member?.name ?? "").trim() || memberId,
        profession: String(member?.profession?.zh ?? "").trim(),
        isLead,
        description: String(member?.description ?? "").trim(),
        cliAgentId: String(member?.cliAgentId ?? "").trim(),
      });
    }
  }
  return out;
}

/* ── 12-28：工作伙伴群成员的机器人连接（每个智能体可单独连飞书等渠道）──────────────── */

/** 工作伙伴群成员的机器人归属 id：`partner:<groupId>:<memberId>`（memberId 可能含冒号，解析只切第一刀）。 */
export function groupMemberAgentId(groupId, memberId) {
  const g = String(groupId ?? "").trim();
  const m = String(memberId ?? "").trim();
  return g && m ? `partner:${g}:${m}` : "";
}

/** 反解 `groupMemberAgentId`；不是这个形状返回 null。 */
export function parseGroupMemberAgentId(agentId) {
  const src = String(agentId ?? "");
  if (!src.startsWith("partner:")) return null;
  const rest = src.slice("partner:".length);
  const cut = rest.indexOf(":");
  if (cut <= 0 || cut === rest.length - 1) return null;
  return { groupId: rest.slice(0, cut), memberId: rest.slice(cut + 1) };
}

/** 群被解散 / 成员被移出：把这些成员的机器人转给内置默认智能体（避免孤儿被收容或入站无声退回默认人设）。 */
export function reassignGroupMemberBots(bots, groupId, removedMemberIds = null) {
  const gid = String(groupId ?? "").trim();
  const prefix = gid ? `partner:${gid}:` : "";
  if (!prefix) return Array.isArray(bots) ? bots : [];
  const only = Array.isArray(removedMemberIds)
    ? new Set(removedMemberIds.map((id) => String(id ?? "").trim()).filter(Boolean))
    : null;
  return (Array.isArray(bots) ? bots : []).map((raw) => {
    if (!raw || typeof raw !== "object") return raw;
    const agentId = String(raw.agentId ?? "").trim();
    if (!agentId.startsWith(prefix)) return raw;
    if (only && !only.has(agentId.slice(prefix.length))) return raw;
    return { ...raw, agentId: BUILTIN_AGENT_ID };
  });
}

/** 入站消息遇到「机器人原归属的工作伙伴群/成员已失效」时的隐藏提示（⛔ 不自行扮演该角色）。 */
export function missingGroupBotNotice(agentId, { groupExists = false } = {}) {
  const why = groupExists ? "所属群聊里的这个成员已被移除" : "所属群聊已被解散";
  return `【机器人连接提示】这个机器人原绑定的群聊成员（${String(agentId ?? "")}）已失效：${why}。`
    + "请直接告知用户到群聊里重新为该机器人指定归属；⛔ 不要自行扮演该角色，也不要假装仍在群里。";
}
