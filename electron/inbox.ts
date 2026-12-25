/**
 * 收件箱 / 异步消息（12-25）—— 主进程存储 + 文件投递 watcher + 运行时钩子（唤醒/通知由域层注入）。
 *
 * 为什么用「userData/inbox/inbox.json + outbox 文件投递」：
 *   · 异构 CLI 代理（Claude Code / Codex CLI / Gemini …）不需要知道任何 IPC 协议，
 *     只要有 shell 就能把 JSON 丢进 `$HARNESS_INBOX_DIR/outbox/`（环境变量由派活侧注入）；
 *   · worktree 隔离：消息可带 `worktree` / `cwd`（CLI 在隔离工作树里跑时写当前目录），
 *     没有 threadId 时域层会按 worktree 匹配已有会话再唤醒；
 *   · watcher 只读我们自己的 userData 目录，不扫用户磁盘其它位置。
 *
 * ⛔ 模块顶层不取 app.getPath（【91】）；所有路径在函数内惰性计算。
 * ⛔ 唤醒逻辑不在这里：inbox 内核只负责存/读/投递解析/变更回调，唤醒与系统通知在 features/inbox-ipc.ts
 *    （注入 InboxRuntime），这样内核可在单测里不依赖引擎直接用。
 */
import { app } from "electron";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  addInboxMessage,
  clearInboxMessages,
  markInboxRead as markReadPure,
  normalizeInboxMessage,
  parseOutboxText,
  removeInboxMessages as removePure,
  unreadCount,
  type InboxMessage,
} from "../src/lib/inbox-core.mjs";

export type InboxDeliverResult = { threadId?: string; groupId?: string; wakeOk?: boolean; wakeMethod?: string; wakeError?: string };
export type InboxRuntime = {
  /** 新消息落盘后回调（域层做 worktree 匹配 / 唤醒 / 通知 / 广播）。 */
  deliver?: (message: InboxMessage, source: "ipc" | "outbox") => Promise<InboxDeliverResult | void> | InboxDeliverResult | void;
  /** 收件箱内容或未读数变化时回调（域层推给窗口）。 */
  changed?: (unread: number) => void;
};

let runtime: InboxRuntime | null = null;
/** 注入运行时钩子（唤醒/通知/变更广播）；卸载时传 null 复位。 */
export function setInboxRuntime(next: InboxRuntime | null): void {
  runtime = next;
}

function rootDir(): string {
  return path.join(app.getPath("userData"), "inbox");
}
function storeFile(): string {
  return path.join(rootDir(), "inbox.json");
}
/** CLI 派活注入的环境变量值：`$HARNESS_INBOX_DIR/outbox/` 即投递目录。 */
export function inboxRootPath(): string {
  return rootDir();
}

async function ensureDirs(): Promise<void> {
  await fsp.mkdir(outboxDir(), { recursive: true });
  await fsp.mkdir(processedDir(), { recursive: true });
  await fsp.mkdir(failedDir(), { recursive: true });
}
function outboxDir(): string {
  return path.join(rootDir(), "outbox");
}
function processedDir(): string {
  return path.join(rootDir(), "processed");
}
function failedDir(): string {
  return path.join(rootDir(), "failed");
}

/** 读全量消息（文件坏了按空处理，不让收件箱坏掉拖垮启动）。 */
export async function readInboxMessages(): Promise<InboxMessage[]> {
  try {
    const raw = JSON.parse(await fsp.readFile(storeFile(), "utf8")) as { messages?: unknown };
    const list = Array.isArray(raw?.messages) ? raw.messages : [];
    return list.map((entry) => normalizeInboxMessage(entry)).filter(Boolean) as InboxMessage[];
  } catch {
    return [];
  }
}

async function writeInboxMessages(list: InboxMessage[]): Promise<void> {
  await fsp.mkdir(rootDir(), { recursive: true });
  const tmp = `${storeFile()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ version: 1, messages: list }, null, 2), "utf8");
  await fsp.rename(tmp, storeFile());
}

function emitChanged(list: InboxMessage[]): void {
  try { runtime?.changed?.(unreadCount(list)); } catch { /* 回调失败不影响存储 */ }
}

/** 列表 + 未读数（渲染层唯一读取入口）。 */
export async function readInbox(): Promise<{ messages: InboxMessage[]; unread: number }> {
  const messages = await readInboxMessages();
  return { messages, unread: unreadCount(messages) };
}

/** 发一条收件箱消息（IPC / outbox 共用唯一入口）。 */
export async function sendInboxMessage(
  input: Record<string, unknown>,
  options: { source?: "ipc" | "outbox"; fallbackFrom?: string } = {},
): Promise<{ message: InboxMessage; wake: InboxDeliverResult }> {
  const source = options.source ?? "ipc";
  const message = normalizeInboxMessage({ ...input, from: (input?.from ?? options.fallbackFrom) || "未署名" });
  if (!message) throw new Error("消息正文不能为空");
  let list = addInboxMessage(await readInboxMessages(), message);
  await writeInboxMessages(list);
  emitChanged(list);
  let result: InboxDeliverResult = {};
  try {
    const delivered = await runtime?.deliver?.(message, source);
    if (delivered && typeof delivered === "object") result = delivered;
  } catch (error) {
    result = { wakeOk: false, wakeError: (error as Error)?.message ?? String(error) };
  }
  /* 唤醒结果 / worktree 解析出的 threadId、投递命中的 groupId 回写消息（供 UI 显示「已送达 / 失败原因」）。 */
  if (result.threadId || result.groupId || result.wakeOk !== undefined) {
    list = (await readInboxMessages()).map((item) => item.id === message.id
      ? {
          ...item,
          threadId: result.threadId || item.threadId,
          groupId: result.groupId || item.groupId,
          wakeMethod: result.wakeMethod || item.wakeMethod,
          wakeError: result.wakeOk === false ? String(result.wakeError ?? "唤醒失败") : "",
          wokenAt: result.wakeOk ? Date.now() : item.wokenAt,
        }
      : item);
    await writeInboxMessages(list);
    emitChanged(list);
  }
  const fresh = list.find((item) => item.id === message.id) ?? message;
  return { message: fresh, wake: result };
}

/** 更新单条消息（手动唤醒后回写状态用）。 */
export async function patchInboxMessage(id: string, patch: Partial<InboxMessage>): Promise<InboxMessage | null> {
  const key = String(id ?? "").trim();
  if (!key) return null;
  let found: InboxMessage | null = null;
  const list = (await readInboxMessages()).map((item) => {
    if (item.id !== key) return item;
    found = { ...item, ...patch, id: item.id };
    return found;
  });
  if (!found) return null;
  await writeInboxMessages(list);
  emitChanged(list);
  return found;
}

/** 标已读（ids 不传 = 全部已读），返回新列表与未读数。 */
export async function markInboxRead(ids?: string[] | null): Promise<{ messages: InboxMessage[]; unread: number }> {
  const list = markReadPure(await readInboxMessages(), Array.isArray(ids) ? ids : null);
  await writeInboxMessages(list);
  emitChanged(list);
  return { messages: list, unread: unreadCount(list) };
}

/** 删除指定收件箱消息，返回新列表与未读数。 */
export async function removeInboxMessages(ids: string[]): Promise<{ messages: InboxMessage[]; unread: number }> {
  const list = removePure(await readInboxMessages(), Array.isArray(ids) ? ids : []);
  await writeInboxMessages(list);
  emitChanged(list);
  return { messages: list, unread: unreadCount(list) };
}

/** 清空收件箱（scope=read 只清已读）。 */
export async function clearInbox(scope: "all" | "read" = "all"): Promise<{ messages: InboxMessage[]; unread: number }> {
  const list = clearInboxMessages(await readInboxMessages(), scope === "read" ? "read" : "all");
  await writeInboxMessages(list);
  emitChanged(list);
  return { messages: list, unread: unreadCount(list) };
}

/* ── outbox 文件投递 watcher ───────────────────────────────────────────────────
   外部 CLI 代理把 JSON 写进 outbox/（临时名 .tmp 写完再改名，或直接写 .json）；
   watcher 发现 .json 后：读 → 解析 → 移到 processed/（失败移 failed/）→ sendInboxMessage。
   ⛔ 串行队列：并发写多个文件时按顺序落盘，避免 read-modify-write 竞态。 */
let watcher: fs.FSWatcher | null = null;
let scanning: Promise<void> | null = null;

/** 扫一遍 outbox 目录：解析 JSON/文本并投递（watcher 与测试共用）。 */
export async function scanInboxOutbox(): Promise<number> {
  if (scanning) return scanning.then(() => 0);
  let ingested = 0;
  scanning = (async () => {
    await ensureDirs();
    const names = await fsp.readdir(outboxDir()).catch(() => [] as string[]);
    for (const name of names) {
      if (!/\.(json|txt)$/i.test(name) || name.startsWith(".")) continue;
      const full = path.join(outboxDir(), name);
      const raw = await fsp.readFile(full, "utf8").catch(() => "");
      const message = parseOutboxText(raw, "CLI 代理");
      if (!message) {
        await fsp.rename(full, path.join(failedDir(), `${Date.now()}-${name}`)).catch(() => undefined);
        continue;
      }
      await fsp.rename(full, path.join(processedDir(), `${Date.now()}-${name}`)).catch(() => undefined);
      await sendInboxMessage({
        ...message,
        /* outbox 投递默认认为来自 CLI 代理；message 里自带 from 时以它为准。
           12-26 统一内部沟通：没写 channel/fromKind 的 outbox 消息统一标成「CLI 投递 / CLI 智能体」。 */
        channel: message.channel || "outbox",
        fromKind: message.fromKind || "cli",
        from: message.from || "CLI 代理",
      }, { source: "outbox", fallbackFrom: "CLI 代理" }).then(() => { ingested += 1; }).catch(() => undefined);
    }
  })().finally(() => { scanning = null; });
  await scanning;
  return ingested;
}

/** 启动 outbox watcher（幂等）；watcher 失败只降级为定时扫描，不抛。 */
/** 启动 outbox 文件 watcher（幂等）。 */
export function startInboxWatcher(): void {
  if (watcher) return;
  void ensureDirs().catch(() => undefined);
  try {
    watcher = fs.watch(outboxDir(), { persistent: false }, () => { void scanInboxOutbox().catch(() => undefined); });
    watcher.on("error", () => { /* 目录被删等：扫描兜底 */ });
  } catch { watcher = null; }
  void scanInboxOutbox().catch(() => undefined);
}

/** 停止 outbox 文件 watcher。 */
export function stopInboxWatcher(): void {
  try { watcher?.close(); } catch { /* 已关闭 */ }
  watcher = null;
}
