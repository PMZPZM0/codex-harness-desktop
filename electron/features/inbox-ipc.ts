/**
 * inbox 域（12-25 新增）—— 收件箱 / 异步消息唤醒（对接异构 CLI 代理与 worktree 隔离场景）。
 *
 * 域：inbox(6)
 * 通道：inbox:list / inbox:send / inbox:mark-read / inbox:remove / inbox:clear / inbox:wake
 * 推送：harness:event { type: "inbox-changed", unread }（收件箱变化）
 *       harness:event { type: "inbox-open", id }（点系统通知后请求打开某条消息）
 *
 * 唤醒（唯一实现 wakeThreadById，手动与自动共用）：
 *   ① 线程有活跃回合 ⇒ turn/steer 追加进当前回合（不打断、不进队列）；
 *   ② 空闲 ⇒ turn/start（沿用当前供应商模型，与工作伙伴中枢唤醒同一范式）；
 *   ③ turn/start 失败 ⇒ 回落引擎用户消息队列（queue/add + queue/start）。
 * ⛔ 唤醒只是「往已有会话投一条消息」：不新建会话、不改归属、不绕过任何 dispatch 闸门。
 * ⛔ 没有 threadId 的消息：尝试按 worktree/cwd 匹配已有会话；匹配不到就只进收件箱 + 系统通知。
 * ⛔ 文件投递（outbox）与 IPC 发消息共用 sendInboxMessage 唯一入口。
 */
import { Notification } from "electron";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { broadcastHarnessEvent } from "./window-bus";
import { mainWindow, readCustomModel, server, engineActiveTurnIds } from "../runtime-refs";
import { inboxWakeText, matchOrcaAgentByTo, matchSessionByWorktree, matchThreadByWorktree, type InboxMessage } from "../../src/lib/inbox-core.mjs";
import { readUsableCliAgents } from "../cli-agents";
import { dispatchCliSessionTask, isCliSessionRunning, listCliSessions, readCliSession, runCliSessionTurn } from "../cli-sessions";
import { bossStore } from "../boss-groups/store";
import { deliverToPartnerGroup, findPartnerGroup } from "../comm-partner-bridge";
import { parseCommTarget } from "../../src/lib/comm-core.mjs";
import {
  clearInbox,
  markInboxRead,
  patchInboxMessage,
  readInbox,
  removeInboxMessages,
  scanInboxOutbox,
  sendInboxMessage,
  setInboxRuntime,
  startInboxWatcher,
  stopInboxWatcher,
} from "../inbox";

const INBOX_CHANNELS = ["inbox:list", "inbox:send", "inbox:mark-read", "inbox:remove", "inbox:clear", "inbox:wake"];

function activeTurnOf(threadId: string): string {
  for (const [turnId, owner] of engineActiveTurnIds) if (owner === threadId) return turnId;
  return "";
}

async function modelOfCurrentProvider(): Promise<string> {
  const custom = await readCustomModel().catch(() => null);
  return String(custom?.model ?? "");
}

/** 唤醒一个已有会话（steer → start → 队列），返回用的哪种方式。 */
async function wakeThreadById(threadId: string, text: string): Promise<{ ok: boolean; method?: string; error?: string }> {
  const id = String(threadId ?? "").trim();
  if (!id || !text.trim()) return { ok: false, error: "缺少目标会话或消息内容" };
  try {
    await server.request("thread/resume", { threadId: id, excludeTurns: false }).catch(() => undefined);
    const activeTurnId = activeTurnOf(id);
    if (activeTurnId) {
      const steered = await server.request("turn/steer", {
        threadId: id,
        expectedTurnId: activeTurnId,
        input: [{ type: "text", text, text_elements: [] }],
      }).then(() => true).catch(() => false);
      if (steered) return { ok: true, method: "steer" };
    }
    const model = await modelOfCurrentProvider();
    const started: any = await server.request("turn/start", {
      threadId: id,
      input: [{ type: "text", text, text_elements: [] }],
      ...(model ? { model } : {}),
      effort: "high",
    }).catch((error: unknown) => ({ error }));
    if (started?.turn?.id) return { ok: true, method: "start" };
    /* 回落队列（线程刚结束/忙时 turn/start 可能被拒）：与中枢回投同款。 */
    try {
      await server.request("thread/queue/add", { threadId: id, input: [{ type: "text", text }] });
      const list: any = await server.request("thread/queue/list", { threadId: id, limit: 1 }).catch(() => null);
      const head = list?.data?.[0];
      if (head?.id) await server.request("thread/queue/start", { threadId: id, queuedSubmissionId: head.id }).catch(() => undefined);
      return { ok: true, method: "queue" };
    } catch (queueError) {
      const message = (started as { error?: { message?: string } })?.error?.message ?? (queueError as Error)?.message ?? "引擎无响应";
      return { ok: false, error: String(message).slice(0, 200) };
    }
  } catch (error) {
    return { ok: false, error: (error as Error)?.message ?? String(error) };
  }
}

/** 没有 threadId 时按 worktree 路径查已有会话（只查最近 200 条未归档会话）。 */
async function resolveByWorktree(worktree: string): Promise<string> {
  if (!worktree) return "";
  try {
    const res: any = await server.request("thread/list", { limit: 200, archived: false, sortKey: "updated_at", sortDirection: "desc" });
    return matchThreadByWorktree(Array.isArray(res?.data) ? res.data : [], worktree);
  } catch {
    return "";
  }
}

/* ── 12-25：收件箱接 CLI 会话（邮箱利用起来）──────────────────────────────────────
   ① threadId 是 `cli-session:` ⇒ 唤醒 = 往该 CLI 会话投一条用户消息并直跑 CLI（不经引擎）；
   ② 没有 threadId 时按 worktree/cwd 匹配 CLI 会话；
   ③ 没有会话但 `to` 写成 CLI 智能体名/id 且勾了 wake ⇒ 给它派一个新子会话执行（邮箱派活，走 dispatch）。 */

/** 按 worktree / cwd 匹配已有 CLI 会话。 */
async function resolveOrcaByWorktree(worktree: string): Promise<string> {
  if (!worktree) return "";
  try {
    const sessions = await listCliSessions();
    return matchSessionByWorktree(sessions, worktree);
  } catch {
    return "";
  }
}

/** 唤醒一条 CLI 会话：直接调用 CLI 直连回合（后台执行，流式事件照常广播）。
 *  ⛔ 先校验会话存档存在且所属 CLI 智能体仍可用，再返回成功 —— 否则收件箱会把「根本没跑」
 *     的消息标成已唤醒（12-25 审查 low）。 */
async function wakeOrcaSession(sessionId: string, text: string): Promise<{ ok: boolean; method?: string; error?: string }> {
  if (!sessionId || !text.trim()) return { ok: false, error: "缺少目标会话或消息内容" };
  const record = await readCliSession(sessionId).catch(() => null);
  if (!record) return { ok: false, error: `找不到该 CLI 会话（${sessionId}）` };
  const agents = await readUsableCliAgents().catch(() => []);
  if (!agents.some((entry) => String(entry.id) === String(record.agentId))) {
    return { ok: false, error: `该会话所属的 CLI 智能体当前不可用（已停用或删除）` };
  }
  if (isCliSessionRunning(sessionId)) return { ok: false, error: "该 CLI 会话正在运行，请稍后再发" };
  void runCliSessionTurn({ sessionId, text }).catch(() => undefined);
  return { ok: true, method: "orca" };
}

/** 把消息派给某个 CLI 智能体的新子会话（独立 worktree，完成后回执写回子会话且进收件箱）。
 *  12-30：带上消息的项目目录（message.cwd/worktree）—— 缺省会建出 cwd 为空的子会话（侧栏项目名空白、顶栏显示无关工作区）。 */
async function dispatchInboxToOrcaAgent(to: string, text: string, cwd?: string): Promise<{ ok: boolean; method?: string; threadId?: string; error?: string }> {
  const agents = await readUsableCliAgents().catch(() => []);
  const agentId = matchOrcaAgentByTo(agents, to);
  if (!agentId) return { ok: false, error: `没有匹配到 CLI 智能体「${String(to ?? "").trim()}」` };
  const res = await dispatchCliSessionTask({ targetAgentId: agentId, text, ...(String(cwd ?? "").trim() ? { cwd: String(cwd).trim() } : {}) });
  if (!res.ok) return { ok: false, error: res.error ?? "派发失败" };
  return { ok: true, method: "orca-dispatch", threadId: String(res.childSessionId ?? "") };
}

/** 收件人是「中枢」/「中枢:<群名>」⇒ 找该中枢的 boss 会话（12-26 统一内部沟通）。
 *  ⛔ 12-26 审查 L3：多个中枢且没写群名、发件人也不属于任何中枢 ⇒ **不猜**（不取 live[0]，让调用方写「中枢:<群名>」）。 */
async function resolveHubRecipient(to: string, from: string): Promise<{ groupId: string; threadId: string; name: string } | { error: string }> {
  try {
    const state = await bossStore.load();
    const groups = Object.values((state?.groups ?? {}) as Record<string, { id?: string; name?: string; bossThreadId?: string; members?: Array<{ name?: string }> }>);
    const live = groups.filter((g) => String(g?.bossThreadId ?? "").trim());
    if (!live.length) return { error: "还没有指挥中枢会话 —— 先在应用里打开一次「指挥中枢」" };
    const names = live.map((g) => String(g.name ?? g.id ?? "")).filter(Boolean).join(" / ");
    const wanted = String(to ?? "").trim();
    const generic = !wanted || /^(中枢|指挥中枢|hub|boss)$/i.test(wanted);
    const byName = generic ? null : live.find((g) => String(g.name ?? "").trim() === wanted || String(g.id ?? "") === wanted);
    if (!generic && !byName) return { error: `找不到名为「${wanted}」的指挥中枢 —— 现有：${names}` };
    const byMember = live.find((g) => (g.members ?? []).some((m) => String(m?.name ?? "").trim() === String(from ?? "").trim()));
    const hit = byName ?? byMember ?? (live.length === 1 ? live[0] : null);
    if (!hit) return { error: `当前有多个指挥中枢 —— 请把收件人写成「中枢:<群名>」指定（现有：${names}）` };
    return { groupId: String(hit.id ?? ""), threadId: String(hit.bossThreadId), name: String(hit.name ?? "指挥中枢") };
  } catch {
    return { error: "读取指挥中枢台账失败" };
  }
}

/** 收件箱消息路由（自动投递与手动唤醒共用同一套）：返回解析出的目标会话与投递结果。 */
async function routeInboxMessage(message: InboxMessage): Promise<{ threadId?: string; groupId?: string; wakeOk?: boolean; wakeMethod?: string; wakeError?: string }> {
  let threadId = message.threadId;
  let groupId = message.groupId;
  const target = parseCommTarget(message.to);
  /* ① 工作伙伴群：消息直接落进群日志（系统播报，带来源）—— 写进群即送达，不唤醒模型（避免互刷）。
     ⛔ 只有「发给工作伙伴群」的消息才落群（to=partner:…，或带 groupId 且不是群内事件留痕 channel=partner）。 */
  if (!threadId && (target.kind === "partner" || (message.groupId && message.channel !== "partner"))) {
    const group = message.groupId
      ? findPartnerGroup(message.groupId)
      : findPartnerGroup(target.kind === "partner" ? target.value : message.to);
    if (!group) {
      return { wakeOk: false, wakeMethod: "partner", wakeError: `找不到工作伙伴群「${message.to || message.groupId}」` };
    }
    const delivered = await deliverToPartnerGroup({
      groupId: group.id,
      fromName: message.from,
      text: `${message.subject ? `${message.subject}\n` : ""}${message.body}`,
    });
    return delivered.ok
      ? { groupId: group.id, wakeOk: true, wakeMethod: "partner" }
      : { groupId: group.id, wakeOk: false, wakeMethod: "partner", wakeError: delivered.error };
  }
  if (!threadId && message.worktree) {
    threadId = (await resolveByWorktree(message.worktree)) || (await resolveOrcaByWorktree(message.worktree));
  }
  /* ② 「中枢」：解析成该中枢的 boss 会话，继续走下面的唤醒（turn/steer → start → 队列）。 */
  if (!threadId && message.wake && target.kind === "hub") {
    const hub = await resolveHubRecipient(target.value, message.from);
    if ("error" in hub) return { wakeOk: false, wakeMethod: "hub", wakeError: hub.error };
    threadId = hub.threadId;
    groupId = groupId || hub.groupId;
  }
  /* ③ `to` 指向 CLI 智能体且需要唤醒、又没有已有会话 ⇒ 派一个新子会话执行（邮箱派活）。 */
  if (!threadId && message.wake && message.to) {
    const dispatched = await dispatchInboxToOrcaAgent(message.to, inboxWakeText(message), message.cwd || message.worktree);
    return {
      ...(dispatched.threadId ? { threadId: dispatched.threadId } : {}),
      ...(groupId && groupId !== message.groupId ? { groupId } : {}),
      wakeOk: dispatched.ok, wakeMethod: dispatched.method, wakeError: dispatched.error,
    };
  }
  const result: { threadId?: string; groupId?: string; wakeOk?: boolean; wakeMethod?: string; wakeError?: string } = {};
  if (threadId && threadId !== message.threadId) result.threadId = threadId;
  if (groupId && groupId !== message.groupId) result.groupId = groupId;
  if (threadId && message.wake) {
    const woken = threadId.startsWith("cli-session:")
      ? await wakeOrcaSession(threadId, inboxWakeText(message))
      : await wakeThreadById(threadId, inboxWakeText(message));
    result.wakeOk = woken.ok;
    result.wakeMethod = woken.method;
    result.wakeError = woken.error;
  }
  return result;
}

function notifyMessage(message: InboxMessage, source: "ipc" | "outbox"): void {
  try {
    if (!Notification.isSupported()) return;
    const focused = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused());
    if (source === "ipc" && focused) return;
    /* 12-26 审查 M3：纯留痕消息（wake=false —— recordComm 记的中枢派活/交活、agent_invoke 留痕、群内 @、
       定时任务收尾等）**不弹系统通知**：挂机/失焦时会刷屏（一次 agent_invoke 弹两条）。
       需要人看的（wake=true：派活回执 / 收件箱手动发送唤醒）照常弹。outbox 投递保持原行为。 */
    if (source === "ipc" && !message.wake) return;
    const notice = new Notification({
      title: `收件箱 · 来自 ${message.from}`,
      body: `${message.subject}${message.body && message.subject !== message.body ? `\n${message.body.slice(0, 120)}` : ""}`,
      silent: false,
    });
    notice.on("click", () => {
      try {
        const win = mainWindow;
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
        broadcastHarnessEvent({ type: "inbox-open", id: message.id } as never);
      } catch { /* 窗口已销毁 */ }
    });
    notice.show();
  } catch { /* 通知失败不影响收件箱 */ }
}

export const inboxFeature = defineFeature<null>({
  id: "inbox",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("inbox: 缺少 ipc 服务（宿主未提供）");

    setInboxRuntime({
      deliver: async (message, source) => {
        const result = await routeInboxMessage(message);
        notifyMessage(message, source);
        return result;
      },
      changed: (unread) => {
        try { broadcastHarnessEvent({ type: "inbox-changed", unread } as never); } catch { /* 窗口未就绪 */ }
      },
    });
    startInboxWatcher();

    ipcHost.handle("inbox:list", async () => readInbox());
    ipcHost.handle("inbox:send", async (_event, input?: Record<string, unknown>) => {
      const result = await sendInboxMessage(input ?? {}, { source: "ipc" });
      return { ok: true, ...result };
    });
    ipcHost.handle("inbox:mark-read", async (_event, ids?: string[]) => {
      const result = await markInboxRead(Array.isArray(ids) ? ids.map(String) : null);
      return { ok: true, ...result };
    });
    ipcHost.handle("inbox:remove", async (_event, ids?: string[]) => {
      const result = await removeInboxMessages(Array.isArray(ids) ? ids.map(String) : []);
      return { ok: true, ...result };
    });
    ipcHost.handle("inbox:clear", async (_event, scope?: string) => {
      const result = await clearInbox(scope === "read" ? "read" : "all");
      return { ok: true, ...result };
    });
    /* 手动唤醒（重试）：按消息 id 找回消息 → 解析 worktree → 唤醒，回写结果。 */
    ipcHost.handle("inbox:wake", async (_event, id?: string) => {
      const { messages } = await readInbox();
      const message = messages.find((item) => item.id === String(id ?? ""));
      if (!message) return { ok: false, error: "消息不存在" };
      const routed = await routeInboxMessage({ ...message, wake: true });
      const threadId = routed.threadId ?? message.threadId;
      if (!threadId) return { ok: false, error: routed.wakeError || "这条消息没有关联会话（缺少 threadId，且 worktree 没匹配到已有会话）", method: routed.wakeMethod };
      await patchInboxMessage(message.id, {
        threadId,
        ...(routed.groupId ? { groupId: routed.groupId } : {}),
        wokenAt: routed.wakeOk ? Date.now() : message.wokenAt,
        wakeMethod: routed.wakeMethod ?? message.wakeMethod,
        wakeError: routed.wakeOk ? "" : String(routed.wakeError ?? "唤醒失败"),
        readAt: message.readAt ?? Date.now(),
      });
      return { ok: Boolean(routed.wakeOk), method: routed.wakeMethod, error: routed.wakeError, threadId };
    });

    ctx.effect(() => {
      stopInboxWatcher();
      setInboxRuntime(null);
      for (const channel of INBOX_CHANNELS) ipcHost.removeHandler(channel);
    });
  },
});

/** 供测试/诊断：手动扫一次 outbox。 */
export async function drainInboxOutboxForTest(): Promise<number> {
  return scanInboxOutbox();
}

