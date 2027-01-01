/**
 * im-gateways（09-21 架构改造：从 electron/main.ts 组合根按域拆出，纯搬迁）
 *
 * 搬出符号：微信/Telegram/飞书/钉钉/QQ/企微 Webhook 六个渠道网关的实例与流式 sink、
 *          渠道级追加预算（WEIXIN/TELEGRAM/FEISHU/DINGTALK/QQ_STREAM_BUDGET）、
 *          「对方正在输入…」控制、机器人会话绑定（weixin/telegram/channelBot 三张表 + 落盘读写）、
 *          渠道日志（channelLog / persistChannelLog / channelThreadChat）、QQ 被动回复上下文、
 *          渠道音频转写（transcodeToWav16k / resolveFfmpegPath / handleChannelAudioMessage）。
 *
 * 代码与原地逐字一致（仅顶部 import + 文件头注释 + 末尾 export 清单 + 末尾的 setWeixinGateway 访问器）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * ⛔ weixinGateway 是 `let` 且由 main 的 bindBoot 注入赋值 ⇒ 必须经 setWeixinGateway 访问器写
 *    （ESM 里 import 进来的绑定不可赋值，TS2632）。
 */
import path from "node:path";
import fs from "node:fs/promises";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { spawn } from "node:child_process";
import { app } from "electron";
import { plainTextForChannel } from "../channel-text";
import { feishuBotIdOfBindKey } from "../../src/lib/agent-bots.mjs";
import { readSecretJson } from "../secure-state";
import { DingtalkGateway } from "../im-gateway/dingtalk-gateway";
import { type FeishuCardAction, type FeishuCardActionReply, FeishuGateway } from "../feishu-gateway";
import { QqGateway } from "../qq-gateway";
import { TelegramGateway } from "../im-gateway/telegram-gateway";
import { WecomWebhookGateway } from "../im-gateway/wecom-webhook-gateway";
import { WeixinGateway } from "../weixin-gateway";
import { resolveFfmpegPath, toolsRoot } from "../toolchain";
import { type BotStreamBudget, BotStreamSession, type BotStreamParts, type BotStreamSink } from "../bot-stream";
import { FEISHU_CARD_ACTION_FEEDBACK, FEISHU_CARD_ACTION_FOLLOWUP, FEISHU_CARD_ACTION_STOP, buildFeishuFollowupElements, feishuCardActionsRow, feishuCardAnswerText, feishuCardPhaseSummary, feishuCardProcessText, feishuCardStatusText, feishuCardSummaryText, feishuCardToolsText, pickFeishuDoneReaction } from "../../src/lib/feishu-stream-card.mjs";
import { extractFollowups } from "../../src/lib/followup-suggestions.mjs";
import { handleChannelMessage, handleTelegramMessage, startChannelFollowupTurn } from "./im-inbound";
import { sendToWindow } from "./window-bus";
import { channelLogs, engineActiveTurnIds, server } from "../runtime-refs";
import { channelBot, voiceService } from "../main";
// ── 微信机器人：收消息 → Codex → 回复发回微信 ───────────────────
let weixinGateway: WeixinGateway | null = null;
const weixinBindings = new Map<string, string>(); // 微信用户 → Codex 线程

// ── 频道机器人流式回复（bot-stream）──────────────────────────
// threadId → 流式会话；turn/started 建，最终回复由会话发出（含流式关闭时的整段发送）
const botStreamSessions = new Map<string, BotStreamSession>();

// 渠道级追加预算（理由见 bot-stream.ts 的 BotStreamBudget 注释）：
//  · 微信：11-14 起改「一轮一条整段」（maxFlushes 0、sink 只给 send）。原因见 weixinStreamSink 注释：
//    分片追加会把「每 24h 10 条」的配额吃掉，导致收尾那条汇总发不出去（用户实测「断断续续 + 汇总不同步」）。
//    过程可见性交给「对方正在输入…」（不占配额）。
//  · Telegram：无配额限制（editMessageText 只改同一条），沿用原节流。
const WEIXIN_STREAM_BUDGET: BotStreamBudget = { maxFlushes: 0, flushIntervalMs: 3000, minChars: 0 };
const TELEGRAM_STREAM_BUDGET: BotStreamBudget = { maxFlushes: 40, flushIntervalMs: 1600, minChars: 0 };
//  · 飞书 / 钉钉 / QQ（11-04 审查统一口径）：**一轮只发一条干净正文**（maxFlushes 0 + sink 不给
//    append）。三条理由：① 三家的 append 都是把**未攒行的 delta** 直接发出去（微信有 carry 整行
//    缓冲，它们没有）⇒ 表格行/代码围栏被切在半行，转换正则匹配不上，半截竖线与未闭合围栏原样上手机；
//    ② 钉钉群 webhook 只能发新消息且限 20 条/分钟、QQ 被动回复每条消息上限 4 次 ⇒ 进度一开就吃掉
//    正文的配额；③ 用户 11-04 对照截图点名「桌面整齐、QQ 好乱」——纯文本渠道堆进度气泡本身就是乱源。
//    过程可见性留在桌面端（那边有完整实时视图）。
const FEISHU_STREAM_BUDGET: BotStreamBudget = { maxFlushes: 0, flushIntervalMs: 350, minChars: 60 };
const DINGTALK_STREAM_BUDGET: BotStreamBudget = { maxFlushes: 0, flushIntervalMs: 5000, minChars: 60 };
// 官方硬限制：被动消息**每条用户消息最多回复 4 次**（且 msg_seq 必须递增）。
// ⇒ QQ 关掉中间进度（maxFlushes 0，sink 也不提供 append），一条正文到位；微信/Telegram 没这个配额，不用照抄。
const QQ_STREAM_BUDGET: BotStreamBudget = { maxFlushes: 0, flushIntervalMs: 3000, minChars: 80 };

function weixinStreamSink(from: string): BotStreamSink {
  /* ⛔⛔ 11-14 用户实测（「汇总消息不同步、消息断断续续」）：微信 iLink 原来走**分片追加** ——
     每 1.5~3s 就把累积的一段按**新 client_id** 发成一条独立气泡（iLink 服务端按 client_id 去重，
     同一 id 连发只落第一条，没法真正把增量追加进同一气泡）。而 iLink 有「每用户消息 24h 最多 10 条」
     硬配额：一轮「5 碎片 + 1 收尾」就吃掉大半 ⇒ 几轮之后**收尾那条汇总直接发不出去**（正文丢失）。
     用户看到的正是「一条条断断续续、最后汇总没同步过来」。
     ⇒ 与 QQ/飞书/钉钉（11-04 已统一）同口径：**一轮只发一条干净最终正文**（纯文本排版），
       过程可见性交给「对方正在输入…」（不占配额）。iLink 的 sendmessage 默认 state=2 = 独立完整消息。
     ⛔ 微信是纯文本通道：发送前统一走 plainTextForChannel（iLink 不渲染 Markdown）。 */
  return {
    send: (full) => weixinGateway!.sendText(from, plainTextForChannel(full)),
  };
}

/** 「对方正在输入…」按 threadId 挂停止函数（回合结束/重开时调用） */
const weixinTypingStops = new Map<string, () => void>();
function startWeixinTyping(threadId: string, from: string) {
  stopWeixinTyping(threadId);
  if (!weixinGateway) return;
  try { weixinTypingStops.set(threadId, weixinGateway.beginTyping(from)); } catch { /* 尽力而为，失败不影响回复 */ }
}
function stopWeixinTyping(threadId: string) {
  const stop = weixinTypingStops.get(threadId);
  if (!stop) return;
  weixinTypingStops.delete(threadId);
  try { stop(); } catch { /* 忽略 */ }
}

/** 飞书 / 钉钉 / QQ 的 sink（09-18 接流式，11-04 审查统一为「一轮只发一条正文」）。
 *  三家都**不能编辑已发消息**，而 append 语义发的是未攒行的 delta ⇒ 表格行与代码围栏会被切在
 *  半行（微信 sink 有 carry 整行缓冲，这三家没有），加上钉钉 20 条/分、QQ 每条消息 4 次回复的
 *  硬配额 —— 进度一开就把正文的份占掉。所以这里**只暴露 send**：bot-stream 的 finish() 会落到
 *  `send(最终正文)`，一条干净答复到位（理由与判据见守卫【38】与 12av）。
 *  转换与微信一致：发送前统一过 plainTextForChannel（这三家也是纯文本消息类型）。 */
function feishuStreamSink(botId: string, chatId: string, threadId: string): BotStreamSink {
  /* 12-29 飞书新版流式回复（卡片 JSON 2.0 + CardKit，对齐豆包工作伙伴/AI 智能体样式）：
     · 顶行状态条 `status_md`：正在思考 → 正在调用工具 → 正在生成回复 → 已完成/已停止 · 用时 N 秒；
     · 过程（思考/工具）进折叠面板 `process_panel`（默认收起）；
     · 正文进 `answer_md`，由飞书客户端打字机渲染；
     · 底部免责声明 + 按钮行 `actions_row`（⏹ 停止生成 + 👍 有帮助 / 👎 没帮助，回调 value 带 threadId）；
     · 聊天列表预览（summary）随阶段更新、收尾改写正文摘要；收尾把按钮行的停止键换成仅反馈按钮；
     · 卡片创建/更新失败（如应用没开 cardkit:card:write 权限）→ 自动降级为原来的纯文本正文。
     ⛔ sequence 必须严格递增；收尾必须把 streaming_mode 关掉 + 写最终摘要（否则列表一直显示生成中/旧摘要）。 */
  const feishuGateway = feishuGatewayOf(botId);
  let cardId = "";
  let replyMessageId = "";
  let seq = 0;
  let failed = false;
  let doneReacted = false;
  let lastStatus = feishuCardStatusText("thinking", { running: true });
  let lastProcess = feishuCardProcessText("");
  let lastTools = feishuCardToolsText([]);
  let lastAnswer = "…";
  let lastSummary = feishuCardPhaseSummary("thinking");
  let summaryUpdateDeferred = false; // 摘要中途更新失败不再反复试；收尾关流式时仍会写最终摘要
  let sink: BotStreamSink;
  const elements = feishuGateway.cardElementIds();
  /* 结束在回复消息下加一个完成表情（按任务难度挑：简单任务恒 DONE，复杂任务从飞书表情池随机，DONE 占比最高；
     一张卡片/一条消息只加一次；失败只记日志不影响回复）。 */
  const reactDone = async (messageId?: string, parts?: Partial<BotStreamParts>) => {
    const target = String(messageId ?? replyMessageId ?? "");
    if (!target || doneReacted) return;
    doneReacted = true;
    const emoji = pickFeishuDoneReaction(parts ?? {});
    try {
      await feishuGateway.addReaction(target, emoji);
    } catch (error) {
      sink.onError?.(`添加完成表情回应 ${emoji}（忽略）`, error);
    }
  };
  /* 纯文本降级：剥掉末尾 ```followups 围栏；有追问建议就附成纯文字列表（无按钮可点时也有内容）。 */
  const plainBody = (raw: string): string => {
    const parsed = extractFollowups(String(raw ?? ""));
    const body = parsed.text.trim();
    if (!parsed.suggestions.length) return body;
    return `${body}\n\n💡 你可以继续问：\n${parsed.suggestions.map((item, index) => `${index + 1}. ${item}`).join("\n")}`;
  };
  const sendPlain = async (full: string, parts?: Partial<BotStreamParts>): Promise<void> => {
    const messageId = await feishuGateway.sendMessage(chatId, plainTextForChannel(plainBody(full)));
    await reactDone(messageId, parts ?? { answer: full });
  };
  const ensureCard = async (): Promise<boolean> => {
    if (cardId) return true;
    if (failed) return false;
    try {
      const created = await feishuGateway.createStreamingCard(chatId, undefined, threadId);
      cardId = created.cardId;
      replyMessageId = created.messageId;
      return true;
    } catch (error) {
      failed = true;
      sink.onError?.("流式卡片创建（已改用纯文本）", error);
      return false;
    }
  };
  const sync = async (parts: BotStreamParts, running: boolean): Promise<boolean> => {
    if (!(await ensureCard())) return false;
    try {
      const phase = parts.phase ?? "thinking";
      const elapsedMs = Number(parts.elapsedMs ?? 0);
      const stopped = Boolean(parts.stopped);
      const nextStatus = feishuCardStatusText(phase, { running, stopped, elapsedMs, process: parts.process });
      const nextProcess = feishuCardProcessText(parts.process);
      const nextTools = feishuCardToolsText(parts.tools ?? []);
      const nextAnswer = feishuCardAnswerText(parts.answer, { running, stopped });
      if (nextStatus !== lastStatus) {
        seq += 1;
        await feishuGateway.updateCardText(cardId, elements.status, nextStatus, seq);
        lastStatus = nextStatus;
      }
      if (nextProcess !== lastProcess) {
        seq += 1;
        await feishuGateway.updateCardText(cardId, elements.process, nextProcess, seq);
        lastProcess = nextProcess;
      }
      if (nextTools !== lastTools) {
        seq += 1;
        await feishuGateway.updateCardText(cardId, elements.tools, nextTools, seq);
        lastTools = nextTools;
      }
      if (nextAnswer !== lastAnswer) {
        seq += 1;
        await feishuGateway.updateCardText(cardId, elements.answer, nextAnswer, seq);
        lastAnswer = nextAnswer;
      }
      /* 流式中同步聊天列表预览（正在思考 / 调用工具 / 生成回复）：不打开会话也看得出在做什么。 */
      if (running && !summaryUpdateDeferred) {
        const wantSummary = feishuCardPhaseSummary(phase);
        if (wantSummary !== lastSummary) {
          try {
            seq += 1;
            await feishuGateway.updateCardSummary(cardId, wantSummary, seq);
            lastSummary = wantSummary;
          } catch (error) {
            summaryUpdateDeferred = true;
            sink.onError?.("更新飞书卡片摘要（忽略，收尾仍会写最终摘要）", error);
          }
        }
      }
      return true;
    } catch (error) {
      failed = true;
      sink.onError?.("流式卡片更新（收尾改用纯文本）", error);
      return false;
    }
  };
  const closeStreaming = async (summary?: string) => {
    if (!cardId) return;
    try {
      seq += 1;
      await feishuGateway.setCardStreaming(cardId, false, seq, summary);
    } catch (error) {
      /* ⛔ 不再静默吞掉：关闭流式/写摘要失败会让飞书聊天列表一直停在「正在思考…」，必须留痕。 */
      sink.onError?.("关闭飞书卡片流式状态", error);
    }
  };
  const swapActionsAfterFinish = async () => {
    if (!cardId) return;
    try {
      seq += 1;
      await feishuGateway.updateCardElement(cardId, elements.actions, feishuCardActionsRow({ threadId, running: false }), seq);
    } catch (error) {
      /* 只影响「停止生成」按钮是否还在：流式已关、正文已定稿，失败不阻塞收尾。 */
      sink.onError?.("收尾更新飞书卡片按钮（忽略）", error);
    }
  };
  /* 收尾把「继续追问」按钮追加到按钮行之前（模型在答复末尾输出了 ```followups 围栏才有）。 */
  const addFollowupButtons = async (suggestions: string[]) => {
    if (!cardId) return;
    const followupElements = buildFeishuFollowupElements({ threadId, suggestions });
    if (!followupElements.length) return;
    try {
      seq += 1;
      await feishuGateway.createCardElements(cardId, followupElements, seq, elements.actions);
    } catch (error) {
      sink.onError?.("追加追问建议按钮（忽略）", error);
    }
  };
  const summaryOf = (parts: { process?: string; answer?: string; stopped?: boolean }) => {
    const cleanAnswer = extractFollowups(String(parts.answer ?? "")).text;
    const basis = cleanAnswer || String(parts.process ?? "");
    const text = feishuCardSummaryText(basis, { running: false });
    return parts.stopped && !basis.trim() ? "已停止生成" : text;
  };
  sink = {
    replaceParts: (parts) => sync(parts, true),
    finalizeParts: async (parts) => {
      const summary = summaryOf(parts);
      if (failed || !cardId) {
        /* 卡片中途更新失败：先关掉流式模式（否则客户端聊天列表一直显示「生成中...」），再补发纯文本。 */
        if (cardId) await closeStreaming(summary);
        const fallback = String(parts.answer || parts.process || "").trim();
        if (fallback) await sendPlain(fallback, parts);
        return;
      }
      const ok = await sync(parts, false);
      if (!ok) {
        await closeStreaming(summary);
        const fallback = String(parts.answer || parts.process || "").trim();
        if (fallback) await sendPlain(fallback, parts);
        return;
      }
      await closeStreaming(summary);
      await swapActionsAfterFinish();
      const parsed = extractFollowups(String(parts.answer ?? ""));
      if (parsed.suggestions.length) await addFollowupButtons(parsed.suggestions);
      await reactDone(undefined, parts);
      channelLog("info", `feishu 流式卡片已收尾（${String(parts.answer || "").length} 字${parts.stopped ? "，已手动停止" : ""}${parsed.suggestions.length ? `，追问建议 ${parsed.suggestions.length} 条` : ""}）`);
    },
    send: (full) => sendPlain(full),
  };
  return sink;
}
function dingtalkStreamSink(chatId: string): BotStreamSink {
  return { send: (full) => dingtalkGateway.sendMessage(chatId, plainTextForChannel(full)) };
}
function qqStreamSink(chatId: string): BotStreamSink {
  // ctx 逐条现取：QQ 的被动回复凭据随每条入站消息刷新（msg_id 5 分钟内有效），
  // 闭包捕获旧 ctx 会在长任务里过期 —— 取不到就直接抛，交给 bot-stream 的降级逻辑。
  const send = (text: string) => {
    const ctx = qqReplyContexts.get(chatId);
    if (!ctx) throw new Error("缺少被动回复上下文（msg_id 已过期），请重新 @机器人");
    return qqGateway.sendMessage(chatId, plainTextForChannel(text), ctx);
  };
  // ⛔ QQ 故意**只留一次性发送**（不给 append / finalizeAppend）⇒ bot-stream 的 finish() 落到
  //    `send(最终正文)`，用户收到一条干净答复。三条理由（11-04 用户截图「QQ 好乱」逐条实测）：
  //  ① 纯文本消息不能编辑气泡，进度只能堆成多条；
  //  ② 官方「被动消息每条用户消息最多回复 4 次」，进度占掉就没正文的份；
  //  ③ 进度是按时间切的，一定会把 Markdown 从中间切断 —— 实测出现单独一条「**今晚」（半截粗体）
  //     和一条「···」，思考稿也混在正文里一起发了过去。
  //  进度留在桌面端看（那边有完整实时视图）。
  return { send: (full) => send(full) };
}

function telegramStreamSink(chatId: number): BotStreamSink {
  // 与微信同理（09-18 用户问「其他渠道是不是一样」）：Telegram 这里**没有 parse_mode**，
  // Markdown 也是原样显示（`**粗体**`、`| 表格 |`），且 Telegram 本身不渲染表格 →
  // 同样先过 plainTextForChannel，三个发送点全带。
  let messageId: number | null = null;
  return {
    replace: async (full) => {
      const text = plainTextForChannel(full);
      if (messageId == null) {
        messageId = await telegramGateway.streamBegin(chatId, text.slice(0, 3800));
        return messageId != null;
      }
      return telegramGateway.streamEdit(chatId, messageId, text.slice(0, 3800));
    },
    finalizeReplace: async (full) => {
      const text = plainTextForChannel(full);
      if (messageId != null) {
        const head = text.slice(0, 4000);
        const ok = await telegramGateway.streamEdit(chatId, messageId, head).catch(() => false);
        if (!ok) await telegramGateway.sendText(chatId, head).catch(() => undefined);
        const rest = text.slice(4000);
        if (rest) await telegramGateway.sendText(chatId, rest).catch(() => undefined);
      } else if (text) await telegramGateway.sendText(chatId, text).catch(() => undefined);
    },
    send: (full) => telegramGateway.sendText(chatId, plainTextForChannel(full)),
  };
}

/** 某会话该用哪套流式方案：Telegram 用 replace 语义；微信 iLink 用 append + 严格预算。
 *  返回 null = 该会话不是渠道会话（渲染层自己的会话，不需要回推）。 */
/** ⛔ 流式会话的发送**成功与失败都要回写渠道日志**：sink 直接调各网关 sendMessage，绕过了
 *  im-inbound 的 reply()（那边才有日志）。两个盲区都是这周实测踩出来的：
 *  · 失败被吞 —— 官方对重复 msg_id+msg_seq 回 HTTP 200、不抛错也不落地，日志一片空白，
 *    用户报「正文永远不到」时无从定性；
 *  · 成功没行 —— 正文改走 sink 直发后，日志停在「已交给会话（回合开始）」再无下文，
 *    和「没反应」长得一模一样（11-04 自查抓到自己刚制造的盲区）。 */
function withStreamErrorLog(channel: string, sink: BotStreamSink): BotStreamSink {
  sink.onError = (where, error) => channelLog("error", `${channel} 流式${where}失败：${String((error as any)?.message ?? error).slice(0, 200)}`);
  const sendOnce = sink.send;
  sink.send = async (fullText: string) => {
    await sendOnce(fullText);
    channelLog("info", `${channel} 正文已发送（${fullText.length} 字）`);
  };
  return sink;
}

function botStreamPlanFor(threadId: string): { sink: BotStreamSink; budget: BotStreamBudget; typingFrom?: string } | null {
  const tgChat = telegramBindings.get(threadId);
  if (tgChat != null) return { sink: withStreamErrorLog("telegram", telegramStreamSink(tgChat)), budget: TELEGRAM_STREAM_BUDGET };
  // ⛔ 先认「这条线程是谁发起的」：渠道级绑定下所有微信用户共用一个 thread，
  //    只按 weixinBindings 反查会拿到别人的 from ⇒ 甲的问题回给乙（11-04 审查）
  const wxInitiator = weixinThreadChat.get(threadId);
  if (wxInitiator) return { sink: withStreamErrorLog("微信", weixinStreamSink(wxInitiator)), budget: WEIXIN_STREAM_BUDGET, typingFrom: wxInitiator };
  for (const [user, bound] of weixinBindings) {
    if (bound !== threadId) continue;
    // ⛔ 键前缀区分渠道：飞书/钉钉/QQ 也用同一张绑定表（fs:/dd:/qq:），不加这个过滤
    //    它们会被微信分支截胡 → 用微信网关去发飞书消息（09-18 加三渠道流式时差点踩）。
    if (/^(tg|fs|dd|qq|wecom):/.test(user)) continue;
    return { sink: withStreamErrorLog("微信", weixinStreamSink(user)), budget: WEIXIN_STREAM_BUDGET, typingFrom: user };
  }
  // 飞书（按机器人分键 feishu:<botId>）/ 钉钉 / QQ：绑定表存 threadId，
  // 聊天 ID 在回合发起时记进 channelThreadChat（回复凭据随之刷新）。
  for (const [key, binding] of Object.entries(channelBotBindings)) {
    if (!binding || binding.threadId !== threadId) continue;
    const chatId = channelThreadChat.get(threadId);
    if (!chatId) continue;
    if (key === "feishu" || key.startsWith("feishu:")) {
      const botId = feishuBotIdOfBindKey(key) || "default";
      return { sink: withStreamErrorLog("feishu", feishuStreamSink(botId, chatId, threadId)), budget: FEISHU_STREAM_BUDGET };
    }
    if (key === "dingtalk") return { sink: withStreamErrorLog("dingtalk", dingtalkStreamSink(chatId)), budget: DINGTALK_STREAM_BUDGET };
    if (key === "qq" && qqReplyContexts.has(chatId)) return { sink: withStreamErrorLog("qq", qqStreamSink(chatId)), budget: QQ_STREAM_BUDGET };
  }
  return null;
}

// ── 频道机器人会话绑定（持久化）────────────────────────────────
// 渠道级绑定：机器人后续消息固定在选定会话中继续（UI 可选老会话/解绑重开）。
// 存 userData/bot-bindings.json；查找优先级：渠道绑定 > per-user 内存绑定。
// 新会话自动写入渠道绑定——顺带修了重启丢绑定（原内存绑定重启即丢，每次重启都开新会话）。
type BotChannelBinding = { threadId: string; title: string; updatedAt: number };
// ⛔ 这两个路径不能写成模块顶层 const（09-22 code review 抓出）：本模块在 main.ts 的 **import 期**求值，
//    而 `app.setPath("userData", …)` 是 main.ts 的**模块体语句**（编译产物里 require 在前、setPath 在后）
//    ⇒ 顶层求值拿到默认 userData `%APPDATA%\<package.json name>`，而应用真正用的是 setPath 之后的
//    `%APPDATA%\Codex Harness Desktop` ⇒ 机器人绑定 / bots.json 会写进另一个目录。
//    惰性求值（与 electron/personalization.ts 的既有约定一致）。
function botBindingsFile(): string {
  return path.join(app.getPath("userData"), "bot-bindings.json");
}
// 渠道键：wechat / telegram 为历史双键；feishu / dingtalk / qq 为 09-09 新增真实网关渠道；
// 12-31 起飞书按机器人分键 `feishu:<botId>`（同群多成员各自会话不串台），老键 `feishu` 兼容留存。
const channelBotBindings: Record<string, BotChannelBinding | null> = { wechat: null, telegram: null, feishu: null, dingtalk: null, qq: null };
let botBindingsLoaded = false;

async function loadBotBindings() {
  if (botBindingsLoaded) return;
  botBindingsLoaded = true;
  try {
    const raw = JSON.parse(await fs.readFile(botBindingsFile(), "utf8"));
    for (const key of Object.keys(raw ?? {})) {
      const b = raw[key];
      if (b?.threadId) channelBotBindings[key] = { threadId: String(b.threadId), title: String(b.title ?? ""), updatedAt: Number(b.updatedAt ?? 0) };
    }
  } catch { /* 无绑定文件 */ }
}

async function writeBotBindings() {
  try { await fs.writeFile(botBindingsFile(), JSON.stringify({ ...channelBotBindings }, null, 2), "utf8"); } catch { /* 忽略 */ }
}


// ── 机器人档案持久化（09-13）：此前机器人列表只存渲染层 localStorage —— 清缓存/换实例
// 就整单丢失（用户实丢过一次，配对/绑定记录都在 userData 而档案没了）。迁到 userData/bots.json，
// 与 botBindings / bot-pairing 同层。localStorage 旧数据由渲染层启动时上交迁移（见 App.tsx）。
function botsFile(): string {
  return path.join(app.getPath("userData"), "bots.json");
}



// ── 微信机器人 IPC ───────────────────────────────────────────
// 取消扫码：停止前端轮询由渲染层 clearInterval 完成；网关若有 cancelLogin 则一并调用（回到未连接态）
// 各渠道真实连接状态（机器人列表圆点用）

const telegramGateway = new TelegramGateway({
  onMessage: (message) => void handleTelegramMessage(message),
  // ⛔ 必须走 channelLog（含 persistChannelLog）：旧写法只推内存与窗口事件，Telegram 的
  //    「token 被撤 / 409 双实例轮询冲突 / sendMessage 被拒」只活 50 条且窗口没开就丢 ——
  //    用户报「Telegram 没反应」时无从查起（微信 09-12 事故后统一落盘，这里当时漏了）。
  log: channelLog,
});
const telegramBindings = new Map<string, number>();
/** 微信：threadId → 发起这条会话的 from。
 *  ⛔ 光靠 weixinBindings（from→thread）反查会串台：渠道级绑定让所有用户共用同一个 thread 时，
 *  Map 里第一个匹配的键是谁全看插入顺序 ⇒ 甲的答复发给乙（11-04 审查抓出）。
 *  发起回合的那条入站消息才是权威，所以在发起处记一份、反查时优先用它。 */
const weixinThreadChat = new Map<string, string>();

// ── 新增渠道（飞书/钉钉/QQ/企微Webhook）：统一走 handleChannelMessage 管线 ──
function channelLog(level: "info" | "error", message: string) {
  channelLogs.push({ at: Date.now(), level, message });
  persistChannelLog(level, message);
  sendToWindow("channel-bot:event", { level, message, at: Date.now(), status: channelBot.status() });
}

/** 渠道网关日志统一落盘（1MB 轮转 .old）：token 失效/发送失败这类事故只存在内存和 UI
 *  事件里时，窗口没开就丢——「消息没同步」类问题排查全靠它（09-12 微信事故教训）。 */
function persistChannelLog(level: "info" | "error", message: string) {
  try {
    const logFile = path.join(app.getPath("userData"), "channel-logs", "gateway.log");
    if (!existsSync(logFile) || statSync(logFile).size > 1024 * 1024) {
      mkdirSync(path.dirname(logFile), { recursive: true });
      if (existsSync(logFile)) renameSync(logFile, logFile.replace(/\.log$/, ".old"));
    }
    appendFileSync(logFile, `[${new Date().toISOString()}] [${level}] ${message}\n`, "utf8");
  } catch { /* 日志落盘失败不影响主流程 */ }
}

/** 停止渠道回合（飞书卡片「停止生成」用）：与桌面端 interruptThread 同口径 ——
 *  引擎要求带 turnId，报「expected active turn id X but found Y」时按 Y 重试一次。 */
async function interruptChannelTurn(threadId: string, turnId: string): Promise<void> {
  try {
    await server.request("turn/interrupt", { threadId, turnId });
  } catch (error: any) {
    const found = String(error?.message ?? "").match(/but found ([0-9a-f-]{8,64})/i);
    if (!found) throw error;
    await server.request("turn/interrupt", { threadId, turnId: found[1] });
  }
}

/** 飞书卡片反馈落盘（append-only JSONL，data 目录；失败不影响点击回显）。 */
async function recordFeishuFeedback(entry: { threadId: string; kind: "up" | "down"; operatorId: string; messageId: string }): Promise<void> {
  try {
    const file = path.join(app.getPath("userData"), "feishu-feedback.jsonl");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.appendFile(file, `${JSON.stringify({ ...entry, at: Date.now() })}\n`, "utf8");
  } catch { /* 反馈落盘失败不影响交互 */ }
}

/** 飞书卡片追问按钮已发送记录（`messageId:question`），同一按钮重复点击不重复起回合。 */
const followupHandled = new Set<string>();

/** 飞书卡片按钮回调分发（card.action.trigger，长连接）：停止生成 / 👍 / 👎 / 继续追问。
 *  ⛔ 必须在 3 秒内返回 toast（超时飞书客户端报 200341）；停止请求本身很快，失败也只回 toast 不抛。 */
async function handleFeishuCardAction(action: FeishuCardAction): Promise<FeishuCardActionReply> {
  if (action.kind === FEISHU_CARD_ACTION_STOP) {
    const threadId = action.threadId;
    if (!threadId) return { toast: { type: "warning", content: "这张卡片没有关联会话，无法停止" } };
    const active = [...engineActiveTurnIds.entries()].find(([, owner]) => owner === threadId);
    if (!active) return { toast: { type: "info", content: "当前没有正在生成的回复" } };
    /* 先标记再中断：turn/interrupted 回来时流式会话据此走「已手动停止」文案与状态条。 */
    botStreamSessions.get(threadId)?.markStopRequested();
    try {
      await interruptChannelTurn(threadId, active[0]);
      channelLog("info", `飞书卡片点击「停止生成」（操作人 ${action.operatorId.slice(0, 12) || "未知"}）`);
      return { toast: { type: "success", content: "已停止生成" } };
    } catch (error: any) {
      return { toast: { type: "error", content: `停止失败：${String(error?.message ?? error).slice(0, 60)}` } };
    }
  }
  if (action.kind === FEISHU_CARD_ACTION_FEEDBACK) {
    const kind = action.kindDetail === "down" ? "down" : "up";
    await recordFeishuFeedback({ threadId: action.threadId, kind, operatorId: action.operatorId, messageId: action.messageId });
    channelLog("info", `飞书卡片反馈：${kind === "up" ? "👍 有帮助" : "👎 没帮助"}（操作人 ${action.operatorId.slice(0, 12) || "未知"}）`);
    return { toast: { type: "success", content: kind === "up" ? "感谢反馈 👍" : "已记录，我们会继续改进" } };
  }
  if (action.kind === FEISHU_CARD_ACTION_FOLLOWUP) {
    const question = String(action.value.question ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!action.threadId || !question) return { toast: { type: "warning", content: "这条追问已失效，请直接发消息" } };
    /* 同一张卡片上同一条追问只触发一次（按钮点完还在，防重复起多个回合）。 */
    const followupKey = `${action.messageId}:${question}`;
    if (followupHandled.has(followupKey)) return { toast: { type: "info", content: "这条追问已经发送过了" } };
    followupHandled.add(followupKey);
    if (followupHandled.size > 500) followupHandled.clear();
    const started = await startChannelFollowupTurn(action.threadId, question, action.chatId);
    if (!started.ok) {
      followupHandled.delete(followupKey);
      return { toast: { type: "warning", content: started.error || "追问发送失败，请重试" } };
    }
    channelLog("info", `飞书卡片追问建议已发送：${question.slice(0, 30)}`);
    return { toast: { type: "success", content: "已发送追问" } };
  }
  return { toast: { type: "info", content: "已收到" } };
}

/* ── 飞书机器人池（12-31）：每个成员各自一个飞书机器人（各自应用/长连接）同群应答 ──
 *  ⛔ 旧实现是模块级单例 + 固定 feishu-account.json ⇒ 一进程只能连一个飞书应用，第二个成员的机器人连不上。
 *  现在按 botId（bots.json 的机器人卡片 id）惰性建实例；`default` 仍走老凭据文件（兼容既有连接）。 */
const feishuGateways = new Map<string, FeishuGateway>();

/** 取（或惰性创建）某飞书机器人的网关实例；botId 缺省 = `default`（老单机器人）。 */
export function feishuGatewayOf(botId?: string): FeishuGateway {
  const id = String(botId ?? "").trim() || "default";
  let gw = feishuGateways.get(id);
  if (!gw) {
    gw = new FeishuGateway({
      botId: id,
      onMessage: (message) => void handleChannelMessage("feishu", message.from, message.chatId, message.text, message.messageId, id, { fromApp: Boolean(message.fromApp), chatType: String(message.chatType ?? "") }),
      onAudio: (message) => void handleChannelAudioMessage(message, id, String(message.chatType ?? "")),
      onCardAction: handleFeishuCardAction,
      log: (level, message) => channelLog(level, id === "default" ? message : `[${id.slice(0, 8)}] ${message}`),
    });
    feishuGateways.set(id, gw);
  }
  return gw;
}

/** 各飞书机器人连接态（botId → 是否已连接）：channels:status 的 `feishu:<botId>` 键来源。 */
export function feishuBotOnlineMap(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [id, gw] of feishuGateways) out[id] = gw.hasSession();
  return out;
}

/** 启动时恢复所有飞书机器人长连接：读 bots.json 里启用中的飞书机器人逐个 resume；
 *  一个启用的都没有才按老行为恢复 default。只有一个启用飞书 bot 且没有自己的凭据文件时，
 *  认领老的 feishu-account.json（升级迁移一次，之后写入 feishu-bots/<botId>.json）。 */
export async function resumeFeishuBots(): Promise<void> {
  let feishuIds: string[] = [];
  try {
    const raw: any = JSON.parse(await fs.readFile(botsFile(), "utf8"));
    if (Array.isArray(raw)) feishuIds = raw.filter((b: any) => b && b.enabled && String(b.channel ?? "") === "feishu" && b.id).map((b: any) => String(b.id));
  } catch { /* 无 bots.json：按老行为 */ }
  if (!feishuIds.length) { void feishuGatewayOf("default").resume().catch(() => undefined); return; }
  for (const id of [...new Set(feishuIds)]) {
    const gw = feishuGatewayOf(id);
    const ok = await gw.resume().catch(() => false);
    if (ok || feishuIds.length !== 1) continue;
    try {
      const legacy: any = readSecretJson(path.join(app.getPath("userData"), "feishu-account.json"));
      if (legacy?.appId && legacy?.appSecret) await gw.connect(String(legacy.appId), String(legacy.appSecret)).catch(() => undefined);
    } catch { /* 没有老凭据：等用户重新连接 */ }
  }
}

/* 会话线程 → 飞书机器人 id（卡片回调/追问按钮按 threadId 反查该用哪个网关）。 */
const threadFeishuBot = new Map<string, string>();
/** 记「这条线程由哪个飞书机器人发起」（入站回合发起处调用）。 */
export function setThreadFeishuBot(threadId: string, botId: string): void {
  if (threadId) threadFeishuBot.set(threadId, String(botId || "default"));
}
/** 反查某线程属于哪个飞书机器人：内存表优先，其次扫 bot-bindings 的 `feishu:<botId>` 键，兜底 default。 */
export function feishuBotOfThread(threadId: string): string {
  const hit = threadFeishuBot.get(threadId);
  if (hit) return hit;
  for (const [key, binding] of Object.entries(channelBotBindings)) {
    if (binding?.threadId !== threadId) continue;
    if (key === "feishu" || key.startsWith("feishu:")) return feishuBotIdOfBindKey(key) || "default";
  }
  return "default";
}

/* ffmpeg 路径解析已抽到 electron/toolchain.ts 的 resolveFfmpegPath（09-29：视频合并也要用，
   两处私有实现必然漂移）。保留原 mac 适配结论的注记在那份实现里。 */

/** 把渠道语音（飞书 opus / 其它）归一成 16k 单声道 PCM wav，供 sherpa ASR 直接吃。 */
async function transcodeToWav16k(inputPath: string): Promise<string> {
  const outPath = inputPath.replace(/\.[^.]+$/, "") + "-16k.wav";
  await new Promise<void>((resolve, reject) => {
    const child = spawn(resolveFfmpegPath(), ["-y", "-i", inputPath, "-ar", "16000", "-ac", "1", "-f", "wav", outPath], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 退出码 ${code}：${stderr.slice(-200)}`))));
    child.on("error", (error) => reject(new Error(`ffmpeg 不可用（请在开发工具页下载 FFmpeg）：${error.message}`)));
  });
  return outPath;
}

/** 渠道语音消息管线：转写成功后与普通文本消息走同一条路（会话绑定/回复机制全部复用）。 */
async function handleChannelAudioMessage(message: { from: string; chatId: string; messageId: string; fileKey: string; replyHint: string }, botId = "default", chatType = "") {
  const feishuGateway = feishuGatewayOf(botId);
  try {
    await feishuGateway.sendMessage(message.chatId, "🎤 收到语音，正在转写…");
    const rawPath = await feishuGateway.downloadAudio(message.messageId, message.fileKey);
    let wavPath = "";
    try {
      wavPath = await transcodeToWav16k(rawPath);
    } catch (error: any) {
      await feishuGateway.sendMessage(message.chatId, `⚠️ ${error.message}`);
      return;
    } finally {
      await fs.rm(rawPath, { force: true }).catch(() => undefined);
    }
    const result = await voiceService.transcribeAudioFile(wavPath);
    await fs.rm(wavPath, { force: true }).catch(() => undefined);
    if (!result.ok) {
      await feishuGateway.sendMessage(message.chatId, `⚠️ 语音转写失败：${result.error ?? ""}`);
      return;
    }
    const text = String(result.text ?? "").trim();
    if (!text) {
      await feishuGateway.sendMessage(message.chatId, "⚠️ 语音转写结果为空，请靠近麦克风再说一遍");
      return;
    }
    await handleChannelMessage("feishu", message.from, message.chatId, text, undefined, botId, { chatType });
  } catch (error: any) {
    await feishuGateway.sendMessage(message.chatId, `⚠️ 语音处理失败：${error?.message ?? error}`).catch(() => undefined);
  }
}
const dingtalkGateway = new DingtalkGateway({
  onMessage: (message) => void handleChannelMessage("dingtalk", message.from, message.chatId, message.text),
  log: channelLog,
});
const qqGateway = new QqGateway({
  onMessage: (message) => { recordQqContext(message.from, message.chatId, message.msgId, message.scene); void handleChannelMessage("qq", message.from, message.chatId, message.text); },
  log: channelLog,
});
const wecomWebhookGateway = new WecomWebhookGateway({ log: channelLog });
// 飞书/钉钉/QQ 的流式回复目标：threadId → chatId（回合发起时记录，见 handleChannelMessage）
const channelThreadChat = new Map<string, string>();
// QQ 回复需要 msgId + scene（被动回复机制），与 chatId 一起缓存
const qqReplyContexts = new Map<string, { msgId: string; scene: "group" | "c2c"; at: number }>();

/** 飞书/钉钉/QQ 通用消息管线（与微信/Telegram 同语义）：绑定会话 > per-user 绑定 > 新建 */
const qqLastMsgId = new Map<string, string>();
const qqLastScene = new Map<string, "group" | "c2c">();
// QQ 被动回复上下文：gateway onMessage 包装层先记录（msgId/scene 5 分钟有效）
function recordQqContext(from: string, chatId: string, msgId: string, scene: "group" | "c2c") {
  qqLastMsgId.set(from, msgId);
  qqLastScene.set(from, scene);
  qqReplyContexts.set(chatId, { msgId, scene, at: Date.now() });
}

// QQ 官方扫码连接：桌面出二维码 → 手机 QQ（开放平台管理者账号）扫码确认 → 官方回传凭据 → 复用 qqGateway.connect
// 注意：扫码授权会重置该机器人的 AppSecret（腾讯规则），UI 文案已提示
// 飞书官方扫码连接（Device Authorization Flow，复刻 ZCode）：扫码 → 飞书自动建应用并授权 → 凭据回传 → 复用 feishuGateway.connect

// ponytail 技能包开关（写代码模式）：off 时钩子静默跳过，full 时注入精简工程规则
/** 渠道会话上下文超限 ⇒ 解除该渠道的会话绑定（下一条消息自动开新会话）。
 *  ⛔ 只清「绑定 + 本线程的按用户缓存」，**不删会话本身**（用户可能还想在桌面端翻记录）。
 *  ⛔ 这是渠道侧唯一能做的自救：会话是长期复用的，超限后每轮都会被上游拒；
 *     换一条新会话立刻恢复（引擎的自动压缩按标称窗口算，供应商实际限得更小时来不及压）。
 *  返回被解除的渠道名（空串 = 这个 thread 不属于任何渠道绑定）。 */
function rotateChannelThreadOnOverflow(threadId: string): string {
  const tid = String(threadId ?? "");
  if (!tid) return "";
  let hit = "";
  for (const key of Object.keys(channelBotBindings)) {
    if (String(channelBotBindings[key]?.threadId ?? "") === tid) {
      channelBotBindings[key] = null;
      hit = key;
    }
  }
  if (!hit) return "";
  for (const [from, id] of [...weixinBindings]) if (id === tid) weixinBindings.delete(from);
  for (const [id] of [...weixinThreadChat]) if (id === tid) weixinThreadChat.delete(id);
  for (const [id] of [...telegramBindings]) if (id === tid) telegramBindings.delete(id);
  for (const [id] of [...channelThreadChat]) if (id === tid) channelThreadChat.delete(id);
  void writeBotBindings();
  channelLog("info", `${hit} 会话上下文超限 ⇒ 已解除绑定，下一条消息自动开新会话`);
  return hit;
}

/* 换会话时的「上一段上下文」交接（11-08）：压缩救不回来时才换会话，换之前把最近几轮
   摘要带进新会话，用户不用从头解释（历史原件仍在旧会话里，桌面端可查）。 */
const channelHandoff: Record<string, string> = {};
/** 记下某渠道的交接摘要（换会话前调用；下一条消息建新会话时消费一次）。 */
function setChannelHandoff(channel: string, text: string): void {
  const key = String(channel ?? "");
  const body = String(text ?? "").trim();
  if (!key || !body) return;
  channelHandoff[key] = body.slice(0, 6000);
}
/** 取走某渠道的交接摘要（一次性）：建新会话后的第一条消息用它。 */
function takeChannelHandoff(channel: string): string {
  const key = String(channel ?? "");
  const body = channelHandoff[key] ?? "";
  if (key) delete channelHandoff[key];
  return body;
}

export { WEIXIN_STREAM_BUDGET, TELEGRAM_STREAM_BUDGET, FEISHU_STREAM_BUDGET, DINGTALK_STREAM_BUDGET, QQ_STREAM_BUDGET, weixinStreamSink, weixinTypingStops, startWeixinTyping, stopWeixinTyping, feishuStreamSink, dingtalkStreamSink, qqStreamSink, telegramStreamSink, botStreamSessions, botStreamPlanFor, weixinBindings, weixinThreadChat, telegramBindings, botBindingsFile, botBindingsLoaded, loadBotBindings, writeBotBindings, botsFile, channelBotBindings, rotateChannelThreadOnOverflow, setChannelHandoff, takeChannelHandoff, channelLog, persistChannelLog, channelThreadChat, qqReplyContexts, qqLastMsgId, qqLastScene, recordQqContext, handleChannelAudioMessage, transcodeToWav16k, resolveFfmpegPath, weixinGateway, telegramGateway, dingtalkGateway, qqGateway, wecomWebhookGateway };
export type { BotChannelBinding };

/** ⛔ weixinGateway 的唯一写入口：main.ts 的 bindBoot 注入 + 退出清理都会用到；
 *  它是 `let`，跨文件不可直接赋值（TS2632），故经访问器暴露。 */
export function setWeixinGateway(g: WeixinGateway | null): void { weixinGateway = g; }
