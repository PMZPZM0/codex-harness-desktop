/**
 * scheduler：自动化调度引擎 —— 域文件。
 *
 * 09-22 从 electron/harness-services.ts 拆出（纯搬迁，原文逐字未动）。
 * 生效逻辑见下方原始注释块（对齐 WorkBuddy 5.4.5 的决策链）。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { HARNESS_PROVIDER_ID } from "./provider-id";
import { bridgeDial } from "./bridge-dial";
import { shouldBindHarness } from "./thread-provider";
import { randomUUID } from "node:crypto";
import type { CodexServer } from "./codex-server";
import { PROVIDER_RETRY_TUNING } from "./provider-retry";

import { ensureProjectAgentsMd } from "./project-conventions";
import { weixinGateway } from "./features/im-gateways";
import { rpaStore } from "./runtime-refs";
import { startRpaPlayback } from "./rpa-recorder";
import type { RpaRecipe } from "./rpa-store";

// ============================================================================
// 微信投递（09-27）：定时任务跑完后把回合结论主动推给微信用户。
// 三层证据分离：run 的簿记（lastRunAt/nextRunAt）≠ 投递回执（sendText 的 ok 日志）
// ≠ 用户肉眼收到。投递失败**不回滚调度簿记**（任务已执行，只是没送到），但必须留痕。
// ============================================================================

/** 投递目标。channel 目前只有 weixin（个人微信 iLink bot）；to 缺省 = 最近对话用户。 */
export type DeliverTarget = { channel: "weixin"; to?: string };

/** 微信正文气泡的安全长度（超长截断并指回应用会话，避免 iLink 静默丢弃超长消息）。 */
const WEIXIN_DELIVER_MAX_CHARS = 3600;

/** 归一投递配置：只认 weixin；to 空串归 undefined（= 缺省投给最近对话用户）。 */
export function sanitizeDeliver(input: unknown): DeliverTarget | undefined {
  if (!input || typeof input !== "object") return undefined;
  const channel = (input as { channel?: unknown }).channel;
  if (channel !== "weixin") return undefined;
  const rawTo = (input as { to?: unknown }).to;
  const to = typeof rawTo === "string" ? rawTo.trim() : "";
  return to ? { channel: "weixin", to } : { channel: "weixin" };
}

/** 投递正文：任务名 + 回合结论；空结论也要有明确交代（不能发一条空气）。 */
export function buildDeliverText(taskName: string, reply: string, maxChars = WEIXIN_DELIVER_MAX_CHARS): string {
  const body = reply.trim() || "（回合已完成，但没有产出文本内容。）";
  const trimmed = body.length > maxChars
    ? body.slice(0, maxChars) + "\n…（超长截断，完整内容见应用的会话列表）"
    : body;
  return `⏰ 定时任务「${taskName}」执行完成：\n\n${trimmed}`;
}

// ============================================================================
// 自动化调度引擎 —— 对齐 WorkBuddy 的生效逻辑与工作逻辑
// （逆向自 WorkBuddy 5.4.5 的 scheduler-engine.ts / schedule-utils.ts /
//   LocalAutomationScheduler / AutomationMainService 决策链）
//
// 生效逻辑：
//  - RRULE 表达调度（HOURLY / DAILY / WEEKLY / MONTHLY / YEARLY + INTERVAL +
//    BYDAY / BYHOUR / BYMINUTE / BYMONTH / BYMONTHDAY），once 用 scheduledAt
//  - 30s tick 轮询所有 ACTIVE 任务的 nextRunAt，tickInProgress 锁防重入
//  - decide() 决策矩阵：skip（停用 / 未来 / 运行中 / lastRunAt>=nextRunAt）→
//    expire（validUntil 过期 / once 超窗）→ skip_missed（超 24h 窗口 / 熔断）→
//    run（runKind = scheduled | missed）
//  - nextRunAt 严格 > base 的逐格搜索（相位守恒，INTERVAL>1 不漂移），
//    完成时刻（finishedAt）推进，而不是启动时刻
//  - missed 补跑：24h 窗口内 recovery jitter 二次打散（recoveryDispatchAt
//    单调不后延），连续 5 次中断熔断
//  - 运行中去重（running 集合 + 持久化 running 标志，冷启动清残留）、
//    canonical 去重（同 identity 只跑最老一条）、并发上限 3
// ============================================================================

export type ScheduleKind = "interval" | "daily" | "weekly" | "monthly" | "yearly" | "once";

/* P2 批次 2（10-18）：RRULE 解析/构造块已切到 ./scheduler/rrule —— ⛔ 对外导出保持，调用方零改动。 */
import { FULL_WEEK, INDEX_TO_DAY, buildRRuleFromInput, parseRRule } from "./scheduler/rrule";
import type { ParsedRRule } from "./scheduler/rrule";
export { buildRRuleFromInput, parseRRule };

/* P2 批次 1（10-18）：jitter 削峰块已切到 ./scheduler/jitter —— ⛔ 对外导出保持，调用方零改动。 */
import { DEFAULT_JITTER_CONFIG, applyJitter, isPeakHour, removeJitter, stableFractionFromString } from "./scheduler/jitter";
export { applyJitter, removeJitter };

export type ScheduledTask = {
  id: string;
  name: string;
  prompt: string;
  workspace: string;
  model?: string;
  effort: string;
  /** 兼容旧字段：interval 类的间隔分钟数（HOURLY 由它换算，60 = 每 1 小时） */
  intervalMinutes: number;
  /** ACTIVE/PAUSED 的等价物（WorkBuddy 用 status 字段，这里保留 enabled） */
  enabled: boolean;
  /** 指定在哪个会话执行；缺省新建会话 */
  threadId?: string;
  /** 下一次运行的计划时刻（已带 jitter 打散）；null 表示序列已结束 */
  nextRunAt: number | null;
  lastRunAt?: number;
  lastError?: string;
  kind?: ScheduleKind;
  timeOfDay?: string;
  weekdays?: number[];
  /** WorkBuddy 风格调度字段 */
  rrule?: string;
  scheduleType?: "recurring" | "once";
  scheduledAt?: string;
  validFrom?: string;
  validUntil?: string;
  /** 表单扩展字段 */
  monthDay?: number;
  month?: number;
  biweekly?: boolean;
  createdAt?: number;
  /** 最近一次运行的类别：scheduled / missed / manual */
  runKind?: "scheduled" | "missed" | "manual";
  /** 连续中断次数（turn/aborted / 运行异常），>= 5 触发熔断跳过 missed 补跑 */
  consecutiveInterruptCount?: number;
  /** 运行态（持久化以跨重启恢复；冷启动清除 running） */
  running?: boolean;
  displayStatus?: string;
  recoveryDispatchAt?: number;
  recoveryOccurrenceMs?: number;
  recoveryDelayMs?: number;
  /** 投递配置（09-27；缺省 = 只落在应用会话列表里，不外推） */
  deliver?: DeliverTarget;
  /** RPA 定时动作（11-13）：到点直接原生回放录制配方；文本配方仍走模型回合。 */
  rpa?: { recipeId: string; recipeName?: string; native?: boolean };
  /* ── 派活四件套（11-10 用户令：定时任务不能只"叫起一个人"）────────────────
     实测豆包那条「推广汇报每日9:35派投盈」，任务描述写的是：
     「owner 定的分工：推广汇报记录由推广-投盈人工维护。此时数据师明策的每日底表……」
     ⇒ 到点那一轮，模型拿到的是**谁做、为什么是他、依赖谁的表**，不是一句"提醒一下"。
     ⛔ 这四个字段只影响投递文本（composeTaskPrompt），不改调度语义。 */
  /** 派给谁（群成员 / 专家 / 子智能体名）。空 = 不指定，由执行会话自己判断。 */
  assignee?: string;
  /** 分工说明（为什么派他）。写清"由谁负责哪一段"，避免到点又变成全员讨论。 */
  duty?: string;
  /** 依赖：别人的产出（"数据师-明策的每日底表"）。缺依赖时要求它问，⛔ 不许自己编。 */
  dependsOn?: string[];
  /** 归档到哪个群/任务的产物目录（缺省不归档约定）。 */
  archiveHint?: string;
  /* ⛔⛔ 11-10 用户令「外面的定时工具跟工作伙伴里面的定时工具要**独立开**」：
     同一套调度引擎（同表 / 同 rrule / 同执行器），但**归属分两套、互不串台**：
       · kind: "chat"   —— 用户在会话里建的（设置 → 定时任务 里管）
       · kind: "group"  —— 工作伙伴里的智能体建的（只在本群 / 本成员视角可见）
     ⛔ 不是另造一套调度器；是给同一张表加一列归属，读的时候按身份过滤。 */
  origin?: { kind: "chat" | "group"; by?: string; groupId?: string };
};

/**
 * 定时任务的**投递文本**：把「派给谁 / 为什么派他 / 依赖谁」并进任务体。
 *
 * ⛔ 为什么不另起一条系统消息：到点那一轮模型只读 prompt，看不到调度簿记 ——
 *   分工不并进来，它就只能"提醒用户一下"，而不会真的去推进。
 * ⛔ 四个字段都没填时**原样返回**（旧任务行为零变化）。
 */
export function composeTaskPrompt(task: ScheduledTask): string {
  const assignee = String(task.assignee ?? "").trim();
  const duty = String(task.duty ?? "").trim();
  const deps = Array.isArray(task.dependsOn) ? task.dependsOn.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
  const archive = String(task.archiveHint ?? "").trim();
  if (!assignee && !duty && !deps.length && !archive) return task.prompt;
  const lines = ["[定时任务 · 到点执行]", `任务：${task.name}`];
  if (assignee) lines.push(`这一步派给：${assignee}${duty ? `（分工：${duty}）` : ""}`);
  else if (duty) lines.push(`分工：${duty}`);
  if (deps.length) lines.push(`依赖：${deps.join("、")} —— 拿不到就先问，⛔ 不要自己编数`);
  if (archive) lines.push(`产物归档：${archive}`);
  lines.push("", "要做的事：", task.prompt);
  lines.push(
    "",
    "完成标准：给出可核对的产出（数字 / 文件路径 / 明确结论）。⛔ 不要只回「已完成」；"
      + (assignee ? `该 ${assignee} 做的部分就交给它做，你不要替它编。` : "该谁做的部分就交给谁。"),
  );
  return lines.join("\n");
}

// ---------- 常量（对齐 WorkBuddy） ----------
const RUN_TICK_MS = 30_000;
const MISSED_RUN_WINDOW_MS = 1440 * 60 * 1_000;
const SCHEDULED_RUN_GRACE_MS = 35_000;
const AUTOMATION_RUN_TIMEOUT_MS = 90 * 60 * 1_000;
const MAX_CONCURRENT_RUNS = 3;
const AUTOMATION_RECOVERY_INTERRUPT_CIRCUIT_MAX = 5;
const MAX_RECURRING_LOOKAHEAD_DAYS = 366 * 5;
function parseIsoTimestamp(value?: string): number | undefined {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

// ---------- 区间锚点（相位守恒） ----------
function startOfDayMs(timestampMs: number): number {
  const date = new Date(timestampMs);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function startOfWeekMs(timestampMs: number): number {
  const date = new Date(timestampMs);
  date.setHours(0, 0, 0, 0);
  const weekdayOffset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - weekdayOffset);
  return date.getTime();
}

function getMonthIndex(timestampMs: number): number {
  const date = new Date(timestampMs);
  return date.getFullYear() * 12 + date.getMonth();
}

function matchesDayInterval(candidateMs: number, anchorDayMs: number, intervalDays: number): boolean {
  const dayDiff = Math.floor((startOfDayMs(candidateMs) - anchorDayMs) / (24 * 60 * 60 * 1_000));
  return dayDiff >= 0 && dayDiff % Math.max(1, intervalDays) === 0;
}

function matchesWeekInterval(candidateMs: number, anchorWeekStartMs: number, intervalWeeks: number): boolean {
  const weekDiff = Math.floor((startOfWeekMs(candidateMs) - anchorWeekStartMs) / (7 * 24 * 60 * 60 * 1_000));
  return weekDiff >= 0 && weekDiff % Math.max(1, intervalWeeks) === 0;
}

function matchesMonthInterval(candidateMs: number, anchorMonthIndex: number, intervalMonths: number): boolean {
  const monthDiff = getMonthIndex(candidateMs) - anchorMonthIndex;
  return monthDiff >= 0 && monthDiff % Math.max(1, intervalMonths) === 0;
}

function matchesYearInterval(candidateYear: number, anchorYear: number, intervalYears: number): boolean {
  const yearDiff = candidateYear - anchorYear;
  return yearDiff >= 0 && yearDiff % Math.max(1, intervalYears) === 0;
}

function getJitterLookbackBufferMs(): number {
  return Math.max(DEFAULT_JITTER_CONFIG.peakJitterMs, DEFAULT_JITTER_CONFIG.nonPeakJitterMs);
}

function getSearchStartMs(baseMs: number, lastRunAt: number | undefined, validFromMs: number | undefined): number {
  const lowerBound = typeof lastRunAt === "number" ? lastRunAt + getJitterLookbackBufferMs() + 1 : baseMs + 1;
  return Math.max(lowerBound, validFromMs ?? Number.NEGATIVE_INFINITY);
}

function getIntervalAnchorMs(task: Pick<ScheduledTask, "createdAt">, validFromMs: number | undefined, fallbackMs: number): number {
  const createdAtMs = typeof task.createdAt === "number" ? task.createdAt : fallbackMs;
  return Math.max(validFromMs ?? createdAtMs, createdAtMs);
}

function shiftToAllowedHourlyDay(candidateMs: number, byday: string[]): number | null {
  if (byday.length === 0) return candidateMs;
  const allowedDays = new Set(byday);
  let candidate = candidateMs;
  for (let attempt = 0; attempt < 336; attempt += 1) {
    const dayCode = INDEX_TO_DAY[new Date(candidate).getDay()];
    if (dayCode && allowedDays.has(dayCode)) return candidate;
    candidate += 3_600_000;
  }
  return null;
}

// ---------- 五个频率的 nextRunAt 计算（严格 > base，相位守恒） ----------
function computeOnceNextRunAt(task: ScheduledTask, validFromMs: number | undefined, validUntilMs: number | undefined, lastRunAt: number | undefined): number | null {
  const scheduledAtMs = parseIsoTimestamp(task.scheduledAt);
  if (scheduledAtMs === undefined) return null;
  if (validFromMs !== undefined && scheduledAtMs < validFromMs) return null;
  if (validUntilMs !== undefined && scheduledAtMs > validUntilMs) return null;
  if (typeof lastRunAt === "number" && lastRunAt >= scheduledAtMs) return null;
  return scheduledAtMs;
}

function computeHourlyNextRunAt(parsed: ParsedRRule, automationId: string, baseMs: number, validFromMs: number | undefined, validUntilMs: number | undefined, lastRunAt: number | undefined): number | null {
  const intervalMs = parsed.intervalHours * 3_600_000;
  let candidate = typeof lastRunAt === "number" ? lastRunAt + intervalMs : baseMs + intervalMs;
  if (validFromMs !== undefined && candidate < validFromMs) candidate = validFromMs;
  const shifted = shiftToAllowedHourlyDay(candidate, parsed.byday);
  if (shifted === null) return null;
  if (validUntilMs !== undefined && shifted > validUntilMs) return null;
  return applyJitter(shifted, automationId, intervalMs);
}

function computeDailyNextRunAt(parsed: ParsedRRule, automationId: string, baseMs: number, validFromMs: number | undefined, validUntilMs: number | undefined, lastRunAt: number | undefined): number | null {
  const searchStartMs = getSearchStartMs(baseMs, lastRunAt, validFromMs);
  const searchStart = new Date(searchStartMs);
  const anchorDayMs = startOfDayMs(validFromMs ?? baseMs);
  for (let offset = 0; offset <= MAX_RECURRING_LOOKAHEAD_DAYS; offset += 1) {
    const candidate = new Date(searchStart);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(parsed.byhour, parsed.byminute, 0, 0);
    if (candidate.getTime() < searchStartMs) continue;
    if (!matchesDayInterval(candidate.getTime(), anchorDayMs, parsed.interval)) continue;
    const candidateMs = candidate.getTime();
    if (validUntilMs !== undefined && candidateMs > validUntilMs) return null;
    return applyJitter(candidateMs, automationId, 24 * 60 * 60 * 1_000 * parsed.interval);
  }
  return null;
}

function computeWeeklyNextRunAt(parsed: ParsedRRule, task: ScheduledTask, baseMs: number, validFromMs: number | undefined, validUntilMs: number | undefined, lastRunAt: number | undefined): number | null {
  const searchStartMs = getSearchStartMs(baseMs, lastRunAt, validFromMs);
  const searchStart = new Date(searchStartMs);
  const allowedDays = parsed.byday.length > 0 ? new Set(parsed.byday) : new Set(FULL_WEEK);
  const anchorWeekStartMs = startOfWeekMs(getIntervalAnchorMs(task, validFromMs, baseMs));
  for (let offset = 0; offset <= MAX_RECURRING_LOOKAHEAD_DAYS; offset += 1) {
    const candidate = new Date(searchStart);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(parsed.byhour, parsed.byminute, 0, 0);
    if (candidate.getTime() < searchStartMs) continue;
    const dayCode = INDEX_TO_DAY[candidate.getDay()];
    if (!dayCode || !allowedDays.has(dayCode)) continue;
    if (!matchesWeekInterval(candidate.getTime(), anchorWeekStartMs, parsed.interval)) continue;
    const candidateMs = candidate.getTime();
    if (validUntilMs !== undefined && candidateMs > validUntilMs) return null;
    return applyJitter(candidateMs, task.id, 7 * 24 * 60 * 60 * 1_000 * parsed.interval);
  }
  return null;
}

function computeMonthlyNextRunAt(parsed: ParsedRRule, task: ScheduledTask, baseMs: number, validFromMs: number | undefined, validUntilMs: number | undefined, lastRunAt: number | undefined): number | null {
  const searchStartMs = getSearchStartMs(baseMs, lastRunAt, validFromMs);
  const searchStart = new Date(searchStartMs);
  const allowedDays = new Set(parsed.bymonthday);
  const anchorMonthIndex = getMonthIndex(getIntervalAnchorMs(task, validFromMs, baseMs));
  for (let offset = 0; offset <= MAX_RECURRING_LOOKAHEAD_DAYS; offset += 1) {
    const candidate = new Date(searchStart);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(parsed.byhour, parsed.byminute, 0, 0);
    if (candidate.getTime() < searchStartMs) continue;
    if (!allowedDays.has(candidate.getDate())) continue;
    if (!matchesMonthInterval(candidate.getTime(), anchorMonthIndex, parsed.interval)) continue;
    const candidateMs = candidate.getTime();
    if (validUntilMs !== undefined && candidateMs > validUntilMs) return null;
    return applyJitter(candidateMs, task.id, 30 * 24 * 60 * 60 * 1_000 * parsed.interval);
  }
  return null;
}

function computeYearlyNextRunAt(parsed: ParsedRRule, task: ScheduledTask, baseMs: number, validFromMs: number | undefined, validUntilMs: number | undefined, lastRunAt: number | undefined): number | null {
  const searchStartMs = getSearchStartMs(baseMs, lastRunAt, validFromMs);
  const searchStart = new Date(searchStartMs);
  const allowedMonths = new Set(parsed.bymonth);
  const allowedMonthDays = new Set(parsed.bymonthday);
  const anchorYear = new Date(getIntervalAnchorMs(task, validFromMs, baseMs)).getFullYear();
  for (let offset = 0; offset <= MAX_RECURRING_LOOKAHEAD_DAYS; offset += 1) {
    const candidate = new Date(searchStart);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(parsed.byhour, parsed.byminute, 0, 0);
    if (candidate.getTime() < searchStartMs) continue;
    if (!allowedMonths.has(candidate.getMonth() + 1)) continue;
    if (!allowedMonthDays.has(candidate.getDate())) continue;
    if (!matchesYearInterval(candidate.getFullYear(), anchorYear, parsed.interval)) continue;
    const candidateMs = candidate.getTime();
    if (validUntilMs !== undefined && candidateMs > validUntilMs) return null;
    return applyJitter(candidateMs, task.id, 365 * 24 * 60 * 60 * 1_000 * parsed.interval);
  }
  return null;
}

/** 依调度重算 nextRunAt（严格 > baseMs；返回 null 表示序列结束）。lastRunAt 只在 missed 场景传入 */
export function computeNextRunAt(task: ScheduledTask, baseMs: number, lastRunAt?: number): number | null {
  const normalizedBaseMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const validFromMs = parseIsoTimestamp(task.validFrom);
  const validUntilMs = parseIsoTimestamp(task.validUntil);
  if (validFromMs !== undefined && validUntilMs !== undefined && validFromMs > validUntilMs) return null;
  if (task.scheduleType === "once") return computeOnceNextRunAt(task, validFromMs, validUntilMs, lastRunAt);
  let parsed: ParsedRRule;
  try {
    parsed = parseRRule(task.rrule ?? "");
  } catch {
    return null;
  }
  if (parsed.freq === "HOURLY") return computeHourlyNextRunAt(parsed, task.id, normalizedBaseMs, validFromMs, validUntilMs, lastRunAt);
  if (parsed.freq === "DAILY") return computeDailyNextRunAt(parsed, task.id, normalizedBaseMs, validFromMs, validUntilMs, lastRunAt);
  if (parsed.freq === "WEEKLY") return computeWeeklyNextRunAt(parsed, task, normalizedBaseMs, validFromMs, validUntilMs, lastRunAt);
  if (parsed.freq === "MONTHLY") return computeMonthlyNextRunAt(parsed, task, normalizedBaseMs, validFromMs, validUntilMs, lastRunAt);
  return computeYearlyNextRunAt(parsed, task, normalizedBaseMs, validFromMs, validUntilMs, lastRunAt);
}

// ---------- missed 判定 / 恢复打散 / 熔断 ----------
function isWithinMissedRunWindow(nextRunAt: number, now: number): boolean {
  return now - nextRunAt <= MISSED_RUN_WINDOW_MS;
}

function getRecoveryWindowMs(occurrenceMs: number): number {
  return isPeakHour(occurrenceMs) ? 1200 * 1_000 : 600 * 1_000;
}

function computeRecoveryDelayMs(automationId: string, occurrenceMs: number, windowMs: number): number {
  if (!Number.isFinite(windowMs) || windowMs <= 0) return 0;
  const fraction = stableFractionFromString(`${automationId}:${occurrenceMs}`);
  return Math.floor(fraction * windowMs);
}

/** 恢复期补跑延迟不能顶到 24h 窗口最后一毫秒，预留一个 scheduler grace/tick */
function getSafeRecoveryDelayMs(automationId: string, occurrenceMs: number, windowMs: number, now: number): number {
  const delayMs = computeRecoveryDelayMs(automationId, occurrenceMs, windowMs);
  if (delayMs <= 0) return 0;
  const maxDelayMs = occurrenceMs + MISSED_RUN_WINDOW_MS - SCHEDULED_RUN_GRACE_MS - now;
  if (maxDelayMs <= 0) return 0;
  return Math.min(delayMs, maxDelayMs);
}

// ---------- canonical 去重（同 identity 只跑最老一条） ----------
function normalizeText(value?: string): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function getAutomationRunIdentity(task: ScheduledTask): string {  return JSON.stringify({
    prompt: normalizeText(task.prompt),
    scheduleType: task.scheduleType ?? "recurring",
    schedule: task.scheduleType === "once" ? normalizeText(task.scheduledAt) : (task.rrule ?? "").toUpperCase(),
    validFrom: normalizeText(task.validFrom),
    validUntil: normalizeText(task.validUntil),
    workspace: path.resolve(task.workspace),
    model: normalizeText(task.model),
    effort: normalizeText(task.effort),
  });
}

/** 定时 RPA 原生回放：等到播放器退出（或超时）再推进 nextRunAt。 */
async function waitForScheduledRpa(recipe: RpaRecipe): Promise<{ ok: boolean; error: string }> {
  return await new Promise((resolve) => {
    let done = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (result: { ok: boolean; error: string }) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    timer = setTimeout(() => finish({ ok: false, error: "RPA 回放超时（90 分钟）" }), AUTOMATION_RUN_TIMEOUT_MS);
    void startRpaPlayback(recipe, null, (result) => finish(result))
      .then((result) => { if (!result.ok) finish({ ok: false, error: result.error || "RPA 回放启动失败" }); })
      .catch((error) => finish({ ok: false, error: String((error as Error)?.message ?? error) }));
  });
}

export class Scheduler {
  private tasks: ScheduledTask[] = [];
  private loaded = false;
  private timer?: NodeJS.Timeout;
  private tickInProgress = false;
  private running = new Set<string>();
  /** 原生键鼠回放是全局单例（同一时刻只能有一个），多个 RPA 定时到点时串行执行。 */
  private nativeRpaRunning = false;

  constructor(
    private readonly file: string,
    private readonly server: CodexServer,
    private readonly getModel: () => Promise<{ model: string; provider: string; name: string; baseUrl: string } | null>,
    private readonly log: (message: string) => void,
    /** 投递函数（DI 供离线冒烟注入 stub；生产缺省走微信网关） */
    private readonly deliverer?: (text: string, to?: string) => Promise<void>,
  ) {}

  async start() {
    await this.load();
    // 启动信息是技术性心跳：只在 DevTools 控制台打印，不发给 UI，避免污染用户对话。
    // 业务事件（保存/运行/失败/恢复）继续走 this.log → IPC → 系统卡。
    console.log(`[Scheduler] 启动调度器（每 ${RUN_TICK_MS / 1000}s tick，对齐 WorkBuddy SchedulerEngine）`);
    this.timer = setInterval(() => this.runTickSafely(), RUN_TICK_MS);
    this.runTickSafely();
  }

  /** tick 的安全包装（09-24，评估报告 §4.4 复核后的**降级结论**）：
   *  tick() 内是 try/finally、**没有 catch** ⇒ 一次抛出会变成 unhandled rejection
   *  （Electron 里表现为控制台噪音/进程警告）。⛔ 但它**不会**让调度停摆：
   *  finally 已复位 tickInProgress、定时器也不受影响，下一轮照常跑。
   *  所以这条是卫生问题而非"调度器会静默死掉"（审计原判过重，此处按实测降级）。
   *  仍然兜住：unhandled rejection 是 Electron 未来版本可能收紧的形态。 */
  private runTickSafely() {
    void this.tick().catch((error) => console.warn("[Scheduler] tick 抛出（已捕获，下一轮继续）:", error));
  }

  stop() { if (this.timer) clearInterval(this.timer); }

  async list() { await this.load(); return this.tasks; }

  async save(input: Partial<ScheduledTask>) {
    await this.load();
    if (!input.name?.trim() || !input.prompt?.trim() || !input.workspace?.trim()) throw new Error("定时任务需要名称、提示词和工作区");
    const kind: ScheduleKind = input.kind ?? (input.scheduleType === "once" ? "once" : "interval");
    const current = input.id ? this.tasks.find((entry) => entry.id === input.id) : undefined;
    const rrule = input.rrule?.trim() || (kind !== "once" ? buildRRuleFromInput(kind, input.timeOfDay, input.weekdays, input.intervalMinutes, input.monthDay, input.month, input.biweekly) : "");
    if (kind !== "once") parseRRule(rrule); // 非法 RRULE 直接抛错，避免静默错配
    const now = Date.now();
    const task: ScheduledTask = {
      id: current?.id ?? input.id ?? randomUUID(),
      name: input.name.trim(), prompt: input.prompt.trim(), workspace: path.resolve(input.workspace),
      model: input.model?.trim() || undefined, effort: input.effort || "ultra",
      intervalMinutes: kind === "interval" ? Math.max(1, Math.ceil((Number(input.intervalMinutes) || 60) / 60) * 60) : kind === "daily" ? 1440 : kind === "weekly" ? 10080 : kind === "monthly" ? 43200 : 525600,
      enabled: input.enabled !== false,
      threadId: input.threadId || undefined,
      nextRunAt: null,
      lastRunAt: current?.lastRunAt, lastError: undefined,
      kind, timeOfDay: input.timeOfDay, weekdays: input.weekdays,
      rrule: rrule || undefined,
      scheduleType: input.scheduleType ?? (kind === "once" ? "once" : "recurring"),
      scheduledAt: input.scheduledAt, validFrom: input.validFrom, validUntil: input.validUntil,
      monthDay: input.monthDay, month: input.month, biweekly: input.biweekly,
      createdAt: current?.createdAt ?? now,
      consecutiveInterruptCount: current?.consecutiveInterruptCount ?? 0,
      /* ⛔ 11-10：派活四件套 + 归属必须逐字段透传。
         这里是 save() 的**唯一构造点** —— 漏一个字段，调用方传进来也静默丢掉
         （这正是"只加 schema 不落库"那类假功能）。局部更新时缺省保留原值。 */
      assignee: input.assignee === undefined ? current?.assignee : (input.assignee || undefined),
      duty: input.duty === undefined ? current?.duty : (input.duty || undefined),
      dependsOn: input.dependsOn === undefined ? current?.dependsOn : (input.dependsOn?.length ? input.dependsOn : undefined),
      archiveHint: input.archiveHint === undefined ? current?.archiveHint : (input.archiveHint || undefined),
      origin: input.origin === undefined ? current?.origin : input.origin,
      // 投递配置：显式传入才改（含 undefined = 明确清除）；缺省保留原值（会话里做局部更新不打掉已有投递）
      deliver: input.deliver === undefined ? current?.deliver : sanitizeDeliver(input.deliver),
      // RPA 定时动作：显式传入才改；局部更新（如只改时间）保留原绑定。
      rpa: input.rpa === undefined ? current?.rpa : (input.rpa ? {
        recipeId: String((input.rpa as { recipeId?: unknown }).recipeId ?? "").trim(),
        recipeName: String((input.rpa as { recipeName?: unknown }).recipeName ?? "").trim() || undefined,
        native: (input.rpa as { native?: unknown }).native === true,
      } : undefined),
    };
    task.nextRunAt = input.enabled === false ? (current?.nextRunAt ?? computeNextRunAt(task, now)) : computeNextRunAt(task, now);
    this.tasks = current ? this.tasks.map((entry) => entry.id === task.id ? task : entry) : [task, ...this.tasks];
    await this.write();
    this.log(`[Scheduler] 已保存「${task.name}」 nextRunAt=${task.nextRunAt ? new Date(task.nextRunAt).toLocaleString("zh-CN") : "无（序列已结束）"}${task.rrule ? ` rrule=${task.rrule}` : ""}`);
    return task;
  }

  async remove(id: string) { await this.load(); this.tasks = this.tasks.filter((entry) => entry.id !== id); await this.write(); }

  async runNow(id: string) {
    await this.load();
    const task = this.tasks.find((entry) => entry.id === id);
    if (!task) throw new Error("定时任务不存在");
    if (!task.enabled) throw new Error("定时任务已停用");
    if (this.running.has(task.id)) throw new Error("该任务正在运行中");
    if (task.rpa?.native && this.nativeRpaRunning) throw new Error("另一个 RPA 原生回放正在运行，请等它结束");
    void this.run(task, "manual").catch(() => undefined);
  }

  // ---------- tick：30s 轮询 + 决策矩阵 ----------
  private async tick() {
    if (this.tickInProgress) return;
    this.tickInProgress = true;
    try {
      const now = Date.now();
      const engineReady = (await this.getModel()) !== null; // 对齐 WorkBuddy wait_login：引擎未就绪不推进
      const modelReady = engineReady;
      const actives = this.tasks.filter((entry) => entry.enabled);
      const canonicalIds = this.getCanonicalAutomationIds(actives);
      for (const task of actives) {
        if (this.running.has(task.id)) continue;
        const identity = getAutomationRunIdentity(task);
        if (canonicalIds.get(identity) !== task.id) {
          this.log(`[Scheduler] 跳过重复自动化「${task.name}」(${task.id})`);
          continue;
        }
        const decision = this.decide(task, now, modelReady || task.rpa?.native === true);
        if (decision.action === "skip") continue;
        if (decision.action === "wait") {
          task.displayStatus = "waiting_model";
          continue;
        }
        if (decision.action === "expire") {
          this.log(`[Scheduler] 「${task.name}」已过期（${decision.reasonCode}），停用`);
          task.enabled = false;
          task.displayStatus = "expired";
          task.nextRunAt = null;
          await this.write();
          continue;
        }
        if (decision.action === "skip_missed") {
          this.log(`[Scheduler] 「${task.name}」错过补跑窗口（${decision.reasonCode}），推进到下一计划点`);
          this.advanceMissedNextRunAt(task, now);
          await this.write();
          continue;
        }
        if (this.running.size >= MAX_CONCURRENT_RUNS) continue; // 并发满：留待下个 tick
        void this.run(task, decision.runKind ?? "scheduled", decision.missedScheduledAt).catch(() => undefined);
      }
    } finally {
      this.tickInProgress = false;
    }
  }

  /** 决策矩阵（对齐 WorkBuddy LocalAutomationScheduler.decide + AutomationMainService.decideDueAutomation） */
  private decide(task: ScheduledTask, now: number, engineReady: boolean): { action: "skip" | "wait" | "expire" | "skip_missed" | "run"; reasonCode?: string; runKind?: "scheduled" | "missed"; missedScheduledAt?: number } {
    if (!task.enabled) return { action: "skip", reasonCode: "paused" };
    if (task.running) return { action: "skip", reasonCode: "running" };
    const nextRunAt = task.nextRunAt;
    if (typeof nextRunAt !== "number" || !Number.isFinite(nextRunAt)) return { action: "skip", reasonCode: "no_next_run" };
    if (nextRunAt > now) return { action: "skip", reasonCode: "future" };
    if (typeof task.lastRunAt === "number" && task.lastRunAt >= nextRunAt) return { action: "skip", reasonCode: "already_run" };
    if (task.displayStatus === "missed_pending" && typeof task.recoveryDispatchAt === "number" && Number.isFinite(task.recoveryDispatchAt) && now < task.recoveryDispatchAt) return { action: "skip", reasonCode: "recovery_waiting" };
    const validUntilMs = parseIsoTimestamp(task.validUntil);
    if (validUntilMs !== undefined && now > validUntilMs) return { action: "expire", reasonCode: "valid_until_passed" };
    const isMissed = this.shouldTreatDueRunAsMissed(task, now);
    if (isMissed && !isWithinMissedRunWindow(nextRunAt, now)) {
      if (task.scheduleType === "once") return { action: "expire", reasonCode: "once_window_expired" };
      return { action: "skip_missed", reasonCode: "missed_window_expired" };
    }
    if (isMissed && task.scheduleType !== "once" && (task.consecutiveInterruptCount ?? 0) >= AUTOMATION_RECOVERY_INTERRUPT_CIRCUIT_MAX) {
      return { action: "skip_missed", reasonCode: "recovery_circuit_broken" };
    }
    if (!engineReady) return { action: "wait", reasonCode: "waiting_for_model" };
    return { action: "run", runKind: isMissed ? "missed" : "scheduled", missedScheduledAt: isMissed ? nextRunAt : undefined };
  }

  /** 到点判定：超过 35s 宽限（一个 tick）才算 missed；等待/恢复期恒算 missed */
  private shouldTreatDueRunAsMissed(task: ScheduledTask, now: number): boolean {
    if (!Number.isFinite(task.nextRunAt as number)) return false;
    if (task.displayStatus === "waiting_login" || task.displayStatus === "waiting_model" || task.displayStatus === "missed_pending") return true;
    const nextRunAt = task.nextRunAt as number;
    return now - removeJitter(nextRunAt, task.id) > SCHEDULED_RUN_GRACE_MS;
  }

  // ---------- 运行 ----------
  private async run(task: ScheduledTask, runKind: "scheduled" | "missed" | "manual", missedScheduledAt?: number) {
    // missed 补跑先走恢复打散：未到放行时刻则保持 missed_pending 等待（不占用 running 槽）
    if (runKind === "missed" && missedScheduledAt !== undefined && task.scheduleType !== "once") {
      if (await this.holdMissedRunForRecovery(task, missedScheduledAt)) return;
    }
    /* 原生回放全局单例：另一个 RPA 正在回放时，本任务保持到期待跑（nextRunAt 不推进），
       等它结束后下一 tick 再执行；手动「立即运行」直接告知。 */
    if (task.rpa?.native && this.nativeRpaRunning) {
      if (runKind === "manual") throw new Error("另一个 RPA 原生回放正在运行，请等它结束");
      task.displayStatus = "waiting_rpa";
      this.log(`[Scheduler] 「${task.name}」等待另一个 RPA 回放结束`);
      await this.write();
      return;
    }
    this.running.add(task.id);
    task.running = true;
    task.runKind = runKind;
    this.log(`[Scheduler] 运行「${task.name}」(${task.id}) runKind=${runKind}${missedScheduledAt !== undefined ? ` missedScheduledAt=${new Date(missedScheduledAt).toLocaleString("zh-CN")}` : ""}`);
    let finishedAt = Date.now();
    let interrupted = false;
    let usedNativeRpa = false;
    /* 12-26 统一内部沟通：定时任务收尾也要进收件箱（channel=scheduler，带执行会话 id 便于追查）。 */
    let resultText = "";
    let ranThreadId = "";
    let runFailed = false;
    try {
      /* RPA 定时：录制配方到点直接原生回放（不依赖模型/会话）；文本配方继续走下面的模型回合。 */
      let nativeRpa = false;
      let scheduledRecipe: RpaRecipe | null = null;
      if (task.rpa?.recipeId) {
        const recipe = (await rpaStore.listRecipes()).find((entry) => entry.id === task.rpa!.recipeId);
        if (!recipe) throw new Error("RPA 配方不存在（可能已被删除），请重新设置定时或删除这条任务");
        scheduledRecipe = recipe;
        if (Array.isArray(recipe.actions) && recipe.actions.length) {
          const hasTarget = Boolean(recipe.target) || recipe.actions.some((action) => action.type === "focus" && Boolean(action.title || action.bundle));
          if (!hasTarget) throw new Error("录制配方没有目标应用，不能后台定时回放（请打开目标应用后手动运行）");
          nativeRpa = true;
          usedNativeRpa = true;
          this.nativeRpaRunning = true;
          const result = await waitForScheduledRpa(recipe);
          if (!result.ok) throw new Error(result.error || "RPA 原生回放失败");
          finishedAt = Date.now();
          task.lastError = undefined;
          task.consecutiveInterruptCount = 0;
          this.log(`[Scheduler] 「${task.name}」RPA 原生回放完成（${recipe.name}）`);
          resultText = `RPA 配方「${recipe.name}」原生回放完成（不经过模型会话）。`;
        }
      }
      if (!nativeRpa) {
      const model = await this.getModel();
      if (!model) throw new Error("尚未配置自定义模型");
      let threadId: string;
      if (task.threadId) {
        // 指定会话执行：resume 恢复上下文，不新建；失败则回退新建
        try {
          const resumed = await this.server.request("thread/resume", { threadId: task.threadId, excludeTurns: false }) as any;
          threadId = resumed.thread?.id ?? task.threadId;
        } catch {
          threadId = task.threadId;
        }
      } else {
        await ensureProjectAgentsMd(String(task.workspace));
        const started = await this.server.request("thread/start", {
          model: task.model || model.model,
          /* ⛔ 官方订阅 / 未配置自定义模型时留空（判据见 thread-provider.shouldBindHarness）；
             有自定义供应商时 base_url 必须过 bridgeDial —— 直连原始地址会绕过本地协议桥。 */
          ...(shouldBindHarness(model) ? { modelProvider: HARNESS_PROVIDER_ID } : {}),
          cwd: task.workspace,
          approvalPolicy: "never",
          sandbox: "workspace-write",
          ...(shouldBindHarness(model) ? { config: { model_provider: HARNESS_PROVIDER_ID, model_providers: { [HARNESS_PROVIDER_ID]: { name: model.name, base_url: bridgeDial(String(model.provider ?? ""), model.baseUrl), env_key: "CODEX_HARNESS_API_KEY", wire_api: "responses", requires_openai_auth: false, ...PROVIDER_RETRY_TUNING } } } } : {}),
          dynamicTools: [
            { type: "function", name: "memory_recall", description: "按当前任务查询相关记忆。", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
          ],
        }) as any;
        threadId = started.thread.id;
      }
      ranThreadId = threadId;
      const startedAt = Date.now();
      /* 文本 RPA 定时在到点时读取**当前配方步骤**（不是保存定时时的快照），配方更新后自动跟随。 */
      const taskPrompt = scheduledRecipe && !(Array.isArray(scheduledRecipe.actions) && scheduledRecipe.actions.length)
        ? `请执行 RPA 配方「${scheduledRecipe.name}」：\n${scheduledRecipe.steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`
        : composeTaskPrompt(task);
      /* ⛔ 用 composeTaskPrompt 而不是裸 task.prompt：派给谁 / 分工 / 依赖要一起进这一轮。 */
      await this.server.request("turn/start", { threadId, input: [{ type: "text", text: taskPrompt, text_elements: [] }], model: task.model || model.model, effort: task.effort });
      // 等待该线程首回合真正完成，用 finishedAt 推进下一次（对齐 WorkBuddy advanceNextRunAt(finishedAt)）
      const outcome = await this.waitForTurnCompletion(threadId, AUTOMATION_RUN_TIMEOUT_MS);
      finishedAt = Date.now();
      if (outcome.outcome === "completed") {
        task.lastError = undefined;
        task.consecutiveInterruptCount = 0;
        resultText = String(outcome.replyText ?? "").trim();
        this.log(`[Scheduler] 「${task.name}」回合完成，用时 ${Math.round((finishedAt - startedAt) / 1000)}s`);
        if (task.deliver?.channel === "weixin") {
          try {
            await this.deliverWeixin(task, outcome.replyText);
          } catch (error: any) {
            // ⛔ 投递失败不回滚调度簿记（任务已执行、nextRunAt 照常推进），但必须留痕可查
            task.lastError = `微信投递失败：${error.message}`;
            this.log(`[Scheduler] 「${task.name}」微信投递失败：${error.message}`);
          }
        }
      } else {
        interrupted = true;
        task.consecutiveInterruptCount = (task.consecutiveInterruptCount ?? 0) + 1;
        this.log(`[Scheduler] 「${task.name}」回合被中断（${outcome}）`);
      }
      }
    } catch (error: any) {
      runFailed = true;
      task.lastError = error.message;
      task.consecutiveInterruptCount = (task.consecutiveInterruptCount ?? 0) + 1;
      this.log(`[Scheduler] 「${task.name}」失败：${error.message}`);
    }
    task.lastRunAt = finishedAt;
    task.running = false;
    task.displayStatus = interrupted ? "interrupted" : undefined;
    task.recoveryDispatchAt = undefined;
    task.recoveryOccurrenceMs = undefined;
    task.recoveryDelayMs = undefined;
    this.running.delete(task.id);
    if (usedNativeRpa) this.nativeRpaRunning = false;
    this.advanceNextRunAt(task, finishedAt);
    await this.write();
    /* 12-26：收尾结果写进收件箱（完成 / 失败 / 中断；只入箱，带定时任务 id 与执行会话 id）。 */
    try {
      const comm = await import("./agent-comm");
      await comm.recordSchedulerRun({
        task: { id: task.id, name: task.name, assignee: task.assignee, threadId: task.threadId },
        status: interrupted ? "interrupted" : runFailed ? "failed" : "done",
        text: resultText,
        error: runFailed ? String(task.lastError ?? "") : "",
        threadId: ranThreadId || task.threadId || "",
      });
    } catch { /* 记录失败不影响调度簿记 */ }
  }

  /**
   * 投递回合结论（09-27）。deliverer DI 优先（离线冒烟注入 stub）；生产走微信网关：
   * to 显式指定 = 发给该用户；缺省 = 最近对话用户（iLink 正文气泡依赖 context_token，
   * 「最近发过消息的人」是最可靠的投递对象）。
   */
  private async deliverWeixin(task: ScheduledTask, reply: string): Promise<void> {
    const text = buildDeliverText(task.name, reply);
    if (this.deliverer) return this.deliverer(text, task.deliver?.to);
    if (!weixinGateway) throw new Error("微信机器人未初始化");
    if (!weixinGateway.hasSession()) throw new Error("微信机器人未登录（设置 → 机器人管理 扫码绑定）");
    const to = task.deliver?.to?.trim();
    if (to) await weixinGateway.sendText(to, text);
    else await weixinGateway.sendToBoundUser(text);
  }

  /** 完成时刻推进 nextRunAt（严格 > base；若原 nextRunAt 已晚于本次完成时刻则保持，如手动提前运行） */
  private advanceNextRunAt(task: ScheduledTask, base: number) {
    if (typeof task.nextRunAt === "number" && task.nextRunAt > base) return;
    // ⛔ 09-28 修复：必须把 lastRunAt 传下去。`computeOnceNextRunAt` 判「这条一次性任务已经跑过」
    //    的依据就是 `lastRunAt >= scheduledAt`；原实现漏传第三个参数 ⇒ 跑完仍返回 scheduledAt
    //    （一个**过去时刻**）当「下一次运行」，任务永远不结束序列（离线冒烟实测：
    //    once 任务跑完 nextRunAt=1790579381351 而不是 null）。
    //    对周期任务是同值无害：hourly/daily 系列本就用 lastRunAt 或 base(=finishedAt) 作起点，
    //    两者此刻相等。
    const next = computeNextRunAt(task, base, task.lastRunAt);
    task.nextRunAt = next;
    this.log(`[Scheduler] 「${task.name}」下一次运行：${next ? new Date(next).toLocaleString("zh-CN") : "无（序列已结束）"}`);
  }

  /**
   * skip_missed 专用推进：两阶段逐格前进（相位守恒，INTERVAL>1 不漂移）。
   * 阶段 1 跳过补跑窗口前的陈旧点；阶段 2 走到窗口内最后一个 <= now 的点（最新鲜的错过点）。
   */
  private advanceMissedNextRunAt(task: ScheduledTask, now: number) {
    const earliestCatchUp = now - MISSED_RUN_WINDOW_MS;
    let base = typeof task.nextRunAt === "number" && Number.isFinite(task.nextRunAt) ? task.nextRunAt : now;
    const MAX_SKIP_STEPS = 5_000;
    let candidate = computeNextRunAt(task, base);
    let skipped = 0;
    while (candidate !== null && candidate < earliestCatchUp) {
      if (skipped >= MAX_SKIP_STEPS) {
        candidate = computeNextRunAt(task, now);
        break;
      }
      base = candidate;
      candidate = computeNextRunAt(task, base);
      skipped += 1;
    }
    if (candidate !== null && candidate <= now) {
      let next = computeNextRunAt(task, candidate);
      while (next !== null && next <= now) {
        candidate = next;
        next = computeNextRunAt(task, candidate);
      }
    }
    task.nextRunAt = candidate;
  }

  /** missed 补跑恢复期二次打散（recoveryDispatchAt 单调不后延；同一 occurrence 稳定复现） */
  private async holdMissedRunForRecovery(task: ScheduledTask, missedScheduledAt: number): Promise<boolean> {
    const occurrence = missedScheduledAt;
    const now = Date.now();
    const existing = task.recoveryDispatchAt;
    if (typeof existing === "number" && task.recoveryOccurrenceMs === occurrence) {
      if (now < existing) {
        task.displayStatus = "missed_pending";
        await this.write();
        return true;
      }
      return false;
    }
    const windowMs = getRecoveryWindowMs(occurrence);
    const delayMs = getSafeRecoveryDelayMs(task.id, occurrence, windowMs, now);
    if (delayMs <= 0) return false;
    task.recoveryDispatchAt = now + delayMs;
    task.recoveryOccurrenceMs = occurrence;
    task.recoveryDelayMs = delayMs;
    task.displayStatus = "missed_pending";
    this.log(`[Scheduler] 「${task.name}」missed 恢复打散：occurrence=${new Date(occurrence).toLocaleString("zh-CN")} delay=${Math.round(delayMs / 1000)}s dispatchAt=${new Date(now + delayMs).toLocaleString("zh-CN")}`);
    await this.write();
    return true;
  }

  /** 等待某线程首回合结束（turn/completed / turn/aborted / turn/failed / turn/interrupted）。
   *  ⛔ 四类缺一不可（10-10 修）：引擎按结束原因分别投递；漏 `turn/interrupted` ⇒ 被中断的
   *    定时任务回合**永不 settle**，只能白等满 `AUTOMATION_RUN_TIMEOUT_MS`（**90 分钟**）才收场。 */
  private waitForTurnCompletion(threadId: string, timeoutMs: number): Promise<{ outcome: "completed" | "aborted" | "failed" | "timeout"; replyText: string }> {
    return new Promise((resolve) => {
      // ⛔ agentMessage 的正文主要在 item/agentMessage/delta 里**增量**到达——完成事件经常只回
      // id+status（渲染层 stream.ts 的 sparse 分支就是为它写的）。按 turnId 聚合，完成时取该回合全文。
      const textByTurn = new Map<string, string>();
      const finalByItem = new Map<string, string>();
      const handler = (event: any) => {
        if (event?.kind !== "notification") return;
        const method = String(event.method ?? "");
        const params = event.params ?? {};
        if (method === "item/agentMessage/delta") {
          if (params.threadId && params.threadId !== threadId) return;
          const turnId = String(params.turnId ?? "");
          if (!turnId) return;
          textByTurn.set(turnId, (textByTurn.get(turnId) ?? "") + String(params.delta ?? ""));
          return;
        }
        if (method === "item/completed") {
          if (params.threadId && params.threadId !== threadId) return;
          const item = params.item ?? {};
          if (item.type === "agentMessage" && typeof item.text === "string" && item.text.trim()) {
            finalByItem.set(String(item.id ?? ""), item.text);
          }
          return;
        }
        if (!["turn/completed", "turn/aborted", "turn/failed", "turn/interrupted"].includes(method)) return;
        if (params.threadId !== threadId) return;
        cleanup();
        /* ⛔ 回合 id 在 `params.turn.id`（turn 类事件**没有** `params.turnId` —— 那是 item 类事件的
           字段，见上面的 delta 分支）。原来取 `params.turnId` ⇒ 恒空串 ⇒ 增量聚合 `textByTurn`
           这条路**永远是死的**（一直靠 finals 回退兜着，看不出坏）。与 PollBridge 同型。 */
        const turnId = String(params.turn?.id ?? params.turnId ?? "");
        const aggregated = turnId ? (textByTurn.get(turnId) ?? "") : "";
        const finals = [...finalByItem.values()].sort((a, b) => b.length - a.length);
        const replyText = aggregated || finals[0] || "";
        resolve({ outcome: method === "turn/completed" ? "completed" : (method === "turn/aborted" || method === "turn/interrupted") ? "aborted" : "failed", replyText });
      };
      const timer = setTimeout(() => { cleanup(); resolve({ outcome: "timeout", replyText: "" }); }, timeoutMs);
      const cleanup = () => { clearTimeout(timer); this.server.off("event", handler); };
      this.server.on("event", handler);
    });
  }

  /** canonical 去重：同 identity（prompt+调度+工作区+模型）只取 createdAt 最早的一条 */
  private getCanonicalAutomationIds(automations: ScheduledTask[]): Map<string, string> {
    const canonicalByIdentity = new Map<string, string>();
    for (const automation of automations) {
      if (!automation.enabled) continue;
      const identity = getAutomationRunIdentity(automation);
      const current = canonicalByIdentity.get(identity);
      if (!current) {
        canonicalByIdentity.set(identity, automation.id);
        continue;
      }
      const currentTask = this.tasks.find((entry) => entry.id === current);
      if (currentTask) {
        const currentCreated = typeof currentTask.createdAt === "number" ? currentTask.createdAt : 0;
        const candidateCreated = typeof automation.createdAt === "number" ? automation.createdAt : 0;
        if (candidateCreated < currentCreated) canonicalByIdentity.set(identity, automation.id);
      }
    }
    return canonicalByIdentity;
  }

  private async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      this.tasks = JSON.parse(await fs.readFile(this.file, "utf8")) as ScheduledTask[];
    } catch (error: any) {
      if (error.code !== "ENOENT") throw error;
    }
    // 冷启动：清运行残留（对齐 reconcileColdStart），旧数据迁移出 rrule
    for (const task of this.tasks) {
      task.running = false;
      if (task.createdAt === undefined) task.createdAt = typeof task.lastRunAt === "number" ? task.lastRunAt : 0;
      if (!task.rrule && task.kind && task.kind !== "once") {
        task.rrule = buildRRuleFromInput(task.kind, task.timeOfDay, task.weekdays, task.intervalMinutes, task.monthDay, task.month, task.biweekly);
      }
      if (!task.scheduleType) task.scheduleType = task.kind === "once" ? "once" : "recurring";
      if (task.nextRunAt === undefined || task.nextRunAt === null) task.nextRunAt = computeNextRunAt(task, Date.now());
    }
  }

  private write() { return fs.writeFile(this.file, JSON.stringify(this.tasks, null, 2), "utf8"); }
}
