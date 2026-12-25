/**
 * 创世 boss · 群编排 —— 执行器（派活 / 交活 / 审查 / 打回 / 预算 / 停滞）
 *
 * 三条设计口径（都是被现有代码形状逼出来的，不是偏好）：
 *  ① **派活必须异步**：`runDelegatedTask` 是同步阻塞（等 turn 跑完才返回），
 *     boss 串行等 3 个成员就卡死。这里 turn/start 立刻返回，结果由 `waitForTurnCompletion` 的后台回调收。
 *  ② **群不是一条 thread**：boss 是一条会话，成员各自是常驻复用会话（(groupId, memberId) → threadId），
 *     群消息由宿主**回投**到 boss 会话（`thread/queue/add` + `queue/start`，不打断在跑的回合）。
 *  ③ **审查/打回由宿主做**：模型只被叫醒来看结论。规则全在 state.ts（纯函数、守卫真跑）。
 */
import { hostQueueMessageId, isWatchdogSpamText, queueItemText } from "../../src/lib/host-queue.mjs";
import { execFile } from "node:child_process";
import { safeCliTemplate } from "./cli-template-guard";
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { readUsableExpertTeams } from "../expert-teams";
import { cliInstalledFlags, cliPermissionTierFor, readUsableCliAgents } from "../cli-agents";
import { applyCliPermissionTier, cliBinOf, cliPromptCommand, fillCliPromptTemplate, healCliCommand } from "../../src/lib/cli-command.mjs";
import { cliMemberEnv } from "./cli-env";
import { bridgeDial } from "../main";
import { readCustomModel, originSessionModel } from "../main/01-model-catalog";
import { TURN_WAIT_TIMEOUT_CODE, turnOutputText, waitForTurnCompletion } from "../main/03-turn-summary";
import { ensureProjectAgentsMd } from "../project-conventions";
import { readPersonalization } from "../personalization";
import { personalNormsPrompt } from "../../src/lib/engineering-norms.mjs";
/* 11-07：中枢派给群成员的任务也是「上级发的」，写结构化发件人供外层对话框识别。 */
import { senderLineOf } from "../../src/lib/message-origin.mjs";
import { GROUP_MEMBER_NOTE, humanizeRefs } from "../../src/lib/dispatch-voice.mjs";
import { PROVIDER_RETRY_TUNING } from "../provider-retry";
import { aliasRecordOf, ensureSessionAlias, supervisorLabelOf } from "../session-alias";
import { HARNESS_PROVIDER_ID } from "../provider-id";
import { shouldBindHarness } from "../thread-provider";
import { delegateRegistry, engineActiveTurnIds, server, threadCwd, threadRuntimeStore } from "../runtime-refs";
import { broadcastHarnessEvent } from "../features/window-bus";
import { purgeDeletedThread } from "../features/thread-deletion";
import { egoBrowserPath } from "../toolchain";
import { bossStore } from "./store";
import { addMember, addTask, assignTask, createGroup, groupOf, markRunning, memberOf, parseVerdict, pickReassignee, pushEvent, recordReview, removeMember, setPinned, snapshot, submitTask, taskOf } from "./state";
import type { BossGroup, BossState, GroupMember, GroupTask } from "./types";

/** 12-26 统一内部沟通：中枢群 ↔ 成员（默认智能体 / CLI 智能体）的派活与交活写进收件箱（只入箱，带 groupId/taskId）。 */
function recordHubInbox(input: Record<string, unknown>): void {
  void import("../agent-comm")
    .then((m) => m.recordComm(input as never))
    .catch(() => undefined);
}

/** 事件出口（域层注入：本模块在 features/ 之外，不许反向 import 域）。 */
type Sink = (payload: unknown) => void;
let sink: Sink | null = null;
/** 登记群事件出口（把群内事件推给窗口；null 解绑）。 */
export function setBossEventSink(fn: Sink | null) { sink = fn; }
function emit(payload: unknown) { try { sink?.(payload); } catch { /* 广播失败不影响编排 */ } }

/* ── 回投：往指挥中枢会话投一条群事件（不打断在跑的回合） ───────────────────── */
const POST_QUOTA = new Map<string, { count: number; since: number }>();
const POST_WINDOW_MS = 10 * 60 * 1000;
/** 闲聊类（预算提醒 / 停滞提醒 / 成员变动）：防刷屏，超了就不发。 */
const POST_MAX_PER_WINDOW = 12;
/** 成品与评审请求：量大但**一条都不能丢**，单独一个更宽的窗口。 */
const CRITICAL_MAX_PER_WINDOW = 40;

function quotaOk(key: string, max = POST_MAX_PER_WINDOW): boolean {
  const now = Date.now();
  const rec = POST_QUOTA.get(key);
  if (!rec || now - rec.since > POST_WINDOW_MS) { POST_QUOTA.set(key, { count: 1, since: now }); return true; }
  if (rec.count >= max) return false;
  rec.count += 1;
  return true;
}

/** 这个线程当前有没有回合在跑（引擎侧真相：turnId → threadId，boot 里按 turn/started|completed 记）。 */
function activeTurnOf(threadId: string): string {
  for (const [turnId, owner] of engineActiveTurnIds) if (owner === threadId) return turnId;
  return "";
}

/**
 * 清理中枢线程队列里的**看门狗刷屏条目**（10-26 用户现场：「给老子立刻清空」）。
 *
 * ⛔ 为什么需要：这些提醒走的是引擎的用户消息队列，而引擎**只在线程空闲时**才消化
 *   ⇒ 线程一卡住（回合卡在"运行中"）就无限堆积（真机：57~99 条，全是同一批任务的
 *   「已经 N 秒没有进展 / 已交活 N 分钟仍没有审查结论」）。
 * ⛔ 只删刷屏类（isWatchdogSpamText：停产看门狗 + 预算提醒）—— **成品交活 / 成员进出**那些
 *   是真消息，删了就是丢活。
 * ⛔ 幂等：每 5 秒的 tick 都跑一次 ⇒ 应用一启动就把堆积清掉（用户看到的就是干净的队列）。
 */
export async function pruneBossQueue(group: BossGroup): Promise<number> {
  const boss = String(group.bossThreadId ?? "");
  if (!boss) return 0;
  let list: any;
  try {
    /* ⛔ 线程没加载时队列读不到（空）⇒ 先 resume 再读（postToBoss 也这么做）。
       ⛔ resume 失败不抛：读不到就当没队列。 */
    await server.request("thread/resume", { threadId: boss, excludeTurns: false }).catch(() => undefined);
    list = await server.request("thread/queue/list", { threadId: boss, limit: 200 });
  } catch {
    return 0;   // 线程还没加载/已被卸载 ⇒ 没有队列
  }
  const items = Array.isArray(list?.data) ? list.data : [];
  if (!items.length) return 0;
  let removed = 0;
  for (const item of items) {
    const text = queueItemText(item);
    if (!isWatchdogSpamText(text)) continue;
    try {
      await server.request("thread/queue/delete", { threadId: boss, queuedSubmissionId: String(item.id ?? "") });
      removed += 1;
    } catch { /* 已被引擎取走（不是失败，队列本来就那样） */ }
  }
  if (removed) console.log(`[boss-groups] 清掉 ${removed} 条看门狗刷屏提醒（群「${group.name}」）`);
  return removed;
}

/** 群事件 → 指挥中枢会话。⛔ 用 queue/add（不是 turn/start）：turn/start 会打断正在跑的回合。 */
export async function postToBoss(group: BossGroup, text: string, options: { critical?: boolean } = {}): Promise<boolean> {
  const boss = String(group.bossThreadId ?? "");
  if (!boss) return false;
  /* ⛔ 配额分两档（10-25 审查修 B）：原来成品与闲聊共用 12 条/10 分钟，**超了直接 return false**
     ⇒ 成员多、轮次多的时候，成品会被静默丢掉（调用方也不看返回值）。成品是群聊的本体，
     丢了就等于"活干完了但没人知道"。⇒ critical 走独立窗口，且调用方（出站队列）失败会重试。 */
  const ok = options.critical
    ? quotaOk(`crit:${group.id}`, CRITICAL_MAX_PER_WINDOW)
    : quotaOk(group.id);
  if (!ok) return false;
  try {
    await server.request("thread/resume", { threadId: boss, excludeTurns: false }).catch(() => undefined);
    /* ⛔⛔⛔ 10-26 用户现场：「你阿妈b的啊」「删了重新做这个机制」。
       ── 原机制（错在哪）────────────────────────────────────────────
       群事件一律走引擎的**用户消息队列**（thread/queue/add）。后果：
         ① 引擎视角它就是"用户的排队消息" ⇒ 应用的排队面板把它们当成**你的消息**显示
            （还挂着立即/定时/编辑/删除，而你根本管不了它）；
         ② 引擎**只在线程空闲时**才消化队列 ⇒ 中枢回合一卡住就无限堆积
            （真机：同一个任务堆了几十条，全队列 57~99 条，界面直接"炸"开）；
         ③ 队列里存在"待启动回合" ⇒ 引擎报「thread already has an active or pending turn」
            ⇒ 界面永远显示"运行中"、用户发不出新消息。
       ── 新机制 ───────────────────────────────────────────────────
       **有回合在跑 ⇒ 直接 steer 追加进当前回合**（不进队列）：
         立刻送达（不用等当前回合结束）、不进队列、不产生 pending turn、面板永远干净。
       **中枢空闲 ⇒ 才进队列**（那时引擎会立刻消费，队列不会堆积）。
       ⛔ 两种方式的内容都带 `[群事件]` 标记 ⇒ 时间线按群事件块渲染（不是"你"的气泡）。 */
    const turnId = activeTurnOf(boss);
    if (turnId) {
      const steered = await server.request("turn/steer", {
        threadId: boss,
        expectedTurnId: turnId,
        input: [{ type: "text", text, text_elements: [] }],
      }).then(() => true).catch(() => false);
      if (steered) return true;
      /* steer 失败（回合刚好结束）⇒ 落到下面的队列路径。 */
    }
    await server.request("thread/queue/add", { threadId: boss, input: [{ type: "text", text }], clientUserMessageId: hostQueueMessageId("boss") });
    const list: any = await server.request("thread/queue/list", { threadId: boss, limit: 1 }).catch(() => null);
    const head = list?.data?.[0];
    if (head?.id) await server.request("thread/queue/start", { threadId: boss, queuedSubmissionId: head.id }).catch(() => undefined);
    return true;
  } catch { return false; }
}

/**
 * 交活成品**落盘成文件**（10-26 用户令：「我看不见方案内容」）。
 *
 * 背景：成品正文动辄几千字，塞进气泡里既挤又难读（用户原话：「这个群事件展示…太丑了」，
 *   「我看不见方案内容」）。⇒ 落盘成 `.md`，广播文本里带一行 `成品文件：<路径>`，
 *   界面据此出**文件卡** —— 与其它会话里「产物文件点开预览」同一套手感。
 *
 * 落盘位置：**群工作区**（成员干活的那个目录）下的 `群交付/` ⇒ 用户在自己项目里就能找到；
 *   群没有工作区时落到应用数据目录（`<userData>/boss-groups/outputs`）——那里恒在可信根内。
 * ⛔ `app.getPath("userData")` 必须**惰性**求值（主进程在模块体里 setPath 过 userData，
 *   模块体顶层求值会拿到默认目录 —— 记忆里的 91 号坑）。
 */
async function saveDeliverableFile(group: BossGroup, task: GroupTask, body: string): Promise<string> {
  try {
    const workspace = String(group.workspace ?? "").trim();
    const base = workspace || path.join(app.getPath("userData"), "boss-groups", "outputs");
    const dir = path.join(base, "群交付");
    await fs.mkdir(dir, { recursive: true });
    const safeTitle = String(task.title ?? "").replace(/[\\/:*?"<>|]/g, " ").trim().slice(0, 40) || "交付";
    const file = path.join(dir, `${task.id}-${safeTitle}.md`);
    const header = `# ${task.title}\n\n> 成员交活 · ${new Date().toLocaleString("zh-CN")}\n\n`;
    await fs.writeFile(file, header + body, "utf8");
    return file;
  } catch (error: any) {
    console.warn("[boss-groups] 成品落盘失败：", String(error?.message ?? error).slice(0, 160));
    return "";
  }
}

/* ── 出站队列：成品/评审请求**不丢、也不刷屏**（10-25 审查修 B）────────────────
   问题：每个成员交活会连发两条消息（成品 + 评审请求）。3 个成员并发就是 6 条，
   撞上 12 条/10 分钟的老配额后，后面的直接被丢。
   做法：交活/评审先进本队列，600ms 内合并成**一条**投给指挥中枢；
   · 只有 1 条成品、且这批里没有评审请求 ⇒ 全文照发（跟以前一样）；
   · 与评审请求同批 ⇒ 成品给 240 字摘要，但**评审正文里带着完整成品**（最多 16000 字）⇒ 信息不丢；
   · 多条 ⇒ 每条 240 字摘要 + 提示"完整成品在群内消息流里，用 group_status 读"；
   · 配额用尽 ⇒ **放回队列**、45 秒后重试，⛔ 不丢。
   ⛔ 10-26 追加：**成品同时落盘成文件**（`群输出/<task>-<n>-<标题>.md`），
      广播文本里带一行 `成品文件：<路径>` ⇒ 界面上出**文件卡**（点开右栏预览），
      用户不用在几千字气泡里找方案正文（用户原话：「我看不见方案内容」）。 */
type OutItem = { kind: "deliverable" | "review"; taskId: string; title: string; who?: string; body: string; file?: string };
type OutBox = { items: OutItem[]; timer: NodeJS.Timeout | null; retryAt: number; flushing: boolean };
const OUTBOX = new Map<string, OutBox>();
const OUTBOX_FLUSH_MS = 600;
const OUTBOX_MAX_BATCH = 20;

function enqueueBoss(groupId: string, item: OutItem): void {
  const box = OUTBOX.get(groupId) ?? { items: [], timer: null, retryAt: 0, flushing: false };
  OUTBOX.set(groupId, box);
  box.items.push(item);
  if (box.timer) return;
  box.timer = setTimeout(() => { box.timer = null; void flushOutbox(groupId); }, OUTBOX_FLUSH_MS);
  box.timer.unref?.();
}

function outboxText(items: OutItem[]): string {
  const deliverables = items.filter((i) => i.kind === "deliverable");
  const reviews = items.filter((i) => i.kind === "review");
  const parts: string[] = [];
  if (deliverables.length === 1 && !reviews.length) {
    parts.push(`[群事件] ${deliverables[0].who ?? "成员"} 交活：「${deliverables[0].title}」\n${deliverables[0].file ? `成品文件：${deliverables[0].file}\n` : ""}${deliverables[0].body}`);
  } else if (deliverables.length) {
    parts.push(`[群事件] 本轮 ${deliverables.length} 条交活（成品全文在群内消息流里，需要细节用 group_status 读）：
${deliverables.map((d) => `- 「${d.title}」（${d.who ?? "成员"}）：${d.body.replace(/\s+/g, " ").slice(0, 240)}…${d.file ? `\n  成品文件：${d.file}` : ""}`).join("\n")}`);
  }
  if (reviews.length === 1) {
    parts.push(reviews[0].body);
  } else if (reviews.length > 1) {
    parts.push(`[群事件] 有 ${reviews.length} 条任务已交活待你判：
${reviews.map((r) => `· taskId=${r.taskId}「${r.title}」`).join("\n")}

⛔ 用你自己的**评审技能**逐条对照各任务的验收标准判（group_status 里能拿到每条任务的 criteria 与成品全文）。
⛔ 判完逐条回填：group_review(taskId=…, verdict="approved" | "rejected", reasons=[逐条写清未满足验收标准的哪一条])。`);
  }
  return parts.join("\n\n");
}

/** ⛔ 进程退出时队列里还没发出去的消息会丢（事件已落盘，指挥中枢可用 group_status 补读）——
    这是可接受的取舍：为了它去阻塞 app 退出不值得。 */
async function flushOutbox(groupId: string): Promise<void> {
  const box = OUTBOX.get(groupId);
  if (!box || !box.items.length) return;
  if (box.flushing) return;                                   // ⛔ 串行化：两个 flush 交错会把顺序搞反
  if (Date.now() < box.retryAt) return;                       // 上次被配额挡下，等窗口
  box.flushing = true;
  try {
    const state = await bossStore.load();
    const group = state.groups[groupId];
    if (!group) { box.items = []; return; }
    const items = box.items.splice(0, OUTBOX_MAX_BATCH);
    const sent = await postToBoss(group, outboxText(items), { critical: true });
    if (!sent) {
      box.items.unshift(...items);                            // ⛔ 不丢：原样放回队首（顺序不乱）
      box.retryAt = Date.now() + 45_000;
      if (!box.timer) {
        box.timer = setTimeout(() => { box.timer = null; void flushOutbox(groupId); }, 45_500);
        box.timer.unref?.();
      }
      return;
    }
    box.retryAt = 0;
    if (box.items.length && !box.timer) {                     // 一次没扫完（>20 条）⇒ 立刻续发
      box.timer = setTimeout(() => { box.timer = null; void flushOutbox(groupId); }, 200);
      box.timer.unref?.();
    }
  } finally {
    box.flushing = false;
  }
}

/**
 * 你在群对话框里说的话 → boss 线程（turn/start，等 boss 回）。
 * ⛔ 这就是「点击 BOSS 会话直接进入对话框」的落点：说话不新建会话、不新建回合入口，
 *    boss 的回复由 watchBossReplies 镜像进群流。
 */
export async function sayToGroup(input: { groupId: string; text: string }): Promise<{ ok: boolean; error?: string }> {
  const state = await bossStore.load();
  const text = String(input.text ?? "").trim();
  if (!text) return { ok: false, error: "说点啥再发" };
  try {
    const group = groupOf(state, String(input.groupId ?? ""));
    /* ⛔ 11-10：用户自己开口 ⇒ 自动推进的轮次归零（他要把话题拉回来时不该被上限挡住）。 */
    if (Number(group.autoRound ?? 0) !== 0) { group.autoRound = 0; }
    pushEvent(state, { groupId: group.id, kind: "chat-user", text: text.slice(0, 600) });
    bossStore.save();
    emit({ type: "boss-group", phase: "chat", groupId: group.id });
    const boss = String(group.bossThreadId ?? "");
    if (!boss) return { ok: false, error: "这个群没有 boss 会话" };
    const env = await providerEnv();
    void server.request("turn/start", {
      threadId: boss,
      input: [{ type: "text", text, text_elements: [] }],
      model: env.model,
      effort: "high",
    }).catch(() => undefined);
    return { ok: true };
  } catch (error: any) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/* ── 结算：引擎事件驱动（⛔ 不再依赖进程内 Promise） ───────────────────────────
   ⛔⛔⛔ 10-26 用户现场：「成员正在干活，我都没有发任务」——
   真机取证（`<userData>/boss-groups.json`）：3 个任务 status=running 且 attempt.endedAt=null，
   对应成员 status=busy ⇒ 界面上永远是「正在做」。
   根因：结算**只**靠 `waitForTurnCompletion(...).then()` 那个进程内 Promise ——
   应用一重启（我杀 app-server 那次）所有等待回调全部丢失 ⇒ 任务永远 running、成员永远 busy。
   ⛔ 而且"谁该做什么"本来就是 Codex（指挥中枢）自己的判断 —— 宿主不该用看门狗去催（用户原话：
     「你不要加看门狗，Codex 自己哪有那么傻」）。

   ── 新机制 ───────────────────────────────────────────────────────────────
   ① **引擎事件驱动**：全局监听 `turn/completed`，按 turnId 反查任务 → 结算。
      不依赖任何进程内等待 ⇒ 应用重启后新回合照样能结算。
   ② **启动对账**：启动时拿引擎真相（`thread/turns/list`）核对残留的 running 任务 ——
      回合早已结束 ⇒ 补结算；引擎里根本没这一回合（从没跑起来）⇒ 标失败并释放成员。
   ⛔ 两��都不产生任何"催中枢"的消息（那正是刷屏的根源）。 */

/** turnId → 任务 id（派活时登记；引擎事件按它反查）。 */
const taskTurnIndex = new Map<string, string>();
/** 正在结算的任务（防同一回合重复结算）。 */
const settlingTasks = new Set<string>();

function indexTaskTurn(taskId: string, turnId: string) {
  if (turnId) taskTurnIndex.set(turnId, taskId);
}

/**
 * 取回合的成品文本 —— **事件里的 turn 常常不带 items**，必须能补拉。
 *
 * ⛔⛔ 10-26 真机实测（真实任务端到端）：`turn/completed` 事件的 `params.turn` 只有
 *   id/status 这类字段，`items` 为空 ⇒ `turnOutputText()` 返回空 ⇒ 交活正文变成
 *   「（成员没有返回文本产出）」，落盘文件、投递给中枢的群事件、界面上的文件卡**全是空的**。
 *   ⇒ 事件里拿不到就按 `itemsView: "full"` 补拉一次 `thread/turns/list`（与启动对账同一口径）。
 *   ⛔ 只在「拿不到」时补拉：能拿到时不多打一次引擎往返（这是交活热路径）。
 */
async function outputTextOf(threadId: string, turnId: string, turn: any): Promise<string> {
  const direct = turnOutputText(turn);
  if (direct) return direct;
  const page: any = await server.request("thread/turns/list", {
    threadId, limit: 20, sortDirection: "desc", itemsView: "full",
  }).catch(() => null);
  const turns = Array.isArray(page?.data) ? page.data : [];
  const hit = turns.find((t: any) => String(t?.id ?? "") === turnId);
  return turnOutputText(hit);
}

/** 引擎回合结束 → 结算对应任务（**只认 turn/completed**：aborted/failed 另走 failedTask）。 */
function onEngineTurnCompleted(threadId: string, turnId: string, turn: any) {
  const taskId = taskTurnIndex.get(turnId);
  if (!taskId) return;
  /* ⛔ 幂等闸：引擎事件与 Promise 兜底**两条路**都会走到这里 ⇒ 同一回合只结算一次。 */
  if (settlingTasks.has(taskId)) return;
  settlingTasks.add(taskId);
  const finish = () => {
    settlingTasks.delete(taskId);
    taskTurnIndex.delete(turnId);
  };
  /* ⛔⛔ 10-26 真机实测（真实任务端到端）：**失败的回合也走 turn/completed**，只是
     `turn.status = "failed"`。原实现不看 status ⇒ 把一次模型调用失败当成"成员交活"，
     结果是：落盘一个空 md、给中枢投一条「（成员没有返回文本产出）」、任务卡在 reviewing
     永远等不到结论。⇒ 非 completed 一律按失败处理（释放成员 + 回投原因），不产生交活。 */
  const status = String(turn?.status ?? "");
  if (status && status !== "completed") {
    const detail = turn?.error?.message ?? turn?.error ?? "";
    void settleBossMemberRun(threadId, "failed");
    void failTask(taskId, `成员回合${status === "failed" ? "失败" : `未正常结束（${status}）`}${detail ? `：${String(detail).slice(0, 200)}` : ""}`)
      .catch(() => undefined)
      .finally(finish);
    return;
  }
  void outputTextOf(threadId, turnId, turn)
    .then((text) => {
      void settleBossMemberRun(threadId, "done", text);
      return settleSubmission(taskId, text || "（成员没有返回文本产出）");
    })
    .catch(() => undefined)
    .finally(finish);
}

let settleWatchStarted = false;
/** 引擎是否就绪（app-server 起来后才 true）。 */
let engineIsReady = false;

/** 引擎就绪了吗（对账的前置闸）。 */
export function engineReady(): boolean { return engineIsReady; }

/** 挂引擎事件监听（全局只挂一次）。 */
export function watchMemberSettlements(): void {
  if (settleWatchStarted) return;
  settleWatchStarted = true;
  server.on("event", (event: any) => {
    /* 引擎就绪信号 ⇒ 记下来（对账的前置闸）。 */
    if (event?.kind === "status" && event.status === "ready") {
      engineIsReady = true;
      /* ⛔ 就绪后再对账一次：setup 那次必然被闸住（引擎还没起来）⇒ 残留任务在这里补。 */
      void reconcileRunningTasks().catch(() => undefined);
      /* ⛔ 11-03：旧成员会话也要知道真实上级（只修新建的 = 截图里那条历史会话永远答错）。
         普通被派活会话的启动补齐挂在核心域 codex-ipc 的 watchSupervisorScopes，不在这里重复。 */
      void refreshGroupMemberScopes().catch(() => undefined);
      return;
    }
    if (event?.kind !== "notification" || event.method !== "turn/completed") return;
    const turnId = String(event.params?.turn?.id ?? "");
    const threadId = String(event.params?.threadId ?? "");
    if (!turnId || !threadId) return;
    onEngineTurnCompleted(threadId, turnId, event.params?.turn);
  });
}

/**
 * 启动对账：把**残留**的 running 任务与引擎真相对齐（⛔ 不发任何催办消息）。
 *
 * 情形 A：引擎里这个回合**已经结束** ⇒ 补结算（交活 → 评审）。
 * 情形 B：引擎里**没有**这个回合（派活后从没跑起来 / 回合被取消）⇒ 标失败 + 释放成员
 *         （⛔ 否则成员永远 busy，界面永远"正在做"，而且再也不能接新活）。
 */
export async function reconcileRunningTasks(): Promise<number> {
  /* ⛔⛔ 引擎没就绪 ⇒ **直接跳过**（10-26 修正）。
     boss 域的 setup 跑在引擎起来之前 ⇒ 那时 `thread/turns/list` 会全部失败。
     ⛔ 若不闸住：所有"读不到"都会走成"回合不存在" ⇒ 把正在跑的任务全标失败。 */
  if (!engineReady()) return 0;
  const state = await bossStore.load();
  /* ⛔ 启动时清一次历史遗留的刷屏队列条目（看门狗删了 ⇒ 不会再产生新的）。
     ⛔ 清理在**显示层判定**之外真删引擎队列（否则引擎会逐条当用户消息消费）。 */
  for (const group of Object.values(state.groups)) {
    await pruneBossQueue(group).catch(() => undefined);
  }
  const running = Object.values(state.tasks).filter((t) => t.status === "running");
  let fixed = 0;
  /* ⛔⛔ 11-10 真机取证（用户：「回两个就没」「这叫什么交流」）：`boss-groups.json` 里有 6 个任务
     `status=assigned`、成员却是 `idle`、`attempt.endedAt` 全为 null，时间横跨 17:47~19:32。
     原因：`dispatchTask` 在 `markRunning` **之前**失败（turn/start 抛错/引擎没接住）⇒ 任务停在
     assigned；而对账**只捞 running** ⇒ 这批任务没有任何人去回收 ⇒ 成员虽然被放回 idle，
     但那条活永远"已派未跑"，群看起来就是"说了两句就断"。
     ⇒ 对账必须同时收 assigned：有 startedAt 且已静置超过阈值 = 派活从没跑起来。 */
  const STALE_ASSIGNED_MS = 3 * 60 * 1000;
  const staleBefore = Date.now() - STALE_ASSIGNED_MS;
  for (const task of Object.values(state.tasks)) {
    if (task.status !== "assigned") continue;
    const attempt = task.attempts[task.attempts.length - 1];
    const startedAt = Number(attempt?.startedAt ?? 0);
    if (!startedAt || startedAt > staleBefore) continue;   // 刚开始派的先放过（可能正在 turn/start）
    await failTask(task.id, "派活后回合一直没有启动（引擎没接住或进程中断）", true).catch(() => undefined);
    fixed += 1;
  }
  if (!running.length) return fixed;
  for (const task of running) {
    const attempt = task.attempts[task.attempts.length - 1];
    const threadId = String(attempt?.threadId ?? "");
    const turnId = String(attempt?.turnId ?? "");
    /* CLI 成员没有引擎会话（stdout 就是成品）⇒ 对账不了，跳过（它有子进程收尾）。 */
    if (!threadId || threadId.startsWith("cli:")) continue;
    /* ⛔ 读不到 ⇒ **跳过**（不动状态）：可能是引擎还没就绪 / 网络抖动 / 会话正在加载。
       ⛔⛔ 绝不能因为"读不到"就判失败 —— 那会把**正在跑的任务**误杀（更糟：用户看到
          "我什么都没派，成员却失败退出"）。判失败只认引擎**明确说没有这一回合**。 */
    const page = await server.request("thread/turns/list", { threadId, limit: 20, sortDirection: "desc", itemsView: "full" })
      .catch(() => null);
    if (!page) continue;
    const turns = Array.isArray((page as any)?.data) ? (page as any).data : [];
    /* ⛔ 索引是进程内的（重启后丢）⇒ 这里按残留任务的 turnId **重建**，
       否则重启后这一批任务永远收不到引擎事件。 */
    if (turnId) indexTaskTurn(task.id, turnId);
    const hit = turnId ? turns.find((t: any) => String(t?.id ?? "") === turnId) : undefined;
    if (!hit) {
      /* 引擎明确说：这条会话里没有这个回合 ⇒ 派活后从没跑起来（或被取消）⇒ 释放成员。
         ⛔ 静默（不回投中枢）：这是纠正残留，不是新失败。 */
      await failTask(task.id, "这次派活的回合在引擎里没有找到（没能跑起来）", true).catch(() => undefined);
      fixed += 1;
      continue;
    }
    const status = String(hit?.status ?? "");
    const finished = ["completed", "failed", "aborted", "interrupted", "cancelled", "canceled"].includes(status);
    if (!finished) continue;   /* 引擎那边还在跑 ⇒ 保持 running（真正常在干活） */
    const text = turnOutputText(hit) || "（成员没有返回文本产出）";
    await settleSubmission(task.id, text).catch(() => undefined);
    fixed += 1;
  }
  if (fixed) console.log(`[boss-groups] 启动对账：修正 ${fixed} 条残留任务（成员不再卡「正在做」）`);
  return fixed;
}

let bossWatchStarted = false;
const mirroredTurns = new Set<string>();
/** boss 线程的回复 → 群流（「在群里回」的实现：boss 在群里说话，而不是只在外面）。 */
export function watchBossReplies(): void {
  if (bossWatchStarted) return;
  bossWatchStarted = true;
  server.on("event", (event: any) => {
    if (event?.kind !== "notification" || event.method !== "turn/completed") return;
    const threadId = String(event.params?.threadId ?? "");
    const turn = event.params?.turn;
    if (!threadId || !turn?.id) return;
    void (async () => {
      try {
        const state = await bossStore.load();
        const group = Object.values(state.groups).find((g) => g.bossThreadId === threadId);
        if (!group) return;
        const key = `${threadId}:${turn.id}`;
        if (mirroredTurns.has(key)) return;
        mirroredTurns.add(key);
        if (mirroredTurns.size > 400) { const first = mirroredTurns.values().next().value; if (first) mirroredTurns.delete(first); }
        const text = turnOutputText(turn);
        if (!text) return;
        pushEvent(state, { groupId: group.id, kind: "chat-boss", text: text.slice(0, 600) });
        bossStore.save();
        emit({ type: "boss-group", phase: "chat", groupId: group.id });
      } catch { /* 镜像失败不影响主流程 */ }
    })();
  });
}

/* ── 模型 / 会话 ──────────────────────────────────────────────────────────── */
async function providerEnv() {
  const custom = await readCustomModel();
  const provider = custom?.provider ?? "openai";
  const baseUrl = custom?.baseUrl;
  return {
    model: String(custom?.model ?? ""),
    provider,
    /* ⛔ 官方订阅（provider=openai-official）不绑 harness、不内联 provider 段 */
    config: shouldBindHarness({ provider, baseUrl })
      ? { model_provider: HARNESS_PROVIDER_ID, model_providers: { [HARNESS_PROVIDER_ID]: { name: custom?.name ?? provider, base_url: bridgeDial(provider, baseUrl), env_key: "CODEX_HARNESS_API_KEY", wire_api: "responses", requires_openai_auth: false, ...PROVIDER_RETRY_TUNING } } }
      : undefined,
  };
}

/** 10-31 用户令「群成员跟随主会话（boss）的模型配置」：读 boss 会话的会话级模型
 *  （originSessionModel：按激活供应商清单归一）；读不到给空串，由调用方继续走各自的后备链。 */
async function bossModelOf(group: BossGroup): Promise<string> {
  const boss = String(group.bossThreadId ?? "").trim();
  if (!boss) return "";
  return originSessionModel(boss, threadRuntimeStore);
}

/**
 * 群成员会话的**权威身份块**（11-03 用户：「笔名都内置好了，就是为了上下级关系准备的」）。
 *
 * ⛔ 修的是这个真实事故：成员会话继承的是主会话的全局指令 / 工具目录（里面列着「承枢·交付总监」
 *   等可调度对象），却没有一句话写「谁派的你」。模型被问「你的上级是谁」时就从目录和角色模板里
 *   猜，答成了专家团主理人，而侧栏里的真实上级是中枢「岚烟（01a1…）」。
 * ⇒ 明确三件事：① 我是哪个群的哪个成员；② 直接上级是哪个**笔名 + id**；③ 目录/角色模板不是上级关系。
 * ⛔ 放在 base instructions **前面**：后面的全局目录再长，也不该盖过这一块。
 */
function groupMemberScopeBlock(group: BossGroup, member: GroupMember, supervisor: string): string {
  const sup = String(supervisor ?? "").trim();
  const bossId = String(group.bossThreadId ?? "").trim();
  return [
    "群编排约束（会话级·权威）",
    `- 你的身份：「${group.name}」群里的成员「${member.name}」${member.role ? `（${member.role}）` : ""}。`,
    sup ? `- 你的直接上级：${sup}（群任务由它派发，产出回给它审查）。` : "- 你的直接上级：这个群的指挥中枢会话（群任务由它派发）。",
    bossId ? `- 上级会话 id：${bossId}` : "",
    "- 你是**执行方**，不是调度方：只完成分给你的任务，不要再把专家 / 专家团 / 子智能体 / CLI 派出去。",
    "⛔ 工具说明或历史记录里出现的「可调度对象 / 专家团主理人 / 角色模板」是宿主全局说明，**不是你的上级关系**；",
    "   用户问「你的上级是谁」时，只按上面「直接上级」这条回答，不要按角色模板或旧对话猜。",
    "信息不足时在产出里写清「缺什么、需要谁提供」；最终回答会被完整回传，不要调用回传工具。",
  ].filter(Boolean).join("\n");
}

/** 把权威身份块写进成员会话的会话级 developer_instructions（base 在前会被盖掉，所以块放最前）。 */
async function applyGroupMemberScope(group: BossGroup, member: GroupMember, threadId: string, supervisor: string, model: string): Promise<void> {
  const block = groupMemberScopeBlock(group, member, supervisor);
  /* 11-19：⛔ 不拼 config 的 developer_instructions —— 引擎已应用 config 级那份，
     再拼一遍 = 同一份几十 k 字符注入两次（rollout 实证）。只下发成员身份块。 */
  const merged = block;
  /* ⛔ thread/settings/update 必填 model（实测 "missing field `model`"）：成员线程复用时
     运行时可还没加载 ⇒ 退到全局激活模型，别让身份块静默写不进去。 */
  const effectiveModel = model || String((await readCustomModel().catch(() => null))?.model ?? "");
  await server.request("thread/settings/update", {
    threadId,
    collaborationMode: { mode: "default", settings: { ...(effectiveModel ? { model: effectiveModel } : {}), developer_instructions: merged } },
  }).catch(() => undefined);
}

/** 成员的直接上级 = 中枢会话的笔名 + id；别名记录缺失时退回群名（绝不留空让模型自己猜）。 */
async function supervisorLabelForMember(group: BossGroup, threadId: string): Promise<string> {
  const bossId = String(group.bossThreadId ?? "").trim();
  if (bossId) await ensureSessionAlias(threadId, bossId).catch(() => undefined);
  const label = await supervisorLabelOf(threadId).catch(() => "");
  return label || (bossId ? `${group.name}（${bossId.slice(0, 8)}）` : group.name);
}

let memberScopeRefreshInFlight: Promise<number> | null = null;
let memberScopeRefreshedAt = 0;
/** 启动/引擎就绪/改名后刷新所有群成员的身份块（旧会话也要跟上，不能只修新建的）。 */
export function refreshGroupMemberScopes(): Promise<number> {
  if (!engineReady()) return Promise.resolve(0);
  if (memberScopeRefreshInFlight) return memberScopeRefreshInFlight;
  if (Date.now() - memberScopeRefreshedAt < 30_000) return Promise.resolve(0);
  memberScopeRefreshInFlight = (async () => {
    const state = await bossStore.load();
    let changed = 0;
    for (const group of Object.values(state.groups ?? {})) {
      const model = (await bossModelOf(group)) || "";
      for (const member of group.members ?? []) {
        if (!member.threadId || member.source === "cli") continue;
        try {
          const supervisor = await supervisorLabelForMember(group, member.threadId);
          await applyGroupMemberScope(group, member, member.threadId, supervisor, model);
          changed += 1;
        } catch { /* 单个成员失败不影响其余 */ }
      }
    }
    memberScopeRefreshedAt = Date.now();
    return changed;
  })().finally(() => { memberScopeRefreshInFlight = null; });
  return memberScopeRefreshInFlight;
}

/**
 * 单个成员会话被打开（thread/resume）后立刻刷新身份块。
 * ⛔ 启动时的批量刷新可能因「线程还没被引擎加载」而 update 失败；resume 之后线程一定在，
 *    这时补写一次，用户点开成员会话再问「上级是谁」就不会拿到旧答案。
 */
export async function refreshMemberScopeForThread(threadId: string): Promise<boolean> {
  if (!engineReady()) return false;
  const id = String(threadId ?? "").trim();
  if (!id) return false;
  const state = await bossStore.load();
  for (const group of Object.values(state.groups ?? {})) {
    const member = (group.members ?? []).find((entry) => entry.threadId === id);
    if (!member || member.source === "cli") continue;
    const supervisor = await supervisorLabelForMember(group, id);
    const model = (await bossModelOf(group)) || member.model || "";
    await applyGroupMemberScope(group, member, id, supervisor, model);
    return true;
  }
  return false;
}

/** 某个中枢改名 / 换上级后，只刷新它名下的成员（不用全量扫）。 */
export async function refreshMemberScopesForSupervisor(supervisorThreadId: string): Promise<number> {  if (!engineReady()) return 0;
  const bossId = String(supervisorThreadId ?? "").trim();
  if (!bossId) return 0;
  const state = await bossStore.load();
  let changed = 0;
  for (const group of Object.values(state.groups ?? {})) {
    if (String(group.bossThreadId ?? "").trim() !== bossId) continue;
    const model = (await bossModelOf(group)) || "";
    for (const member of group.members ?? []) {
      if (!member.threadId || member.source === "cli") continue;
      try {
        const supervisor = await supervisorLabelForMember(group, member.threadId);
        await applyGroupMemberScope(group, member, member.threadId, supervisor, model);
        changed += 1;
      } catch { /* 单个成员失败不影响其余 */ }
    }
  }
  memberScopeRefreshedAt = Date.now();
  return changed;
}

/** 成员的常驻会话：同一 (群, 成员) 永远同一线程 —— 成员因此记得自己之前做过什么。 */
/* ⛔⛔ 11-26 用户（望舒·中枢）：「没有跟其他会话那样可以展开折叠看调度会话」「右边头像也没有成员的
   运行反馈」。根因：中枢的成员会话是**这里自己 thread/start** 建的，绕过了 delegation ⇒
   委托登记表里没有归属（`originThreadId`），而侧栏「调度会话」折叠块与右侧头像轨**都只认那张表**
   ⇒ 中枢永远没有子会话可展开、也没有运行反馈。⇒ 派活时补登记（与 delegation 同形）。 */
async function registerBossMemberThread(group: BossGroup, member: GroupMember, threadId: string): Promise<void> {
  try {
    const record = await delegateRegistry.register({
      threadId,
      originThreadId: String(group.bossThreadId ?? ""),
      kind: "expert",
      name: String(member.name ?? ""),
      depth: 1,
      targetKey: `boss-member:${member.id}`,
    });
    broadcastHarnessEvent({ type: "delegate-run", phase: "started", threadId, record, runId: String(record?.startedAt ?? ""), at: Date.now() } as never);
    broadcastHarnessEvent({ type: "delegates-changed" } as never);
  } catch { /* 登记失败不影响派活 */ }
}

/** 中枢成员的这一轮跑完了：把状态/产出写回登记表并广播（右侧头像轨据此熄灭、弹窗出结果）。 */
async function settleBossMemberRun(threadId: string, status: "done" | "failed", output = ""): Promise<void> {
  try {
    /* ⛔ runId 必须与 started 那次**同一个**（= 记录的 startedAt）：渲染层按 runId 熄灭头像，
       换成 Date.now() 就会出现"跑完了头像还亮着"——正是这次要修的那类残留。 */
    const info = await delegateRegistry.infoOf(threadId).catch(() => null);
    const runId = String((info as { startedAt?: number } | null)?.startedAt ?? "");
    if (output) await delegateRegistry.setOutput(threadId, output);
    await delegateRegistry.markStatus(threadId, status);
    broadcastHarnessEvent({ type: "delegate-run", phase: "finished", threadId, status, output, runId, at: Date.now() } as never);
  } catch { /* 反馈失败不影响结算 */ }
}

async function ensureMemberThread(group: BossGroup, member: GroupMember): Promise<string> {
  if (member.threadId) {
    /* ⛔⛔ 10-31 用户令「旧会话也要自动更新」：成员常驻线程按创建那一刻的模型/供应商绑定，
       boss 换模型后光靠 turn/start 带 model 会撞「线程绑定 ≠ 模型」⇒ 复用时走 thread/resume
       官方迁移通道重绑到 boss 当前模型（excludeTurns:true，与渲染层 alignThreadToProvider 同款）。
       ⛔ resume 必须带 sandbox/approvalPolicy：不带会把线程权限重置回默认（渲染层迁移实证）。 */
    const env = await providerEnv();
    const model = (await bossModelOf(group)) || member.model || env.model;
    const resumed: any = await server.request("thread/resume", {
      threadId: member.threadId,
      excludeTurns: true,
      ...(model ? { model } : {}),
      ...(env.config ? { modelProvider: HARNESS_PROVIDER_ID } : {}),
      sandbox: member.sandbox || "workspace-write",
      approvalPolicy: member.approvalPolicy || "on-request",
      ...(env.config ? { config: env.config } : {}),
    }).catch(() => null);
    if (resumed?.thread?.id) {
      threadCwd.set(member.threadId, group.workspace || process.cwd());
      // ⛔ 上级关系必须在派活前落盘（气泡/指令都读它；别留 void 竞态）
      await ensureSessionAlias(member.threadId, String(group.bossThreadId ?? "")).catch(() => undefined);
      return member.threadId;
    }
  }
  const env = await providerEnv();
  const model = (await bossModelOf(group)) || member.model || env.model;
  if (!model) throw new Error("尚未配置模型，无法派活（先在设置 → 模型里配一个）");
  const cwd = group.workspace || process.cwd();
  ensureProjectAgentsMd(cwd);
  const started: any = await server.request("thread/start", {
    model,
    cwd,
    approvalPolicy: member.approvalPolicy || "on-request",
    sandbox: member.sandbox || "workspace-write",
    ...(env.config ? { modelProvider: HARNESS_PROVIDER_ID } : {}),
    config: env.config,
  });
  const threadId = String(started.thread.id);
  threadCwd.set(threadId, cwd);
  try { await server.request("thread/name/set", { threadId, name: `${group.name}·${member.name}` }); } catch { /* 命名失败不阻塞派活 */ }
  member.threadId = threadId;
  member.threadName = `${group.name}·${member.name}`;
  bossStore.save();
  /* ⛔ 登记上级（中枢会话）：气泡头部「谁派的活」读这条链；中枢改名后子会话那边跟着变。 */
  await ensureSessionAlias(threadId, String(group.bossThreadId ?? "")).catch(() => undefined);
  return threadId;
}

/* ── 本机外部 CLI agent（10-25 群聊重构：zcode/qoder/WorkBuddy/DeepSeek/豆包…） ── */
/**
 * 老登记表：command 模板里 {prompt} 替换任务全文。
 * ⛔ 11-06 起与「设置 → 开发工具 → CLI 智能体」目录合并 —— 目录里的 14 条内置
 *   （claude / codex / gemini / aider / openclaw / qwen / qwenpaw / iflow / kimi …）
 *   也能被中枢直接拉进群，命令模板取 `cli-command.mjs` 的规范模板，不再让模型猜开关。
 */
const LEGACY_CLI_AGENTS: { name: string; role: string; command: string }[] = [
  { name: "zcode", role: "本机 CLI agent（zcode）", command: 'zcode -p "{prompt}"' },
  { name: "qoder", role: "本机 CLI agent（qoder）", command: 'qoder "{prompt}"' },
  { name: "workbuddy", role: "本机 CLI agent（WorkBuddy）", command: 'workbuddy "{prompt}"' },
  { name: "deepseek", role: "本机 CLI agent（DeepSeek harness）", command: 'deepseek "{prompt}"' },
  { name: "doubao", role: "本机 CLI agent（豆包）", command: 'doubao "{prompt}"' },
];

/** 可拉 CLI 名单 = CLI 智能体目录（已启用）+ 老登记表；同 bin 以目录为准。 */
async function cliAgentRegistry(): Promise<{ id: string; name: string; role: string; command: string; aliases: string[] }[]> {
  const out = new Map<string, { id: string; name: string; role: string; command: string; aliases: string[] }>();
  for (const entry of LEGACY_CLI_AGENTS) out.set(entry.name, { ...entry, id: entry.name, aliases: [] });
  try {
    for (const cli of await readUsableCliAgents()) {
      const bin = String(cli.bin ?? "").trim().toLowerCase();
      if (!bin) continue;
      /* aliases：模型可能按显示名拉人（「QwenPaw」而不是 qwenpaw）—— 归一成 bin 再匹配，
         否则它会以为"拉不到"而自作主张换人。 */
      const aliases = [String(cli.name ?? "").trim().toLowerCase()].filter((name) => name && name !== bin);
      /* ⛔ 只收「有核实过的单轮命令」的 CLI：群成员由宿主直接起子进程，没有模型先跑 --help，
         模板猜错 = 拉得进来、派不出去。未核实的仍可经 @ 调度（那条路径由模型自己查用法）。 */
      const command = cliPromptCommand(bin);
      if (!command) continue;
      out.set(bin, {
        id: cli.id,
        name: bin,
        role: `本机 CLI agent（${cli.name || bin}）`,
        command,
        aliases,
      });
    }
  } catch { /* 目录读不到就只给老登记表 */ }
  return [...out.values()];
}

/** 按可执行名或显示名找一条（模型两种写法都要认）。 */
function findCliAgent<T extends { name: string; aliases: string[] }>(list: T[], input: string): T | undefined {
  const key = String(input ?? "").trim().toLowerCase();
  return list.find((entry) => entry.name === key || entry.aliases.includes(key));
}

/** 可拉名单：专家（teams 登记表，lead+成员）+ 本机 CLI agent（登记表，附 PATH 探测）。 */
export async function poolForBoss(): Promise<{
  experts: {
    teamId: string; teamName: string; memberId: string; name: string; role: string;
    description?: string; model?: string; effort?: string;
    sandbox?: string; approvalPolicy?: string; isLead?: boolean;
  }[];
  cliAgents: { name: string; role: string; command: string; detected: boolean }[];
}> {
  let experts: {
    teamId: string; teamName: string; memberId: string; name: string; role: string;
    description?: string; model?: string; effort?: string;
    sandbox?: string; approvalPolicy?: string; isLead?: boolean;
  }[] = [];
  try {
    const teams = await readUsableExpertTeams();
    for (const t of teams ?? []) {
      for (const [m, isLead] of [[t.lead, true], ...(t.members ?? []).map((x: any) => [x, false])] as any[]) {
        if (!m?.id) continue;
        const role = (m as any).profession?.zh ?? (m as any).description ?? "专家";
        const teamName = (t as any).displayName?.zh ?? (t as any).displayName ?? t.teamId;
        /* ⛔⛔ 10-26 用户令：「展示成员列表」「帮 cli 成员配置好模型等等」——
           这里必须把**完整配置**带出去（model/effort/sandbox/approvalPolicy），
           否则手动拉人加进来的成员是"半配置" ⇒ 派活时只能吃默认值（甚至派不出去）。
           ⛔ 顺带带上 profession（渲染层据此选头像图标）与 isLead（区分组长）。 */
        experts.push({
          teamId: t.teamId, teamName, memberId: m.id, name: m.name, role,
          description: (m as any).description,
          model: m.model, effort: m.effort,
          sandbox: (m as any).sandbox, approvalPolicy: (m as any).approvalPolicy,
          isLead: Boolean(isLead),
        });
      }
    }
  } catch { /* 专家登记表读不到就只给 CLI 名单 */ }
  const registry = await cliAgentRegistry();
  /* ⛔ 走 cliInstalledFlags（并行 + 5s 缓存）：group_status 每查一次就 fork 一批
     where/which 太浪费，且 10-30 审计前这里写死 `where`，mac 上恒失败。 */
  const installed = await cliInstalledFlags(registry.map((a) => ({ id: a.id, bin: a.name })));
  const cliAgents = registry.map(({ aliases: _aliases, id, ...a }) => ({ ...a, detected: Boolean(installed[id]) }));
  return { experts, cliAgents };
}

/** 群成员会话也带用户的前端设计 / 后端工程 / 架构规范（与专家会话同一份）。 */
async function personalNormsBlock(): Promise<string> {
  try { return personalNormsPrompt(await readPersonalization()); }
  catch { return ""; }
}

/** CLI 成员的派遣：起子进程跑命令模板，stdout 尾部作为成品走同一条审查流水。
 *  ⛔ 命令 = heal(老模板) + 整体加引号的任务全文（11-06 实证：没引号时 `Select-Object -First 20`
 *    里的 `-First` 被 shell 拆成独立参数，QwenPaw 报 `No such option '-F'`，任务一个字都没跑）。
 *  ⛔ 环境 = 增强 PATH + 主会话供应商/模型（cli-env.ts，与 @ 调度的 CLI 会话同口径）。 */
async function runCliMember(group: BossGroup, member: GroupMember, task: GroupTask): Promise<void> {
  const norms = await personalNormsBlock();
  /* ⛔ 11-10：可执行名一起传 —— 注入哪套变量按 CLI 协议族定（Claude 只认 ANTHROPIC_*）。 */
  const env = await cliMemberEnv({ bossModel: await bossModelOf(group), memberModel: member.model, bin: cliBinOf(member.cliCommand ?? "") });
  /* ⛔ 11-07：权限档在 CLI 目录里（不是成员上）—— 群成员只存命令模板。
     档位决定模板尾部追加哪组无头参数（safe/standard/full，见 cli-command.mjs）。 */
  const tier = await cliPermissionTierFor(member.name);
  /* ⛔⛔ 11-28 安全审计 F-01：模板两处可写（IPC / from=cli 分支）且旧存档可能不合规 ⇒ 执行前用 safeCliTemplate（heal + 校验）。 */
  const command = fillCliPromptTemplate(
    applyCliPermissionTier(safeCliTemplate(member.cliCommand ?? ""), tier),
    memberPrompt(group, member, task, task.attempts[task.attempts.length - 1]?.n ?? 1, "", norms),
  );
  try {
    await new Promise<void>((resolve, reject) => {
      /* ⛔⛔ 运行态压测实测（10-25）：`execFile("cmd", ["/c", command])` 会把整串命令**再包一层引号**
         ⇒ 命令里的 `"C:\…\fake-cli-agent.js"` 变成 `"\"C:\…\fake-cli-agent.js\""`，
         子进程收到带引号的路径，直接 `Cannot find module`。内置模板 `zcode -p "{prompt}"` 全都带引号
         ⇒ **这条路径此前根本没跑通过**（拉得进来、派得出去、成品是报错）。`windowsVerbatimArguments`
         让参数原样交给 shell，不再二次加引号。
         ⛔ mac 适配（10-30 审计）：`cmd` 是 Windows 专有 —— darwin/linux 上 execFile("cmd") 直接 ENOENT
         ⇒ 派给「本机 CLI agent」的活在这两个平台**全失败**（同样是「拉得进来、派不出去」）。
         非 Windows 走 `/bin/sh -c`：fillCliPromptTemplate 已把换行压掉、元字符净化、任务全文整体
         加引号（11-06：`-First` 掉出去被当成 `-F` 就是这么来的），且 cliCommand 是
         用户自己配的模板，信任面与 `cmd /c` 一致。 */
      const isWin = process.platform === "win32";
      execFile(isWin ? "cmd" : "/bin/sh", [isWin ? "/c" : "-c", command], {
        cwd: group.workspace || process.cwd(), timeout: 600_000, maxBuffer: 4 * 1024 * 1024,
        windowsHide: true, ...(isWin ? { windowsVerbatimArguments: true } : {}),
        /* ⛔⛔ mac 适配（10-30 审计）：PATH 必须增强 —— GUI 进程只有 /usr/bin:/bin:/usr/sbin:/sbin，
           而 CLI 基本装在 /opt/homebrew/bin 或 ~/.npm-global/bin ⇒ 不增强时 `sh -c "claude …"`
           报 command not found，派活 100% 失败（与检测侧的 cliProcessEnv 同一条 PATH）。
           ⛔ 11-06：环境里还带主会话的 OPENAI_* / ANTHROPIC_*（见 cliMemberEnv）。 */
        env,
      }, (error, stdout, stderr) => {
        const text = String(stdout ?? "").trim() || String(stderr ?? "").trim();
        if (error && !text) { reject(new Error(`CLI「${member.name}」执行失败：${String(error.message ?? error).slice(0, 200)}`)); return; }
        void settleSubmission(task.id, text.slice(0, 16_000) || "（CLI 没有输出）");
        resolve();
      /* ⛔ 11-10：单轮 CLI 不需要 stdin —— 开着它 Claude 会等 3 秒且正文可能整段丢。 */
      }).stdin?.end();
    });
  } catch (error: any) {
    void failTask(task.id, String(error?.message ?? error));
  }
}

/* ── 浏览器：ego lite（每个会话天然一个独立 TaskSpace） ─────────────────────── */
export function browserStatus() {
  const cli = egoBrowserPath();
  return {
    installed: Boolean(cli),
    cli: cli ?? "",
    hint: cli
      ? "每个会话（成员）各自一个 `codex-<线程id>` TaskSpace，天然互不冲突；先跑 `ego-browser skill` 读当前版本 API。"
      : "未安装 Ego Lite：调 group_browser_setup 会打开官方下载页，装完回来重新检测；⛔ 不要自己编命令装。",
  };
}

/** 浏览器成员的系统提示附录：装了才教它怎么用；没装就明确"别假设能用"。 */
function browserAppendix(): string {
  const st = browserStatus();
  if (!st.installed) {
    return "\n\n本机没装 Ego Lite。要浏览器时先跟主理人说一句「需要安装 Ego Lite」，别假设自己有浏览器工具。";
  }
  /* ⛔ 11-07：去掉 `【浏览器】` 标签与 ⛔ 符号 —— 模型会把这套文体照抄进派活消息。 */
  return "\n\n网页自动化走 ego-browser：每个会话天然一个独立 TaskSpace（codex-<线程 id>），同群成员各用各的，不冲突。"
    + "先跑 `ego-browser skill` 拿当前 API，再写 .mjs 交给 `ego-browser nodejs` 执行；不要用 Playwright，也别让用户共享浏览器窗口。";
}

/* ── 派活 ─────────────────────────────────────────────────────────────────── */
/* ⛔⛔ 11-07 用户令（两次）：「提示词太生硬，跟机器人一样」/「需要这么废话和多余的垃圾赘述吗」。
 * ⇒ 原来的「# 调度权限 / 你是群成员子会话，没有任何调度权限…」与「请**直接交成品**…」两段都是规格书，
 *    现在改成人话，调度权限那句收到 `dispatch-voice.mjs` 一处（守卫 12bf 钉）。
 * ⛔ 结构分隔符一个字不动（`[SYSTEM TASK · 群成员会话]` / `=== 本次任务（第 N 次尝试）===` / `=== END ===`），
 *    user-refs / rollout-worker-source / thread-backup 都在解析它们。
 */
function memberPrompt(group: BossGroup, member: GroupMember, task: GroupTask, attemptNo: number, supervisor = "", norms = ""): string {
  return `[SYSTEM TASK · 群成员会话]
你是「${group.name}」群的 ${member.name}（${member.role}）。
${supervisor ? `上级：${supervisor}（工具说明里那些「可调度对象」不是你的上级）\n` : ""}
${member.systemPrompt ? `${member.systemPrompt}\n` : ""}${norms ? `\n# User norms (frontend design + backend engineering / architecture)\n${norms}\n` : ""}
${GROUP_MEMBER_NOTE}
=== 本次任务（第 ${attemptNo} 次尝试）===
${senderLineOf({ kind: "supervisor", name: supervisor || "中枢" })}
要做的：${task.title}
补充：${task.brief || "（无）"}
做到什么算完：${task.criteria}
=== END ===

直接交成品：产品或者结论，加上依据。别复述流程，也别问"要不要我继续"——结果会先过审查，不行再换人做。
${browserAppendix()}`;
}

/** 派活：占位（assign）→ 建/复用线程 → turn/start（不等）→ 后台收结果。 */
export async function dispatchTask(taskId: string, options: { memberId?: string } = {}): Promise<{ ok: boolean; taskId?: string; memberId?: string; error?: string }> {
  const state = await bossStore.load();
  try {
    const task = taskOf(state, taskId);
    const group = groupOf(state, task.groupId);
    if (group.paused) return { ok: false, error: `群「${group.name}」已暂停（预算或用户叫停）` };
    const member = options.memberId ? memberOf(group, options.memberId) : (pickReassignee(state, task) ?? memberOf(group, task.assignee));
    assignTask(state, task.id, member.id);
    bossStore.save();
    recordHubInbox({
      channel: "hub",
      kind: "task",
      from: group.name,
      fromKind: "hub",
      to: member.name,
      toKind: member.source === "cli" ? "cli" : "agent",
      subject: `中枢派活：${task.title}`,
      body: String(task.brief || task.title).slice(0, 800),
      groupId: group.id,
      taskId: task.id,
      threadId: group.bossThreadId,
      wake: false,
    });
    const attempt = task.attempts[task.attempts.length - 1];
    /* ⛔ CLI 成员（本机外部 agent）没有引擎会话：起子进程跑命令行，stdout 就是它的成品，
        走同一条 交活→BOSS 自评 流水。 */
    if (member.source === "cli") {
      markRunning(state, task.id, { threadId: `cli:${member.name}` });
      bossStore.save();
      emit({ type: "boss-group", phase: "task", groupId: group.id, taskId: task.id, memberId: member.id, status: "running" });
      void runCliMember(group, member, task);
      return { ok: true, taskId: task.id, memberId: member.id };
    }
    const threadId = await ensureMemberThread(group, member);
    await registerBossMemberThread(group, member, threadId);
    /* ⛔ 11-01：中枢派活的首任务要以**上级身份**展示（用户：「为啥他调度会话，还是以我的身份发出去的」）
       ⇒ 把中枢会话的名字写进壳里，渲染端据此显示「<中枢名> 派发任务」而不是用户气泡。
       快照里查得到就用快照（改名会跟着变），查不到退回群名（绝不是"主会话"这种空话）。 */
    const bossAlias = (await aliasRecordOf(String(group.bossThreadId ?? "")).catch(() => null))?.alias ?? "";
    const env = await providerEnv();
    /* ⛔ 每次派活都重新跟随 boss 当前模型（成员线程是常驻的，boss 换模型后成员要跟上来）。 */
    const model = (await bossModelOf(group)) || member.model || env.model;
    /* ⛔ 11-03：把真实上级（笔名 + id）写成成员会话的权威指令，并每次派活刷新 —— 旧会话也跟上。
       只靠首条任务里的「上级：…」会被历史/压缩淹没，模型于是从工具目录里猜成专家团主理人。 */
    const supervisorLabel = await supervisorLabelForMember(group, threadId);
    await applyGroupMemberScope(group, member, threadId, supervisorLabel, model).catch(() => undefined);
    const bossSupervisor = supervisorLabel || bossAlias || group.name;
    const userNorms = await personalNormsBlock();
    const turn: any = await server.request("turn/start", {
      threadId,
      input: [{ type: "text", text: memberPrompt(group, member, task, attempt.n, bossSupervisor, userNorms), text_elements: [] }],
      model,
      effort: member.effort || "high",
    });
    const turnId = turn?.turn?.id;
    if (!turnId) throw new Error("引擎没有返回 turnId（派活失败）");
    markRunning(state, task.id, { threadId, turnId });
    /* ⛔ 登记 turnId → task（引擎事件驱动结算靠它；不依赖进程内 Promise）。 */
    indexTaskTurn(task.id, turnId);
    bossStore.save();
    emit({ type: "boss-group", phase: "task", groupId: group.id, taskId: task.id, memberId: member.id, status: "running" });
    /* ⛔ 后台收尾：**结算走引擎事件**（onEngineTurnCompleted），这里只做**兜底**。
       ⛔⛔ 原实现在这里 `waitForTurnCompletion(...).then(() => settleSubmission(...))` ——
          那是**进程内 Promise**，应用一重启所有等待回调全部丢失
          ⇒ 任务永远 running、成员永远 busy（真机 3 条残留，界面永远「正在做」）。
       ⇒ 现在：引擎事件是主路径（重启后依然有效），Promise 只在事件没来时兜底，
          且**走同一道幂等闸**（settlingTasks）⇒ 两条路不会重复结算。 */
    void waitForTurnCompletion(threadId, turnId).then((completed: any) => {
      /* ⛔ 文本由 onEngineTurnCompleted 统一取（含"事件里没 items 就补拉"那条路）——
         原来这里先算一次 `text` 却从没用过（死变量），真取文本的地方在那边。 */
      onEngineTurnCompleted(threadId, turnId, completed);
    }).catch((error: any) => {
      if (error?.code === TURN_WAIT_TIMEOUT_CODE) {
        // ⛔ 等待到点 ≠ 失败：回合还在引擎里跑，交给停滞扫描与下次打开时对账。
        void postToBoss(group, `[群事件] ${member.name} 的「${task.title}」超过同步等待上限，转后台继续；完成后面再回报。`);
        emit({ type: "boss-group", phase: "task", groupId: group.id, taskId: task.id, memberId: member.id, status: "background" });
        return;
      }
      void failTask(task.id, String(error?.message ?? error));
    });
    return { ok: true, taskId: task.id, memberId: member.id };
  } catch (error: any) {
    bossStore.save();
    /* ⛔⛔ 11-10：派活失败原来**只 return 给调用方**，而任务已经 assign 过了 ⇒ 它永远停在
       assigned、成员放回 idle，群里既没有这条活也没有失败提示（真机 6 条实例）。
       ⇒ 在这里就把任务标失败并释放成员；原因照样返回（模型据此对用户说明）。 */
    await failTask(taskId, `派活失败：${String(error?.message ?? error).slice(0, 200)}`, true).catch(() => undefined);
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** 群聊自动推进的上限（11-10 用户令：一次要能聊 10 回合以上） */
const MAX_AUTO_ROUNDS = 12;

/**
 * **让主理人真的醒来**（11-10 用户现场两次：「回两个就没」「懂什么叫沟通交流吗」）。
 *
 * ⛔ 原来只有 `postToBoss` 一条路：`thread/queue/add` + `thread/queue/start`。
 *   这条路依赖「引擎认为该线程空闲」的时序 —— 主理人**刚收尾那一刻**最容易判错
 *   ⇒ 消息进了队列但没起回合 ⇒ 群里就是"说两句就断"，而且没有任何报错。
 * ⇒ 现在改成两层：有活跃回合就 steer（追加进当前回合）；没有就**直接 turn/start**。
 *   ⛔ 不走 queue：那条路正是断链的根源。
 */
async function wakeBoss(group: BossGroup, text: string): Promise<boolean> {
  const boss = String(group.bossThreadId ?? "");
  if (!boss || !text.trim()) return false;
  const turnId = activeTurnOf(boss);
  if (turnId) {
    const steered = await server.request("turn/steer", {
      threadId: boss,
      expectedTurnId: turnId,
      input: [{ type: "text", text, text_elements: [] }],
    }).then(() => true).catch(() => false);
    if (steered) return true;
  }
  const env = await providerEnv();
  const started: any = await server.request("turn/start", {
    threadId: boss,
    input: [{ type: "text", text, text_elements: [] }],
    model: env.model,
    effort: "high",
  }).catch(() => null);
  return Boolean(started?.turn?.id);
}

/**
 * 成员说完之后，把话头交回主理人（11-10 用户令：「根据实时任务来」「什么叫沟通交流」）。
 *
 * 规则（都不靠定时器，全都是有因果的单次唤醒）：
 *   · 每有一个成员发言/交活 ⇒ 主理人获得一次「继续主持」的机会；
 *   · 累计到 MAX_AUTO_ROUNDS 就停一次并说明，用户回一句「继续」重新计数；
 *   · 用户自己说话 ⇒ 计数归零（他要把话题拉回来）。
 */
export async function continueGroupConversation(groupId: string, note: string): Promise<void> {
  const state = await bossStore.load();
  const group = state.groups[groupId];
  if (!group || group.paused) return;
  const boss = String(group.bossThreadId ?? "");
  if (!boss) return;
  const round = Number(group.autoRound ?? 0);
  if (round >= MAX_AUTO_ROUNDS) {
    /* ⛔ 只提示一次（否则每来一条成员消息就刷一条"到上限了"）。 */
    if (round === MAX_AUTO_ROUNDS) {
      group.autoRound = MAX_AUTO_ROUNDS + 1;
      bossStore.save();
      await wakeBoss(group, `[群事件] 已经自动往下推进了 ${MAX_AUTO_ROUNDS} 轮，先停在这里。要继续就回一句「继续」；想收尾就直接说结论。`);
      emit({ type: "boss-group", phase: "chat", groupId });
    }
    return;
  }
  group.autoRound = round + 1;
  bossStore.save();
  pushEvent(state, { groupId, kind: "note", text: `自动推进第 ${round + 1} 轮` });
  bossStore.save();
  emit({ type: "boss-group", phase: "chat", groupId });
  await wakeBoss(
    group,
    `[群事件] ${note}\n你继续往下主持（自动第 ${round + 1} 轮，最多 ${MAX_AUTO_ROUNDS} 轮）：`
    + `该谁接就 @ 谁并把要他做什么一句话说清；没人可 @ 就自己接着把这一段讲完。`
    + `这一轮收完（或整件事已经有结论）就写「收口」并给结论，别再 @ 人。`,
  );
}

/**
 * 任务失败（释放成员）。
 *
 * @param quiet ⛔ 静默模式（启动对账用）：只改状态、释放成员、**不回投中枢**。
 *   ⛔ 对账是在纠正"上次没结算完的残留"，不是新失败 ⇒ 往中枢回一条
 *   「执行失败」等于凭空造一件用户没经历的事（而且这条投递走用户消息队列）。
 */
async function failTask(taskId: string, reason: string, quiet = false) {
  const state = await bossStore.load();
  const task = state.tasks[taskId];
  if (!task) return;
  task.status = "failed";
  task.updatedAt = Date.now();
  const group = state.groups[task.groupId];
  /* ⛔⛔ 释放成员（压测连带发现）：原来只把任务标 failed，成员还留在 busy。
     加了「一次只能派一条活」的并发闸之后，这条不修就会**永久占死这个成员**（他手上那条任务已经
     failed，却永远算"在办"）⇒ 之后所有派活都报"手上还有没做完的"。 */
  const member = group?.members.find((m) => m.id === task.assignee);
  if (member && member.status === "busy") {
    member.status = member.lockedTaskIds.length ? "locked" : "idle";
  }
  bossStore.save();
  emit({ type: "boss-group", phase: "task", groupId: task.groupId, taskId, status: "failed" });
  if (group) {
    recordHubInbox({
      channel: "hub",
      kind: "notice",
      from: member?.name || "成员",
      fromKind: member?.source === "cli" ? "cli" : "agent",
      to: group.name,
      toKind: "hub",
      subject: `成员执行失败：${task.title}`,
      body: String(reason ?? "").slice(0, 800),
      groupId: group.id,
      taskId,
      threadId: group.bossThreadId,
      wake: false,
    });
  }
  if (group && !quiet) await postToBoss(group, `[群事件] 「${task.title}」执行失败：${String(reason).slice(0, 300)}\n需要你决定：换模型重做 / 放宽标准 / 你自己接手。`);
}

/* ── 交活 → 审查 → 通过 / 打回 → 换人 ─────────────────────────────────────── */
/** 提交成品；返回「这条提交是否有效」（重复回调 ⇒ false，调用方据此跳过评审）。 */
function submitTaskSafe(state: BossState, taskId: string, output: string): boolean {
  try { submitTask(state, taskId, output); return true; } catch { return false; }
}
/** 任务回合结束后落定：写结果、改状态、必要时改派或收尾（群或任务已不存在则静默返回）。 */
export async function settleSubmission(taskId: string, output: string): Promise<void> {
  const state = await bossStore.load();
  const task = state.tasks[taskId];
  if (!task) return;
  const group = state.groups[task.groupId];
  if (!group) return;
  /* ⛔⛔ 10-27：成员已被移出群 ⇒ 他的会话已删、任务已在 removeMember 里结清。
     这条回调只可能是删除会话之前的半截回合（或迟到的 turn/completed）——
     ⛔ 不能再把它的产出投进群（否则群里冒出一条「已移出的人交活」，还会把任务拉回 reviewing）。 */
  if (group.members.find((m) => m.id === task.assignee)?.status === "removed") return;
  const alreadyLeftRunning = submitTaskSafe(state, taskId, output);
  /* ⛔⛔ 10-25 用户实测：「成员会话的汇总消息为什么没有发送到主对话，都是各种会话里面回复，
     这叫什么群聊」。原来：成品只进了**成员自己的会话**（引擎回合）与群事件（还只截 600 字），
     主对话里什么也没有 ⇒ 看起来就是"各说各话"。 */
  const deliverable = String(output ?? "").trim() || "（没有文本产出）";
  pushEvent(state, {
    groupId: group.id, taskId, memberId: task.assignee, kind: "chat-member",
    text: deliverable.slice(0, 4000),
  });
  bossStore.save();
  emit({ type: "boss-group", phase: "task", groupId: group.id, taskId, status: "reviewing" });
  /* 成品**汇总到主对话**（指挥中枢会话）—— 这是群聊的本体：成员干完活，成果出现在群里。
     ⛔ 走出站队列（合并投递 + 失败重试），不再直接 post：并发交活时既不刷屏，也不会被配额丢掉。
     ⛔ 10-26：同时**落盘成文件**（`群交付/<task>-<标题>.md`）⇒ 界面出文件卡，正文可预览。 */
  const deliverer = memberOf(group, task.assignee);
  const deliverableFile = await saveDeliverableFile(group, task, deliverable);
  enqueueBoss(group.id, {
    kind: "deliverable", taskId, title: task.title, who: deliverer.name,
    body: deliverable.slice(0, 4000),
    file: deliverableFile,
  });
  {
    const who = memberOf(group, task.assignee);
    recordHubInbox({
      channel: "hub",
      kind: "result",
      from: who?.name || task.assignee,
      fromKind: who?.source === "cli" ? "cli" : "agent",
      to: group.name,
      toKind: "hub",
      subject: `成员交活：${task.title}`,
      body: deliverable.slice(0, 1500),
      groupId: group.id,
      taskId,
      threadId: group.bossThreadId,
      wake: false,
    });
  }
  /* ⛔⛔ 11-10 用户现场（「回两个就没」「懂什么叫沟通交流吗」）：成员交活就是**一次发言**，
     必须把话头交回主理人，否则群里永远停在"成员最后一句"。顺序也重要：
     先把成品真发出去（不等出站定时器），再唤醒 —— 反过来的话主理人先被叫醒却看不到内容。 */
  await flushOutbox(group.id).catch(() => undefined);
  void continueGroupConversation(group.id, `${deliverer.name} 交活了「${task.title}」（成品已进群，带文件卡）`)
    .catch(() => undefined);
  if (alreadyLeftRunning) await reviewTask(taskId);   // 重复回调（已不在 running）⇒ 不再审
}


/** 同一任务同时只允许一次评审（settleSubmission 重复回调 / 人工与自动撞车 ⇒ 后到的直接跳过）。 */
const inFlightReviews = new Set<string>();

/** 评审：**不再另开会话**（10-25 用户令：评审由会话自己用技能做）。这里只把交活回投给 BOSS。 */
export async function reviewTask(taskId: string): Promise<{ ok: boolean; verdict?: "approved" | "rejected"; error?: string }> {
  if (inFlightReviews.has(taskId)) return { ok: false, error: "该任务已有一轮评审在进行，跳过重复触发" };
  const state = await bossStore.load();
  const task = state.tasks[taskId];
  if (!task) return { ok: false, error: "任务不存在" };
  /* ⛔ 幂等闸（10-24 用户报「评审自动重试，正常也重试」）：只有 reviewing 状态才真正开评审；
     approved / running / done / escalated 的重复触发一律跳过 —— 评审不是重试器。 */
  if (task.status !== "reviewing" && task.status !== "submitted") {
    return { ok: false, error: `任务当前是 ${task.status}，不需要评审（跳过重复触发）` };
  }
  inFlightReviews.add(taskId);
  try {
    return await runReview(state, taskId);
  } finally {
    inFlightReviews.delete(taskId);
  }
}

async function runReview(state: BossState, taskId: string): Promise<{ ok: boolean; verdict?: "approved" | "rejected"; error?: string }> {
  const task = state.tasks[taskId];
  const group = state.groups[task.groupId];
  if (!group) return { ok: false, error: "群不存在" };
  const attempt = task.attempts[task.attempts.length - 1];
  const output = attempt?.output ?? "";
  try {
    /* ⛔⛔ 10-25 用户令：「这个子成员都触发一次评审？评审机制有问题…评审上下文子智能体不要默认，
       删掉了，让 codex 自己创建」。
       原来这里 thread/start 开一个**新鲜上下文的评审会话**（侧栏一堆独立评审会话）。
       ⇒ 改成：把验收标准 + 成品**回投给 BOSS 会话**，由 Codex 自己判断；
         要独立上下文/子智能体时**它自己创建**（系统不再自动开评审会话）。
       ⇒ 结论由 Codex 调 group_review 回填（该通道已含 recordReview + 换人重做 + 回投，闭环不断）。 */
    /* ⛔ 评审请求也走出站队列：与成品合并成**一条**消息（同一任务的成品 + 裁决要求一起到），
       既省掉一半消息量，也保证配额吃紧时不会只剩成品、丢掉"请你判一下"这句指令。 */
    enqueueBoss(group.id, {
      kind: "review", taskId, title: task.title,
      body: `[群事件] 任务「${task.title}」已交活，请**用你自己的评审技能**判一下。

=== 验收标准（criteria）===
${task.criteria}

=== 成品 ===
${output.slice(0, 16000)}

⛔ 用你自己的**评审技能**逐条对照验收标准判（⛔ 系统不再另开评审会话/子智能体，你要用就自己创建）。
⛔ 判完把结论记回来：通过就调 group_review(taskId="${taskId}", verdict="approved")；
   不通过就 verdict="rejected"，reasons 逐条写清**未满足验收标准的哪一条**（别写"不够好"这种空话）。`,
    });
    return { ok: true };
  } catch (error: any) {
    const message = String(error?.message ?? error);
    // 评审自己挂掉：宁可当"打回 + 理由写明"，也不要静默判通过（静默通过 = 制度失效）
    try {
      const record = recordReview(state, taskId, { by: "fresh", verdict: "rejected", reasons: [`评审未能给出结论：${message.slice(0, 120)}`] });
      bossStore.save();
      if (record.status === "rejected") {
        const next = pickReassignee(state, record);
        if (next) setTimeout(() => { void dispatchTask(taskId, { memberId: next.id }); }, 1200);
      }
    } catch { /* 状态已变，忽略 */ }
    return { ok: false, error: message };
  }
}

/* ── 定时扫描：预算 / 停滞 ─────────────────────────────────────────────────── */
export async function tickAll(): Promise<void> {
  const state = await bossStore.load();
  let dirty = false;
  for (const group of Object.values(state.groups)) {
    /* ⛔⛔ 10-26：队列清理**从每 5 秒改成只在启动对账时跑一次**。
       原实现每个 tick 都对每个群 resume + list 队列（两次引擎往返 × 群数 × 每 5 秒）
       —— 而这只是为了清"看门狗刷屏"那批历史遗留；看门狗删掉后**不会再产生新的**。
       ⇒ 启动清一次即可；之后由渲染层读队列时顺手清（那里本来就在读）。 */
    const before = group.paused;
    /* ⛔⛔ 10-26 用户现场：「这什么狗几把玩意，一直刷屏，每次启动应用，进去就弹，给我删掉这玩意」。
       预算照旧只做**静默执行**（80% 不吭声、100% 自动暂停），⛔ 不再往中枢会话回投任何预算提醒。
       原实现 80% 每 10 分钟最多回投 12 条、tick 每 5 秒一次 ⇒ 真机一屏全是同一条；
       而且配额表是进程内的，每次启动重新计数 ⇒ 每次开机又刷一批。 */
    if (group.paused !== before) dirty = true;
  }
  /* ⛔⛔⛔ 10-26 用户现场：「你不要加看门狗，Codex 自己哪有那么傻」。
     停滞看门狗（markStalled）**整体删除**：
       原实现每隔几秒扫一遍 running 任务，超过阈值就往中枢会话回投「已经 N 秒没有进展」——
       而这条投递走引擎的**用户消息队列**，引擎只在线程空闲时才消化 ⇒ 线程一卡就无限堆积
       （真机：同一任务堆了几十条，全队列 57~99 条，界面直接"炸"开）。
     ⛔ 判定"该不该做"是 Codex（指挥中枢）自己的事 —— 它看得见成员会话在不在动。
        宿主替代模型判断 = 制造噪声 + 卡死队列。**这里不再有任何看门狗。** */
  /* ⛔⛔⛔ 10-26 用户现场：「你不要加看门狗」—— **待审看门狗也整体删除**。
     原实现：任务停在 reviewing 超过 10 分钟就往中枢回投「仍没有审查结论，请你现在判」。
     ⛔ 同样的坑：回投走用户消息队列 ⇒ 卡住时无限堆积（真机 57~99 条）。
     ⛔ 而且"该不该审、审没审"是中枢自己的判断（它那一轮没看见就再看一眼的事），
        宿主定时催 = 越权 + 噪声。**这里不再有任何看门狗。** */
  /* 出站队列兜底：定时器可能因为进程挂起而丢，tick 时补一次 flushed。 */
  for (const groupId of Array.from(OUTBOX.keys())) await flushOutbox(groupId);
  if (dirty) bossStore.save();
  /* ⛔⛔ 这里**不再**跑对账（10-26 修正）：每 5 秒对每个 running 任务做一次
     `thread/turns/list` 引擎往返 = 常驻开销；而结算的主路径已经是**引擎事件**
     （watchMemberSettlements）+ 启动对账（reconcileRunningTasks，在 boss 域启动时跑一次）。
     ⛔ 对账是"启动时纠正上次残留"，不是常驻轮询 —— 那正是看门狗的形态。 */
}

/* ── 给 boss 工具用的门面 ─────────────────────────────────────────────────── */
export async function createGroupForBoss(input: { name: string; workspace: string; bossThreadId: string; members: any[]; policy?: any }) {
  const state = await bossStore.load();
  const group = createGroup(state, input);
  bossStore.save();
  emit({ type: "boss-group", phase: "group", groupId: group.id, status: "created" });
  return { ok: true, group: snapshot(state, group.id) };
}

/** 给群加一条任务并按需自动派活，返回新任务（状态落盘）。 */
export async function addTaskForBoss(input: { groupId: string; title: string; brief: string; criteria: string; assignee?: string; autoDispatch?: boolean }) {
  const state = await bossStore.load();
  const task = addTask(state, { groupId: input.groupId, title: input.title, brief: input.brief, criteria: input.criteria, assignee: input.assignee });
  bossStore.save();
  if (input.autoDispatch !== false) {
    const result = await dispatchTask(task.id, input.assignee ? { memberId: input.assignee } : {});
    return { ok: result.ok, taskId: task.id, dispatched: result.ok, error: result.error };
  }
  return { ok: true, taskId: task.id, dispatched: false };
}

/** 拉人 / 移人（boss 工具与群视图面板共用这一条通道）。 */
export async function memberForBoss(input: {
  groupId: string; action: "add" | "remove";
  name?: string; role?: string; systemPrompt?: string; model?: string; effort?: string; memberId?: string;
  /** 拉人来源（10-25）：expert = 从专家/专家团登记表拉；cli = 本机外部 CLI agent；缺省 = 自定义。 */
  from?: "custom" | "expert" | "cli";
  expertTeamId?: string; expertMemberId?: string;
  cliName?: string; cliCommand?: string;
}): Promise<{ ok: boolean; member?: { id: string; name: string; role: string; status: string; source?: string }; removedThreadId?: string; error?: string }> {
  const state = await bossStore.load();
  try {
    let addInput: Parameters<typeof addMember>[2] | null = null;
    if (input.action === "add") {
      if (input.from === "expert") {
        const teams = await readUsableExpertTeams();
        const team = (teams ?? []).find((t) => t.teamId === String(input.expertTeamId ?? ""));
        const pool = team ? [team.lead, ...(team.members ?? [])] : [];
        const m = pool.find((x) => x?.id === String(input.expertMemberId ?? "")) ?? pool.find((x) => x?.name === String(input.name ?? ""));
        if (!m) return { ok: false, error: `专家名单里找不到「${input.expertMemberId || input.name}」（teamId=${input.expertTeamId ?? ""}），先用 group_status 看可拉名单` };
        /* ⛔⛔ 10-26：专家成员的**完整配置**一起带进来（sandbox / approvalPolicy 原来就带了，
           这里补上 isLead 语义与 description；关键是 model/effort 必须有 ——
           缺了就是"半配置成员"，派活时只能吃全局默认，用户看着像没生效）。 */
        /* ⛔⛔ 10-26 用户令：「帮 cli 成员配置好模型等等，最后能干活和派遣」
           ⛔ 真机取证：13 个专家团 61 个专家，`model/effort` **全是 null**
              ⇒ 手动拉进来后成员是"半配置"（界面显示不出模型、派活只能吃全局默认）。
           ⇒ 拉人时**当场补齐**：登记表没写 model 就落**当前默认模型**（与其它成员同口径），
              effort/sandbox/approvalPolicy 同理给默认值。
           ⛔ 这样成员身上就有一份**完整可改**的配置（换模型/调权限时才有东西可改）。 */
        const env = await providerEnv();
        addInput = {
          name: m.name, role: m.profession?.zh ?? "专家", systemPrompt: m.systemPrompt,
          model: m.model || env.model || undefined,
          effort: m.effort || "high",
          sandbox: m.sandbox || "workspace-write",
          approvalPolicy: m.approvalPolicy || "on-request",
          source: "engine",
        };
      } else if (input.from === "cli") {
        const key = String(input.cliName ?? input.name ?? "").trim();
        const reg = findCliAgent(await cliAgentRegistry(), key);
        /* ⛔ 11-06：模型给的老模板（如 `qwenpaw task {prompt}`）会被 heal 成规范模板；
           模板里的 {prompt} 在派活时整体加引号，任务正文不会再被拆成命令行开关。 */
        /* ⛔ 11-28 安全审计 F-01：这条分支是模型调 group_add_member 的主路径（不经 IPC 校验），同样走 safeCliTemplate。 */
        const command = safeCliTemplate(String(input.cliCommand ?? reg?.command ?? "").trim());
        /* ⛔⛔ 10-26 用户令：「cli成员就让Codex添加就行，帮cli成员配置好模型等等，最后能干活和派遣」
           ⛔ 原来 CLI 成员的 model / effort / sandbox / approvalPolicy **全空** ⇒
              界面显示不出配置、派活时只能吃默认值，而且"配置"这件事压根不存在。
           ⇒ 这里把**当前默认模型**与执行参数**一起配齐**（CLI 自己跑自己的模型，
              但宿主这边的配置要完整 —— 换模型/调权限时才有东西可改）。
           ⛔ model 从 providerEnv() 取当前默认（与其它成员同一口径）。 */
        const env = await providerEnv();
        /* ⛔ 11-06：成员卡上的模型与派活实际使用的模型同源（boss 会话 → 全局默认），
           否则卡上写着 A、实际跑 B。 */
        const bossModel = await bossModelOf(groupOf(state, String(input.groupId ?? ""))).catch(() => "");
        const cliName = String(input.cliName ?? reg?.name ?? "");
        addInput = {
          name: String(input.name ?? input.cliName ?? reg?.name ?? "cli-agent"),
          role: String(input.role ?? reg?.role ?? "本机 CLI agent"),
          systemPrompt: `你是从本机命令行 agent（${cliName}）拉进群的成员。你的成品由宿主执行你的命令行得到，回答请直接给结论与依据。`,
          model: bossModel || env.model || undefined,
          effort: "high",
          sandbox: "workspace-write",
          approvalPolicy: "on-request",
          source: "cli", cliCommand: command,
        };
      } else {
        addInput = {
          name: String(input.name ?? ""), role: String(input.role ?? ""),
          systemPrompt: input.systemPrompt, model: input.model, effort: input.effort,
        };
      }
    }
    const member = input.action === "add"
      ? addMember(state, String(input.groupId ?? ""), addInput!)
      : removeMember(state, String(input.groupId ?? ""), String(input.memberId ?? ""));
    /* 移人会把在办任务一并结清（见 state.removeMember）⇒ 这里接住标题，回投时告诉中枢。 */
    const terminatedTasks: string[] = (member as { terminatedTasks?: string[] }).terminatedTasks ?? [];
    bossStore.save();
    const group = groupOf(state, String(input.groupId ?? ""));
    emit({ type: "boss-group", phase: "member", groupId: group.id, memberId: member.id, status: member.status });
    /* ⛔⛔ 10-25 用户实测：「用户移除的群成员没有真实生效，Codex 不知道我移除了」。
       成员变动必须**回投给 BOSS 会话**，否则模型只在自己查 group_status 时才可能看到，
       而且那是旧口径（会把 removed 也数进去）。这里把增/移都主动告诉 BOSS。 */
    /* 10-27 用户令：「codex 移除了群成员，这个旧的群成员回合就同步删除掉会话，同步自动刷新会话列表」
       ⇒ 移人时把**成员会话 id**一起回给渲染层（它会走 deleteThreadCore：引擎 thread/delete + 墓碑 +
          侧栏剔行 + 失效成员快照），主进程不自己删文件（删除入口只有渲染层那一条链路）。
       ⛔ 保留 `removedThreadId` 字段名：渲染层据此判断"要不要顺手删会话"。 */
    const removedThreadId = input.action === "add" ? "" : String(member.threadId ?? "");
    if (input.action === "add") {
      void postToBoss(group, `[群事件] 新成员进群：${member.name}（${member.role}${member.source === "cli" ? "，本机 CLI agent" : ""}，id=${member.id}）。`);
    } else {
      const ended = terminatedTasks.length
        ? `\nTA 手上 ${terminatedTasks.length} 条在办任务已随会话一并终止（任务标失败，可重新派给别人）：${terminatedTasks.map((t) => `「${t}」`).join("、")}。`
        : "";
      void postToBoss(group, `[群事件] 成员已被用户移出群：${member.name}（${member.role}，id=${member.id}）。\nTA **不在当前成员名单里、不再接任何新活**，TA 的成员会话已被删除（按用户要求：移出即清会话）。${ended}此后你 group_status 看到的成员数不含 TA。`);
    }
    return {
      ok: true,
      member: { id: member.id, name: member.name, role: member.role, status: member.status, source: member.source ?? "engine" },
      removedThreadId: removedThreadId || undefined,
    };
  } catch (error: any) {
    bossStore.save();
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** 可拉名单（专家 + 本机 CLI agent）——group_status / 群面板共用。 */
export async function poolForBossIpc() {
  return poolForBoss();
}

/** 置顶 / 取消置顶某条群事件（群视图卡带用）。 */
export async function pinForBoss(input: { groupId: string; eventId: string; pinned: boolean }): Promise<{ ok: boolean; pinnedEventIds?: string[]; error?: string }> {
  const state = await bossStore.load();
  try {
    const group = setPinned(state, String(input.groupId ?? ""), String(input.eventId ?? ""), input.pinned === true);
    bossStore.save();
    emit({ type: "boss-group", phase: "pin", groupId: group.id });
    return { ok: true, pinnedEventIds: group.pinnedEventIds ?? [] };
  } catch (error: any) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** 取某个群的运行状态快照（成员在办什么、任务到哪一步）。 */
export function statusForBoss(groupId: string) {
  return snapshot(bossStore.get(), groupId);
}

/**
 * 删除群（10-27 用户令：「群编排没有管理功能，codex 自己也删不掉… 但这个删要联动 codex 那边，
 * 不然光界面删了，codex 那边不知道群删了不行」）。
 *
 * ⛔⛔ **先回投中枢、再清账**：`postToBoss` 要靠 group.bossThreadId 才找得到那条会话，
 *    群一删就再也通知不到了 ⇒ 顺序不能反。回投的是 `[群事件]`，模型下一回合就知道这个群没了，
 *    不会拿着旧 groupId 继续派活/审查（那才是用户说的"两边不一致"）。
 * ⛔⛔ 11-26 用户令（与 11-07 team 群同一口径）：「我把群都删了，群成员还在？不跟着删？」
 *    ⇒ 删群**连带删掉本群成员的常驻会话**（group.members[].threadId）。
 *    本模块是设置面板（自包含、拿不到 app bag）发起的删除，所以主进程自己走完整收尾：
 *    turn/interrupt → thread/delete → purgeDeletedThread → delegateRegistry.forget + flush。
 *    ⚠️ 与渲染层 deleteThreadCore / 启动自愈是同一套动作，三处必须保持一致，别再分叉。
 *    ⛔ 中枢会话 `group.bossThreadId` **不删**：那是用户对话入口，删了就没法再建群/收事件。
 *    ⛔ 产出文件仍在群 workspace 里，会话删除不动磁盘成品。
 * ⛔ 立即 `flush()`：删群是销毁性操作，不能等 120ms 合并写（崩在中间 = 界面已消失、账本还在）。
 */
export async function deleteGroupForBoss(input: { groupId: string; by?: "user" | "boss"; reason?: string }): Promise<{
  ok: boolean;
  error?: string;
  deleted?: { id: string; name: string; tasks: number; events: number; running: number; notified: boolean };
  /** 本群成员会话 id：已删成功的那些（11-26） */
  removedThreadIds?: string[];
  /** 删/归档都失败的会话 id：留待下次启动对账重试 */
  failedThreads?: string[];
}> {
  const state = await bossStore.load();
  const group = state.groups[String(input.groupId ?? "")];
  if (!group) return { ok: false, error: "群不存在（可能已经被删掉了）" };

  const tasks = Object.values(state.tasks).filter((task) => task.groupId === group.id);
  const running = tasks.filter((task) => ["queued", "assigned", "running", "submitted", "reviewing"].includes(task.status)).length;
  const events = (state.events ?? []).filter((event) => event.groupId === group.id).length;
  const who = input.by === "boss" ? "中枢" : "用户";
  /* 本群成员会话：常驻 threadId 是权威归属（委托登记里也是这批 id）。
     ⛔ 排除中枢会话本身与 cli 合成 id —— 那些不是引擎会话，删了会误伤用户主对话。 */
  const removedThreadIds = [...new Set(
    (group.members ?? [])
      .map((m) => String(m.threadId ?? ""))
      .filter((id) => id && id !== group.bossThreadId && !id.startsWith("cli:")),
  )];

  /* ① 先通知中枢（群还在，才找得到 boss 会话） */
  const notified = await postToBoss(
    group,
    `[群事件] 群「${group.name}」(id=${group.id}) 已被${who}删除。\n`
    + `⛔ 该群的 ${tasks.length} 条任务账本与 ${events} 条事件记录已一并清除`
    + `${running ? `，其中 ${running} 条未完成的活已终止` : ""}。\n`
    + `${String(input.reason ?? "").trim() ? `删除原因：${String(input.reason).trim().slice(0, 200)}\n` : ""}`
    + `此后不要再对这个 groupId 派活 / 审查 / 查状态；需要继续就重新 group_create 建群。`
    + `本群 ${removedThreadIds.length} 条成员会话已随群删除（11-26 用户令：删群成员会话跟着删）；产出文件仍在群 workspace 里。`,
    /* critical：这条**不能**被闲聊配额吃掉 —— 模型不知道群没了，就会拿旧 groupId 继续派活。 */
    { critical: true },
  ).catch(() => false);

  /* ② 再清账（群 / 任务 / 事件三处，缺一处就会在列表或状态里"诈尸"） */
  for (const task of tasks) delete state.tasks[task.id];
  state.events = (state.events ?? []).filter((event) => event.groupId !== group.id);
  delete state.groups[group.id];
  bossStore.save();
  await bossStore.flush();
  emit({ type: "boss-group", phase: "group", groupId: group.id, status: "deleted" });

  /* ③ 删本群成员的常驻会话（11-26 用户令）。
     与 team 群删群同款：先中断在跑的轮次，再 thread/delete，删不掉降级 archive。
     ⛔ thread/deleted 事件由 boot.ts 统一收拾委托登记 / 墓碑 / 群聊标记 / 侧栏，
       这里只发引擎请求，不再自己写那些账（两处写会打架）。
     ⛔ 账本已经落盘：某条会话删不掉不能让群"诈尸"复活，失败只记在返回值里。 */
  const failedThreads: string[] = [];
  for (const tid of removedThreadIds) {
    try {
      for (const [turnId, owner] of engineActiveTurnIds) {
        if (owner !== tid) continue;
        await server.request("turn/interrupt", { threadId: tid, turnId }).catch(() => undefined);
        break;
      }
      await server.request("thread/delete", { threadId: tid });
      /* ⛔ 与渲染层删除 / 启动自愈同一套收尾：引擎 thread/delete 只删引擎侧，
         rollout 磁盘残留不清就会在重启后复活（11-26 实测）。 */
      await purgeDeletedThread(tid).catch(() => undefined);
    } catch {
      try { await server.request("thread/archive", { threadId: tid }); }
      catch { failedThreads.push(tid); }
    }
  }
  /* 运行态与工作区映射同步摘掉：否则侧栏还能按旧映射显示一个点不开的条目。
     ⛔ 委托登记必须主动 forget + 立即 flush，不能只等 thread/deleted 事件：
       启动/派活并发 load 会把磁盘旧表整份覆盖回内存（11-26 实测：日志说清了 3 条、
       文件里还是 3 条），会话就永远"删了又复活"。 */
  for (const tid of removedThreadIds) {
    threadCwd.delete(tid);
    await delegateRegistry.forget([tid]).catch(() => undefined);
    for (const [turnId, owner] of engineActiveTurnIds) if (owner === tid) engineActiveTurnIds.delete(turnId);
  }
  await delegateRegistry.flush().catch(() => undefined);
  await threadRuntimeStore.flush().catch(() => undefined);

  return {
    ok: true,
    deleted: { id: group.id, name: group.name, tasks: tasks.length, events, running, notified },
    removedThreadIds: removedThreadIds.filter((id) => !failedThreads.includes(id)),
    failedThreads,
  };
}
