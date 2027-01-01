/** Claude Code 本地代理纯函数真值表（12-26）：配置生成 / Anthropic⇄Chat 请求与流式翻译。 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CLAUDE_PROXY_TARGET_ID,
  CLAUDE_PROXY_TOKEN,
  anthropicErrorBody,
  anthropicMessageToSse,
  anthropicStopReasonOf,
  anthropicToChatRequest,
  applyClaudeProxySettings,
  chatCompletionsUrl,
  chatJsonToAnthropic,
  claudeProxyBaseUrl,
  claudeProxyEnv,
  clearClaudeProxySettings,
  contextBucketOfAnthropicUsage,
  ChatToAnthropicStream,
  isClaudeProxyUrl,
} from "../src/lib/claude-local-proxy.mjs";

/** 把 Anthropic SSE 文本解析成 [{event, data}]（⛔ 只按事件边界切，不依赖具体顺序）。 */
function parseSse(text) {
  const events = [];
  for (const chunk of String(text).split("\n\n")) {
    const lines = chunk.split("\n").filter(Boolean);
    if (!lines.length) continue;
    const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "";
    const raw = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    if (!raw) continue;
    events.push({ event, data: JSON.parse(raw) });
  }
  return events;
}

test("本机代理 env 与 settings 合并：只写本机地址 + 占位令牌 + 当前模型（无明文 Key）", () => {
  const base = claudeProxyBaseUrl(47121);
  assert.equal(base, `http://127.0.0.1:47121/p/${CLAUDE_PROXY_TARGET_ID}`);
  assert.equal(claudeProxyBaseUrl(0), "");
  assert.equal(isClaudeProxyUrl(base), true);
  assert.equal(isClaudeProxyUrl("https://api.anthropic.com"), false);

  const env = claudeProxyEnv({ proxyBaseUrl: `${base}/`, model: "glm-4.6" });
  assert.equal(env.ANTHROPIC_BASE_URL, base, "尾部斜杠已剥掉（Claude 自己拼 /v1/messages）");
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, CLAUDE_PROXY_TOKEN);
  assert.equal(env.ANTHROPIC_API_KEY, CLAUDE_PROXY_TOKEN);
  assert.equal(env.ANTHROPIC_MODEL, "glm-4.6");
  assert.equal(env.ANTHROPIC_SMALL_FAST_MODEL, "glm-4.6");
  assert.deepEqual(claudeProxyEnv({ proxyBaseUrl: "" }), {});

  const current = { theme: "dark", env: { KEEP: "1", ANTHROPIC_MODEL: "old" }, permissions: { allow: ["Bash"] } };
  const next = applyClaudeProxySettings(current, { proxyBaseUrl: base, model: "glm-4.6" });
  assert.equal(next.theme, "dark");
  assert.equal(next.permissions.allow[0], "Bash");
  assert.equal(next.env.KEEP, "1");
  assert.equal(next.env.ANTHROPIC_MODEL, "glm-4.6");
  assert.equal(JSON.stringify(next).includes("sk-"), false, "代理模式 settings 不含真实 Key 形态");
  /* 01-01：WebFetch 的域名安全预检（api.anthropic.com）在受限网络不可达 ⇒ settings 顶层设官方键跳过它 */
  assert.equal(next.skipWebFetchPreflight, true, "跳过 WebFetch 域名预检（否则 Claude 联网抓取全报 Unable to verify if domain）");

  const cleared = clearClaudeProxySettings(next);
  assert.equal(cleared.changed, true);
  assert.equal(cleared.settings.env.KEEP, "1", "清代理 env 不碰其它键");
  assert.equal(cleared.settings.env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(cleared.settings.env.ANTHROPIC_MODEL, undefined);
  /* 用户自己指向别的供应商 ⇒ 绝不能替它清掉 */
  const custom = { env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com", ANTHROPIC_API_KEY: "sk-user" } };
  assert.equal(clearClaudeProxySettings(custom).changed, false);
  assert.deepEqual(clearClaudeProxySettings(custom).settings.env, custom.env);
});

test("chatCompletionsUrl / stop_reason 映射", () => {
  assert.equal(chatCompletionsUrl("https://x.test/v1"), "https://x.test/v1/chat/completions");
  assert.equal(chatCompletionsUrl("https://x.test"), "https://x.test/v1/chat/completions");
  assert.equal(chatCompletionsUrl(""), "");
  assert.equal(anthropicStopReasonOf("stop"), "end_turn");
  assert.equal(anthropicStopReasonOf("length"), "max_tokens");
  assert.equal(anthropicStopReasonOf("tool_calls"), "tool_use");
  assert.equal(anthropicStopReasonOf("stop", true), "tool_use");
  assert.equal(anthropicStopReasonOf("", false), "end_turn");
});

test("Anthropic 请求 → Chat 请求：system / tool_use / tool_result / 图片 / 工具与工具选择", () => {
  const body = {
    model: "claude-sonnet-4-5",
    max_tokens: 2048,
    stream: true,
    system: [{ type: "text", text: "你是助手" }, { type: "text", text: "简洁回答" }],
    stop_sequences: ["STOP"],
    tools: [
      { name: "Read", description: "读文件", input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
      { name: "NoSchema" },
    ],
    tool_choice: { type: "any" },
    messages: [
      { role: "user", content: [{ type: "text", text: "看看这个" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] },
      { role: "assistant", content: [{ type: "text", text: "我来读" }, { type: "tool_use", id: "toolu_1", name: "Read", input: { path: "a.ts" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: [{ type: "text", text: "内容" }] }, { type: "text", text: "继续" }] },
    ],
  };
  const chat = anthropicToChatRequest(body, { model: "glm-4.6" });
  assert.equal(chat.model, "glm-4.6", "模型对齐当前供应商模型");
  assert.equal(chat.stream, true);
  assert.equal(chat.max_tokens, 2048);
  assert.deepEqual(chat.stop, ["STOP"]);
  assert.equal(chat.messages[0].role, "system");
  assert.equal(chat.messages[0].content, "你是助手\n\n简洁回答");
  assert.equal(chat.messages[1].role, "user");
  assert.ok(Array.isArray(chat.messages[1].content));
  assert.equal(chat.messages[1].content[1].type, "image_url");
  assert.equal(chat.messages[1].content[1].image_url.url, "data:image/png;base64,AAAA");
  const assistant = chat.messages[2];
  assert.equal(assistant.role, "assistant");
  assert.equal(assistant.content, "我来读");
  assert.equal(assistant.tool_calls[0].id, "toolu_1");
  assert.equal(assistant.tool_calls[0].function.name, "Read");
  assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), { path: "a.ts" });
  assert.equal(chat.messages[3].role, "tool", "tool_result 拆成 role:tool 紧跟 assistant");
  assert.equal(chat.messages[3].tool_call_id, "toolu_1");
  assert.equal(chat.messages[3].content, "内容");
  assert.equal(chat.messages[4].role, "user");
  assert.equal(chat.messages[4].content, "继续");
  assert.equal(chat.tools.length, 2);
  assert.equal(chat.tools[0].function.parameters.properties.path.type, "string");
  assert.equal(chat.tools[1].function.parameters.properties && Object.keys(chat.tools[1].function.parameters.properties).length, 0, "缺 schema 补空对象");
  assert.equal(chat.tool_choice, "required");

  const forced = anthropicToChatRequest({ ...body, tool_choice: { type: "tool", name: "Read" } });
  assert.deepEqual(forced.tool_choice, { type: "function", function: { name: "Read" } });
  const plain = anthropicToChatRequest({ model: "x", messages: [{ role: "user", content: "hi" }], stream: false });
  assert.equal(plain.stream, false);
  assert.equal(plain.messages[0].content, "hi");
  assert.equal(plain.messages[0].role, "user");
});

test("Chat 流 → Anthropic 流：文本 + 工具调用分块 + 收尾（含 usage/stop_reason）", () => {
  const stream = new ChatToAnthropicStream({ model: "glm-4.6" });
  const chunks = [
    { choices: [{ delta: { role: "assistant", content: "你" } }] },
    { choices: [{ delta: { content: "好" } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "Read", arguments: "{\"pa" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "th\":\"a.ts\"}" } }] } }] },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 11, completion_tokens: 7 } },
  ];
  let raw = stream.begin();
  for (const chunk of chunks) raw += stream.push(chunk);
  raw += stream.finish();
  const events = parseSse(raw);
  assert.equal(events[0].event, "message_start");
  assert.equal(events[0].data.message.model, "glm-4.6");
  const textStart = events.find((e) => e.event === "content_block_start" && e.data.content_block.type === "text");
  assert.ok(textStart);
  assert.equal(textStart.data.index, 0);
  const deltas = events.filter((e) => e.event === "content_block_delta" && e.data.delta.type === "text_delta").map((e) => e.data.delta.text);
  assert.equal(deltas.join(""), "你好");
  const toolStart = events.find((e) => e.event === "content_block_start" && e.data.content_block.type === "tool_use");
  assert.ok(toolStart, "工具调用块已开始");
  assert.equal(toolStart.data.content_block.id, "call_1");
  assert.equal(toolStart.data.content_block.name, "Read");
  assert.equal(toolStart.data.index, 1);
  const argDeltas = events.filter((e) => e.event === "content_block_delta" && e.data.delta.type === "input_json_delta").map((e) => e.data.delta.partial_json);
  assert.deepEqual(JSON.parse(argDeltas.join("")), { path: "a.ts" });
  const stops = events.filter((e) => e.event === "content_block_stop").map((e) => e.data.index);
  assert.deepEqual(stops, [0, 1]);
  const delta = events.find((e) => e.event === "message_delta");
  assert.equal(delta.data.delta.stop_reason, "tool_use");
  assert.equal(delta.data.usage.input_tokens, 11);
  assert.equal(delta.data.usage.output_tokens, 7);
  assert.equal(events.at(-1).event, "message_stop");

  /* 纯文本流：stop → end_turn；中途报错 → Anthropic error 事件 */
  const plain = new ChatToAnthropicStream({ model: "m" });
  const plainEvents = parseSse(plain.begin() + plain.push({ choices: [{ delta: { content: "ok" } }] }) + plain.push({ choices: [{ delta: {}, finish_reason: "stop" }] }) + plain.finish());
  assert.equal(plainEvents.find((e) => e.event === "message_delta").data.delta.stop_reason, "end_turn");
  const broken = new ChatToAnthropicStream({ model: "m" });
  const brokenRaw = broken.begin() + broken.push({ error: { message: "上游挂了" } }) + broken.finish();
  const brokenEvents = parseSse(brokenRaw);
  assert.equal(brokenEvents.at(-1).event, "error");
  assert.equal(brokenEvents.at(-1).data.error.message, "上游挂了");
  assert.equal(broken.fail("x"), "", "已结束的流不重复发事件");
  assert.deepEqual(anthropicErrorBody("boom"), { type: "error", error: { type: "api_error", message: "boom" } });
});

test("非流式 Chat JSON → Anthropic message；message → SSE 兜底序列", () => {
  const json = {
    model: "glm-4.6",
    choices: [{
      finish_reason: "tool_calls",
      message: {
        role: "assistant",
        content: "先看下",
        tool_calls: [{ id: "call_9", type: "function", function: { name: "Bash", arguments: "{\"cmd\":\"ls\"}" } }],
      },
    }],
    usage: { prompt_tokens: 3, completion_tokens: 5 },
  };
  const message = chatJsonToAnthropic(json);
  assert.equal(message.type, "message");
  assert.equal(message.role, "assistant");
  assert.equal(message.stop_reason, "tool_use");
  assert.equal(message.content[0].type, "text");
  assert.equal(message.content[0].text, "先看下");
  assert.equal(message.content[1].type, "tool_use");
  assert.equal(message.content[1].id, "call_9");
  assert.deepEqual(message.content[1].input, { cmd: "ls" });
  assert.equal(message.usage.input_tokens, 3);
  assert.equal(message.usage.output_tokens, 5);

  const events = parseSse(anthropicMessageToSse(message));
  assert.equal(events[0].event, "message_start");
  assert.equal(events.at(-1).event, "message_stop");
  assert.equal(events.filter((e) => e.event === "content_block_start").length, 2);
  assert.equal(events.find((e) => e.event === "message_delta").data.delta.stop_reason, "tool_use");
});

test("01-01 缓存命中：上游 prompt_tokens_details.cached_tokens → Anthropic cache_read_input_tokens（input_tokens 只放未命中）", () => {
  /* 真实中转实测形状（5489 里 4724 命中）：Anthropic input 不含缓存，总输入 = 765 + 4724 = 5489 */
  const json = {
    model: "gpt-6.3-astra",
    choices: [{ finish_reason: "stop", message: { role: "assistant", content: "好" } }],
    usage: { prompt_tokens: 5489, completion_tokens: 5, total_tokens: 5494, prompt_tokens_details: { cached_tokens: 4724 } },
  };
  const message = chatJsonToAnthropic(json);
  assert.equal(message.usage.input_tokens, 765);
  assert.equal(message.usage.cache_read_input_tokens, 4724);
  assert.equal(message.usage.output_tokens, 5);
  assert.equal(message.usage.cache_creation_input_tokens, 0);
  const start = parseSse(anthropicMessageToSse(message)).find((e) => e.event === "message_start");
  assert.equal(start.data.message.usage.cache_read_input_tokens, 4724);
  assert.equal(start.data.message.usage.input_tokens, 765);
  assert.deepEqual(contextBucketOfAnthropicUsage(message.usage), { inputTokens: 5489, cachedInputTokens: 4724, outputTokens: 5, totalTokens: 5494 });

  /* 流式：末个 chunk 的 usage 命中量也要进 message_delta 与 usageSnapshot */
  const stream = new ChatToAnthropicStream({ model: "gpt-6.3-astra" });
  let raw = stream.begin()
    + stream.push({ choices: [{ delta: { content: "好" } }] })
    + stream.push({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5489, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 4724 } } })
    + stream.finish();
  const delta = parseSse(raw).find((e) => e.event === "message_delta");
  assert.equal(delta.data.usage.input_tokens, 765);
  assert.equal(delta.data.usage.cache_read_input_tokens, 4724);
  assert.equal(delta.data.usage.output_tokens, 5);
  assert.deepEqual(stream.usageSnapshot(), { input_tokens: 765, output_tokens: 5, cache_read_input_tokens: 4724, cache_creation_input_tokens: 0 });
  assert.deepEqual(contextBucketOfAnthropicUsage(stream.usageSnapshot()), { inputTokens: 5489, cachedInputTokens: 4724, outputTokens: 5, totalTokens: 5494 });

  /* 原生 Anthropic usage（无 prompt_tokens）：三段原样保留，⛔ 不再二次相减 */
  const native = chatJsonToAnthropic({ choices: [{ finish_reason: "stop", message: { content: "x" } }], usage: { input_tokens: 765, cache_read_input_tokens: 4724, cache_creation_input_tokens: 10, output_tokens: 5 } });
  assert.equal(native.usage.input_tokens, 765);
  assert.equal(native.usage.cache_read_input_tokens, 4724);
  assert.equal(native.usage.cache_creation_input_tokens, 10);
  assert.deepEqual(contextBucketOfAnthropicUsage(native.usage), { inputTokens: 5499, cachedInputTokens: 4724, outputTokens: 5, totalTokens: 5504 });

  /* 无缓存字段的网关：cache 两段为 0，input_tokens = prompt_tokens */
  const plain = chatJsonToAnthropic({ choices: [{ finish_reason: "stop", message: { content: "x" } }], usage: { prompt_tokens: 11, completion_tokens: 7 } });
  assert.deepEqual(plain.usage, { input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  assert.equal(contextBucketOfAnthropicUsage({ input_tokens: 0, output_tokens: 0 }), null);
});
