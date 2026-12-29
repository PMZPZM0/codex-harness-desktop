// 频道机器人流式回复：把引擎回合的思考/工具/正文按时间顺序实时推送回聊天渠道。
// 两种传输语义（由 sink 决定）：
//   append（微信 iLink）：每条消息新 client_id 独立发送，state=1 标记进行中、state=2 收尾；
//     state=1 连续失败自动停用追加（降级收集），收尾时把未发出去的尾部整段补发。
//   replace（Telegram）：sendMessage 建气泡 + editMessageText 节流整段改写。
// 流式关闭时退化为旧行为：turn/completed 后一次性发送最终正文。
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import { reasoningItemText } from "./reasoning-text";
import { describeTurnError } from "./turn-error-text";

export type BotStreamSettings = { enabled: boolean; thinking: boolean; tools: boolean };
/* ⛔ 11-14 用户令「默认关闭」：流式只对**能改写同一条气泡**的渠道有意义（目前只有 Telegram）——
   微信/飞书/钉钉/QQ 都不支持编辑已发消息，早已统一成「一轮一条干净汇总」，这个开关对它们无效。
   ⇒ 默认关，避免用户误以为「开了就每条渠道都流式」。（真流式的 Telegram 用户可自行打开。） */
export const BOT_STREAM_DEFAULTS: BotStreamSettings = { enabled: false, thinking: true, tools: true };

/** 读机器人流式输出设置（是否流式 / 是否露思考 / 是否露工具）；文件坏了回默认。 */
export async function readBotStreamSettings(file: string): Promise<BotStreamSettings> {
  try {
    const raw = JSON.parse(await fs.readFile(file, "utf8"));
    return normalizeBotStreamSettings(raw);
  } catch { return { ...BOT_STREAM_DEFAULTS }; }
}

/** 回合启动时同步读（turn/started 处理在同步事件回调里，不能 await） */
export function readBotStreamSettingsSync(file: string): BotStreamSettings {
  try { return normalizeBotStreamSettings(JSON.parse(readFileSync(file, "utf8"))); } catch { return { ...BOT_STREAM_DEFAULTS }; }
}

function normalizeBotStreamSettings(raw: any): BotStreamSettings {
  /* ⛔ 只有**显式写成 true** 才算开启（默认关，11-14 用户令）；老档案里存过 enabled:true 的仍生效。 */
  return { enabled: raw?.enabled === true, thinking: raw?.thinking !== false, tools: raw?.tools !== false };
}

/** 写机器人流式设置（只落这三个开关，其它字段不写）。 */
export function writeBotStreamSettings(file: string, settings: BotStreamSettings) {
  return fs.writeFile(file, JSON.stringify({
    enabled: Boolean(settings.enabled),
    thinking: Boolean(settings.thinking),
    tools: Boolean(settings.tools),
  }, null, 2), "utf8");
}

/** 结构化内容：process = 思考 / 工具过程，answer = 正式正文（飞书卡片分别放进折叠面板与正文区）。
 *  phase / elapsedMs 供飞书卡片状态行（正在思考 / 调用工具 / 生成回复 → 已完成·用时）与摘要预览用；
 *  stopped = 用户从卡片点了「停止生成」，收尾走「已停止」而非「没有正常跑完」。 */
export type BotStreamPhase = "thinking" | "tools" | "answering";
export type BotStreamParts = { process: string; answer: string; phase?: BotStreamPhase; elapsedMs?: number; stopped?: boolean };

export type BotStreamSink = {
  /** append 语义：向当前气泡增量发送新文本（state=1）；连续失败会被置空停用 */
  append?: (delta: string, clientId: string) => Promise<void>;
  /** append 语义：发送收尾增量并结束气泡（state=2） */
  finalizeAppend?: (tail: string, clientId: string) => Promise<void>;
  /** replace 语义：整段改写预览气泡；返回 false 表示本轮未生效（下轮重试） */
  replace?: (fullText: string) => Promise<boolean>;
  /** replace 语义：最终整段落定（超长分片） */
  finalizeReplace?: (fullText: string) => Promise<void>;
  /** 结构化 replace（飞书卡片：过程进折叠面板、正文单独流式）；优先于 replace */
  replaceParts?: (parts: BotStreamParts) => Promise<boolean>;
  /** 结构化收尾（关闭卡片流式模式并落定正文）；返回后不再调用 send */
  finalizeParts?: (parts: BotStreamParts) => Promise<void>;
  /** 非流式：整段一次性发送 */
  send: (fullText: string) => Promise<void>;
  /** ⛔ 发送失败必须能上报（11-04 实测：QQ 正文被官方当「重复 msg_id+msg_seq」丢弃，
   *  而收尾的 catch 把它吞了 ⇒ 用户只看到进度气泡、日志一个字没有） */
  onError?: (where: string, error: unknown) => void;
};

const APPEND_FLUSH_INTERVAL_MS = 1500;
const APPEND_MAX_FLUSHES = 40; // 上限防刷屏（极端情况协议把每次追加当独立气泡）
const REPLACE_EDIT_INTERVAL_MS = 1600;
const REPLACE_PREVIEW_CAP = 3800; // Telegram 编辑预览上限（最终消息另有 4096 分片）
const COMMAND_OUTPUT_CAP = 400;   // 单条命令输出最多同步 400 字符

/** 渠道级「追加预算」。⛔ 存在的理由：**iLink 对微信有硬配额** —— 用户每发一条消息后，
 *  24 小时内该会话最多收到 **10 条**独立消息（含最终回复那条）。不设预算的话，
 *  长任务按 1.5s 节流能连发几十条，直接撞爆配额、后面的追加与收尾全部失败（正文丢失）。
 *  所以微信的预算是「少量多次、留余量给收尾」，Telegram 无此限制（replace 语义只改一条）。 */
export type BotStreamBudget = {
  /** 本回合最多追加几次（不含收尾那一次） */
  maxFlushes: number;
  /** 两次追加的最小间隔 */
  flushIntervalMs: number;
  /** 首次之后，待发内容不足这么多字符就先攒着（避免一堆碎片气泡） */
  minChars: number;
};
export const DEFAULT_BOT_STREAM_BUDGET: BotStreamBudget = { maxFlushes: APPEND_MAX_FLUSHES, flushIntervalMs: APPEND_FLUSH_INTERVAL_MS, minChars: 0 };

export class BotStreamSession {
  private composed = "";        // 按时间顺序累积的完整文本（思考/工具/正文）
  private processText = "";     // 仅过程段（思考 / 工具），供结构化渠道（飞书卡片折叠面板）
  private answerText = "";      // 仅正文段（agentMessage），供结构化渠道流式输出
  private flushedLen = 0;       // append 语义：已推送的字符数
  private lastFlushAt = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushBusy = false;
  private flushes = 0;
  private appendFailures = 0;
  private pendingReplace: Promise<void> = Promise.resolve();
  private replaceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastReplaceAt = 0;
  private lastReplaceText = "";
  private replaceStarted = false;
  private inThinking = false;
  private inCommand = false;
  private commandChars = 0;
  private reasoningSeen = new Set<string>();
  private bodyByItem = new Map<string, number>();
  private bodyLen = 0;
  private finished = false;
  private readonly startedAt = Date.now();
  private phase: BotStreamPhase = "thinking";
  private stopRequested = false;
  private endedByStop = false;
  // ⛔ 每条消息一个**新** client_id（append 每次新 id、收尾也是新 id）。
  //  **不要**改回整个回合共用一个 id：服务端按 client_id **去重**——同一 id 连发只有第一条落地，
  //  后续（含 state=2 收尾）被**静默丢弃**（HTTP 200、无 ret 错误、日志无失败）。
  //  09-12 与 09-18 两次真机实测同款症状（只见首条「💭 思考」气泡，后续与正文永远不到），
  //  当时误判成「context_token 一次一发」；实际 token 可复用（官方「24h 内最多 10 条」配额即证：
  //  有限额就意味着同一 token 允许多条），真正的去重键是 client_id。2026-09-18 二次修正。
  private newMessageId(): string {
    return `codex-harness-${randomUUID()}`;
  }

  constructor(
    private readonly sink: BotStreamSink,
    private readonly settings: BotStreamSettings,
    private readonly budget: BotStreamBudget = DEFAULT_BOT_STREAM_BUDGET,
  ) {}

  /** 用户点「停止生成」时标记：被中断的回合收尾走「已手动停止」提示，不再写「没有正常跑完」。 */
  markStopRequested(): void {
    if (this.finished) return;
    this.stopRequested = true;
  }

  handle(method: string, params: any) {
    if (this.finished) return;
    const p = params ?? {};
    switch (method) {
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta": {
        if (!this.settings.thinking) return;
        this.phase = "thinking";
        if (p.itemId) this.reasoningSeen.add(String(p.itemId));
        this.openThinking();
        this.compose(String(p.delta ?? ""));
        break;
      }
      case "item/agentMessage/delta": {
        this.closeThinking();
        const delta = String(p.delta ?? "");
        if (!delta) return;
        this.phase = "answering";
        const id = String(p.itemId ?? "");
        this.bodyByItem.set(id, (this.bodyByItem.get(id) ?? 0) + delta.length);
        this.bodyLen += delta.length;
        this.compose(delta, "answer");
        break;
      }
      case "item/started": {
        const item = p.item ?? {};
        if (this.inCommand && item.type !== "commandExecution") { this.inCommand = false; this.compose("\n"); }
        if (!this.settings.tools) return;
        if (item.type === "reasoning" || item.type === "agentMessage" || item.type === "userMessage") return;
        this.phase = "tools";
        this.closeThinking();
        if (item.type === "commandExecution") {
          this.inCommand = true;
          this.commandChars = 0;
          this.compose(`\n🔧 执行：${String(item.command ?? "").slice(0, 200)}\n`);
        } else if (item.type === "mcpToolCall" || item.type === "dynamicToolCall") {
          this.compose(`\n🔧 工具：${String(item.tool ?? item.server ?? "mcp").slice(0, 120)}\n`);
        } else if (item.type === "fileChange") {
          this.compose(`\n🔧 修改文件：${String(item.path ?? item.relPath ?? "").slice(0, 160)}\n`);
        } else if (item.type === "webSearch") {
          this.compose(`\n🔧 搜索：${String(item.query ?? "").slice(0, 160)}\n`);
        }
        break;
      }
      case "item/commandExecution/outputDelta": {
        if (!this.settings.tools || !this.inCommand) return;
        if (this.commandChars >= COMMAND_OUTPUT_CAP) return;
        const chunk = String(p.delta ?? "").slice(0, COMMAND_OUTPUT_CAP - this.commandChars);
        if (!chunk) return;
        this.phase = "tools";
        this.commandChars += chunk.length;
        this.compose(chunk);
        break;
      }
      case "item/completed": {
        const item = p.item ?? {};
        // 思考只发 summary 快照、没有 delta 的模型：完成时补发摘要
        if (item.type === "reasoning" && this.settings.thinking && item.id && !this.reasoningSeen.has(String(item.id))) {
          const summary = reasoningItemText(item);
          if (summary) { this.phase = "thinking"; this.openThinking(); this.compose(summary); this.closeThinking(); }
        }
        if (item.type === "commandExecution" && this.inCommand) {
          this.inCommand = false;
          this.compose(item.exitCode != null && item.exitCode !== 0 ? `\n（退出码 ${item.exitCode}）\n` : "\n");
        }
        // 权威快照兜底：delta 漏收时补齐正文缺失尾部
        if (item.type === "agentMessage" && typeof item.text === "string") {
          const id = String(item.id ?? "");
          const sent = this.bodyByItem.get(id) ?? 0;
          if (item.text.length > sent) {
            const missing = item.text.slice(sent);
            this.phase = "answering";
            this.bodyByItem.set(id, item.text.length);
            this.bodyLen += missing.length;
            this.compose(missing, "answer");
          }
        }
        break;
      }
      case "turn/completed":
      case "turn/aborted":
      case "turn/failed":
      case "turn/interrupted": {
        /* ⛔⛔ 四类结束事件都要收尾（10-10）：只认 turn/completed 时，被中断 / 失败的回合
           finished 永远不被置位 ⇒ 流式气泡停在「进行中」、收尾补发（state=2 / finalize）不发
           —— 微信用户看到的就是回复到一半再无下文（用户反馈截图正是它）。 */
        if (method !== "turn/completed") {
          if (this.stopRequested && (method === "turn/interrupted" || method === "turn/aborted")) {
            this.endedByStop = true;
            this.compose("\n\n（已手动停止生成，以上是已产出的部分内容。）", "answer");
          } else {
            const reason = String(p?.turn?.error?.message ?? "").trim();
            this.compose(`\n\n⚠️（这个回合没有正常跑完${reason ? `：${reason}` : `，结束于 ${method}`} —— 以上是已产生的部分内容。）`, "answer");
          }
        }
        this.finished = true;
        void this.finish(p).catch(() => undefined);
        break;
      }
    }
  }

  private openThinking() {
    if (!this.inThinking) { this.inThinking = true; this.compose("\n💭 思考\n"); }
  }
  private closeThinking() {
    if (this.inThinking) { this.inThinking = false; this.compose("\n"); }
  }

  private compose(text: string, part: "process" | "answer" = "process") {
    if (!text) return;
    this.composed += text;
    if (part === "answer") this.answerText += text;
    else this.processText += text;
    this.scheduleFlush();
  }

  private scheduleFlush() {
    if (!this.settings.enabled) return;
    if (this.sink.append) {
      if (this.flushTimer) return;
      const wait = Math.max(0, this.budget.flushIntervalMs - (Date.now() - this.lastFlushAt));
      this.flushTimer = setTimeout(() => { this.flushTimer = null; void this.flushAppend(); }, wait);
    } else if (this.sink.replace || this.sink.replaceParts) {
      if (this.replaceTimer) return;
      /* 结构化卡片（飞书）用预算里的间隔（700ms）上屏更顺；Telegram 沿用 1600ms 防编辑频控。 */
      const interval = Math.max(400, Math.min(REPLACE_EDIT_INTERVAL_MS, this.budget.flushIntervalMs || REPLACE_EDIT_INTERVAL_MS));
      const wait = Math.max(0, interval - (Date.now() - this.lastReplaceAt));
      this.replaceTimer = setTimeout(() => { this.replaceTimer = null; void this.doReplace(); }, wait);
    }
  }

  private async flushAppend() {
    if (this.finished || this.flushBusy || !this.sink.append) return;
    const pending = this.composed.slice(this.flushedLen);
    const pendingText = pending.trim();
    if (!pendingText || this.flushes >= this.budget.maxFlushes) return;
    // 首次追加不限字数（让用户尽早看到动静）；之后攒够 minChars 再发，避免一堆碎片气泡
    if (this.flushes > 0 && pending.length < this.budget.minChars) return;
    /* ⛔ 11-02 渠道实测截图：模型刚说完「接下来…：」、工具结果还没出来时，3 秒节流就把
       这半句单独发成一条气泡（后面再接一条工具/正文）——用户看到的就是「输出断流/一段段」。
       句尾是冒号 / 省略号先攒着，等下一段（工具行或结果）一起发。
       ⛔ 真正的回合收尾走 finalizeAppend，不经过这里 ⇒ 即使整段只到冒号也不会丢。 */
    if (/(?:[：:]|…|\.\.\.)$/.test(pendingText)) return;
    this.flushBusy = true;
    try {
      await this.sink.append(pending, this.newMessageId());
      this.flushedLen = this.composed.length;
      this.flushes += 1;
      this.lastFlushAt = Date.now();
    } catch (error) {
      // state=1 追加不被协议支持等：连续失败 2 次停用追加，未发内容收尾时整段补发
      this.appendFailures += 1;
      if (this.appendFailures >= 2) {
        this.sink.append = undefined;
        this.sink.onError?.("进度推送（已停用，正文改一次性发送）", error);
      }
    } finally {
      this.flushBusy = false;
    }
  }

  private async doReplace() {
    if (this.finished || (!this.sink.replace && !this.sink.replaceParts)) return;
    const full = this.composed;
    const parts: BotStreamParts = {
      process: this.processText.trim(),
      answer: this.answerText,
      phase: this.phase,
      elapsedMs: Date.now() - this.startedAt,
      stopped: this.endedByStop,
    };
    const key = this.sink.replaceParts ? `${parts.phase ?? ""}\u0000${parts.process}\u0000${parts.answer}` : full;
    if (!key.trim() || key === this.lastReplaceText) return;
    this.lastReplaceAt = Date.now();
    const sink = this.sink;
    this.pendingReplace = this.pendingReplace
      .then(async () => {
        const ok = sink.replaceParts
          ? await sink.replaceParts(parts).catch(() => false)
          : await sink.replace!(full).catch(() => false);
        if (ok) { this.lastReplaceText = key; this.replaceStarted = true; }
      })
      .catch(() => undefined);
  }

  private async finish(params: any) {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    if (this.replaceTimer) { clearTimeout(this.replaceTimer); this.replaceTimer = null; }
    const items = params?.turn?.items ?? [];
    const finalText = [...items].reverse().find((item: any) => item.type === "agentMessage")?.text ?? "";
    /* ⛔ 11-03：上游把错误原样塞在 turn.error.message 里（一整段嵌套 JSON）。
       原来直接贴原文，终端用户收到一坨机器串 —— 既读不懂也不知道该做什么。
       改走 describeTurnError：超限类错误给中文说明 + 可执行动作，其它错误挑出人能读的那句。 */
    const turnError = params?.turn?.error?.message ? describeTurnError(params.turn.error.message) : null;
    const errorText = turnError ? `⚠️ Codex ${turnError.title}：${turnError.detail}` : "";
    const text = String(finalText || errorText).trim();
    try {
      if (!this.settings.enabled) {
        if (text) await this.sink.send(text);
        return;
      }
      if (this.sink.finalizeAppend && (this.flushedLen > 0 || this.composed.trim())) {
        // 补齐权威正文与已流入文本的差额（item/completed 已兜底，这里再保险）
        if (finalText && finalText.length > this.bodyLen) this.compose(finalText.slice(this.bodyLen), "answer");
        await this.flushAppend();
        const tail = this.composed.slice(this.flushedLen);
        await this.sink.finalizeAppend(tail.trim() ? tail : "（已完成）", this.newMessageId());
        return;
      }
      if (this.sink.replaceParts || this.sink.replace) {
        const full = (finalText || this.composed || errorText).trim();
        const parts: BotStreamParts = {
          process: this.processText.trim(),
          answer: String(finalText || this.answerText || errorText).trim(),
          phase: this.phase,
          elapsedMs: Date.now() - this.startedAt,
          stopped: this.endedByStop,
        };
        if (!full && !parts.answer && !parts.process) return;
        await this.pendingReplace;
        if (this.replaceStarted) {
          if (this.sink.finalizeParts) await this.sink.finalizeParts(parts);
          else await this.sink.finalizeReplace?.(full);
        } else await this.sink.send(full || parts.answer);
        return;
      }
      if (text) await this.sink.send(text);
      // ⛔ 没有 agentMessage 正文时不许静默（QQ 这类「只发一条」的渠道，静默 = 用户以为又坏了）：
      //     退而发已产生的内容，并标注它不是正式答复。
      else if (this.composed.trim()) await this.sink.send(`${this.composed.trim()}\n\n（这一轮没有产出正式答复，以上是过程内容。）`);
    } catch (error) {
      // ⛔ 不许静默：正文就是在这里被吞掉的（官方对重复 msg_id+msg_seq 回 HTTP 200 但不落地，
      //    我们这边连一次失败记录都没有 ⇒「有进度气泡、没正文」查不出来）
      this.sink.onError?.("最终回复", error);
    }
  }
}
