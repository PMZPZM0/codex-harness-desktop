/**
 * 收件箱核心纯函数（12-25）—— 主进程 inbox 模块与单测共用（跨进程单一真相源）。
 *
 * 消息形状：
 *   { id, from, to, subject, body, kind, threadId?, cwd?, worktree?,
 *     createdAt, readAt?, wake, wokenAt?, wakeMethod?, wakeError?,
 *     channel?, fromKind?, toKind?, groupId?, taskId?, runId?, scheduledTaskId? }
 *   · 12-26 统一内部沟通：channel（tool/outbox/hub/partner/cli/scheduler/manual）与
 *     fromKind/toKind（user/agent/cli/hub/partner/scheduler/system）标识来源，groupId/taskId/
 *     scheduledTaskId 是关联线索；同步状态由 comm-core.commSyncOf() 从 wake* 字段推导。
 *   · threadId 有值 ⇒ 可唤醒对应会话（turn/steer | turn/start | 队列）；没有 ⇒ 只进收件箱 + 通知；
 *   · worktree / cwd 记录消息来自哪个隔离工作树（异构 CLI 代理在 worktree 里跑时带上）；
 *     没有 threadId 时主进程会尝试用 worktree 路径匹配已有会话；
 *   · from/to 是自由文本（会话名 / CLI 智能体名 / "user" / "boss" …），只作展示与路由线索。
 */
import { normalizeCommChannel, normalizePeerKind } from "./comm-core.mjs";
import { resolveMailCategory } from "./mailbox-spec.mjs";

export const INBOX_LIMIT = 500;
export const INBOX_KINDS = ["message", "task", "result", "question", "notice"];

function text(value, max = 4000) {
  return String(value ?? "").trim().slice(0, max);
}

/** 归一一条消息（脏值回落安全默认；body 为空返回 null）。 */
export function normalizeInboxMessage(input, now = Date.now()) {
  const src = input && typeof input === "object" ? input : {};
  const body = text(src.body ?? src.message ?? src.text, 20_000);
  if (!body) return null;
  const kind = INBOX_KINDS.includes(String(src.kind ?? "")) ? String(src.kind) : "message";
  const id = text(src.id, 80) || `inbox-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    from: text(src.from, 80) || "未署名",
    to: text(src.to, 120) || "本机",
    subject: text(src.subject ?? src.title, 160) || body.split(/\r?\n/, 1)[0].slice(0, 60),
    body,
    kind,
    /* 12-30 邮件分类：显式 category 优先；旧消息 / 外部投递缺省按渠道+kind 推断（不改变旧行为）。 */
    category: resolveMailCategory(src.category, { kind, channel: normalizeCommChannel(src.channel), approval: src.approval === true || String(src.approval ?? "") === "true" || String(src.approval ?? "") === "1" }),
    replyTo: text(src.replyTo, 80) || "",
    threadId: text(src.threadId, 120) || "",
    cwd: text(src.cwd ?? src.worktree, 500),
    worktree: text(src.worktree ?? src.cwd, 500),
    createdAt: Number.isFinite(Number(src.createdAt)) && Number(src.createdAt) > 0 ? Number(src.createdAt) : now,
    readAt: src.readAt && Number.isFinite(Number(src.readAt)) ? Number(src.readAt) : null,
    /* 12-26 统一内部沟通：通道 / 收发方类型 / 关联线索（老消息与手写消息可全空；展示与筛选按它们走）。 */
    channel: normalizeCommChannel(src.channel),
    fromKind: normalizePeerKind(src.fromKind),
    toKind: normalizePeerKind(src.toKind),
    groupId: text(src.groupId, 100) || "",
    taskId: text(src.taskId, 100) || "",
    runId: text(src.runId, 100) || "",
    scheduledTaskId: text(src.scheduledTaskId, 100) || "",
    /* 12-29：项目协同审批联动（收件箱里区分「智能体沟通」与「待审批」：审批用独立图标/颜色 + 跳转项目协同）。 */
    projectId: text(src.projectId, 100) || "",
    submissionId: text(src.submissionId, 100) || "",
    approval: src.approval === true || String(src.approval ?? "") === "true" || String(src.approval ?? "") === "1",
    wake: src.wake === true || String(src.wake ?? "") === "true" || String(src.wake ?? "") === "1",
    wokenAt: src.wokenAt && Number.isFinite(Number(src.wokenAt)) ? Number(src.wokenAt) : null,
    wakeMethod: text(src.wakeMethod, 20),
    wakeError: text(src.wakeError, 300),
  };
}

/** 加入一条并裁剪到上限（新消息在前）。 */
export function addInboxMessage(list, message) {
  const merged = [message, ...(Array.isArray(list) ? list : []).filter((item) => item && item.id !== message.id)];
  merged.sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0));
  return merged.slice(0, INBOX_LIMIT);
}

/** 未读条数。 */
export function unreadCount(list) {
  return (Array.isArray(list) ? list : []).filter((item) => item && !item.readAt).length;
}

/** 标已读（ids 为空/省略 = 全部已读）。返回新数组。 */
export function markInboxRead(list, ids, now = Date.now()) {
  const only = Array.isArray(ids) ? new Set(ids.map((id) => String(id))) : null;
  return (Array.isArray(list) ? list : []).map((item) => {
    if (!item || item.readAt) return item;
    if (only && !only.has(String(item.id))) return item;
    return { ...item, readAt: now };
  });
}

/** 删除指定消息。 */
export function removeInboxMessages(list, ids) {
  const drop = new Set((Array.isArray(ids) ? ids : []).map((id) => String(id)));
  return (Array.isArray(list) ? list : []).filter((item) => item && !drop.has(String(item.id)));
}

/** 清空（scope="read" 只清已读，默认清空全部）。 */
export function clearInboxMessages(list, scope = "all") {
  const arr = Array.isArray(list) ? list : [];
  return scope === "read" ? arr.filter((item) => item && !item.readAt) : [];
}

/** 解析 CLI 代理投递到 outbox 的 JSON（也允许裸文本：当作 body）。坏 JSON 返回 null。 */
export function parseOutboxText(raw, fallbackFrom = "CLI 代理") {
  const content = String(raw ?? "").trim();
  if (!content) return null;
  if (!content.startsWith("{") && !content.startsWith("[")) {
    return normalizeInboxMessage({ from: fallbackFrom, body: content, wake: false });
  }
  try {
    const data = JSON.parse(content);
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    return normalizeInboxMessage({ from: fallbackFrom, ...data });
  } catch {
    return null;
  }
}

/** 唤醒时投给目标会话的文本（带消息 ID，方便模型/用户回执）。 */
export function inboxWakeText(message) {
  const m = normalizeInboxMessage(message);
  if (!m) return "";
  const head = `[收件箱消息] 来自「${m.from}」${m.to ? ` → ${m.to}` : ""}：${m.subject}`;
  const tree = m.worktree ? `\n工作树：${m.worktree}` : "";
  /* 12-26：把关联线索一并带进唤醒正文，收到消息的智能体能追到群 / 任务 / 定时任务。 */
  const refs = [
    m.groupId ? `群：${m.groupId}` : "",
    m.taskId ? `任务：${m.taskId}` : "",
    m.scheduledTaskId ? `定时任务：${m.scheduledTaskId}` : "",
  ].filter(Boolean).join(" · ");
  const refLine = refs ? `\n${refs}` : "";
  return `${head}${tree}${refLine}\n${m.body}\n（消息 ID：${m.id}；这是宿主投递的异步消息，不是用户手动发言。需要回复时可在最终答复里说明，或由用户点开收件箱处理。）`;
}

/** 规范化路径比较键（worktree 匹配用；忽略大小写与末尾分隔符）。 */
export function pathKey(value) {
  return String(value ?? "").trim().replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase();
}

/** 按 worktree / cwd 路径匹配已有会话 id（给没有 threadId 的 outbox 消息找唤醒目标）。 */
export function matchThreadByWorktree(threads, worktree) {
  const key = pathKey(worktree);
  if (!key) return "";
  const hit = (Array.isArray(threads) ? threads : []).find((thread) => pathKey(thread?.cwd ?? thread?.workingDirectory ?? "") === key);
  return String(hit?.id ?? "");
}

/**
 * 按 worktree / cwd 匹配 CLI 会话（`cli-session:` 前缀）—— 给没有 threadId 的 outbox 消息找 CLI 会话目标。
 * 优先匹配 worktree 字段（隔离工作树路径），其次 cwd；返回会话 id，未命中空串。
 */
export function matchSessionByWorktree(sessions, worktree) {
  const key = pathKey(worktree);
  if (!key) return "";
  const list = Array.isArray(sessions) ? sessions : [];
  const idOf = (s) => String(s?.id ?? "");
  const hit = list.find((s) => idOf(s).startsWith("cli-session:") && (pathKey(s?.worktree ?? "") === key || pathKey(s?.cwd ?? "") === key))
    || list.find((s) => pathKey(s?.worktree ?? "") === key || pathKey(s?.cwd ?? "") === key);
  return String(hit?.id ?? "");
}

/**
 * 按收件人（消息 `to` 字段）匹配 CLI 智能体：支持智能体 id、名称（忽略大小写），
 * 也接受 `orca:<id|名称>` / `@名称` 写法；返回智能体 id，未命中空串。
 */
export function matchOrcaAgentByTo(agents, to) {
  const raw = String(to ?? "").trim().replace(/^(orca:|cli:|cli智能体:)/i, "").replace(/^@/, "").trim().toLowerCase();
  if (!raw) return "";
  const list = Array.isArray(agents) ? agents : [];
  const hit = list.find((a) => String(a?.id ?? "").trim().toLowerCase() === raw || String(a?.name ?? "").trim().toLowerCase() === raw);
  return String(hit?.id ?? "");
}
