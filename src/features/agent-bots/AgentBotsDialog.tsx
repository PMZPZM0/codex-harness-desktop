/**
 * 智能体 · 机器人连接弹窗（12-26：从「移动端远程控制 → 机器人管理」整体迁入「智能体管理」）。
 *
 * 每个智能体卡片上的「机器人连接」都打开本弹窗，只看/只改属于该智能体的机器人（`botsOfAgent`）：
 *   · 新增 —— 在左侧「新增机器人」建一条归属当前智能体的卡片，再选渠道并完成连接（BotBindCard）；
 *   · 修改 —— 名称、启用开关、渠道、回复粒度、工作区范围、绑定会话、流式回复（仅 Telegram 生效）；
 *   · 断开连接 —— 停用该机器人；若该渠道没有其它启用中的机器人，同时登出网关并清除登录凭据与绑定；
 *   · 删除机器人 —— 二次确认后移除；同样只影响自己。
 *
 * ⛔ 隔离口径（纯函数在 lib/agent-bots.mjs）：同一渠道同一时间只允许一个启用中的机器人占用；
 *    别的智能体的机器人在本弹窗里不可见、操作不到；断开/删除只动本智能体且渠道无其它启用机器人时才登出网关。
 * ⛔ 旧入口（远控面板的机器人管理）已移除，避免两处入口状态漂移。
 * ⛔ 本文件不许出现 `any`（12af 渲染层 any 棘轮：新文件基线为 0）。
 */
import { useEffect, useState } from "react";
import { Link2, Plus, RefreshCw, Trash2, Unplug } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { AppSelect } from "../../components/AppSelect";
import { ToggleSwitch } from "../../components/SettingsWidgets";
import { BotBindCard } from "../bot";
import { refreshWithReceipt } from "../../lib/refresh-receipt.mjs";
import {
  BOT_CHANNELS,
  botAgentIdOf,
  botChannelLabel,
  botChannelOnlineOf,
  botChannelStatusKeyOf,
  botBindKeyOf,
  botConnectionIsOnline,
  botConnectionLabel,
  botConnectionStateOf,
  botsOfAgent,
  channelOccupantFor,
  normalizeBotChannel,
  type AgentBotEntry,
} from "../../lib/agent-bots.mjs";

/** 会话列表项（绑定会话下拉用；与 AppView Thread 结构兼容的最小子集）。 */
export type AgentBotThread = { id: string; name?: string | null; preview?: string; updatedAt?: number };
/** 渠道 ↔ 会话绑定记录（主进程 bot-bindings.json 的单条）。 */
export type AgentBotBinding = { threadId: string; title: string; updatedAt: number };
/** 首次连接待审批请求（手机远控 / Bot Channel 两个真相源合并后的条目）。 */
export type AgentBotPendingRequest = { rid: string; name?: string; createdAt?: number };

/** 机器人连接弹窗需要的外部状态（由设置页从 app 状态里透传，保证与全局同步）。 */
export type AgentBotsContext = {
  bots: AgentBotEntry[];
  setBotsPersist: (updater: AgentBotEntry[] | ((cur: AgentBotEntry[]) => AgentBotEntry[])) => void;
  channelOnline: Record<string, boolean | undefined>;
  setChannelOnline?: (next: Record<string, boolean | undefined>) => void;
  threads: AgentBotThread[];
  botBindings: Record<string, AgentBotBinding | null | undefined>;
  setBotBinding: (channel: string, threadId: string | null, title?: string) => Promise<void>;
  botStream: { enabled: boolean; thinking: boolean; tools: boolean };
  updateBotStream: (next: { enabled: boolean; thinking: boolean; tools: boolean }) => void;
  openAppConfirm: (title: string, text: string, confirmLabel?: string) => Promise<boolean>;
  showToast: (title: string, text?: unknown) => void;
  loadPairStates: () => Promise<void>;
  pairCode: string;
  pairPending: AgentBotPendingRequest[];
  setPairPending: (updater: (cur: AgentBotPendingRequest[]) => AgentBotPendingRequest[]) => void;
  /** agentId → 展示名（内置默认 + 全部预设；缺省时占用提示回落到 id），由设置页按预设列表注入。 */
  agentNames?: Record<string, string>;
};

/** 当前打开的智能体（内置默认 / 用户预设）。 */
export type AgentBotsTarget = {
  id: string;
  name: string;
  builtin?: boolean;
  engineLabel?: string;
  /** 预设配置的是 CLI 引擎（机器人对话仍由 Codex 引擎按人设承载，弹窗内如实提示）。 */
  engineIsCli?: boolean;
};

export type AgentBotsDialogProps = {
  agent: AgentBotsTarget;
  /** 当前存在的智能体预设 id（用于把已删除预设的孤儿机器人收容到内置默认智能体视图）。 */
  knownAgentIds: string[];
  ctx: AgentBotsContext;
  /** 从「连接飞书」这类入口打开时，新机器人默认选好渠道（仍可改）。 */
  initialChannel?: string;
  onClose: () => void;
};

const BINDABLE_CHANNELS = ["wechat", "telegram", "feishu", "dingtalk", "qq"];
const NAME_MAX = 40;

/** 错误对象 → 可读文本（不引入 any）。 */
function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? "未知错误");
}

/** 智能体的机器人连接管理弹窗：按智能体隔离的机器人列表 + 新增 / 修改 / 断开连接 / 删除。 */
export function AgentBotsDialog({ agent, knownAgentIds, ctx, initialChannel, onClose }: AgentBotsDialogProps) {
  const { bots: allBots, channelOnline, threads, botBindings, botStream } = ctx;
  const agentBots = botsOfAgent(allBots, agent.id, knownAgentIds);
  const [selectedId, setSelectedId] = useState("");
  const [nameDraft, setNameDraft] = useState("");

  useEffect(() => {
    if (selectedId && agentBots.some((bot) => bot.id === selectedId)) return;
    setSelectedId(agentBots[0]?.id ?? "");
  }, [agentBots, selectedId]);

  const selectedBot = agentBots.find((bot) => bot.id === selectedId) ?? null;
  const selectedName = selectedBot?.name ?? "";
  useEffect(() => { setNameDraft(selectedName); }, [selectedId, selectedName]);

  /* 打开弹窗时刷新配对状态（6 位码 + 待审批）；审批完成后同样重拉。 */
  useEffect(() => { void ctx.loadPairStates(); }, [ctx.loadPairStates]);
  /* 打开弹窗时也同步一次渠道登录态（别拿上一次打开时的旧状态）。 */
  useEffect(() => { void refreshChannels(); }, []);

  /** 统一更新本智能体名下某个机器人（只按 id 改这一条，其它机器人原样保留）。 */
  const updateBot = (id: string, patch: Partial<AgentBotEntry>) => {
    ctx.setBotsPersist((cur) => cur.map((bot) => (bot.id === id ? { ...bot, ...patch } : bot)));
  };

  /** 重新拉取各渠道登录态（连接/断开后同步界面状态点）；waitKey = 连上后要等它亮起来的渠道键。 */
  const refreshChannels = async (waitKey?: string, attempts = 1) => {
    for (let i = 0; i < attempts; i += 1) {
      try {
        const next = await window.codex.channelsStatus();
        ctx.setChannelOnline?.(next);
        if (!waitKey || Boolean((next as Record<string, boolean | undefined>)[waitKey])) return;
      } catch { /* 渠道状态查询失败保持现状 */ }
      if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 350));
    }
  };

  /** 占用者所在智能体的展示名（提示里写清「谁的机器人」）。 */
  const agentLabelOf = (bot: AgentBotEntry) => {
    const id = botAgentIdOf(bot);
    return ctx.agentNames?.[id] || id;
  };

  /** 登出某渠道网关（清凭据）并解除该渠道的会话绑定；只在该渠道没有其它启用中机器人时调用。
   *  飞书按机器人分连接：`botId` 指定断开哪一个成员自己的机器人（不波及其它成员）。 */
  const logoutChannel = async (channel: string, botId?: string) => {
    try {
      if (channel === "wechat") await window.codex.weixinLogout();
      else if (channel === "telegram") await window.codex.telegramLogout();
      else if (channel === "feishu") await window.codex.feishuLogout(botId);
      else if (channel === "dingtalk") await window.codex.dingtalkLogout();
      else if (channel === "qq") await window.codex.qqLogout();
      else if (channel === "wecom-webhook") await window.codex.wecomWebhookLogout();
    } catch { /* 断开失败不阻塞界面：卡片仍会标记停用 */ }
    if (channel && channel !== "wecom-webhook") {
      const bindKey = channel === "feishu" && botId ? `feishu:${botId}` : channel;
      try { await ctx.setBotBinding(bindKey, null); } catch { /* 解绑失败下次覆盖 */ }
    }
  };

  /** 新增一条归属当前智能体的机器人卡片（未选渠道、未启用），并立即选中它。 */
  const createBot = () => {
    const draft: AgentBotEntry = {
      id: crypto.randomUUID(),
      name: `${agent.name}的机器人`.slice(0, NAME_MAX),
      channel: normalizeBotChannel(initialChannel ?? ""),
      enabled: false,
      agentId: agent.id,
    };
    ctx.setBotsPersist((cur) => [...cur, draft]);
    setSelectedId(draft.id);
    ctx.showToast("机器人已创建", `已加入「${agent.name}」；${draft.channel ? "完成下方连接即可使用" : "选择渠道并完成连接后即可使用"}`);
  };

  /** 启用 / 停用（停用保留凭据；真正清凭据走「断开连接」）。启用前拦渠道占用。 */
  const toggleEnabled = (bot: AgentBotEntry) => {
    if (bot.enabled) { updateBot(bot.id, { enabled: false }); return; }
    const ch = normalizeBotChannel(bot.channel);
    if (!ch) { ctx.showToast("还没有选择渠道", "请先在下方选择要连接的渠道，再启用机器人"); return; }
    const occ = channelOccupantFor(allBots, ch, bot.id);
    if (occ) {
      ctx.showToast("该渠道已被占用", `「${botChannelLabel(ch)}」已被「${agentLabelOf(occ)}」的机器人「${occ.name}」连接；请先到对应智能体断开连接`);
      return;
    }
    updateBot(bot.id, { enabled: true });
    ctx.showToast("已启用机器人", `「${bot.name}」已启用；渠道未登录时请在下方完成连接`);
  };

  /** 选择 / 修改渠道（仅未启用的机器人可改；不抢别的机器人的渠道）。 */
  const selectChannel = async (bot: AgentBotEntry, channel: string) => {
    if (bot.enabled) {
      ctx.showToast("请先断开连接", "已启用 / 已连接的机器人不能直接换渠道：先「断开连接」或停用，再选择新渠道");
      return;
    }
    const occ = channelOccupantFor(allBots, channel, bot.id);
    if (occ) {
      ctx.showToast("该渠道已被占用", `「${botChannelLabel(channel)}」已被「${agentLabelOf(occ)}」的机器人「${occ.name}」连接；请先到对应智能体断开连接`);
      return;
    }
    const prev = normalizeBotChannel(bot.channel);
    updateBot(bot.id, { channel });
    if (!prev || prev === channel) return;
    const prevStillUsed = allBots.some((other) => other.id !== bot.id && other.enabled && normalizeBotChannel(other.channel) === prev);
    if (prevStillUsed) return;
    if (botChannelOnlineOf({ channel: prev }, channelOnline)) {
      await logoutChannel(prev, bot.id);
      await refreshChannels();
    } else if (prev !== "wecom-webhook") {
      try { await ctx.setBotBinding(prev === "feishu" ? `feishu:${bot.id}` : prev, null); } catch { /* 旧渠道解绑失败不阻塞换渠道 */ }
    }
  };

  /** 保存机器人名称（只改当前智能体名下的这一条）。 */
  const saveName = (bot: AgentBotEntry) => {
    const next = nameDraft.trim().slice(0, NAME_MAX);
    if (!next) { ctx.showToast("名称不能为空", "请填写机器人名称"); return; }
    if (next === bot.name) return;
    updateBot(bot.id, { name: next });
    ctx.showToast("已保存机器人名称", `「${next}」`);
  };

  /** 断开连接：停用该机器人；本渠道无其它启用中机器人时登出网关并清绑定（其它智能体不受影响）。 */
  const disconnectBot = async (bot: AgentBotEntry) => {
    const ch = normalizeBotChannel(bot.channel);
    const label = botChannelLabel(ch) || "该渠道";
    /* 飞书每个成员各自一个机器人（各自凭据/长连接）⇒ 断开/删除只动它自己，不判渠道占用。 */
    const others = ch === "feishu" ? [] : allBots.filter((other) => other.id !== bot.id && other.enabled && normalizeBotChannel(other.channel) === ch);
    const confirmed = await ctx.openAppConfirm(
      `断开「${bot.name}」的机器人连接？`,
      ch && !others.length
        ? `将断开${label}连接并清除登录凭据（微信 / Telegram 需重新扫码）；其它智能体的机器人不受影响。`
        : `${label}还有其它启用中的机器人，本次只停用「${bot.name}」，不会影响它们。`,
      "断开连接",
    );
    if (!confirmed) return;
    updateBot(bot.id, { enabled: false });
    if (ch && !others.length) await logoutChannel(ch, bot.id);
    await refreshChannels();
    ctx.showToast("已断开连接", `「${bot.name}」已断开；可随时重新连接`);
  };

  /** 删除机器人：二次确认后从当前智能体移除；渠道无其它启用中机器人时同时断开并清凭据。 */
  const deleteBot = async (bot: AgentBotEntry) => {
    const ch = normalizeBotChannel(bot.channel);
    const label = botChannelLabel(ch) || "渠道";
    const others = ch === "feishu" ? [] : allBots.filter((other) => other.id !== bot.id && other.enabled && normalizeBotChannel(other.channel) === ch);
    /* 该机器人仍是渠道占用者（已启用，或停用前网关还登着且无人接管）⇒ 移除时顺手清掉渠道连接与凭据。 */
    const wasActive = Boolean(ch) && !others.length && (bot.enabled || botChannelOnlineOf(bot, channelOnline));
    const confirmed = await ctx.openAppConfirm(
      `删除机器人「${bot.name}」？`,
      ch && bot.enabled && !others.length
        ? `将从「${agent.name}」移除「${bot.name}」，并断开${label}连接、清除登录凭据（微信 / Telegram 需重新扫码）；其它智能体的机器人不受影响。`
        : `将从「${agent.name}」移除「${bot.name}」${ch && others.length ? `（${label}还有其它启用中的机器人，不会断开渠道连接）` : ch ? `（${label}连接如仍在，会一并断开）` : ""}。`,
      "删除机器人",
    );
    if (!confirmed) return;
    ctx.setBotsPersist((cur) => cur.filter((entry) => entry.id !== bot.id));
    if (wasActive) await logoutChannel(ch, bot.id);
    await refreshChannels();
    ctx.showToast("机器人已删除", "已从当前智能体移除；可随时重新新增");
  };

  /** 换一个配对码（刷新回执：失败必须把原因说出来；成功后重拉配对状态更新显示码）。 */
  const rotatePairCode = async () => {
    try {
      await window.codex.remotePairRotate();
      /* 12-26 修复：原来丢弃返回值且不刷新 ⇒ 弹窗里 6 位码停在旧值（toast 却说成功）。 */
      await ctx.loadPairStates();
      return "";
    } catch (error: unknown) { return errorText(error); }
  };

  const approvePair = async (rid: string) => {
    try {
      await (rid.startsWith("bp-") ? window.codex.botApprove(rid) : window.codex.remoteApprove(rid));
      ctx.setPairPending((cur) => cur.filter((item) => item.rid !== rid));
      void ctx.loadPairStates();
    } catch (error: unknown) { ctx.showToast("审批失败", errorText(error)); }
  };

  const denyPair = async (rid: string) => {
    try {
      await (rid.startsWith("bp-") ? window.codex.botDeny(rid) : window.codex.remoteDeny(rid));
      ctx.setPairPending((cur) => cur.filter((item) => item.rid !== rid));
    } catch (error: unknown) { ctx.showToast("拒绝失败", errorText(error)); }
  };

  const state = selectedBot ? botConnectionStateOf(selectedBot, allBots, channelOnline) : "unconfigured";
  const online = botConnectionIsOnline(state);
  const channel = selectedBot ? normalizeBotChannel(selectedBot.channel) : "";
  const occupant = selectedBot && channel ? channelOccupantFor(allBots, channel, selectedBot.id) : null;

  /** 绑定会话行（只对可收消息的渠道展示；渠道被别的机器人占用时不展示，避免改错归属）。 */
  const renderBindingRow = (bot: AgentBotEntry, ch: string) => {
    if (!BINDABLE_CHANNELS.includes(ch) || state === "occupied") return null;
    const bindKey = botBindKeyOf(bot);
    const bound = botBindings[bindKey] ?? null;
    const botBound = Boolean(bound);
    const boundInList = bound ? threads.some((thread) => thread.id === bound.threadId) : false;
    const takenIds = new Set(Object.values(botBindings).flatMap((item) => (item?.threadId ? [item.threadId] : [])));
    const fmtTime = (n: number) => new Date(n > 1e12 ? n : n * 1000).toLocaleDateString("zh-CN");
    return (
      <div className="bot-detail-row">
        <div>
          <strong>绑定会话</strong>
          <small>{botBound ? "已绑定：仅可切回「自动新会话」，其他已有会话不可切换（若要换目录请选自动新会话后重新选）" : "下一条消息将自动开新会话并绑定"}</small>
        </div>
        <AppSelect
          className="bot-select"
          value={bound?.threadId ?? ""}
          title={botBound ? "已绑定：可切回「自动新会话」（下次消息新建会话）；不支持切换到其他已有会话" : undefined}
          onChange={(value: string) => {
            const next = value || null;
            const thread = threads.find((item) => item.id === next);
            void ctx.setBotBinding(bindKey, next, thread ? (thread.name || thread.preview || "").slice(0, 40) : undefined);
          }}
          ariaLabel="绑定会话"
          options={[
            { value: "", label: "自动新会话" },
            ...(!boundInList && bound ? [{ value: bound.threadId, label: bound.title || `会话 ${bound.threadId.slice(0, 8)}` }] : []),
            ...threads.map((thread) => {
              const taken = takenIds.has(thread.id) && bound?.threadId !== thread.id;
              return {
                value: thread.id,
                label: `${(thread.name || thread.preview || thread.id.slice(0, 12)).slice(0, 30)} · ${fmtTime(thread.updatedAt ?? 0)}${taken ? "（已被机器人绑定）" : ""}`,
                disabled: taken,
              };
            }),
          ]}
        />
      </div>
    );
  };

  return (
    <SettingsDialog
      title={`机器人连接 · ${agent.name}`}
      hint="每个智能体独立配置机器人连接；飞书可多个成员各自一个机器人同群应答，其它渠道同一时间只连接一个机器人。"
      icon={<Link2 size={15} />}
      size="lg"
      onClose={onClose}
    >
      <div className="agent-bots-dialog" data-agent-id={agent.id}>
        {agent.engineIsCli ? (
          <p className="agent-bots-engine-note">
            提示：该智能体配置的 CLI 引擎（{agent.engineLabel || "CLI 引擎"}）不参与机器人对话；机器人对话由内置 Codex 引擎承载，并按「{agent.name}」的人设回复。
          </p>
        ) : null}

        {/* 首次连接的 6 位配对码与待审批请求：沿用原机器人面板，迁移后不丢能力 */}
        <div className="bot-pair-banner">
          <div className="bot-pair-main">
            <span className="bot-pair-label">首次连接配对码</span>
            <strong className="bot-pair-code" data-pair-code>{ctx.pairCode ? ctx.pairCode.replace(/(\d{3})(\d{3})/, "$1 $2") : "······"}</strong>
            <button type="button" className="remote-mini-btn" title="换一个配对码" onClick={() => void refreshWithReceipt((text: string) => ctx.showToast(text), "刷新配对码", rotatePairCode)}><RefreshCw size={12} />刷新</button>
          </div>
          <small className="bot-pair-hint">机器人首次对话时，在聊天里发这个 6 位码（5 分钟内有效）；收到「等待批准」后回到这里点允许。</small>
          {ctx.pairPending.length > 0 && (
            <div className="bot-pair-pending">
              {ctx.pairPending.map((request) => (
                <div className="remote-approve-row" key={request.rid} data-pair-row={request.rid}>
                  <div className="remote-approve-info"><strong>{request.name || "新设备"}</strong><small>等待电脑端批准</small></div>
                  <div className="remote-approve-actions">
                    <button type="button" className="remote-allow-btn" onClick={() => void approvePair(request.rid)}>允许</button>
                    <button type="button" className="remote-deny-btn" onClick={() => void denyPair(request.rid)}>拒绝</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bot-columns">
          <div className="bot-side">
            <button type="button" className="bot-new-btn" onClick={createBot}><Plus size={14} />新增机器人</button>
            <div className="bot-list">
              {agentBots.map((bot) => {
                const botState = botConnectionStateOf(bot, allBots, channelOnline);
                const botOnline = botConnectionIsOnline(botState);
                const channelMeta = BOT_CHANNELS.find((entry) => entry.id === normalizeBotChannel(bot.channel));
                return (
                  <button
                    type="button"
                    key={bot.id}
                    className={"bot-item " + (bot.id === selectedId ? "active" : "")}
                    onClick={() => setSelectedId(bot.id)}
                  >
                    <span className="bot-icon">{channelMeta?.icon ?? "🤖"}</span>
                    <span className="bot-item-main">
                      <strong>{bot.name}</strong>
                      <small>{botChannelLabel(bot.channel) || "未选择渠道"}</small>
                    </span>
                    <span className={"bot-conn " + (botOnline ? "on" : "")} title={botConnectionLabel(botState)}>
                      {botOnline ? "已连接" : botState === "occupied" ? "被占用" : bot.enabled ? "未连接" : "未启用"}
                    </span>
                  </button>
                );
              })}
              {!agentBots.length && <p className="muted">这个智能体还没有连接机器人，点上方「新增机器人」。</p>}
            </div>
            <p className="agent-bots-side-hint">这里只显示属于「{agent.name}」的机器人；其它智能体的机器人在各自卡片下管理，互不影响。</p>
          </div>

          <div className="bot-detail">
            {!selectedBot ? (
              <div className="bot-empty"><p className="muted">从左侧选择一个机器人，或新增一个。</p></div>
            ) : (
              <>
                <div className="bot-detail-head">
                  <strong>{selectedBot.name}</strong>
                  <div className="agent-bot-head-actions">
                    <button
                      type="button"
                      className="secondary-setting"
                      title="断开这个机器人的连接并清除凭据（不影响其它智能体）"
                      disabled={!selectedBot.enabled}
                      onClick={() => void disconnectBot(selectedBot)}
                    >
                      <Unplug size={12} />断开连接
                    </button>
                    <ToggleSwitch checked={selectedBot.enabled} onChange={() => toggleEnabled(selectedBot)} />
                  </div>
                </div>
                <p className={"bot-status-line" + (online ? " online" : "")}>{online ? "● 已连接" : selectedBot.enabled ? (state === "occupied" ? "● 渠道被占用" : "● 已启用") : "○ 未启用"}</p>

                {state === "occupied" && occupant ? (
                  <p className="agent-bots-warn">同一渠道同一时间只连接一个机器人：「{botChannelLabel(channel)}」已被「{agentLabelOf(occupant)}」的机器人「{occupant.name}」占用，当前机器人不会生效。请到对应智能体断开它，或断开后把本机器人改到其它渠道。</p>
                ) : null}

                {online ? (
                  <div className="bot-connected-card">
                    <span className="bot-connected-badge">✓ 已连接</span>
                    <div className="bot-connected-main">
                      <strong>{botChannelLabel(channel)}</strong>
                      <small>{channel === "wechat" ? "消息会实时回推到微信，无需重新扫码。换渠道请先断开连接。" : "该机器人已连接，无需重新扫码。换渠道请先断开连接。"}</small>
                    </div>
                  </div>
                ) : null}

                <div className="bot-detail-row">
                  <div><strong>名称</strong><small>只改当前智能体名下的这个机器人；最多 {NAME_MAX} 个字。</small></div>
                  <div className="agent-bots-rename">
                    <input
                      className="tg-token-input"
                      maxLength={NAME_MAX}
                      value={nameDraft}
                      aria-label="机器人名称"
                      onChange={(event) => setNameDraft(event.target.value)}
                      onKeyDown={(event) => { if (event.key === "Enter") saveName(selectedBot); }}
                    />
                    <button type="button" className="secondary-setting" disabled={!nameDraft.trim() || nameDraft.trim() === selectedBot.name} onClick={() => saveName(selectedBot)}>保存名称</button>
                  </div>
                </div>

                <div className="bot-detail-row">
                  <div>
                    <strong>连接渠道</strong>
                    <small>{selectedBot.enabled ? "当前机器人已启用：要换渠道请先「断开连接」或停用。" : "选择要连接的渠道；飞书支持每个成员各自一个机器人，其它渠道同一时间只允许一个启用中的机器人。"}</small>
                  </div>
                </div>
                <div className="bot-channel-grid">
                  {BOT_CHANNELS.map((entry) => {
                    const occ = channelOccupantFor(allBots, entry.id, selectedBot.id);
                    const picked = channel === entry.id;
                    const blocked = selectedBot.enabled || Boolean(occ);
                    return (
                      <button
                        type="button"
                        key={entry.id}
                        className={"bot-channel-opt" + (picked ? " picked" : "") + (blocked ? " disabled" : "")}
                        disabled={blocked}
                        title={occ ? `已被「${agentLabelOf(occ)}」的机器人「${occ.name}」占用` : selectedBot.enabled ? "已启用 / 已连接的机器人不能直接换渠道：请先断开连接" : entry.desc}
                        onClick={() => void selectChannel(selectedBot, entry.id)}
                      >
                        <strong>{entry.label}{entry.region ? <span className="bot-region">{entry.region}</span> : null}</strong>
                        <small>{occ ? `已被「${agentLabelOf(occ)}」占用` : entry.desc}</small>
                      </button>
                    );
                  })}
                </div>

                {channel && state !== "connected" && state !== "occupied" && !occupant ? (
                  <BotBindCard
                    key={`${selectedBot.id}:${channel}`}
                    bot={{ id: selectedBot.id, name: selectedBot.name, channel }}
                    onBound={(deviceName) => {
                      updateBot(selectedBot.id, { enabled: true });
                      /* 等网关真报 connected（最多 ~2s），否则「已连接」反馈会短暂显示成「已启用 · 未连接」。 */
                      void refreshChannels(botChannelStatusKeyOf(channel), 6);
                      ctx.showToast("机器人已连接", `「${selectedBot.name}」已通过 ${deviceName} 连接`);
                    }}
                  />
                ) : null}

                {renderBindingRow(selectedBot, channel)}

                <div className="bot-detail-row">
                  <div><strong>机器人回复粒度</strong><small>回复助手正文和文件变更，隐藏工具调用过程。</small></div>
                  <AppSelect
                    value={String(selectedBot.granularity ?? "standard")}
                    onChange={(value: string) => updateBot(selectedBot.id, { granularity: value })}
                    options={[{ value: "standard", label: "标准回复" }, { value: "concise", label: "简洁回复" }, { value: "verbose", label: "详细回复" }]}
                    className="bot-select"
                  />
                </div>
                <div className="bot-detail-row">
                  <div><strong>流式回复</strong><small>开启后 Telegram 改写同一条气泡、飞书发送流式卡片（正文打字机 + 思考/工具过程收进可展开的折叠面板）；微信 / 钉钉 / QQ 固定一轮一条干净汇总，不受此开关影响。</small></div>
                  <ToggleSwitch checked={botStream.enabled} onChange={(next) => ctx.updateBotStream({ ...botStream, enabled: next })} />
                </div>
                {botStream.enabled ? (
                  <>
                    <div className="bot-detail-row">
                      <div><strong>同步思考内容</strong><small>Telegram / 飞书生效：开启时模型的思考摘要实时呈现（飞书收进卡片折叠面板）；关闭则不推思考过程。</small></div>
                      <ToggleSwitch checked={botStream.thinking} onChange={(next) => ctx.updateBotStream({ ...botStream, thinking: next })} />
                    </div>
                    <div className="bot-detail-row">
                      <div><strong>同步工具内容</strong><small>Telegram / 飞书生效：开启时命令执行 / 工具调用过程实时呈现（飞书收进卡片折叠面板）；关闭则只推正文。</small></div>
                      <ToggleSwitch checked={botStream.tools} onChange={(next) => ctx.updateBotStream({ ...botStream, tools: next })} />
                    </div>
                  </>
                ) : null}
                <div className="bot-detail-row">
                  <div><strong>工作区访问范围</strong><small>这个机器人可以使用所有已配置的工作区。</small></div>
                  <AppSelect
                    value={String(selectedBot.scope ?? "all")}
                    onChange={(value: string) => updateBot(selectedBot.id, { scope: value })}
                    options={[{ value: "all", label: "所有工作区" }, { value: "current", label: "仅当前工作区" }]}
                    className="bot-select"
                  />
                </div>

                <div className="bot-delete-row">
                  <div><strong>删除机器人</strong><small>从当前智能体移除这个机器人；若渠道无其它启用中的机器人会同时断开连接并清除凭据。</small></div>
                  <button type="button" className="bot-delete-btn" onClick={() => void deleteBot(selectedBot)}><Trash2 size={13} />删除机器人</button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </SettingsDialog>
  );
}
