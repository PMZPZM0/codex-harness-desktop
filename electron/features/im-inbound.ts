/**
 * im-inbound（09-21 架构改造：从 electron/main.ts 组合根按符号拆出，纯搬迁）
 *
 * 搬出符号：handleChannelMessage / handleWeixinMessage / handleTelegramMessage
 *
 * 代码与原地逐字一致（仅顶部 import + 文件头注释）。
 * 跨域符号经 `import … from "../main"` 取用 —— **活绑定**（TS→CJS 编译成 `main_1.X` 属性访问）。
 * 会被重新赋值的符号经 `mutableState` 访问器读写（ESM 里 import 的绑定不可赋值）。
 */
import { plainTextForChannel } from "../channel-text";
import { HARNESS_PROVIDER_ID } from "../provider-id";
import { app } from "electron";
import { botStreamSessions, channelBotBindings, channelLog, channelThreadChat, dingtalkGateway, feishuBotOfThread, feishuGatewayOf, loadBotBindings, qqGateway, qqReplyContexts, rotateChannelThreadOnOverflow, setChannelHandoff, setThreadFeishuBot, takeChannelHandoff, telegramBindings, telegramGateway, weixinBindings, weixinGateway, weixinThreadChat, writeBotBindings } from "../features/im-gateways";
import { describeTurnError } from "../turn-error-text";
import { readChannelBot } from "../main/04-connector-config";
import { readCustomModel } from "../main/01-model-catalog";
import { engineActiveTurnIds, server } from "../runtime-refs";
import { followupSuggestionsInstruction } from "../../src/lib/followup-suggestions-contract.mjs";
import { formatInlineNotice } from "../../src/lib/inline-notices.mjs";
import { botPairing } from "../main";
import { ensureProjectAgentsMd } from "../project-conventions";
import { isTurnEndMethod } from "../turn-end";
import { channelBotAgentInputPrefix, resolveChannelBotAgent } from "../agent-bots";
import { appendAgentMemoryDigest } from "../agent-files";
import { feishuBotIdOfBindKey } from "../../src/lib/agent-bots.mjs";
import { broadcastHarnessEvent } from "./window-bus";

/** 渠道会话归属广播：把「渠道机器人绑定的自定义智能体」告诉渲染层。
 *  ⛔ 为什么必须广播：渲染层的侧栏按 active agent 过滤会话（thread-agent-map 存在 localStorage）；
 *  渠道会话是主进程 thread/start 建的，渲染层从没做过绑定 ⇒ 用户选中该智能体时侧栏把渠道会话
 *  藏掉（用户反馈「飞书的会话这里看不见」）。只广播 `agent:<预设id>`（default / 伙伴成员不绑定）。 */
function broadcastChannelThreadAgent(channel: string, threadId: string, agentId: string): void {
  const id = String(agentId ?? "").trim();
  if (!threadId || !id.startsWith("agent:")) return;
  try {
    broadcastHarnessEvent({ type: "channel-thread-agent", channel, threadId, agentId: id, at: Date.now() } as any);
  } catch { /* 窗口未就绪：下一条消息再广播 */ }
}

/** 启动 / 窗口重载时把已绑定渠道会话的智能体归属重播给渲染层（存量会话不必等下一条消息才归位）。 */
export async function broadcastChannelThreadAgents(): Promise<void> {
  try { await loadBotBindings(); } catch { return; }
  for (const key of Object.keys(channelBotBindings)) {
    const threadId = String(channelBotBindings[key]?.threadId ?? "");
    if (!threadId) continue;
    /* 飞书按机器人分键（feishu:<botId>）：按各自机器人的归属智能体重播。 */
    if (key === "feishu" || key.startsWith("feishu:")) {
      const botId = feishuBotIdOfBindKey(key) || "default";
      const route = await resolveChannelBotAgent("feishu", botId).catch(() => null);
      if (route?.agentId) broadcastChannelThreadAgent("feishu", threadId, route.agentId);
      continue;
    }
    if (!["wechat", "telegram", "dingtalk", "qq"].includes(key)) continue;
    const route = await resolveChannelBotAgent(key).catch(() => null);
    if (route?.agentId) broadcastChannelThreadAgent(key, threadId, route.agentId);
  }
}

/** 渠道回合的权限口径（11-05）：机器人可以绑定**已有桌面会话**，而那个会话可能建在
 *  workspace-write / read-only 沙箱下 —— 只按线程继承的话，QQ/微信发过去的指令能聊不能做
 *  （用户原话「微信可以控制，QQ 控制不了」，差别就在绑的是哪个会话）。
 *  turn/start 支持逐回合覆盖 sandboxPolicy / approvalPolicy（引擎 0.166 schema 实测），
 *  渠道是「手机遥控电脑」的入口，这里统一给全权限；谁能用由配对门卫把关。 */
const CHANNEL_TURN_OVERRIDE = { approvalPolicy: "never" as const, sandboxPolicy: { type: "dangerFullAccess" as const } };

/** 渠道入站共用的「回合结束」兜底代理：流式会话缺席时把最终正文投给用户。
 *  ⛔ 四类结束事件都要摘除并投递 —— 只认 turn/completed 时，被中断 / 失败的回合
 *  这个监听器**永远挂着**（泄漏）且渠道用户收不到任何下文（用户反馈截图正是它）。
 *  非正常结束时要**说明**：半截文本不标注会被当成完整回复。
 *  返回 dispose：`turn/start` 抛错时调用方必须摘掉它，否则下一次该会话在**桌面端**跑完，
 *  答复会被推给渠道用户（11-04 审查抓出的内容外泄路径）。 */
/* 渠道回合的原消息（超限后压缩+重试要用它；只留最近一条，有界）。 */
const lastChannelTurn = new Map<string, { text: string; model: string }>();
/** 记本轮原消息（超限重试用）。⛔ 有上限：渠道会话会不断换新，Map 不封顶就是长期内存泄漏
 *  （每条还存着完整入站正文）。 */
function rememberChannelTurn(threadId: string, text: string, model: string): void {
  const tid = String(threadId ?? "");
  if (!tid) return;
  if (!lastChannelTurn.has(tid) && lastChannelTurn.size >= 200) {
    const oldest = lastChannelTurn.keys().next().value;
    if (oldest) lastChannelTurn.delete(oldest);
  }
  lastChannelTurn.set(tid, { text, model });
}
/* 正在做超限恢复的线程：同一线程只跑一次（压缩/重试都可能耗几十秒）。 */
const overflowRecovering = new Set<string>();

/** 等压缩回合结束（压缩是一次独立空回合）：拿到任意结束事件或超时就继续。 */
function waitCompactDone(threadId: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      server.off("event", onEvent);
      clearTimeout(timer);
      resolve();
    };
    const onEvent = (event: any) => {
      if (event?.kind !== "notification" || !isTurnEndMethod(event.method) || event.params?.threadId !== threadId) return;
      finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    server.on("event", onEvent);
  });
}

/** 旧会话最近几轮的摘要（换会话时带给新会话，用户不用从头解释）。 */
async function recentDigest(threadId: string): Promise<string> {
  const page: any = await server.request("thread/turns/list", { threadId, limit: 6, sortDirection: "desc", itemsView: "full" }, 20_000);
  const turns: any[] = Array.isArray(page?.turns) ? page.turns : (Array.isArray(page?.data) ? page.data : []);
  const textOf = (item: any): string => {
    if (!item) return "";
    if (typeof item.text === "string" && item.text.trim()) return item.text.trim();
    const arr = Array.isArray(item.content) ? item.content : [];
    return arr.map((c: any) => String(c?.text ?? "")).filter(Boolean).join(" ").trim();
  };
  const lines: string[] = [];
  for (const turn of turns.slice(0, 6)) {
    const items: any[] = Array.isArray(turn?.items) ? turn.items : [];
    const mine = items.filter((i) => i?.type === "userMessage").map(textOf).filter(Boolean).join(" ");
    const theirs = [...items].reverse().find((i) => i?.type === "agentMessage");
    const agent = textOf(theirs);
    if (!mine && !agent) continue;
    if (mine) lines.push("· 用户：" + mine.slice(0, 240));
    if (agent) lines.push("· 我：" + agent.slice(0, 240));
  }
  if (!lines.length) return "";
  const body = "【上一段会话的最近上下文（原会话历史仍在桌面端可查）】\n" + lines.reverse().join("\n");
  return body.slice(0, 5000);
}

/** 上下文超限的恢复：先压缩并重试同一句（保留历史）；压缩救不回来才换会话，
 *  并把最近几轮摘要带过去（⛔ 不让用户从零开始解释）。
 *  ⛔ `send` 必须透传：重试那一轮的**最终回复也要发给用户**（11-09 审查确认：
 *     原来重试监听器挂的是空 send，压完重试出来的答复只留在会话里，渠道用户永远等不到）。 */
async function recoverOverflow(threadId: string, raw: unknown, send: (text: string) => void): Promise<void> {
  if (!threadId || overflowRecovering.has(threadId)) return;
  const last = lastChannelTurn.get(threadId);
  overflowRecovering.add(threadId);
  try {
    /* ⛔ 压缩请求本身也可能被拒（历史已经超上限），所以失败就走换会话。 */
    await server.request("thread/compact/start", { threadId }, 90_000);
    await waitCompactDone(threadId, 120_000);
    if (!last) throw new Error("没有可重试的原消息");
    const stop = onTurnDone(threadId, send, { retried: true });
    try {
      channelLog("info", "会话上下文超限：已压缩，正在重试原消息");
      await server.request("turn/start", { threadId, ...CHANNEL_TURN_OVERRIDE, input: [{ type: "text", text: last.text, text_elements: [] }], model: last.model, effort: "high" });
    } catch (error) {
      stop();
      throw error;
    }
  } catch {
    const digest = await recentDigest(threadId).catch(() => "");
    const channel = rotateChannelThreadOnOverflow(threadId);
    if (channel && digest) setChannelHandoff(channel, digest);
    channelLog("info", channel ? channel + " 会话压缩失败 ⇒ 已换新会话（带最近几轮摘要）" : "会话超限恢复失败（不是渠道绑定线程）");
  } finally {
    overflowRecovering.delete(threadId);
  }
}

function onTurnDone(threadId: string, send: (text: string) => void, opts: { retried?: boolean; onEnd?: (finalText?: string) => void } = {}): () => void {
  let armed = true;
  const dispose = () => {
    if (!armed) return;
    armed = false;
    server.off("event", proxy);
  };
  const proxy = (event: any) => {
    if (event.kind !== "notification" || !isTurnEndMethod(event.method) || event.params?.threadId !== threadId) return;
    const rawErr = event.params?.turn?.error?.message;
    if (rawErr) {
      const overLimit = (() => { try { return describeTurnError(rawErr).title === "内容超出模型上限"; } catch { return false; } })();
      if (overLimit) {
        if (opts.retried) rotateChannelThreadOnOverflow(threadId);
        else void recoverOverflow(threadId, rawErr, send);
      }
    }
    dispose();
    const ok = event.method === "turn/completed";
    const finalText = [...(event.params?.turn?.items ?? [])].reverse().find((item: any) => item.type === "agentMessage")?.text ?? "";
    /* 01-01：收尾钩子带上最终正文（流式会话的答复在 `answerOf()` 里，turn/completed 的 items 可能为空）。 */
    const streamAnswer = botStreamSessions.get(threadId)?.answerOf?.() ?? "";
    try { opts.onEnd?.(String(finalText || streamAnswer || "")); } catch { /* 收尾钩子失败不影响正文投递 */ }
    if (botStreamSessions.has(threadId)) return; // 流式会话负责最终回复
    const text = ok ? finalText.trim() : (finalText.trim()
      ? `${finalText.trim()}\n\n⚠️ 这个回合没有正常跑完，以上是已产生的部分内容。`
      : `⚠️ Codex 的回合没有正常跑完，没有产出内容。`);
    if (text.trim()) send(text);
  };
  server.on("event", proxy);
  // TTL 兜底：结束事件形态不对时代理不会自己摘 ⇒ 30 分钟后强制失效（宁可少投一次，
  // 也不能让「桌面端的答复被推给渠道」这种串台长期存在）
  const ttl = setTimeout(dispose, 30 * 60_000);
  ttl.unref?.();
  return dispose;
}

/** 处理一条微信入站消息：四步各留一行日志（收到 / 配对门卫 / 建回合 / 回信），打包版 stdout 不可见时靠它定位卡在哪一步。 */
export async function handleWeixinMessage(message: { from: string; text: string; contextToken: string }) {
  if (!weixinGateway) return;
  // ⛔ 四步各留一行（与 QQ/飞书/钉钉同一口径，11-04 补齐）：旧写法全程只有 console.warn，
  //   打包版 stdout 不可见 ⇒ 用户报「微信发了没反应」时，「事件没到 / 卡在配对 / 回合没跑完 /
  //   回信失败」四种情况在日志里完全一样。
  channelLog("info", `wechat 收到消息（聊天 ${String(message.from).slice(0, 8)}…，${message.text.length} 字）`);
  // 配对门卫（09-13）：未批准的聊天只有发对 6 位授权码才放行，其余消息只收到配对引导
  const gate = botPairing.onChannelMessage("wechat", message.from, `微信 ${message.from}`, message.text);
  if (gate.action !== "allow") {
    channelLog("info", `wechat 配对判定 = ${gate.action}（未批准 ⇒ 只回引导，不进会话）`);
    await weixinGateway.sendText(message.from, gate.message).catch((error: any) => channelLog("error", `wechat 引导语发送失败：${error?.message ?? error}`));
    return;
  }
  let stopTurnWatch: (() => void) | null = null;
  try {
    const model = await readCustomModel();
    if (!model) { await weixinGateway.sendText(message.from, "请先在应用里配置模型再使用微信机器人。"); return; }
    // 会话解析优先级：渠道级绑定（UI 可选老会话/持久化）> per-user 内存绑定；都没有才开新会话
    await loadBotBindings();
    let threadId = (channelBotBindings.wechat?.threadId ?? "") || weixinBindings.get(message.from) || "";
    if (threadId) {
      let resumed = false;
      // 瞬态失败重试一次再放弃：绑定被静默重置的表现是「选了老会话又被弹回新会话」
      for (let attempt = 0; attempt < 2 && !resumed; attempt++) {
        try {
          await server.request("thread/resume", { threadId, excludeTurns: false });
          resumed = true;
        } catch {
          if (attempt === 0) { await new Promise((r) => setTimeout(r, 800)); continue; }
          threadId = "";
          weixinBindings.delete(message.from);
          if (channelBotBindings.wechat?.threadId) { channelBotBindings.wechat = null; await writeBotBindings(); }
        }
      }
    }
    const createdNew = !threadId;
    if (!threadId) {
      const botConfig = await readChannelBot().catch(() => null);
      ensureProjectAgentsMd(botConfig?.workspace || app.getPath("home"));
      const started = await server.request("thread/start", {
        model: model.model,
        cwd: (botConfig?.workspace || app.getPath("home")),
        approvalPolicy: "never",
        sandbox: "danger-full-access",
        ...(model.provider === "openai-official" ? {} : { modelProvider: HARNESS_PROVIDER_ID }),
      }) as any;
      threadId = started.thread.id;
      // 新会话自动写入渠道级绑定：重启后继续该会话（原内存绑定重启即丢，每次重启都开新会话）
      channelBotBindings.wechat = { threadId, title: `微信机器人会话 ${new Date().toLocaleDateString("zh-CN")}`, updatedAt: Date.now() };
      await writeBotBindings();
    }
    weixinBindings.set(message.from, threadId); // per-user 缓存：流式回复按 threadId 反查发送目标用
    // ⛔ 同时记「这条线程是谁发起的」：渠道级绑定让所有微信用户共用同一 thread 时，
    //    botStreamPlanFor 只按 weixinBindings 反查会拿到**别人的** from ⇒ 甲的问题回给乙
    //    （11-04 审查抓出的串台）。回合发起处记的那条才是权威。
    weixinThreadChat.set(threadId, message.from);
    // 微信回复需要 context_token。最终回复优先由 bot-stream 流式会话发出（含思考/工具同步、
    // 流式关闭时的整段发送）；会话未建成功（绑定竞态等）时这里兜底发最终正文。
    const from = message.from;
    stopTurnWatch = onTurnDone(threadId, (text) => weixinGateway?.sendText(from, text).catch((error: any) => channelLog("error", `wechat 回信失败：${error?.message ?? error}`)));
    channelLog("info", `wechat 已交给会话 ${String(threadId).slice(0, 8)}…（回合开始）`);
        /* 换会话后的第一条消息：带上上一段的最近摘要（⛔ 只消费一次，之后不再注入）。 */
    const handoff = createdNew ? takeChannelHandoff("wechat") : "";
    /* 12-26：渠道归属机器人 → 所属智能体的人设隐藏指令（默认智能体/无归属返回空串，与迁移前一致）。 */
    const routeWx = await resolveChannelBotAgent("wechat").catch(() => null);
    const agentPrefix = channelBotAgentInputPrefix(routeWx);
    const inputText = `${agentPrefix}${handoff ? `${handoff}\n\n[微信用户] ${message.text}` : `[微信用户] ${message.text}`}`;
    rememberChannelTurn(threadId, inputText, model.model);
    await server.request("turn/start", { threadId, ...CHANNEL_TURN_OVERRIDE, input: [{ type: "text", text: inputText, text_elements: [] }], model: model.model, effort: "high" });
    broadcastChannelThreadAgent("wechat", threadId, routeWx?.agentId ?? "default");
  } catch (error: any) {
    // ⛔ 起回合失败必须把结束监听摘掉：留着它，下次这一会话在**桌面端**跑完，
    //    答复会被推到微信那个人的聊天框里（内容外泄，11-04 审查）
    stopTurnWatch?.();
    channelLog("error", `wechat 处理失败：${error?.message ?? error}`);
    weixinGateway.sendText(message.from, `处理失败：${error.message}`).catch(() => undefined);
  }
}
/** 处理一条 Telegram 入站消息：与微信同口径的四步日志 + 配对门卫。 */
export async function handleTelegramMessage(message: { from: string; chatId: number; text: string }) {
  // 四步日志（与微信/QQ 同口径，11-04 补齐）：旧写法全程零 channelLog，失败只把错误发回聊天
  channelLog("info", `telegram 收到消息（聊天 ${String(message.chatId).slice(0, 8)}…，${message.text.length} 字）`);
  // 配对门卫（09-13）：同微信
  const gate = botPairing.onChannelMessage("telegram", String(message.chatId), `Telegram ${message.from}`, message.text);
  if (gate.action !== "allow") {
    channelLog("info", `telegram 配对判定 = ${gate.action}（未批准 ⇒ 只回引导，不进会话）`);
    await telegramGateway.sendText(message.chatId, gate.message).catch((error: any) => channelLog("error", `telegram 引导语发送失败：${error?.message ?? error}`));
    return;
  }
  let stopTurnWatch: (() => void) | null = null;
  try {
    const model = await readCustomModel();
    if (!model) { await telegramGateway.sendText(message.chatId, "请先在应用里配置模型。"); return; }
    let threadId = weixinBindings.get("tg:" + message.from) ?? "";
    // 会话解析优先级：渠道级绑定（UI 可选老会话/持久化）> per-user 内存绑定（与微信一致）
    await loadBotBindings();
    threadId = (channelBotBindings.telegram?.threadId ?? "") || threadId;
    if (threadId) {
      let resumed = false;
      for (let attempt = 0; attempt < 2 && !resumed; attempt++) {
        try {
          await server.request("thread/resume", { threadId, excludeTurns: false });
          resumed = true;
        } catch {
          if (attempt === 0) { await new Promise((r) => setTimeout(r, 800)); continue; }
          threadId = "";
          weixinBindings.delete("tg:" + message.from);
          if (channelBotBindings.telegram?.threadId) { channelBotBindings.telegram = null; await writeBotBindings(); }
        }
      }
    }
    const createdNewTg = !threadId;
    if (!threadId) {
      const botConfig = await readChannelBot().catch(() => null);
      const started = await server.request("thread/start", { model: model.model, cwd: (botConfig?.workspace || app.getPath("home")), approvalPolicy: "never", sandbox: "danger-full-access", ...(model.provider === "openai-official" ? {} : { modelProvider: HARNESS_PROVIDER_ID }) }) as any;
      threadId = started.thread.id;
      weixinBindings.set("tg:" + message.from, threadId);
      channelBotBindings.telegram = { threadId, title: `Telegram 会话 ${new Date().toLocaleDateString("zh-CN")}`, updatedAt: Date.now() };
      await writeBotBindings();
    }
    weixinBindings.set("tg:" + message.from, threadId); // per-user 缓存：流式回复按 threadId 反查发送目标用
    const chatId = message.chatId;
    telegramBindings.set(threadId, chatId); // bot-stream 会话按 threadId 反查渠道
    stopTurnWatch = onTurnDone(threadId, (text) => telegramGateway.sendText(chatId, text).catch((error: any) => channelLog("error", `telegram 回信失败：${error?.message ?? error}`)));
    channelLog("info", `telegram 已交给会话 ${String(threadId).slice(0, 8)}…（回合开始）`);
        const handoffTg = createdNewTg ? takeChannelHandoff("telegram") : "";
    const routeTg = await resolveChannelBotAgent("telegram").catch(() => null);
    const agentPrefixTg = channelBotAgentInputPrefix(routeTg);
    const inputTg = `${agentPrefixTg}${handoffTg ? `${handoffTg}\n\n${message.text}` : message.text}`;
    rememberChannelTurn(threadId, inputTg, model.model);
    await server.request("turn/start", { threadId, ...CHANNEL_TURN_OVERRIDE, input: [{ type: "text", text: inputTg, text_elements: [] }], model: model.model, effort: "high" });
    broadcastChannelThreadAgent("telegram", threadId, routeTg?.agentId ?? "default");
  } catch (error: any) {
    stopTurnWatch?.(); // ⛔ 起回合失败必须摘掉结束监听（否则下次该会话在桌面端跑完，答复被推到 Telegram）
    channelLog("error", `telegram 处理失败：${error?.message ?? error}`);
    telegramGateway.sendText(message.chatId, `处理失败：${error.message}`).catch(() => undefined);
  }
}
/** 处理飞书/钉钉/QQ 的入站消息：按渠道取网关、统一纯文本排版后回信（三个渠道共用一套流程）。
 *  sourceMessageId = 入站消息自身的 message_id（飞书用来给用户消息加 ⌨️ Typing 表情回应）。 */
export async function handleChannelMessage(channel: "feishu" | "dingtalk" | "qq", from: string, chatId: string, text: string, sourceMessageId?: string, botId?: string, opts?: { fromApp?: boolean; chatType?: string }) {
  /* 飞书按「机器人 × 聊天」分会话（01-01：单聊/群聊各自一条线程，上下文不互串；同群多机器人也不串台）；
   * 跨会话记忆靠 MEMORY.md 自动沉淀共享（群聊回合写、单聊回合也读得到）。
   * 绑定键 `feishu:<botId>:<chatId>`（老数据只有 `feishu:<botId>` 仍作 fallback 读取）；人设路由按 botId 取归属。 */
  const feishuBotId = channel === "feishu" ? (String(botId ?? "").trim() || "default") : "";
  const feishuChatType = channel === "feishu" ? String(opts?.chatType ?? "").trim() : "";
  const feishuIsP2p = feishuChatType === "p2p";
  const feishuChatKey = channel === "feishu" ? String(chatId ?? "").replace(/[^A-Za-z0-9._-]/g, "_") : "";
  const prefix = channel === "feishu" ? `fs:${feishuBotId}:${feishuChatKey || "chat"}:` : { feishu: "fs:", dingtalk: "dd:", qq: "qq:" }[channel];
  const cacheKey = channel === "feishu" ? `fs:${feishuBotId}:${feishuChatKey || from}` : prefix + from;
  const bindKey = channel === "feishu" ? (feishuChatKey ? `feishu:${feishuBotId}:${feishuChatKey}` : `feishu:${feishuBotId}`) : channel;
  const legacyBindKey = channel === "feishu" ? `feishu:${feishuBotId}` : "";
  const feishuGateway = feishuGatewayOf(feishuBotId);
  const gateway = { feishu: feishuGateway, dingtalk: dingtalkGateway, qq: qqGateway }[channel];
  const reply = async (content: string) => {
    try {
      // 纯文本排版统一（09-18）：飞书 msg_type=text / 钉钉 msgtype=text / QQ msg_type=0
      // 都是纯文本消息，Markdown 表格与粗体原样过去不可读——与微信同一套转换。
      const text = plainTextForChannel(content);
      if (channel === "qq") {
        const ctx = qqReplyContexts.get(chatId);
        if (!ctx) throw new Error("缺少被动回复上下文（msg_id 5 分钟内有效），请重新 @机器人");
        await qqGateway.sendMessage(chatId, text, ctx);
      } else if (channel === "feishu") {
        await feishuGateway.sendMessage(chatId, text);
      } else {
        await dingtalkGateway.sendMessage(chatId, text);
      }
    } catch (error: any) {
      channelLog("error", `${channel} 回复失败：${error?.message ?? error}`);
      return;
    }
    // ⛔ 成功也要留一行：用户报「发消息没反应」时，「有没有走到发送这一步」是唯一能分清
    //   「平台没推事件」与「我们回不去（发送权限 / msg_id 过期）」的证据（11-04 实测就是靠这条定性）
    channelLog("info", `${channel} 回复已发送（${content.length} 字）`);
  };
  // 入站先记一行（配对判定之前）：没有这行 = 事件根本没到应用，问题在平台侧权限/上线/@
  channelLog("info", `${channel} 收到消息（聊天 ${String(chatId).slice(0, 8)}…，${text.length} 字）`);
  // 配对门卫（09-13）：未批准的聊天先发 6 位授权码配对（等电脑端允许），其余消息只收到配对引导
  // ⛔ 12-31：飞书成员机器人互相 @ 交棒的事件（sender_type = app）不走人类配对（机器人不需要配对）。
  // 01-01：飞书**单聊（chat_type=p2p）**直接放行 —— 应用「可用范围」已限定谁能私聊机器人；群聊仍需配对。
  const gate = opts?.fromApp || feishuIsP2p ? { action: "allow" as const, message: "" } : botPairing.onChannelMessage(channel, chatId, `${channel} ${from}`, text);
  if (gate.action !== "allow") {
    channelLog("info", `${channel} 配对判定 = ${gate.action}（未批准 ⇒ 只回引导，不进会话）`);
    await reply(gate.message);
    return;
  }
  let stopTurnWatch: (() => void) | null = null;
  /* 飞书：处理中在用户这条消息下加 ⌨️ Typing 表情，回合结束（或失败）移除。 */
  let feishuTyping: { messageId: string; reactionId: string } | null = null;
  const clearFeishuTyping = () => {
    const current = feishuTyping;
    feishuTyping = null;
    if (!current) return;
    void feishuGateway.removeReaction(current.messageId, current.reactionId).catch((error: any) => {
      channelLog("error", `feishu 移除敲键盘表情失败：${error?.message ?? error}`);
    });
  };
  if (channel === "feishu" && sourceMessageId) {
    try {
      const reactionId = await feishuGateway.addReaction(sourceMessageId, "Typing");
      if (reactionId) feishuTyping = { messageId: sourceMessageId, reactionId };
    } catch (error: any) {
      /* 没开表情权限等只记一行日志，不影响正常回复 */
      channelLog("error", `feishu 添加敲键盘表情失败：${error?.message ?? error}`);
    }
  }
  try {
    const model = await readCustomModel();
    if (!model) { clearFeishuTyping(); await reply("请先在应用里配置模型。"); return; }
    let threadId = weixinBindings.get(cacheKey) ?? (channel === "feishu" ? (weixinBindings.get(`fs:${from}`) ?? "") : "");
    await loadBotBindings();
    threadId = (channelBotBindings[bindKey]?.threadId ?? (channel === "feishu" ? (channelBotBindings[legacyBindKey]?.threadId ?? channelBotBindings.feishu?.threadId ?? "") : "")) || threadId;
    if (threadId) {
      let resumed = false;
      for (let attempt = 0; attempt < 2 && !resumed; attempt++) {
        try {
          await server.request("thread/resume", { threadId, excludeTurns: false });
          resumed = true;
        } catch {
          if (attempt === 0) { await new Promise((r) => setTimeout(r, 800)); continue; }
          threadId = "";
          weixinBindings.delete(cacheKey);
          if (channelBotBindings[bindKey]?.threadId) { channelBotBindings[bindKey] = null; await writeBotBindings(); }
        }
      }
    }
    /* 12-31 防乒乓：同一会话已有活跃回合时不接新事件（飞书成员机器人互相 @ / 人类连发都不互相打断）。 */
    if (threadId && [...engineActiveTurnIds.values()].includes(threadId)) {
      clearFeishuTyping();
      channelLog("info", `${channel} 上一轮还在进行中 ⇒ 这条消息暂不接（防打断/防乒乓）`);
      return;
    }
    const createdNewCh = !threadId;
    if (!threadId) {
      const botConfig = await readChannelBot().catch(() => null);
      const started = await server.request("thread/start", { model: model.model, cwd: (botConfig?.workspace || app.getPath("home")), approvalPolicy: "never", sandbox: "danger-full-access", ...(model.provider === "openai-official" ? {} : { modelProvider: HARNESS_PROVIDER_ID }) }) as any;
      threadId = started.thread.id;
      weixinBindings.set(cacheKey, threadId);
      channelBotBindings[bindKey] = { threadId, title: `${channel} 会话${feishuIsP2p ? "（私聊）" : feishuChatType ? "（群聊）" : ""} ${new Date().toLocaleDateString("zh-CN")}`, updatedAt: Date.now() };
      await writeBotBindings();
    }
    weixinBindings.set(cacheKey, threadId);
    // 流式回复目标登记（09-18）：飞书/钉钉/QQ 的 sink 需要 chatId 才能发进度消息
    channelThreadChat.set(threadId, chatId);
    if (channel === "feishu") setThreadFeishuBot(threadId, feishuBotId);
    // 「进会话了但没有回复」与「没进会话」是两种毛病 ⇒ 交接这一步必须有行可查
    channelLog("info", `${channel} 已交给会话 ${String(threadId).slice(0, 8)}…（回合开始）`);
    const followupPrefix = channel === "feishu" ? formatInlineNotice(followupSuggestionsInstruction()) : "";
    const handoffCh = createdNewCh ? takeChannelHandoff(channel) : "";
    const routeCh = await resolveChannelBotAgent(channel, feishuBotId || undefined).catch(() => null);
    stopTurnWatch = onTurnDone(threadId, (finalText) => void reply(finalText), {
      onEnd: (finalText) => {
        clearFeishuTyping();
        /* 01-01 跨会话记忆：飞书回合结束把本轮摘要写进该智能体 MEMORY.md 的自动沉淀区（最新在前，流式/非流式都写）——
         * 群聊里聊的，单聊回合的注入（buildAgentFilesInjection）也读得到；反之亦然。 */
        if (channel === "feishu") {
          void appendAgentMemoryDigest(routeCh?.agentId || "default", {
            source: feishuIsP2p ? "飞书私聊" : "飞书群",
            question: text,
            answer: finalText ?? "",
          }).catch(() => undefined);
        }
      },
    });
    const agentPrefixCh = channelBotAgentInputPrefix(routeCh);
    const inputCh = `${agentPrefixCh}${followupPrefix}${handoffCh ? `${handoffCh}\n\n${text}` : text}`;
    rememberChannelTurn(threadId, inputCh, model.model);
    await server.request("turn/start", { threadId, ...CHANNEL_TURN_OVERRIDE, input: [{ type: "text", text: inputCh, text_elements: [] }], model: model.model, effort: "high" });
    broadcastChannelThreadAgent(channel, threadId, routeCh?.agentId ?? "default");
  } catch (error: any) {
    // ⛔ 起回合失败必须摘掉结束监听：留着它，下次这一会话在**桌面端**跑完，答复会被推给渠道
    //    （11-04 审查抓出的内容外泄路径；QQ 那次「回合没跑完监听永远挂着」是同族问题）
    clearFeishuTyping();
    stopTurnWatch?.();
    void reply(`处理失败：${error.message}`);
  }
}

/** 飞书卡片「继续追问」按钮：把建议当作一条新的用户消息，为同一会话发起新回合。
 *  ⛔ 与入站消息同样的权限口径（CHANNEL_TURN_OVERRIDE + 归属机器人智能体前缀）；
 *  已有回合在跑时拒绝（并发 turn/start 会互相打断）。 */
export async function startChannelFollowupTurn(threadId: string, question: string, chatId?: string): Promise<{ ok: boolean; error?: string }> {
  threadId = String(threadId ?? "").trim();
  const q = String(question ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!threadId || !q) return { ok: false, error: "追问内容为空" };
  if ([...engineActiveTurnIds.values()].includes(threadId)) return { ok: false, error: "上一轮还在进行中，稍后再点追问" };
  try {
    const model = await readCustomModel();
    if (!model) return { ok: false, error: "还没有配置模型" };
    if (chatId) channelThreadChat.set(threadId, chatId);
    const route = await resolveChannelBotAgent("feishu", feishuBotOfThread(threadId)).catch(() => null);
    const input = `${channelBotAgentInputPrefix(route)}${formatInlineNotice(followupSuggestionsInstruction())}${q}`;
    rememberChannelTurn(threadId, input, model.model);
    await server.request("turn/start", { threadId, ...CHANNEL_TURN_OVERRIDE, input: [{ type: "text", text: input, text_elements: [] }], model: model.model, effort: "high" });
    broadcastChannelThreadAgent("feishu", threadId, route?.agentId ?? "default");
    return { ok: true };
  } catch (error: any) {
    channelLog("error", `feishu 追问建议发起回合失败：${error?.message ?? error}`);
    return { ok: false, error: String(error?.message ?? error).slice(0, 80) };
  }
}
