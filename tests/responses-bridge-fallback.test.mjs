import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

/**
 * 10-21 实测：grok-4.7 在供应商 /models 列表里，但 /responses 200 后 30s 零字节。
 * 协议桥 auto 模式必须等第一段数据；等不到就改走 chat，不能把「200 + 空流」当成功。
 * ⛔ 这条测试跑编译产物；`npm test` 前需先 `npm run build:electron`（没有产物则跳过）。
 */
const compiled = join(process.cwd(), "dist-electron", "responses-bridge.js");
const enabled = existsSync(compiled);
test("bridge auto 探活超时后回落 chat", { skip: !enabled, timeout: 30_000 }, async () => {
  process.env.HARNESS_BRIDGE_PROBE_IDLE_MS = "5000";
  const require = createRequire(import.meta.url);
  const { ResponsesBridge } = require(compiled);

  const upstream = http.createServer((req, res) => {
    if (req.url.includes("/responses")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(""); // headers only, no event, never end
      return;
    }
    if (req.url.includes("/chat/completions")) {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          id: "mock", object: "chat.completion", model: "m",
          choices: [{ index: 0, message: { role: "assistant", content: "ok-from-chat" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upstreamPort = upstream.address().port;

  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("test", { baseUrl: `http://127.0.0.1:${upstreamPort}`, mode: "auto", label: "test" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/p/test/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: "hi", stream: true }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.match(text, /ok-from-chat/);
    assert.equal(bridge.status().converted, 1);
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});

test("bridge auto 上游连响应头都不回时也回落 chat", { skip: !enabled, timeout: 30_000 }, async () => {
  process.env.HARNESS_BRIDGE_PROBE_IDLE_MS = "5000";
  const require = createRequire(import.meta.url);
  const { ResponsesBridge } = require(compiled);

  const upstream = http.createServer((req, res) => {
    if (req.url.includes("/responses")) {
      req.resume();
      return; // 10-21 grok-4.7 实测：连状态行/响应头都没有
    }
    if (req.url.includes("/chat/completions")) {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          id: "mock", object: "chat.completion", model: "m",
          choices: [{ index: 0, message: { role: "assistant", content: "ok-no-headers" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upstreamPort = upstream.address().port;

  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("test", { baseUrl: `http://127.0.0.1:${upstreamPort}`, mode: "auto", label: "test" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/p/test/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: "hi", stream: true }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.match(text, /ok-no-headers/);
    assert.equal(bridge.status().converted, 1);
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});

/**
 * 11-05：引擎的 apply_patch 是 **custom（freeform）工具**，而 chat / anthropic 上游只认
 * function 工具。桥必须双向翻译，否则工具被静默丢掉 ⇒ 模型只能拿 shell 写文件 ⇒
 * Windows 命令行超长 ⇒ 回合反复失败（用户现场「老是断断」）。
 * 这条测试跑真产物，同时钉住：① 下发给上游的是 {input: string} 的 function；
 * ② 回程 item 必须是 custom_tool_call（给成 function_call 引擎按名字找不到工具）；
 * ③ custom 工具不发 function_call_arguments.delta（那会把 JSON 片段当 patch 正文喂给引擎）。
 */
test("chat 上游：custom 工具（apply_patch）双向翻译", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  const { ResponsesBridge } = require(compiled);
  const PATCH = "*** Begin Patch\n*** Add File: a.txt\n+hi\n*** End Patch\n";
  let seenTools = null;

  const upstream = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try { seenTools = JSON.parse(raw || "{}").tools ?? null; } catch { seenTools = null; }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      chunk({ id: "c1", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "apply_patch", arguments: "" } }] } }] });
      const args = JSON.stringify({ input: PATCH });
      for (let i = 0; i < args.length; i += 17) {
        chunk({ id: "c1", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + 17) } }] } }] });
      }
      chunk({ id: "c1", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("test", { baseUrl: `http://127.0.0.1:${upstream.address().port}`, mode: "chat", label: "test" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/p/test/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "m", stream: true, input: "hi", tool_choice: "auto",
        tools: [{ type: "custom", name: "apply_patch", description: "edit files", format: { type: "grammar", syntax: "lark", definition: "start: x" } }],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, 200);

    // ① 下发给上游：function 化 + input 字符串参数
    const tool = (seenTools ?? []).find((t) => t.function?.name === "apply_patch");
    assert.ok(tool, "custom 工具没下发到 chat 上游");
    assert.equal(tool.type, "function");
    assert.equal(tool.function.parameters.properties.input.type, "string");

    // ② 回程：custom_tool_call + 原样 patch 文本
    const events = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => { try { return JSON.parse(l.slice(6)); } catch { return null; } }).filter(Boolean);
    const completed = events.find((e) => e.type === "response.completed");
    assert.ok(completed, "没收到 response.completed");
    const item = (completed.response.output ?? []).find((i) => i.name === "apply_patch");
    assert.ok(item, "回程没有 apply_patch 调用");
    assert.equal(item.type, "custom_tool_call");
    assert.equal(item.input, PATCH);

    // ③ 不许出现 function_call_arguments.delta
    assert.equal(events.some((e) => e.type === "response.function_call_arguments.delta"), false);
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});

test("anthropic 上游：custom 工具（apply_patch）双向翻译", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  const { ResponsesBridge } = require(compiled);
  const PATCH = "*** Begin Patch\n*** Add File: b.txt\n+x\n*** End Patch\n";
  let seenTools = null;

  const upstream = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try { seenTools = JSON.parse(raw || "{}").tools ?? null; } catch { seenTools = null; }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const ev = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify(o)}\n\n`);
      ev("message_start", { type: "message_start", message: { id: "msg_1", usage: { input_tokens: 1, output_tokens: 0 } } });
      ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_1", name: "apply_patch", input: {} } });
      const json = JSON.stringify({ input: PATCH });
      for (let i = 0; i < json.length; i += 19) {
        ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: json.slice(i, i + 19) } });
      }
      ev("content_block_stop", { type: "content_block_stop", index: 0 });
      ev("message_delta", { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 1 } });
      ev("message_stop", { type: "message_stop" });
      res.end();
    });
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("test", { baseUrl: `http://127.0.0.1:${upstream.address().port}`, mode: "anthropic", label: "test" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/p/test/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "m", stream: true, input: "hi", tool_choice: "auto",
        tools: [{ type: "custom", name: "apply_patch", description: "edit files", format: { type: "grammar", syntax: "lark", definition: "start: x" } }],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, 200);

    const tool = (seenTools ?? []).find((t) => t.name === "apply_patch");
    assert.ok(tool, "custom 工具没下发到 anthropic 上游");
    assert.equal(tool.input_schema.properties.input.type, "string");

    const events = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => { try { return JSON.parse(l.slice(6)); } catch { return null; } }).filter(Boolean);
    const completed = events.find((e) => e.type === "response.completed");
    assert.ok(completed, "没收到 response.completed");
    const item = (completed.response.output ?? []).find((i) => i.name === "apply_patch");
    assert.ok(item, "回程没有 apply_patch 调用");
    assert.equal(item.type, "custom_tool_call");
    assert.equal(item.input, PATCH);
    assert.equal(events.some((e) => e.type === "response.function_call_arguments.delta"), false);
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});

/**
 * 11-08 用户实测（bridge.log 实证）：1.8MB 长会话请求，上游 54~69 秒才回响应头；
 * 旧实现 30s 连接超时 + 18/30s 探活把它掐掉 ⇒ 引擎判流断开 ⇒ 自动重连 1/5。
 * 这里钉住新口径：
 *   ① 默认值：连接 180s / 空闲 300s / 小请求探活 18s（应用侧永不做第一个掐流的人）；
 *   ② 大请求（>64KB）的探活窗口 = 连接超时（不是 18s）⇒ 慢但正常的 responses 上游不再被降级成 chat。
 */
test("bridge 超时口径：大请求不误杀、不降级", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  // 先按默认值断言（清缓存 + 清 env，避免被其它用例的覆盖值污染）
  delete process.env.HARNESS_BRIDGE_PROBE_IDLE_MS;
  delete process.env.HARNESS_BRIDGE_CONNECT_MS;
  delete process.env.HARNESS_BRIDGE_IDLE_MS;
  delete require.cache[require.resolve(compiled)];
  const fresh = require(compiled);
  assert.ok(fresh.BRIDGE_TIMEOUTS, "必须导出 BRIDGE_TIMEOUTS 供守卫/单测断言");
  assert.ok(fresh.BRIDGE_TIMEOUTS.connectMs >= 120_000, `连接超时太短：${fresh.BRIDGE_TIMEOUTS.connectMs}`);
  assert.ok(fresh.BRIDGE_TIMEOUTS.idleMs >= 300_000, `空闲超时太短：${fresh.BRIDGE_TIMEOUTS.idleMs}`);
  assert.equal(fresh.BRIDGE_TIMEOUTS.probeSmallMs, 18_000);

  // 大请求：探活 300ms、连接 15s（env 下限）⇒ 上游 800ms 才回头也**不许**改走 chat
  process.env.HARNESS_BRIDGE_PROBE_IDLE_MS = "300";
  process.env.HARNESS_BRIDGE_CONNECT_MS = "15000";
  delete require.cache[require.resolve(compiled)];
  const { ResponsesBridge } = require(compiled);

  let chatHits = 0;
  const upstream = http.createServer((req, res) => {
    if (req.url.includes("/chat/completions")) { chatHits += 1; req.resume(); res.writeHead(500); res.end("should-not-fallback"); return; }
    if (req.url.includes("/responses")) {
      req.resume();
      req.on("end", () => {
        setTimeout(() => {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write('data: {"type":"response.output_text.delta","delta":"ok-big"}\n\n');
          res.end();
        }, 800);
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upstreamPort = upstream.address().port;
  const logs = [];
  const bridge = new ResponsesBridge({ log: (line) => logs.push(line) });
  const port = await bridge.start();
  bridge.register("big", { baseUrl: `http://127.0.0.1:${upstreamPort}`, mode: "auto", label: "big" });
  try {
    const bigInput = "x".repeat(70_000); // >64KB ⇒ 走大请求分支
    const response = await fetch(`http://127.0.0.1:${port}/p/big/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: bigInput, stream: true }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.match(text, /ok-big/);
    assert.equal(chatHits, 0, "大请求被误判成 chat 重放了");
    assert.equal(logs.some((l) => /改用 chat/.test(l)), false, "大请求被误判成不支持 responses");
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
    delete process.env.HARNESS_BRIDGE_PROBE_IDLE_MS;
    delete process.env.HARNESS_BRIDGE_CONNECT_MS;
  }
});

/** 11-08：上游 402（余额不足）必须**原样透传**给引擎（界面据此翻中文），桥不许吞成 5xx/空流。 */
test("bridge 透传 402 余额不足（原样返回，不吞成流错误）", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  delete process.env.HARNESS_BRIDGE_PROBE_IDLE_MS;
  delete process.env.HARNESS_BRIDGE_CONNECT_MS;
  delete require.cache[require.resolve(compiled)];
  const { ResponsesBridge } = require(compiled);
  const upstream = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Insufficient Balance", type: "payment_required" } }));
    });
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("bal", { baseUrl: `http://127.0.0.1:${upstream.address().port}`, mode: "responses", label: "bal" });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/p/bal/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: "hi", stream: true }),
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(response.status, 402);
    assert.match(await response.text(), /Insufficient Balance/);
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});

/** 12-18：auto 探活「超时/断连」是瞬时失败 —— 本次可回落 chat 兜底，但⛔**不缓存降级**
 *  （resolved 保持未定，下次仍先试 responses）；否则一次抖动会把整个运行期锁死在 chat 转换
 *  （上游本来是原生 Responses 协议，用户实测「都走 chat 协议，还要转一次」）。 */
test("bridge auto 探活超时回落 chat 但不缓存降级（下次仍先试 responses）", { skip: !enabled, timeout: 30_000 }, async () => {
  process.env.HARNESS_BRIDGE_PROBE_IDLE_MS = "5000";
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve(compiled)];
  const { ResponsesBridge } = require(compiled);

  let responsesHits = 0;
  const upstream = http.createServer((req, res) => {
    if (req.url.includes("/responses")) {
      responsesHits += 1;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(""); // 响应头回了但永不吐事件 ⇒ 探活超时
      return;
    }
    if (req.url.includes("/chat/completions")) {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          id: "mock", object: "chat.completion", model: "m",
          choices: [{ index: 0, message: { role: "assistant", content: "ok-chat" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("t", { baseUrl: `http://127.0.0.1:${upstream.address().port}`, mode: "auto", label: "t" });
  const call = () => fetch(`http://127.0.0.1:${port}/p/t/responses`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "m", input: "hi", stream: true }),
    signal: AbortSignal.timeout(20_000),
  });
  try {
    const first = await call();
    assert.equal(first.status, 200);
    assert.match(await first.text(), /ok-chat/);
    assert.equal(bridge.modeOf("t"), "unknown", "超时回落 chat 被错误缓存成永久降级");
    const second = await call();
    assert.match(await second.text(), /ok-chat/);
    assert.equal(responsesHits, 2, "下一次请求没有先试 responses");
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
    delete process.env.HARNESS_BRIDGE_PROBE_IDLE_MS;
  }
});

/** 12-18：只有「上游明确不认 responses 端点」（404/405/501 等）才允许缓存降级 chat。 */
test("bridge auto 上游明确 404 才缓存降级 chat", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  delete process.env.HARNESS_BRIDGE_PROBE_IDLE_MS;
  delete process.env.HARNESS_BRIDGE_CONNECT_MS;
  delete require.cache[require.resolve(compiled)];
  const { ResponsesBridge } = require(compiled);

  let responsesHits = 0;
  const upstream = http.createServer((req, res) => {
    if (req.url.includes("/responses")) {
      responsesHits += 1;
      req.resume();
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
      return;
    }
    if (req.url.includes("/chat/completions")) {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          id: "mock", object: "chat.completion", model: "m",
          choices: [{ index: 0, message: { role: "assistant", content: "ok-chat" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  bridge.register("t404", { baseUrl: `http://127.0.0.1:${upstream.address().port}`, mode: "auto", label: "t404" });
  try {
    const first = await fetch(`http://127.0.0.1:${port}/p/t404/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: "hi", stream: true }),
      signal: AbortSignal.timeout(20_000),
    });
    assert.match(await first.text(), /ok-chat/);
    assert.equal(bridge.modeOf("t404"), "chat", "404 明确不支持后应缓存降级 chat");
    const second = await fetch(`http://127.0.0.1:${port}/p/t404/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: "hi", stream: true }),
      signal: AbortSignal.timeout(20_000),
    });
    assert.match(await second.text(), /ok-chat/);
    assert.equal(responsesHits, 1, "已缓存降级后不该再打 /responses");
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});

/** 12-18：上游已开始吐 SSE、几十秒后中途断连（ECONNRESET/aborted）——probe 路径的 up 'error' 原先只在
 *  未开流时处理，开流后**静默吞掉**，且 watchForwardIdle 的 up.once("error", clear) 把看门狗也清了
 *  ⇒ res 永不结束、引擎 5 分钟 SSE 空闲超时才报错（用户实测「上游 5 秒响应、这里几分钟没反应」）。
 *  必须：立马结束响应 + 落一行日志，让引擎当场按 stream closed 重试。 */
test("bridge 流中途上游断连：立刻结束响应（auto 探活路径，⛔ 不挂 5 分钟）", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  delete process.env.HARNESS_BRIDGE_PROBE_IDLE_MS;
  delete process.env.HARNESS_BRIDGE_CONNECT_MS;
  delete require.cache[require.resolve(compiled)];
  const { ResponsesBridge } = require(compiled);

  const upstream = http.createServer((req, res) => {
    if (req.url.includes("/responses")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('event: response.created\ndata: {"type":"response.created"}\n\n');
      setTimeout(() => { try { res.socket.destroy(); } catch { /* ignore */ } }, 150);
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const logs = [];
  const bridge = new ResponsesBridge({ log: (line) => logs.push(line) });
  const port = await bridge.start();
  bridge.register("mid", { baseUrl: `http://127.0.0.1:${upstream.address().port}`, mode: "auto", label: "mid" });
  try {
    const started = Date.now();
    const response = await fetch(`http://127.0.0.1:${port}/p/mid/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: "hi", stream: true }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    const elapsed = Date.now() - started;
    assert.match(text, /response\.created/);
    assert.ok(elapsed < 4000, `上游断连后应立刻结束响应，实际挂了 ${elapsed}ms`);
    assert.ok(logs.some((l) => /上游流中途断开/.test(l)), "流中途断连没有落日志");
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});

test("bridge 流中途上游断连：立刻结束响应（responses 透传路径，⛔ 不挂 5 分钟）", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  delete process.env.HARNESS_BRIDGE_PROBE_IDLE_MS;
  delete process.env.HARNESS_BRIDGE_CONNECT_MS;
  delete require.cache[require.resolve(compiled)];
  const { ResponsesBridge } = require(compiled);

  const upstream = http.createServer((req, res) => {
    if (req.url.includes("/responses")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('event: response.created\ndata: {"type":"response.created"}\n\n');
      setTimeout(() => { try { res.socket.destroy(); } catch { /* ignore */ } }, 150);
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const logs = [];
  const bridge = new ResponsesBridge({ log: (line) => logs.push(line) });
  const port = await bridge.start();
  bridge.register("mid2", { baseUrl: `http://127.0.0.1:${upstream.address().port}`, mode: "responses", label: "mid2" });
  try {
    const started = Date.now();
    const response = await fetch(`http://127.0.0.1:${port}/p/mid2/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "m", input: "hi", stream: true }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    const elapsed = Date.now() - started;
    assert.match(text, /response\.created/);
    assert.ok(elapsed < 4000, `上游断连后应立刻结束响应，实际挂了 ${elapsed}ms`);
    assert.ok(logs.some((l) => /上游流中途断开/.test(l)), "流中途断连没有落日志");
  } finally {
    await bridge.stop();
    await new Promise((r) => upstream.close(r));
  }
});
