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
import { inboxWakeText, matchThreadByWorktree, type InboxMessage } from "../../src/lib/inbox-core.mjs";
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

function notifyMessage(message: InboxMessage, source: "ipc" | "outbox"): void {
  try {
    if (!Notification.isSupported()) return;
    const focused = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused());
    if (source === "ipc" && focused) return;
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
        let threadId = message.threadId;
        if (!threadId && message.worktree) threadId = await resolveByWorktree(message.worktree);
        let result: { threadId?: string; wakeOk?: boolean; wakeMethod?: string; wakeError?: string } = {};
        if (threadId && threadId !== message.threadId) result.threadId = threadId;
        if (threadId && message.wake) {
          const woken = await wakeThreadById(threadId, inboxWakeText(message));
          result.wakeOk = woken.ok;
          result.wakeMethod = woken.method;
          result.wakeError = woken.error;
        }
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
      let threadId = message.threadId;
      if (!threadId && message.worktree) threadId = await resolveByWorktree(message.worktree);
      if (!threadId) return { ok: false, error: "这条消息没有关联会话（缺少 threadId，且 worktree 没匹配到已有会话）" };
      const woken = await wakeThreadById(threadId, inboxWakeText(message));
      await patchInboxMessage(message.id, {
        threadId,
        wokenAt: woken.ok ? Date.now() : message.wokenAt,
        wakeMethod: woken.method ?? message.wakeMethod,
        wakeError: woken.ok ? "" : String(woken.error ?? "唤醒失败"),
        readAt: message.readAt ?? Date.now(),
      });
      return { ok: woken.ok, method: woken.method, error: woken.error, threadId };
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

