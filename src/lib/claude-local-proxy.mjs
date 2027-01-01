/**
 * Claude Code 专属「本地代理」（12-26 用户令）：
 *   Claude CLI 比较特殊 —— 它只认 Anthropic Messages 协议（/v1/messages）。
 *   开启本地代理后，应用在协议桥（ResponsesBridge，127.0.0.1）上多开一条 Anthropic 兼容入口，
 *   Claude Code 只拿本机代理地址 + 占位令牌 + 当前模型（写进 ~/.claude/settings.json 与子进程环境），
 *   真实 API Key 留在主进程；请求由主进程转给当前主会话供应商：
 *     · 上游是 Anthropic 协议 ⇒ 直接透传 /v1/messages（只把占位令牌换成真 Key、模型对齐当前模型）；
 *     · 其它协议（OpenAI 兼容）⇒ 这里把 Anthropic 请求翻成 Chat Completions，再把响应/SSE 翻回
 *       Anthropic Messages 形状（Claude Code 只认这一套事件流）。
 * 纯函数模块（不碰 fs / 不起服务），落盘与 HTTP 分别在 cli-agent-provider-sync / responses-bridge。
 */

export const CLAUDE_PROXY_TARGET_ID = "claude-local";
/** Claude Code 侧看到的占位令牌（真 Key 留在主进程，配置里永远没有明文）。 */
export const CLAUDE_PROXY_TOKEN = "harness-local-proxy";
const ANTHROPIC_VERSION = "2023-06-01";

/** 本机代理 base URL（Claude Code 会自己拼 `/v1/messages`）。 */
export function claudeProxyBaseUrl(port, targetId = CLAUDE_PROXY_TARGET_ID) {
  const p = Number(port) || 0;
  return p > 0 ? `http://127.0.0.1:${p}/p/${encodeURIComponent(String(targetId || CLAUDE_PROXY_TARGET_ID))}` : "";
}

/** 判断 URL 是否指向本机 Claude 代理（用于清理旧 env 时只动自己写过的键）。 */
export function isClaudeProxyUrl(url, targetId = CLAUDE_PROXY_TARGET_ID) {
  const target = String(targetId || CLAUDE_PROXY_TARGET_ID).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost):\\d+/p/${target}(?:/|$)`, "i").test(String(url ?? "").trim());
}

/** Claude Code 的运行环境 / settings.json env 段（本机代理地址 + 占位令牌 + 同步的模型）。 */
export function claudeProxyEnv(input) {
  const base = String(input?.proxyBaseUrl ?? "").trim().replace(/\/+$/, "");
  const model = String(input?.model ?? "").trim();
  const token = String(input?.token ?? "").trim() || CLAUDE_PROXY_TOKEN;
  if (!base) return {};
  return {
    ANTHROPIC_BASE_URL: base,
    ANTHROPIC_AUTH_TOKEN: token,
    ANTHROPIC_API_KEY: token,
    ...(model ? { ANTHROPIC_MODEL: model, ANTHROPIC_SMALL_FAST_MODEL: model } : {}),
  };
}

const CLAUDE_PROXY_ENV_KEYS = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL"];

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** 把本地代理 env 合并进 `~/.claude/settings.json`（保留其它键与其它 env；⛔ 不写真实 Key）。
 *  01-01：同时设官方 settings 键 `skipWebFetchPreflight: true` —— Claude Code 的 WebFetch 抓网页前会先请求
 *  `api.anthropic.com/api/web/domain_info` 做域名安全预检；本机网络常到不了该域名（且经本地代理也会被转发到
 *  上游 OpenAI 网关 404）⇒ 所有 WebFetch 报 `Unable to verify if domain … is safe to fetch … blocking claude.ai`
 *  （用户实测「联网抓取经常报错」）。跳过预检不影响 HTTP 拉取本身，目标站不可达时 WebFetch 仍会如实失败。 */
export function applyClaudeProxySettings(current, input) {
  const cur = asObject(current);
  const env = asObject(cur.env);
  return { ...cur, skipWebFetchPreflight: true, env: { ...env, ...claudeProxyEnv(input) } };
}

/** 关闭代理时，把**我们写过的**代理 env 键从 settings.json 摘掉（其它键原样保留）。
 *  ⛔ 只在 ANTHROPIC_BASE_URL 确实指向本机代理时动手 —— 用户自己配的 / 其它供应商不动。 */
export function clearClaudeProxySettings(current, targetId = CLAUDE_PROXY_TARGET_ID) {
  const cur = asObject(current);
  const env = asObject(cur.env);
  if (!isClaudeProxyUrl(env.ANTHROPIC_BASE_URL, targetId)) return { settings: cur, changed: false };
  const nextEnv = { ...env };
  for (const key of CLAUDE_PROXY_ENV_KEYS) delete nextEnv[key];
  return { settings: { ...cur, env: nextEnv }, changed: true };
}

/** Chat Completions 端点（从供应商 base 推，剥掉尾部 /v1 再统一拼）。 */
export function chatCompletionsUrl(baseUrl) {
  const base = String(baseUrl ?? "").trim().replace(/\/+$/, "");
  if (!base) return "";
  const prefix = /\/v1$/i.test(base) ? base.slice(0, -3) : base;
  return `${prefix}/v1/chat/completions`;
}

function normalizeBlocks(content) {
  if (typeof content === "string") return content.trim() ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.filter((block) => block && typeof block === "object");
}

function collectText(content) {
  if (typeof content === "string") return content.trim();
  const blocks = normalizeBlocks(content);
  return blocks
    .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter((text) => text.trim())
    .join("\n\n");
}

function toolResultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((block) => {
      if (!block || typeof block !== "object") return "";
      if (block.type === "text" && typeof block.text === "string") return block.text;
      if (block.type === "image") return "[image]";
      if (block.type === "document" && typeof block.source?.data === "string") return block.source.data;
      try { return JSON.stringify(block); } catch { return ""; }
    }).filter(Boolean).join("\n");
  }
  if (content && typeof content === "object") {
    try { return JSON.stringify(content); } catch { return ""; }
  }
  return "";
}

function imageUrlOf(block) {
  const source = block?.source;
  if (!source || typeof source !== "object") return "";
  if (source.type === "base64" && source.data) {
    const media = String(source.media_type ?? "image/png");
    return `data:${media};base64,${String(source.data)}`;
  }
  if (source.type === "url" && source.url) return String(source.url);
  return "";
}

function parseToolInput(raw) {
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return {};
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  }
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

const newId = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-6)}`;

/**
 * Anthropic Messages 请求体 → OpenAI Chat Completions 请求体（纯函数）。
 * 结构与反向的 toAnthropicRequest 对照：system 顶层 → system 消息；tool_result → role:"tool"；
 * assistant 的 tool_use 块 → tool_calls；tools.input_schema → functions.parameters。 */
export function anthropicToChatRequest(body, options = {}) {
  const src = asObject(body);
  const model = String(options?.model ?? "").trim() || String(src.model ?? "").trim();
  const messages = [];
  const systemText = collectText(src.system);
  if (systemText) messages.push({ role: "system", content: systemText });

  for (const message of Array.isArray(src.messages) ? src.messages : []) {
    if (!message || typeof message !== "object") continue;
    const blocks = normalizeBlocks(message.content);
    if (message.role === "assistant") {
      const texts = [];
      const toolCalls = [];
      for (const block of blocks) {
        if (block.type === "text" && typeof block.text === "string" && block.text) texts.push(block.text);
        else if (block.type === "tool_use") {
          toolCalls.push({
            id: String(block.id ?? newId("call")),
            type: "function",
            function: { name: String(block.name ?? ""), arguments: JSON.stringify(block.input ?? {}) },
          });
        }
        /* thinking / redacted_thinking：Chat 没有对应结构，回传只会污染上下文 ⇒ 跳过。 */
      }
      if (!texts.length && !toolCalls.length) continue;
      const content = texts.join("\n");
      messages.push(toolCalls.length
        ? { role: "assistant", content: content || null, tool_calls: toolCalls }
        : { role: "assistant", content });
      continue;
    }

    /* user：tool_result 先拆成独立的 role:"tool"（Chat 要求紧跟 assistant 的 tool_calls 之后），
       其余文本 / 图片保留成一条 user 消息。 */
    const toolResults = blocks.filter((block) => block.type === "tool_result");
    const others = blocks.filter((block) => block.type !== "tool_result");
    for (const result of toolResults) {
      messages.push({ role: "tool", tool_call_id: String(result.tool_use_id ?? ""), content: toolResultText(result.content) });
    }
    if (others.length) {
      const parts = [];
      for (const block of others) {
        if (block.type === "text" && typeof block.text === "string" && block.text) parts.push({ type: "text", text: block.text });
        else if (block.type === "image") { const url = imageUrlOf(block); if (url) parts.push({ type: "image_url", image_url: { url } }); }
        else if (block.type === "document" && block.source?.type === "text" && typeof block.source.data === "string" && block.source.data) {
          parts.push({ type: "text", text: block.source.data });
        }
      }
      if (parts.length) {
        const onlyText = parts.every((part) => part.type === "text");
        messages.push({ role: "user", content: onlyText ? parts.map((part) => part.text).join("\n") : parts });
      }
    }
  }

  const out = { messages };
  if (model) out.model = model;
  if (Number.isFinite(Number(src.max_tokens)) && Number(src.max_tokens) > 0) {
    out.max_tokens = Math.max(1, Math.min(Math.round(Number(src.max_tokens)), 64000));
  }
  const stream = typeof options?.stream === "boolean" ? options.stream : Boolean(src.stream);
  out.stream = stream;
  if (typeof src.temperature === "number") out.temperature = src.temperature;
  if (typeof src.top_p === "number") out.top_p = src.top_p;
  if (Array.isArray(src.stop_sequences) && src.stop_sequences.length) out.stop = src.stop_sequences.map(String);
  else if (typeof src.stop_sequences === "string" && src.stop_sequences.trim()) out.stop = src.stop_sequences;

  const tools = (Array.isArray(src.tools) ? src.tools : [])
    .filter((tool) => tool && typeof tool === "object" && String(tool.name ?? "").trim())
    .map((tool) => ({
      type: "function",
      function: {
        name: String(tool.name),
        description: String(tool.description ?? ""),
        parameters: tool.input_schema && typeof tool.input_schema === "object" ? tool.input_schema : { type: "object", properties: {} },
      },
    }));
  if (tools.length) {
    out.tools = tools;
    const choice = src.tool_choice;
    if (choice && typeof choice === "object") {
      if (choice.type === "tool" && choice.name) out.tool_choice = { type: "function", function: { name: String(choice.name) } };
      else if (choice.type === "any") out.tool_choice = "required";
      else if (choice.type === "auto") out.tool_choice = "auto";
      else if (choice.type === "none") out.tool_choice = "none";
    }
  }
  return out;
}

/** Chat finish_reason → Anthropic stop_reason（有工具调用且没给明确原因时按 tool_use 收口）。 */
export function anthropicStopReasonOf(finishReason, hasTools = false) {
  const reason = String(finishReason ?? "").toLowerCase();
  if (reason === "length") return "max_tokens";
  if (reason === "tool_calls" || reason === "function_call") return "tool_use";
  if (reason === "content_filter") return "end_turn";
  if (hasTools && (!reason || reason === "stop")) return "tool_use";
  return "end_turn";
}

/**
 * 上游 usage → Anthropic usage（Claude Code 据此算上下文规模 / 缓存命中率）：
 *   · OpenAI 口径（`prompt_tokens` / `completion_tokens`）：`prompt_tokens` **已含**缓存命中 ⇒
 *     Anthropic 的 `input_tokens` 只能放「未命中」部分，`cache_read_input_tokens` 单列命中量
 *     （Claude Code 的总输入 = input_tokens + cache_read + cache_creation）；
 *     `prompt_tokens_details.cached_tokens` 就是命中量（01-01 实测该中转返回：5489 里 4724 命中）。
 *   · 原生 Anthropic usage（无 `prompt_tokens`）：原样保留三段。
 * ⛔ 旧实现只取 input/output、把 cached_tokens 丢了 ⇒ Claude Code 的 cache_read_input_tokens 恒 0、
 *    弹层「缓存输入 0 / N」与命中率 0%（01-01 用户截图）。
 */
function anthropicUsageOf(usage) {
  const src = usage && typeof usage === "object" ? usage : {};
  const output = Number(src.completion_tokens ?? src.output_tokens ?? 0) || 0;
  if (src.prompt_tokens === undefined && (src.input_tokens !== undefined || src.cache_read_input_tokens !== undefined || src.cache_creation_input_tokens !== undefined)) {
    return {
      input_tokens: Number(src.input_tokens ?? 0) || 0,
      output_tokens: output,
      cache_read_input_tokens: Number(src.cache_read_input_tokens ?? 0) || 0,
      cache_creation_input_tokens: Number(src.cache_creation_input_tokens ?? 0) || 0,
    };
  }
  const total = Math.max(0, Number(src.prompt_tokens ?? src.input_tokens ?? 0) || 0);
  const details = asObject(src.prompt_tokens_details ?? src.promptTokensDetails ?? src.input_tokens_details);
  const read = Math.max(0, Math.min(total, Number(details.cached_tokens ?? src.cached_tokens ?? src.cache_read_input_tokens ?? 0) || 0));
  const creation = Math.max(0, Math.min(total - read, Number(details.cache_write_tokens ?? details.cache_creation_input_tokens ?? src.cache_creation_input_tokens ?? 0) || 0));
  return {
    input_tokens: Math.max(0, total - read - creation),
    output_tokens: output,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: creation,
  };
}

/**
 * Anthropic usage → CLI 用量桶（与 `cli-usage.mjs` 的 `last` 同口径）：
 *   `inputTokens` = 总输入（未命中 + 缓存读 + 缓存写），`cachedInputTokens` = 缓存读；全零返回 null。
 *   协议桥用它把「最近一次模型调用」的上下文规模报给 CLI 会话（Claude Code 的 result.usage 是整轮累计）。
 */
export function contextBucketOfAnthropicUsage(usage) {
  const src = asObject(usage);
  const read = Math.max(0, Number(src.cache_read_input_tokens ?? src.cacheReadInputTokens ?? 0) || 0);
  const write = Math.max(0, Number(src.cache_creation_input_tokens ?? src.cacheCreationInputTokens ?? 0) || 0);
  const input = Math.max(0, Number(src.input_tokens ?? src.inputTokens ?? 0) || 0) + read + write;
  const output = Math.max(0, Number(src.output_tokens ?? src.outputTokens ?? 0) || 0);
  if (input <= 0 && output <= 0) return null;
  return {
    inputTokens: input,
    cachedInputTokens: Math.min(read, input),
    outputTokens: output,
    totalTokens: input + output,
  };
}

/** 取 usage 里的缓存两段（没有就返回空对象，⛔ 不凭空造 0 字段）。 */
function cacheUsageFields(usage) {
  const src = asObject(usage);
  const out = {};
  const read = Number(src.cache_read_input_tokens);
  const create = Number(src.cache_creation_input_tokens);
  if (Number.isFinite(read)) out.cache_read_input_tokens = read;
  if (Number.isFinite(create)) out.cache_creation_input_tokens = create;
  return out;
}

/** 非流式 Chat JSON 响应 → Anthropic Messages 响应。 */
export function chatJsonToAnthropic(json, model = "") {
  const src = asObject(json);
  const choice = Array.isArray(src.choices) ? src.choices[0] : null;
  const message = asObject(choice?.message);
  const content = [];
  if (typeof message.content === "string" && message.content) content.push({ type: "text", text: message.content });
  else if (Array.isArray(message.content)) {
    const text = message.content.map((part) => (typeof part === "string" ? part : String(part?.text ?? ""))).filter(Boolean).join("");
    if (text) content.push({ type: "text", text });
  }
  const toolCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls
    : message.function_call ? [{ id: newId("toolu"), function: message.function_call }] : [];
  for (const call of toolCalls) {
    content.push({
      type: "tool_use",
      id: String(call?.id ?? newId("toolu")),
      name: String(call?.function?.name ?? ""),
      input: parseToolInput(call?.function?.arguments),
    });
  }
  const usage = anthropicUsageOf(src.usage);
  return {
    id: newId("msg"),
    type: "message",
    role: "assistant",
    model: String(src.model ?? model ?? ""),
    content,
    stop_reason: anthropicStopReasonOf(choice?.finish_reason, toolCalls.length > 0),
    stop_sequence: null,
    usage,
  };
}

function sseEvent(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** 把一个完整的 Anthropic message 拆成一段 SSE 事件流（上游忽略 stream 只回 JSON 时兜底给 Claude Code）。 */
export function anthropicMessageToSse(message) {
  const msg = asObject(message);
  let out = sseEvent("message_start", {
    type: "message_start",
    message: {
      id: String(msg.id ?? newId("msg")),
      type: "message",
      role: "assistant",
      model: String(msg.model ?? ""),
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: Number(msg.usage?.input_tokens ?? 0) || 0,
        output_tokens: 0,
        ...cacheUsageFields(msg.usage),
      },
    },
  });
  const blocks = Array.isArray(msg.content) ? msg.content : [];
  blocks.forEach((block, index) => {
    if (block?.type === "text") {
      out += sseEvent("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
      if (block.text) out += sseEvent("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: String(block.text) } });
      out += sseEvent("content_block_stop", { type: "content_block_stop", index });
    } else if (block?.type === "tool_use") {
      out += sseEvent("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: String(block.id ?? newId("toolu")), name: String(block.name ?? ""), input: {} } });
      const args = JSON.stringify(block.input ?? {});
      if (args && args !== "{}") out += sseEvent("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: args } });
      out += sseEvent("content_block_stop", { type: "content_block_stop", index });
    }
  });
  out += sseEvent("message_delta", {
    type: "message_delta",
    delta: { stop_reason: String(msg.stop_reason ?? "end_turn"), stop_sequence: null },
    usage: {
      input_tokens: Number(msg.usage?.input_tokens ?? 0) || 0,
      output_tokens: Number(msg.usage?.output_tokens ?? 0) || 0,
      ...cacheUsageFields(msg.usage),
    },
  });
  out += sseEvent("message_stop", { type: "message_stop" });
  return out;
}

/**
 * Chat Completions SSE 流 → Anthropic Messages SSE 流（有状态翻译器）。
 * 与 anthropic-convert 的 AnthropicStreamTranslator 方向相反：
 *   · 正文增量 → text block 的 text_delta；
 *   · tool_calls 增量 → tool_use block 的 input_json_delta（按 chat 的 index 分块，先到先建块）；
 *   · finish_reason / usage → message_delta（stop_reason 映射见 anthropicStopReasonOf）；
 *   · 收尾 → content_block_stop + message_stop。
 */
export class ChatToAnthropicStream {
  constructor(input = {}) {
    this.model = String(input?.model ?? "");
    this.messageId = String(input?.id ?? newId("msg"));
    this.started = false;
    this.finished = false;
    this.failed = false;
    this.nextIndex = 0;
    this.textIndex = null;
    this.toolBlocks = new Map();
    this.finishReason = "";
    this.sawTool = false;
    this.inputTokens = 0;
    this.outputTokens = 0;
    this.cacheReadTokens = 0;
    this.cacheCreationTokens = 0;
  }

  /** 本流累计到的 Anthropic 形状 usage（含缓存两段；供协议桥记「最近一次调用」的上下文规模）。 */
  usageSnapshot() {
    return {
      input_tokens: this.inputTokens,
      output_tokens: this.outputTokens,
      cache_read_input_tokens: this.cacheReadTokens,
      cache_creation_input_tokens: this.cacheCreationTokens,
    };
  }

  begin() {
    if (this.started) return "";
    this.started = true;
    return sseEvent("message_start", {
      type: "message_start",
      message: {
        id: this.messageId,
        type: "message",
        role: "assistant",
        model: this.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      },
    });
  }

  closeText() {
    if (this.textIndex === null) return "";
    const index = this.textIndex;
    this.textIndex = null;
    return sseEvent("content_block_stop", { type: "content_block_stop", index });
  }

  pushText(text) {
    if (!text) return "";
    let out = "";
    if (this.textIndex === null) {
      this.textIndex = this.nextIndex++;
      out += sseEvent("content_block_start", {
        type: "content_block_start",
        index: this.textIndex,
        content_block: { type: "text", text: "" },
      });
    }
    out += sseEvent("content_block_delta", { type: "content_block_delta", index: this.textIndex, delta: { type: "text_delta", text } });
    return out;
  }

  startTool(entry) {
    if (entry.started) return "";
    entry.started = true;
    this.sawTool = true;
    entry.blockIndex = this.nextIndex++;
    let out = this.closeText();
    out += sseEvent("content_block_start", {
      type: "content_block_start",
      index: entry.blockIndex,
      content_block: { type: "tool_use", id: entry.id, name: entry.name || "tool", input: {} },
    });
    if (entry.pendingArgs) {
      out += sseEvent("content_block_delta", {
        type: "content_block_delta",
        index: entry.blockIndex,
        delta: { type: "input_json_delta", partial_json: entry.pendingArgs },
      });
      entry.pendingArgs = "";
    }
    return out;
  }

  push(chunk) {
    if (this.finished) return "";
    let out = this.begin();
    if (!chunk || typeof chunk !== "object") return out;
    if (chunk.error) {
      const message = String(chunk.error?.message ?? JSON.stringify(chunk.error));
      this.failed = true;
      this.finished = true;
      return out + sseEvent("error", { type: "error", error: { type: "api_error", message } });
    }
    const usage = anthropicUsageOf(chunk.usage);
    if (usage.input_tokens) this.inputTokens = usage.input_tokens;
    if (usage.output_tokens) this.outputTokens = usage.output_tokens;
    if (usage.cache_read_input_tokens) this.cacheReadTokens = usage.cache_read_input_tokens;
    if (usage.cache_creation_input_tokens) this.cacheCreationTokens = usage.cache_creation_input_tokens;
    const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
    if (!choice || typeof choice !== "object") return out;
    const delta = asObject(choice.delta ?? choice.message);

    const content = delta.content;
    if (typeof content === "string" && content) out += this.pushText(content);
    else if (Array.isArray(content)) {
      for (const part of content) {
        const text = typeof part === "string" ? part : String(part?.text ?? "");
        if (text) out += this.pushText(text);
      }
    }

    const toolCalls = Array.isArray(delta.tool_calls)
      ? delta.tool_calls
      : delta.function_call ? [{ index: 0, function: delta.function_call }] : [];
    toolCalls.forEach((call, position) => {
      if (!call || typeof call !== "object") return;
      const key = Number.isFinite(Number(call.index)) ? Number(call.index) : position;
      let entry = this.toolBlocks.get(key);
      if (!entry) {
        entry = {
          id: String(call.id ?? newId("toolu")),
          name: "",
          pendingArgs: "",
          started: false,
          blockIndex: null,
        };
        this.toolBlocks.set(key, entry);
      }
      if (call.id && !entry.started) entry.id = String(call.id);
      const fn = asObject(call.function);
      if (typeof fn.name === "string" && fn.name && !entry.started && !entry.name) entry.name = fn.name;
      if (fn.arguments !== undefined && fn.arguments !== null) {
        const piece = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments);
        if (piece) {
          if (entry.started) {
            out += sseEvent("content_block_delta", {
              type: "content_block_delta",
              index: entry.blockIndex,
              delta: { type: "input_json_delta", partial_json: piece },
            });
          } else {
            entry.pendingArgs += piece;
          }
        }
      }
      if (!entry.started && entry.name) out += this.startTool(entry);
    });

    if (typeof choice.finish_reason === "string" && choice.finish_reason) this.finishReason = choice.finish_reason;
    return out;
  }

  finish() {
    if (this.finished) return "";
    this.finished = true;
    let out = this.begin();
    if (this.failed) return out;
    for (const entry of this.toolBlocks.values()) {
      if (!entry.started) out += this.startTool(entry);
    }
    out += this.closeText();
    for (const entry of this.toolBlocks.values()) {
      if (entry.started && entry.blockIndex !== null) {
        out += sseEvent("content_block_stop", { type: "content_block_stop", index: entry.blockIndex });
      }
    }
    out += sseEvent("message_delta", {
      type: "message_delta",
      delta: { stop_reason: anthropicStopReasonOf(this.finishReason, this.sawTool), stop_sequence: null },
      usage: {
        input_tokens: this.inputTokens,
        output_tokens: this.outputTokens,
        cache_read_input_tokens: this.cacheReadTokens,
        cache_creation_input_tokens: this.cacheCreationTokens,
      },
    });
    out += sseEvent("message_stop", { type: "message_stop" });
    return out;
  }

  /** 上游中途断流 / 超时：给 Claude Code 一条 Anthropic error 事件（别让它停在「生成中」）。 */
  fail(message) {
    if (this.finished) return "";
    this.failed = true;
    this.finished = true;
    return `${this.begin()}${sseEvent("error", { type: "error", error: { type: "api_error", message: String(message ?? "stream error") } })}`;
  }
}

/** 本机代理处理上游错误时统一的 Anthropic 错误体（Claude Code 会展示 message）。 */
export function anthropicErrorBody(message) {
  return { type: "error", error: { type: "api_error", message: String(message ?? "proxy error") } };
}

export { ANTHROPIC_VERSION };
