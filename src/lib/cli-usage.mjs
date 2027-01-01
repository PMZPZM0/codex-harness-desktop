/**
 * CLI 输出的 token 用量提取（01-01：CLI 智能体会话的「上下文容量」徽标一直空 —— 接线用）。
 *
 * CLI 会话不走 Codex 引擎事件流（没有 `thread/tokenUsage/updated`）⇒ 渲染层 `tokenUsage` 永远 null。
 * 这里把各 CLI 事件流 / 最终 JSON 信封里的 usage 归成与引擎 `tokenUsage` 同口径的快照：
 *   `{ modelContextWindow?, last: { inputTokens, cachedInputTokens, outputTokens, totalTokens } }`
 * 口径（与 ContextRing / ContextUsageBadge 一致）：`last` = **当前上下文规模**（本轮最后一次模型请求的输入+输出），
 * 不是会话累计；`cachedInputTokens` = 命中缓存的输入量（算缓存命中率用）。
 *
 * 认到的来源（实测 / 官方格式）：
 *   · Claude Code `--output-format stream-json --verbose`：`assistant.message.usage`（Anthropic 口径：input 不含缓存，
 *     总输入 = input_tokens + cache_read_input_tokens + cache_creation_input_tokens）；`result.modelUsage[model].contextWindow` 给窗口；
 *   · Codex CLI `--json`：`turn.completed.usage`（OpenAI 口径：input_tokens 已含 cached_input_tokens）；
 *   · Hermes Agent `--format stream-json`：`result.tokens`（{ input, output, total, cache_read, cache_write }，01-01 实测）；
 *   · 最终 JSON 信封（QwenPaw / OpenClaw 等）：顶层 `usage` 或 `result.stats`（通用 OpenAI / Anthropic 字段名）。
 * ⛔ 认不出 / 全零返回 null —— 不编数字；纯函数、无 I/O、可离线单测。
 */

const num = (value) => {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** 按字段名表取第一个合法数值（兼容 camelCase / snake_case）。 */
function pickNum(obj, keys) {
  if (!obj || typeof obj !== "object") return null;
  for (const key of keys) {
    const n = num(obj[key]);
    if (n != null) return n;
  }
  return null;
}

/** 拼一个与引擎 `last` 同口径的桶；全零（无有效用量）返回 null。 */
function bucketOf(inputTokens, cachedInputTokens, outputTokens, totalOverride) {
  const input = Math.max(0, Math.round(Number(inputTokens) || 0));
  const cached = Math.min(input, Math.max(0, Math.round(Number(cachedInputTokens) || 0)));
  const output = Math.max(0, Math.round(Number(outputTokens) || 0));
  const total = totalOverride == null ? input + output : Math.max(0, Math.round(Number(totalOverride) || 0));
  if (input <= 0 && output <= 0 && total <= 0) return null;
  return { inputTokens: input, cachedInputTokens: cached, outputTokens: output, totalTokens: total };
}

/**
 * 从一个未知形状的 usage / tokens 对象归一成 last 桶：
 *   · Anthropic 口径（带 cache_read_input_tokens / cache_creation_input_tokens / cacheReadInputTokens 等）：
 *     总输入 = input_tokens + cache_read + cache_creation（input 不含缓存）；
 *   · OpenAI 口径（prompt_tokens / input_tokens / turn.completed.usage / Codex cached_input_tokens）：
 *     总输入 = prompt_tokens ?? input_tokens（已含缓存），cached = cached_tokens ?? cached_input_tokens ?? details.cached_tokens；
 *   · Hermes `result.tokens`（`{ input, output, total, cache_read, cache_write }`）：传 hint="hermes" 时按 input=上下文总量、cache_read 命中。
 */
function bucketFrom(raw, hint = "") {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (hint === "hermes") {
    const input = pickNum(raw, ["input", "input_tokens", "inputTokens"]) ?? 0;
    const output = pickNum(raw, ["output", "output_tokens", "outputTokens"]) ?? 0;
    const cacheRead = pickNum(raw, ["cache_read", "cacheRead", "cache_read_input_tokens", "cached_input_tokens"]) ?? 0;
    const totalRaw = pickNum(raw, ["total", "total_tokens", "totalTokens"]);
    const total = totalRaw && totalRaw >= input + output ? totalRaw : input + output;
    return bucketOf(input, Math.min(input, cacheRead), output, total);
  }
  const anthropic = pickNum(raw, ["cache_read_input_tokens", "cacheReadInputTokens", "cache_creation_input_tokens", "cacheCreationInputTokens"]) != null;
  const rawInput = pickNum(raw, ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens"]) ?? 0;
  const output = pickNum(raw, ["output_tokens", "outputTokens", "completion_tokens", "completionTokens"]) ?? 0;
  if (anthropic) {
    const cacheRead = pickNum(raw, ["cache_read_input_tokens", "cacheReadInputTokens"]) ?? 0;
    const cacheWrite = pickNum(raw, ["cache_creation_input_tokens", "cacheCreationInputTokens"]) ?? 0;
    const totalInput = rawInput + cacheRead + cacheWrite;
    return bucketOf(totalInput, cacheRead, output);
  }
  const details = raw.input_tokens_details ?? raw.inputTokensDetails ?? raw.prompt_tokens_details ?? raw.promptTokensDetails;
  const cached = pickNum(raw, ["cached_input_tokens", "cachedInputTokens", "cached_tokens", "cachedTokens", "cache_read_input_tokens", "cacheReadInputTokens"])
    ?? pickNum(details, ["cached_tokens", "cachedTokens"]);
  return bucketOf(rawInput, cached ?? 0, output);
}

/** Claude Code `result` 事件的 `modelUsage[model].contextWindow`（多个模型取最大窗口，主模型通常最大）。 */
function contextWindowOf(result) {
  const mu = result?.modelUsage;
  if (!mu || typeof mu !== "object" || Array.isArray(mu)) return null;
  let max = 0;
  for (const entry of Object.values(mu)) {
    const win = num(entry?.contextWindow ?? entry?.context_window);
    if (win && win > max) max = win;
  }
  return max > 0 ? max : null;
}

/**
 * 一条 CLI 事件（已 JSON.parse）→ 用量片段：
 *   `{ modelContextWindow?, last? }`（last 见文件头口径）；认不出 / 全零返回 null。
 * ⛔ 不修改入参；同一事件重复喂不会累积（幂等，调用方按顺序合并即可）。
 */
export function cliUsageOfEvent(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const type = String(parsed.type ?? "");
  /* ① Claude Code stream-json：assistant.message.usage = 该次模型调用的上下文用量（最后一次即当前上下文规模）。
     也兜底认顶层 usage / message 缺失的其它事件形状（认不到不直接 return null，继续走 ④ 的通用拾取）。 */
  if (type === "assistant") {
    const last = bucketFrom(parsed.message && typeof parsed.message === "object" ? parsed.message.usage : undefined)
      ?? bucketFrom(parsed.usage);
    if (last) return { last };
  }
  /* ② result 事件：窗口（Claude modelUsage[model].contextWindow）、Hermes tokens（本回合用量）、stats（Gemini / Qwen）。
     Claude 的 `usage` 是**回合累计**（多轮工具调用求和）⇒ 只进 total，⛔ 不当 last；
     单次上下文靠 assistant.usage，某些供应商 / 网关下它全零（01-01 用户留样实测 {"input_tokens":0,"output_tokens":0}）——
     这时由 `finalizeCliUsage` 用 total 估算兜底并标 `estimated`。 */
  if (type === "result") {
    const window = contextWindowOf(parsed);
    const hermes = bucketFrom(parsed.tokens, "hermes");
    const stats = hermes ? null : bucketFrom(parsed.stats);
    const total = hermes || stats ? null : bucketFrom(parsed.usage);
    const out = {};
    if (window) out.modelContextWindow = window;
    if (hermes) out.last = hermes;
    else if (stats) out.last = stats;
    else if (total) out.total = total;
    return Object.keys(out).length ? out : null;
  }
  /* ③ Codex CLI --json：turn.completed.usage（OpenAI 口径，input_tokens 已含 cached_input_tokens）。 */
  if (type === "turn.completed" || type === "turn_completed") {
    const last = bucketFrom(parsed.usage);
    return last ? { last } : null;
  }
  /* ④ 最终 JSON 信封（QwenPaw / OpenClaw 等）：顶层 usage；或带 stats 的汇总事件。 */
  const direct = bucketFrom(parsed.usage ?? parsed.stats ?? parsed.tokens, parsed.tokens && !parsed.usage ? "hermes" : "");
  if (direct) {
    const window = num(parsed.contextWindow ?? parsed.context_window ?? parsed.modelContextWindow);
    return { ...(window ? { modelContextWindow: window } : {}), last: direct };
  }
  return null;
}

/**
 * 合并一个用量片段进累积器（主进程在事件流里逐条喂）：
 *   · piece.last 覆盖 last（后到的事件更新 = 更近的模型调用）；
 *   · piece.total 覆盖 total（回合累计，Claude result.usage）；
 *   · piece.modelContextWindow 补/换窗口；
 * 返回新对象（⛔ 不改入参）；三样都没有返回 null。
 */
export function mergeCliUsage(current, piece) {
  const next = { ...(current && typeof current === "object" ? current : {}) };
  if (piece && typeof piece === "object") {
    if (piece.last && typeof piece.last === "object") next.last = piece.last;
    if (piece.total && typeof piece.total === "object") next.total = piece.total;
    const win = num(piece.modelContextWindow);
    if (win) next.modelContextWindow = win;
  }
  return next.last || next.total || next.modelContextWindow ? next : null;
}

/**
 * 累积器 → 最终展示 / 落盘快照：
 *   · 有单次 last ⇒ 直接用（精确：本轮最后一次模型调用的上下文规模）；
 *   · 只有回合 total（assistant.usage 全零的网关，01-01 留样实测）⇒ last = total 并标 `estimated: true`（弹层写明「按本轮累计估算」）；
 *   · 连 total 都没有 ⇒ null（不造假数字；渲染层保持「用量未同步」）。
 */
export function finalizeCliUsage(acc) {
  if (!acc || typeof acc !== "object") return null;
  const win = num(acc.modelContextWindow);
  const last = acc.last && typeof acc.last === "object" ? acc.last : null;
  const total = acc.total && typeof acc.total === "object" ? acc.total : null;
  const shown = last ?? total;
  if (!shown) return null;
  return {
    ...(win ? { modelContextWindow: win } : {}),
    last: shown,
    ...(last ? {} : { estimated: true }),
    ...(total ? { total } : {}),
  };
}
