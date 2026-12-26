/**
 * Claude Code 本地代理 · 协议桥端到端（12-26）：
 *   ResponsesBridge 挂上 /p/<id>/v1/messages 入口后，Anthropic Messages 请求要能：
 *     · 上游 Anthropic 协议 ⇒ 透传，并把 Claude 的占位令牌换成 target 里的真 Key、模型对齐当前模型；
 *     · 上游 OpenAI Chat 协议 ⇒ 翻成 Chat 请求发上游，再把 Chat SSE 翻回 Anthropic SSE。
 * ⛔ 跑编译产物 dist-electron/responses-bridge.js（没有产物则跳过；npm test 前先 build:electron）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const compiled = join(process.cwd(), "dist-electron", "responses-bridge.js");
const enabled = existsSync(compiled);

async function startUpstream(handler) {
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (chunk) => parts.push(chunk));
    req.on("end", () => handler(req, res, Buffer.concat(parts).toString("utf8")));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("Claude 本地代理：Chat 上游（SSE + 工具调用 + 认证/模型对齐）", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  const { ResponsesBridge } = require(compiled);
  let seen = null;
  const upstream = await startUpstream((req, res, raw) => {
    seen = { url: req.url, auth: req.headers.authorization, xApiKey: req.headers["x-api-key"], body: JSON.parse(raw) };
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    send({ choices: [{ delta: { role: "assistant", content: "好" } }] });
    send({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "Read", arguments: "{\"path\":" } }] } }] });
    send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "\"a.ts\"}" } }] } }] });
    send({ choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
    res.end("data: [DONE]\n\n");
  });
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("claude-local", { baseUrl: upstream.url, mode: "chat", label: "claude-local", apiKey: "sk-real-key", model: "glm-4.6" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/p/claude-local/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "harness-local-proxy", "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: 1024,
        stream: true,
        messages: [{ role: "user", content: "看看 a.ts" }],
        tools: [{ name: "Read", input_schema: { type: "object", properties: { path: { type: "string" } } } }],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /event-stream/);
    /* 上游：改成 Chat 端点，占位令牌换真 Key，模型对齐当前供应商模型，Anthropic 专属头已清掉 */
    assert.match(seen.url, /\/v1\/chat\/completions$/);
    assert.equal(seen.auth, "Bearer sk-real-key");
    assert.equal(seen.xApiKey, undefined);
    assert.equal(seen.body.model, "glm-4.6");
    assert.equal(seen.body.stream, true);
    assert.equal(seen.body.messages[0].content, "看看 a.ts");
    assert.equal(seen.body.tools[0].function.name, "Read");
    /* 回给 Claude 的是 Anthropic SSE */
    assert.match(text, /event: message_start/);
    assert.match(text, /"type":"text_delta","text":"好"/);
    assert.match(text, /"type":"tool_use"/);
    assert.match(text, /"name":"Read"/);
    assert.match(text, /"partial_json":"\{\\"path\\":"/);
    assert.match(text, /"stop_reason":"tool_use"/);
    assert.match(text, /event: message_stop/);
    assert.equal(bridge.status().converted >= 1, true);
  } finally {
    await bridge.stop();
    await upstream.close();
  }
});

test("Claude 本地代理：Anthropic 上游透传（真 Key + 模型对齐 + 占位令牌不外泄）", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  const { ResponsesBridge } = require(compiled);
  let seen = null;
  const upstream = await startUpstream((req, res, raw) => {
    seen = { url: req.url, apiKey: req.headers["x-api-key"], auth: req.headers.authorization, body: JSON.parse(raw) };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-4-5", content: [], usage: { input_tokens: 1, output_tokens: 0 } } })}\n\n`);
    res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "原生透传" } })}\n\n`);
    res.write(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`);
    res.end();
  });
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("claude-local", { baseUrl: upstream.url, mode: "anthropic", label: "claude-local", apiKey: "sk-anthropic-real", model: "glm-4.6" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/p/claude-local/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "harness-local-proxy", "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: "claude-sonnet-4-5", max_tokens: 512, stream: true, messages: [{ role: "user", content: "hi" }] }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.match(seen.url, /\/v1\/messages$/);
    assert.equal(seen.apiKey, "sk-anthropic-real");
    assert.equal(seen.auth, "Bearer sk-anthropic-real");
    assert.equal(seen.body.model, "glm-4.6");
    assert.equal(JSON.stringify(seen.body).includes("harness-local-proxy"), false, "占位令牌不会发到上游");
    assert.match(text, /原生透传/);
  } finally {
    await bridge.stop();
    await upstream.close();
  }
});

test("Claude 本地代理：上游忽略 stream 只回 JSON 时兜底包成 Anthropic SSE；上游报错按 Anthropic 错误体返回", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  const { ResponsesBridge } = require(compiled);
  let mode = "json";
  const upstream = await startUpstream((req, res) => {
    if (mode === "error") {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Insufficient Balance" } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: "chatcmpl-1",
      model: "glm-4.6",
      choices: [{ finish_reason: "stop", message: { role: "assistant", content: "JSON 回的" } }],
      usage: { prompt_tokens: 2, completion_tokens: 3 },
    }));
  });
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("claude-local", { baseUrl: upstream.url, mode: "auto", label: "claude-local", apiKey: "sk-x", model: "glm-4.6" });
  try {
    const ok = await fetch(`http://127.0.0.1:${port}/p/claude-local/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "x", max_tokens: 64, stream: true, messages: [{ role: "user", content: "hi" }] }),
      signal: AbortSignal.timeout(20_000),
    });
    const sse = await ok.text();
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-type") ?? "", /event-stream/);
    assert.match(sse, /event: message_start/);
    assert.match(sse, /"text_delta","text":"JSON 回的"/);
    assert.match(sse, /event: message_stop/);

    mode = "error";
    const bad = await fetch(`http://127.0.0.1:${port}/p/claude-local/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "x", max_tokens: 64, stream: true, messages: [{ role: "user", content: "hi" }] }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = await bad.json();
    assert.equal(bad.status, 402);
    assert.equal(body.type, "error");
    assert.match(body.error.message, /Insufficient Balance/);
  } finally {
    await bridge.stop();
    await upstream.close();
  }
});
