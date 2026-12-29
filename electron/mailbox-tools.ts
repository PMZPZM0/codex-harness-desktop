/**
 * 配套邮箱工具（12-30 用户令）：mailbox_send / mailbox_list / mailbox_read / mailbox_reply / mailbox_status。
 *
 * 与 agent_message 的关系：
 *   · agent_message 继续保留（既有调用方 / CLI 派活 / 群广播兼容）；
 *   · mailbox_* 是规范化入口 —— 发信前按 src/lib/mailbox-spec.mjs 校验收件人、分类、主题前缀与标准正文分节，
 *     回复自动关联原邮件（replyTo + Re: 主题），读取 / 状态管理直接操作本机收件箱（与 UI 同一份 inbox.json）。
 * ⛔ 真正投递仍走 agent-comm.runAgentMessageTool（权限 / 唤醒 / 路由只有那一份实现）。
 */
import { patchInboxMessage, readInboxMessages } from "./inbox";
import { runAgentMessageTool } from "./agent-comm";
import { findThreadIdByAlias } from "./session-alias";
import {
  MAIL_CATEGORIES,
  buildMailReplySubject,
  mailCategoryLabel,
  normalizeMailCategory,
  resolveMailCategory,
  validateMailDraft,
} from "../src/lib/mailbox-spec.mjs";

const TOOL_NAMES = ["mailbox_send", "mailbox_list", "mailbox_read", "mailbox_reply", "mailbox_status"] as const;
export type MailboxToolName = (typeof TOOL_NAMES)[number];
/** 判断工具名是否属于邮箱工具族（dispatch-rpc 分流用）。 */
export function isMailboxToolName(name: unknown): name is MailboxToolName {
  return (TOOL_NAMES as readonly string[]).includes(String(name ?? ""));
}

function clip(text: unknown, max = 60): string {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function fmtTime(ms: unknown): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  try { return new Date(n).toISOString().replace("T", " ").slice(0, 16); } catch { return ""; }
}

function messageLine(m: any, index?: number): string {
  const cat = resolveMailCategory(m?.category, { kind: m?.kind, channel: m?.channel, approval: m?.approval === true });
  const status = m?.readAt ? "已读" : "未读";
  const idx = index !== undefined ? `${index + 1}. ` : "";
  return `${idx}[${status}] [${mailCategoryLabel(cat)}] ${m?.from ?? ""} → ${m?.to ?? ""} · ${clip(m?.subject, 70)} · id=${m?.id ?? ""} · ${fmtTime(m?.createdAt)}${m?.threadId ? ` · thread=${m.threadId}` : ""}${m?.replyTo ? ` · replyTo=${m.replyTo}` : ""}`;
}

function listText(messages: any[], category: "all" | string, unreadOnly: boolean): string {
  if (!messages.length) return "没有符合条件的邮件。";
  const unread = messages.filter((m) => !m.readAt).length;
  const head = `共 ${messages.length} 封（未读 ${unread} 封）${category !== "all" ? ` · 分类=${mailCategoryLabel(category)}` : ""}${unreadOnly ? " · 仅未读" : ""}：`;
  return [head, ...messages.map((m, i) => messageLine(m, i))].join("\n");
}

/** 执行一个邮箱工具（dispatch-rpc 只转调这里，口径唯一）。 */
export async function runMailboxTool(
  name: string,
  args: Record<string, unknown>,
  callerThreadId: string,
): Promise<{ ok: boolean; output?: string; error?: string }> {
  const input = args && typeof args === "object" ? args : {};
  if (name === "mailbox_send") {
    const draft = validateMailDraft(input);
    if (!draft.ok || !draft.value) return { ok: false, error: draft.error ?? "邮件格式不符合规范" };
    const v = draft.value;
    const sent = await runAgentMessageTool({
      callerThreadId,
      to: v.to,
      subject: v.subject,
      body: v.body,
      kind: v.kind,
      category: v.category,
      replyTo: v.replyTo,
      wake: input.wake,
      cwd: input.cwd,
    });
    if (!sent.ok) return sent;
    return { ok: true, output: `邮件已按规范发送（${mailCategoryLabel(v.category)} · ${v.subject}）：${sent.output ?? "已投递"}` };
  }

  if (name === "mailbox_list") {
    const all = await readInboxMessages();
    const rawCategory = String(input.category ?? "").trim();
    let category = "all";
    if (rawCategory && rawCategory !== "all") {
      const normalized = normalizeMailCategory(rawCategory);
      if (!normalized) return { ok: false, error: `未知分类「${rawCategory}」。可选：all / ${MAIL_CATEGORIES.map((c) => `${c.id}(${c.label})`).join(" / ")}` };
      category = normalized;
    }
    const unreadOnly = input.unreadOnly === true || String(input.unreadOnly ?? "") === "true" || String(input.unreadOnly ?? "") === "1";
    const since = Number(input.since);
    const limitRaw = Number(input.limit);
    const limit = Math.min(50, Math.max(1, Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 20));
    const filtered = all
      .filter((m: any) => (category === "all" || resolveMailCategory(m.category, { kind: m.kind, channel: m.channel, approval: m.approval === true }) === category)
        && (!unreadOnly || !m.readAt)
        && (!Number.isFinite(since) || since <= 0 || Number(m.createdAt) > since))
      .sort((a: any, b: any) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0));
    return { ok: true, output: listText(filtered.slice(0, limit), category, unreadOnly) + (filtered.length > limit ? `\n…另有 ${filtered.length - limit} 封未显示（可用 category/since/limit 过滤）` : "") };
  }

  if (name === "mailbox_read") {
    const id = String(input.id ?? "").trim();
    if (!id) return { ok: false, error: "缺少邮件 id（先用 mailbox_list 查 id）" };
    const all = await readInboxMessages();
    const message: any = all.find((m: any) => m.id === id);
    if (!message) return { ok: false, error: `找不到邮件「${id}」（先用 mailbox_list 查最新 id）` };
    const markRead = input.markRead !== false && String(input.markRead ?? "") !== "false";
    let current = message;
    if (markRead && !message.readAt) {
      const patched = await patchInboxMessage(id, { readAt: Date.now() });
      if (patched) current = patched;
    }
    const cat = resolveMailCategory(current.category, { kind: current.kind, channel: current.channel, approval: current.approval === true });
    const lines = [
      `id：${current.id}`,
      `分类：${mailCategoryLabel(cat)}（${cat}） · 主题：${current.subject}`,
      `发件人：${current.from} → 收件人：${current.to} · 时间：${fmtTime(current.createdAt)} · 状态：${current.readAt ? "已读" : "未读"}`,
      current.threadId ? `关联会话：${current.threadId}` : "",
      current.replyTo ? `回复原邮件：${current.replyTo}` : "",
      current.worktree ? `工作树：${current.worktree}` : "",
      "--- 正文 ---",
      String(current.body ?? ""),
    ].filter(Boolean);
    return { ok: true, output: lines.join("\n") };
  }

  if (name === "mailbox_reply") {
    const id = String(input.id ?? "").trim();
    if (!id) return { ok: false, error: "缺少要回复的邮件 id（先用 mailbox_list 查 id）" };
    const all = await readInboxMessages();
    const original: any = all.find((m: any) => m.id === id);
    if (!original) return { ok: false, error: `找不到原邮件「${id}」` };
    const originalCat = resolveMailCategory(original.category, { kind: original.kind, channel: original.channel, approval: original.approval === true });
    const category = normalizeMailCategory(input.category) || ((originalCat === "task" || originalCat === "question") ? "result" : originalCat);
    let to = String(input.to ?? "").trim();
    if (!to) {
      if (original.fromKind === "user" || original.from === "用户" || original.from === "我") to = "用户";
      else {
        const senderId = await findThreadIdByAlias(String(original.from ?? "")).catch(() => "");
        to = senderId || String(original.from ?? "").trim();
      }
    }
    if (!to) return { ok: false, error: "无法从原邮件确定回复对象，请传 to（会话 id / 名称 / 用户）" };
    const subject = String(input.subject ?? "").trim() || buildMailReplySubject(original.subject);
    const draft = validateMailDraft({ ...input, to, subject, category, replyTo: id, kind: original.kind });
    if (!draft.ok || !draft.value) return { ok: false, error: draft.error ?? "回复内容不符合规范" };
    const v = draft.value;
    const sent = await runAgentMessageTool({
      callerThreadId,
      to: v.to,
      subject: v.subject,
      body: v.body,
      kind: v.kind,
      category: v.category,
      replyTo: id,
      wake: input.wake,
      cwd: input.cwd,
    });
    if (!sent.ok) return sent;
    if (!original.readAt) await patchInboxMessage(id, { readAt: Date.now() }).catch(() => null);
    return { ok: true, output: `已回复邮件 ${id}（${mailCategoryLabel(v.category)} · ${v.subject}）：${sent.output ?? "已投递"}` };
  }

  if (name === "mailbox_status") {
    const id = String(input.id ?? "").trim();
    if (!id) return { ok: false, error: "缺少邮件 id（先用 mailbox_list 查 id）" };
    const all = await readInboxMessages();
    const message: any = all.find((m: any) => m.id === id);
    if (!message) return { ok: false, error: `找不到邮件「${id}」` };
    const patch: Record<string, unknown> = {};
    if (input.read === true || String(input.read ?? "") === "true" || String(input.read ?? "") === "1") patch.readAt = message.readAt || Date.now();
    else if (input.read === false || String(input.read ?? "") === "false" || String(input.read ?? "") === "0") patch.readAt = null;
    if (input.category !== undefined && String(input.category ?? "").trim() !== "") {
      const cat = normalizeMailCategory(input.category);
      if (!cat) return { ok: false, error: `未知分类。可选：${MAIL_CATEGORIES.map((c) => `${c.id}(${c.label})`).join(" / ")}` };
      patch.category = cat;
      patch.kind = mailKindForCategory(cat);
    }
    if (!Object.keys(patch).length) return { ok: false, error: "没有可更新的字段：传 read(true/false) 和/或 category" };
    const patched = await patchInboxMessage(id, patch as any);
    if (!patched) return { ok: false, error: "更新邮件失败" };
    return { ok: true, output: `邮件 ${id} 已更新：${messageLine(patched)}` };
  }

  return { ok: false, error: `未知邮箱工具：${name}` };
}

/** 改分类时同步 kind（保持旧字段与分类一致）。 */
function mailKindForCategory(category: string): string {
  if (category === "task" || category === "project") return "task";
  if (category === "result") return "result";
  if (category === "question") return "question";
  if (category === "notice" || category === "system" || category === "approval") return "notice";
  return "message";
}

/** 给工具说明用：可用分类清单（schema enum 与文案共用）。 */
export const MAILBOX_CATEGORY_IDS = MAIL_CATEGORIES.map((c) => c.id);
