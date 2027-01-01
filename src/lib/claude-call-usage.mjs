/**
 * Claude 本地代理「最近一次模型调用」的用量台账（01-01）。
 *
 * 为什么需要：Claude Code 的 `result.usage` 是**整轮累计**（工具循环每次重发上下文都相加：
 * 01-01 用户实测两回合 13 次调用累计 291,557，而最后一次真实上下文只有 24,303）——
 * 拿累计当当前上下文会把「29.4 万占 1M 窗口的 29.4%」显示出来（用户误以为上下文爆了）。
 * 本地代理是唯一知道**每次请求**真实 prompt_tokens 的地方（含缓存命中）：
 * 协议桥在响应结束时调用 `recordClaudeCallUsage`，CLI 会话收尾时按 Claude `session_id`
 * 调 `claudeCallUsageOf` 取「最后一次调用」的上下文规模（实时内存 Map，不落盘）。
 * 纯 JS 无 Electron 依赖，可离线单测。
 */

const MAX_SESSIONS = 32;
const DEFAULT_MAX_AGE_MS = 15 * 60 * 1000;
/** Claude 会话 id → 该会话最近一次调用的用量。 */
const bySession = new Map();
/** 全局最近一次调用（会话 id 对不上时兜底）。 */
let latest = null;

/**
 * 从 Anthropic 请求头 / `metadata.user_id` 解析 Claude 会话 id（取不到返回空串）。
 * Claude Code 把会话 id 放进 `metadata.user_id = "user_…_account_…_session_<uuid>"`（与 `result.session_id` 同一 uuid）；
 * 有的版本也会带 `x-claude-code-session-id` 头 —— 两种都认。
 */
export function claudeSessionIdOfRequest(headers, body) {
  const h = headers && typeof headers === "object" ? headers : {};
  for (const key of ["x-claude-code-session-id", "x-session-id", "x-conversation-id"]) {
    const value = h[key];
    if (typeof value === "string" && /^[A-Za-z0-9._-]{8,}$/.test(value.trim())) return value.trim();
  }
  const meta = body && typeof body === "object" ? body.metadata : null;
  const userId = meta && typeof meta === "object" ? String(meta.user_id ?? "") : "";
  const match = /session[_:-]([0-9a-fA-F-]{8,})/.exec(userId);
  return match ? match[1] : "";
}

/**
 * 记一次 Claude 调用的用量（`sessionId` 可空：空则只进全局最近一次）。
 * 只保留合法数值；输入输出全零不记（⛔ 不拿 0 覆盖上一次真实值）。
 */
export function recordClaudeCallUsage(sessionId, usage, now = Date.now()) {
  if (!usage || typeof usage !== "object") return;
  const input = Math.max(0, Math.round(Number(usage.inputTokens) || 0));
  const cached = Math.min(input, Math.max(0, Math.round(Number(usage.cachedInputTokens) || 0)));
  const output = Math.max(0, Math.round(Number(usage.outputTokens) || 0));
  if (input <= 0 && output <= 0) return;
  const entry = { at: Number.isFinite(Number(now)) ? Number(now) : Date.now(), usage: { inputTokens: input, cachedInputTokens: cached, outputTokens: output, totalTokens: input + output } };
  latest = entry;
  const key = String(sessionId ?? "").trim();
  if (!key) return;
  bySession.delete(key);
  bySession.set(key, entry);
  while (bySession.size > MAX_SESSIONS) bySession.delete(bySession.keys().next().value);
}

/**
 * 取该 Claude 会话最近一次调用的用量（副本）；会话 id 查不到或过期（默认 15 分钟）返回 null。
 * 会话 id 为空或没记到该 id 时回落全局最近一次（同一时刻通常只有一个 Claude 会话在跑）。
 */
export function claudeCallUsageOf(sessionId, opts = {}) {
  const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
  const maxAge = Number.isFinite(Number(opts.maxAgeMs)) ? Number(opts.maxAgeMs) : DEFAULT_MAX_AGE_MS;
  const key = String(sessionId ?? "").trim();
  const hit = (key && bySession.get(key)) || latest;
  if (!hit || now - hit.at > maxAge || hit.at > now + 60_000) return null;
  return { ...hit.usage };
}

/** 清空台账（测试用）。 */
export function resetClaudeCallUsage() {
  bySession.clear();
  latest = null;
}
