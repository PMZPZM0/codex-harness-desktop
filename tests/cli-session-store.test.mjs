/**
 * CLI 直连会话渲染层状态测试（12-25）：
 *   · 会话 id 识别 / 列表映射 / 快照稳定引用；
 *   · 发送时的乐观消息 + 流式增量 + 结束后消息落定（不重复）；
 *   · 主进程广播 cli-sessions-changed 时刷新列表。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const target = new EventTarget();
const listeners = [];
let listCalls = 0;
let sendResult = { ok: true, sessionId: "cli-session:abc", text: "你好，我是 CLI" };

globalThis.window = {
  addEventListener: (type, fn) => target.addEventListener(type, fn),
  removeEventListener: (type, fn) => target.removeEventListener(type, fn),
  dispatchEvent: (event) => target.dispatchEvent(event),
  codex: {
    onHarnessEvent: (listener) => { listeners.push(listener); return () => {}; },
    listCliSessions: async () => {
      listCalls += 1;
      return { items: [{ id: "cli-session:abc", agentId: "qwen", agentName: "QwenPaw", name: "测试会话", preview: "你好", cwd: "D:/p", updatedAt: 123, messageCount: 2 }] };
    },
    readCliSession: async (id) => (id === "cli-session:stopread"
      ? {
          id: "cli-session:stopread", agentId: "claude", agentName: "Claude Code", name: "停止记录", cwd: "D:/p", createdAt: 1, updatedAt: 3,
          messages: [
            { id: "su1", role: "user", text: "跑一下", at: 10 },
            { id: "sa1", role: "assistant", text: "", at: 20, ok: true, stopped: true, thinking: "想了想", durationMs: 2400, tools: [{ id: "t1", name: "Bash", arguments: "{}", result: "ok", status: "completed", startedAt: 11, durationMs: 30 }] },
          ],
        }
      : { id: "cli-session:abc", agentId: "qwen", agentName: "QwenPaw", name: "测试会话", cwd: "D:/p", createdAt: 1, updatedAt: 2, messages: [{ id: "m1", role: "user", text: "在吗", at: 1 }, { id: "m2", role: "assistant", text: "在的", at: 2, ok: true }] }),
    sendCliSessionMessage: async () => sendResult,
    stopCliSession: async () => ({ ok: true, killed: 1 }),
  },
};

const store = await import("../src/lib/cli-session-store.mjs");

const fire = (event) => { for (const fn of listeners) fn(event); };

test("会话 id 前缀识别与列表条目映射", () => {
  assert.equal(store.isCliSessionId("cli-session:abc"), true);
  assert.equal(store.isCliSessionId("cli-session:"), false);
  assert.equal(store.isCliSessionId("0199-thread"), false);
  const mapped = store.toCliSessionThread({ id: "cli-session:abc", agentId: "qwen", agentName: "QwenPaw", name: "n", preview: "p", cwd: "D:/x", updatedAt: 10 });
  assert.equal(mapped.cliAgentId, "qwen");
  assert.equal(mapped.cliAgentName, "QwenPaw");
  assert.deepEqual(mapped.turns, []);
});

test("登记新会话后列表快照更新且引用稳定", () => {
  const first = store.registerCliSessionThread({ id: "cli-session:new1", agentId: "codex", agentName: "Codex CLI", name: "新会话", cwd: "D:/w", preview: "hi" });
  assert.equal(first?.id, "cli-session:new1");
  const snap1 = store.getCliSessionThreads();
  const snap2 = store.getCliSessionThreads();
  assert.equal(snap1, snap2);
  assert.equal(snap1[0].cliAgentName, "Codex CLI");
});

test("发送：乐观用户消息 → 流式增量 → 结束落定且不重复", async () => {
  store.registerCliSessionThread({ id: "cli-session:abc", agentId: "qwen", agentName: "QwenPaw", name: "测试会话" });
  const promise = store.sendCliSessionMessage({ sessionId: "cli-session:abc", agentId: "qwen", agentName: "QwenPaw", text: "在吗", cwd: "D:/p" });
  const during = store.getCliSessionState("cli-session:abc");
  assert.equal(during.running, true);
  assert.equal(during.messages.at(-1).role, "user");
  fire({ type: "cli-session-live", phase: "delta", sessionId: "cli-session:abc", text: "你好，" });
  fire({ type: "cli-session-live", phase: "delta", sessionId: "cli-session:abc", text: "我是 CLI" });
  assert.equal(store.getCliSessionState("cli-session:abc").liveText, "你好，我是 CLI");
  fire({ type: "cli-session-live", phase: "finished", sessionId: "cli-session:abc", ok: true, text: "你好，我是 CLI" });
  const res = await promise;
  assert.equal(res.ok, true);
  const after = store.getCliSessionState("cli-session:abc");
  assert.equal(after.running, false);
  assert.equal(after.liveText, "");
  assert.equal(after.messages.filter((m) => m.role === "assistant").length, 1);
  assert.equal(after.messages.at(-1).text, "你好，我是 CLI");
});

test("读取存档与列表刷新广播", async () => {
  const loaded = await store.ensureCliSessionLoaded("cli-session:read1");
  assert.equal(loaded.loaded, true);
  assert.equal(loaded.messages.length, 2);
  assert.equal(loaded.messages[1].text, "在的");
  const before = listCalls;
  fire({ type: "cli-sessions-changed" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(listCalls > before);
  assert.equal(store.getCliSessionThreads()[0].name, "测试会话");
});

test("切换智能体过滤：只列当前智能体自己的会话（运行中也不跨智能体显示）", () => {
  const engine = [{ id: "engine-run" }, { id: "engine-idle" }];
  const cli = [
    { id: "cli-session:run", cliAgentId: "qwen", cliAgentName: "QwenPaw" },
    { id: "cli-session:idle", cliAgentId: "qwen", cliAgentName: "QwenPaw" },
    { id: "cli-session:other", cliAgentId: "codex", cliAgentName: "Codex CLI" },
  ];
  const running = new Set(["engine-run", "cli-session:run"]);
  const isRunning = (id) => running.has(id);
  // 选中某 CLI：只列它自己的会话（不混入引擎会话，也不混入别家 CLI 会话）
  const underCli = store.filterThreadsForAgent({ engineThreads: engine, cliThreads: cli, activeAgent: { kind: "cli", id: "qwen", name: "QwenPaw" }, isRunning });
  assert.deepEqual(underCli.map((t) => t.id), ["cli-session:run", "cli-session:idle"]);
  // 选中内置主智能体：只列引擎会话（运行中的 CLI 会话留在它自己的智能体名下）
  const underDefault = store.filterThreadsForAgent({ engineThreads: engine, cliThreads: cli, activeAgent: { kind: "default" }, isRunning });
  assert.deepEqual(underDefault.map((t) => t.id), ["engine-run", "engine-idle"]);
});

test("CLI 消息转原生回合：每条用户消息起回合，assistant 并入；运行中带流式增量", () => {
  const turns = store.buildCliConversationTurns({
    messages: [
      { id: "u1", role: "user", text: "哈喽", at: 10 },
      { id: "a1", role: "assistant", text: "你好", at: 20 },
      { id: "u2", role: "user", text: "你是谁", at: 30 },
    ],
    running: true,
    liveText: "我是",
  });
  assert.equal(turns.length, 2);
  const [t1, t2] = turns;
  assert.equal(t1.status, "completed");
  assert.equal(t1.items[0].type, "userMessage");
  assert.equal(t1.items[0].content[0].text, "哈喽");
  assert.equal(t1.items[1].type, "agentMessage");
  assert.equal(t1.items[1].text, "你好");
  assert.equal(t2.status, "inProgress");
  assert.equal(t2.items.at(-1).type, "agentMessage");
  assert.equal(t2.items.at(-1).text, "我是");
  assert.equal(t2.items.at(-1).status, "inProgress");
  // 没有流式文本时运行中回合只保留用户消息（不造空 agentMessage）
  const quiet = store.buildCliConversationTurns({ messages: [{ id: "u3", role: "user", text: "在吗", at: 1 }], running: true, liveText: "" });
  assert.equal(quiet[0].status, "inProgress");
  assert.equal(quiet[0].items.length, 1);
  // 结束后回到 completed
  const done = store.buildCliConversationTurns({ messages: [{ id: "u3", role: "user", text: "在吗", at: 1 }, { id: "a3", role: "assistant", text: "在", at: 2 }], running: false });
  assert.equal(done[0].status, "completed");
  assert.equal(done[0].items.at(-1).text, "在");
});

test("实时进度：progress 事件更新 progressText，结束后清空", async () => {
  const id = "cli-session:prog";
  const p = store.sendCliSessionMessage({ sessionId: id, agentId: "qwen", agentName: "QwenPaw", text: "跑个工具", cwd: "" });
  fire({ type: "cli-session-live", phase: "progress", sessionId: id, text: "正在使用工具 Bash" });
  assert.equal(store.getCliSessionState(id).progressText, "正在使用工具 Bash");
  fire({ type: "cli-session-live", phase: "finished", sessionId: id, ok: true, text: "完成" });
  await p;
  const s = store.getCliSessionState(id);
  assert.equal(s.progressText, "");
  assert.equal(s.running, false);
});

test("派活回执（phase=receipt）不打断运行中的父会话：只追加回执消息，重复回执只记一次", () => {
  store.subscribeCliSession(() => {});
  const id = "cli-session:receipt1";
  fire({ type: "cli-session-live", phase: "started", sessionId: id, at: Date.now() });
  fire({ type: "cli-session-live", phase: "delta", sessionId: id, text: "父会话正在输出" });
  fire({ type: "cli-session-live", phase: "receipt", sessionId: id, ok: true, text: "【派发回执】QwenPaw · 子会话「子任务」", at: 500 });
  const s = store.getCliSessionState(id);
  assert.equal(s.running, true, "回执到达不等于父会话本轮结束");
  assert.equal(s.liveText, "父会话正在输出", "流式正文不能被回执清空");
  assert.equal(s.messages.at(-1).role, "assistant");
  assert.match(s.messages.at(-1).text, /派发回执/);
  fire({ type: "cli-session-live", phase: "receipt", sessionId: id, ok: true, text: "【派发回执】QwenPaw · 子会话「子任务」", at: 600 });
  assert.equal(store.getCliSessionState(id).messages.filter((m) => /派发回执/.test(m.text)).length, 1);
  // 父会话自己的回合收尾仍然正常落定
  fire({ type: "cli-session-live", phase: "finished", sessionId: id, ok: true, text: "父会话最终回复", at: 700 });
  const done = store.getCliSessionState(id);
  assert.equal(done.running, false);
  assert.equal(done.liveText, "");
  assert.equal(done.messages.at(-1).text, "父会话最终回复");
});

test("回执到达空闲会话：追加消息且不改运行态", () => {
  const id = "cli-session:idle9";
  fire({ type: "cli-session-live", phase: "receipt", sessionId: id, ok: true, text: "【派发回执】Codex CLI · 子会话「X」", at: 800 });
  const s = store.getCliSessionState(id);
  assert.equal(s.running, false);
  assert.equal(s.messages.at(-1).text.includes("派发回执"), true);
});

test("钉顶判定（12-25 审查 low）：只有刚追加用户消息 / 新会话首条发送才钉；打开单条用户消息的历史会话不钉", () => {
  const base = { threadId: "cli-session:t1", len: 1, lastRole: "user" };
  /* 本会话追加一条用户消息 ⇒ 钉 */
  assert.equal(store.shouldPinCliAnchor({ ...base, prevThreadId: "cli-session:t1", prevLen: 0, running: true }), true);
  /* 新建会话首条发送：组件首次挂载（prev ""）且乐观态 running=true ⇒ 钉 */
  assert.equal(store.shouldPinCliAnchor({ ...base, prevThreadId: "", prevLen: 0, running: true }), true);
  /* ⛔ 打开只有一条用户消息的历史会话（首挂载但未运行）⇒ 不钉，走贴底 */
  assert.equal(store.shouldPinCliAnchor({ ...base, prevThreadId: "", prevLen: 0, running: false }), false);
  /* 切会话加载历史（prev 是别的会话，len 跳跃）⇒ 不钉 */
  assert.equal(store.shouldPinCliAnchor({ ...base, len: 2, prevThreadId: "cli-session:other", prevLen: 5, running: false }), false);
  /* 追加的是助手消息 ⇒ 不钉 */
  assert.equal(store.shouldPinCliAnchor({ ...base, lastRole: "assistant", prevThreadId: "cli-session:t1", prevLen: 0, running: false }), false);
  /* 同一会话运行态变化（len 未 +1）⇒ 不重复钉 */
  assert.equal(store.shouldPinCliAnchor({ ...base, prevThreadId: "cli-session:t1", prevLen: 1, running: true }), false);
  /* 缺参数/空 threadId ⇒ 不钉 */
  assert.equal(store.shouldPinCliAnchor({}), false);
  assert.equal(store.shouldPinCliAnchor(), false);
});

test("切换智能体后对话框跟着换（12-25 用户令）：切到该智能体最近会话 / 没有则回欢迎页 / 已属于它则保持", () => {
  const cliThreads = [
    { id: "cli-session:a", cliAgentId: "qwen", updatedAt: 5 },
    { id: "cli-session:b", cliAgentId: "qwen", updatedAt: 9 },
    { id: "cli-session:c", cliAgentId: "codex", updatedAt: 99 },
  ];
  const engineThreads = [
    { id: "engine-1", updatedAt: 3 },
    { id: "engine-2", updatedAt: 8 },
    { id: "cli-session:c", updatedAt: 99 },
  ];
  const qwen = { kind: "cli", id: "qwen", name: "QwenPaw" };
  /* 从引擎会话切到 QwenPaw ⇒ 切到它最近（updatedAt 最大）的会话，不碰别的智能体更新的会话 */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: qwen, currentThreadId: "engine-1", engineThreads, cliThreads }), { keep: false, threadId: "cli-session:b" });
  /* 当前已经是 QwenPaw 的会话 ⇒ 保持 */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: qwen, currentThreadId: "cli-session:b", engineThreads, cliThreads }), { keep: true, threadId: "cli-session:b" });
  /* 该智能体还没有会话 ⇒ threadId 空（调用方回欢迎页新建） */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "cli", id: "aider", name: "Aider" }, currentThreadId: "engine-1", engineThreads, cliThreads }), { keep: false, threadId: "" });
  /* 从 CLI 会话切回内置主智能体 ⇒ 切到最近引擎会话（排除 cli-session: 条目） */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "default" }, currentThreadId: "cli-session:b", engineThreads, cliThreads }), { keep: false, threadId: "engine-2" });
  /* 当前已是引擎会话 ⇒ 保持 */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "default" }, currentThreadId: "engine-1", engineThreads, cliThreads }), { keep: true, threadId: "engine-1" });
  /* 欢迎页（没有打开会话）⇒ 保持不动 */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: qwen, currentThreadId: "", engineThreads, cliThreads }), { keep: true, threadId: "" });
  /* 没有任何引擎会话 ⇒ threadId 空 */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "default" }, currentThreadId: "cli-session:b", engineThreads: [], cliThreads }), { keep: false, threadId: "" });
});

test("内置主智能体 vs 新建智能体预设（Codex 引擎）会话归属：切换智能体后对话框跟着切 + 列表隔离（12-29 复发修复）", () => {
  const prevStorage = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
  try {
    mem.set("thread-agent-map-v1", JSON.stringify({
      "engine-zhiwei": { kind: "agent", id: "agent:zhiwei", name: "知微", engineCliId: "", agentType: "codex" },
    }));
    const engineThreads = [
      { id: "engine-zhiwei", updatedAt: 99 },
      { id: "engine-old", updatedAt: 10 },
      { id: "engine-new", updatedAt: 20 },
      { id: "cli-session:x", updatedAt: 200 },
    ];
    const zhiwei = { kind: "agent", id: "agent:zhiwei", name: "知微", engineCliId: "" };
    const other = { kind: "agent", id: "agent:other", name: "其它", engineCliId: "" };
    /* 默认智能体列表排除绑定到预设的引擎会话（知微的会话不混进默认列表） */
    assert.deepEqual(store.filterThreadsForAgent({ engineThreads, cliThreads: [], activeAgent: { kind: "default" } }).map((t) => t.id), ["engine-old", "engine-new"]);
    /* 切回默认：当前停在知微的会话 ⇒ 必须切到默认最近会话（旧实现误判为 keep ⇒ 对话框不跟着切） */
    assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "default" }, currentThreadId: "engine-zhiwei", engineThreads, cliThreads: [] }), { keep: false, threadId: "engine-new" });
    /* 当前已是默认自己的会话 ⇒ 保持 */
    assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "default" }, currentThreadId: "engine-old", engineThreads, cliThreads: [] }), { keep: true, threadId: "engine-old" });
    /* 默认没有自己的会话 ⇒ 空（回欢迎页），不留在知微的会话里 */
    assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "default" }, currentThreadId: "engine-zhiwei", engineThreads: [{ id: "engine-zhiwei", updatedAt: 99 }], cliThreads: [] }), { keep: false, threadId: "" });
    /* 切到知微 ⇒ 最近的知微会话；两个预设之间切换（目标没有会话）⇒ 不保持 */
    assert.deepEqual(store.pickThreadForAgent({ activeAgent: zhiwei, currentThreadId: "engine-old", engineThreads, cliThreads: [] }), { keep: false, threadId: "engine-zhiwei" });
    assert.deepEqual(store.pickThreadForAgent({ activeAgent: other, currentThreadId: "engine-zhiwei", engineThreads, cliThreads: [] }), { keep: false, threadId: "" });
    /* 预设列表只含归属它的会话（不带出默认会话 / 别的预设） */
    assert.deepEqual(store.filterThreadsForAgent({ engineThreads, cliThreads: [], activeAgent: zhiwei }).map((t) => t.id), ["engine-zhiwei"]);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test("新建智能体（CLI 引擎型）：会话按归属预设过滤/切换（customAgentId）", () => {
  const cliThreads = [
    { id: "cli-session:q1", cliAgentId: "qwenpaw", customAgentId: "agent:1", updatedAt: 5 },
    { id: "cli-session:q2", cliAgentId: "qwenpaw", customAgentId: "agent:2", updatedAt: 9 },
    { id: "cli-session:q3", cliAgentId: "qwenpaw", updatedAt: 20 },
  ];
  const agent1 = { kind: "agent", id: "agent:1", name: "小Q", engineCliId: "qwenpaw" };
  const agent2 = { kind: "agent", id: "agent:2", name: "小P", engineCliId: "qwenpaw" };
  /* 只列归属该预设的 CLI 会话（同一 CLI 引擎下不同预设的会话互不混） */
  assert.deepEqual(store.filterThreadsForAgent({ engineThreads: [{ id: "engine-1" }], cliThreads, activeAgent: agent1 }).map((t) => t.id), ["cli-session:q1"]);
  assert.deepEqual(store.filterThreadsForAgent({ engineThreads: [{ id: "engine-1" }], cliThreads, activeAgent: agent2 }).map((t) => t.id), ["cli-session:q2"]);
  /* 切换后对话框跟随：选到该预设最近（= 唯一）的会话；别的预设/别的引擎会话不抢 */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: agent1, currentThreadId: "cli-session:q2", engineThreads: [], cliThreads }), { keep: false, threadId: "cli-session:q1" });
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: agent1, currentThreadId: "cli-session:q1", engineThreads: [], cliThreads }), { keep: true, threadId: "cli-session:q1" });
  /* 还没有会话的预设 ⇒ 空（回欢迎页） */
  assert.deepEqual(store.pickThreadForAgent({ activeAgent: { kind: "agent", id: "agent:9", name: "新", engineCliId: "qwenpaw" }, currentThreadId: "cli-session:q1", engineThreads: [], cliThreads }), { keep: false, threadId: "" });
  /* 原有 CLI 智能体路径不变：按引擎 id 列出它的全部会话 */
  assert.deepEqual(store.filterThreadsForAgent({ engineThreads: [], cliThreads, activeAgent: { kind: "cli", id: "qwenpaw", name: "QwenPaw" } }).map((t) => t.id), ["cli-session:q1", "cli-session:q2", "cli-session:q3"]);
});

test("工具与思考事件：实时进 liveTools/liveThinking，落定进存档并产出与 Codex 同形的过程项（工具卡/折叠/耗时）", async () => {
  const id = "cli-session:tools";
  const tool = { id: "t1", name: "Bash", arguments: "{\"command\":\"ls\"}", result: "a.txt", status: "completed", startedAt: 110, durationMs: 25 };
  sendResult = { ok: true, sessionId: id, text: "结果来了", tools: [tool], thinking: "先想一想", durationMs: 90 };
  const p = store.sendCliSessionMessage({ sessionId: id, agentId: "qwen", agentName: "QwenPaw", text: "查资料", cwd: "" });
  fire({ type: "cli-session-live", phase: "started", sessionId: id, at: 100 });
  fire({ type: "cli-session-live", phase: "thinking", sessionId: id, text: "先想一想" });
  fire({ type: "cli-session-live", phase: "tool", sessionId: id, tool: { id: "t1", name: "Bash", arguments: "{\"command\":\"ls\"}", status: "running", startedAt: 110 } });
  fire({ type: "cli-session-live", phase: "tool", sessionId: id, tool });
  const mid = store.getCliSessionState(id);
  assert.equal(mid.liveThinking, "先想一想");
  assert.equal(mid.liveTools.length, 1);
  assert.equal(mid.liveTools[0].status, "completed");
  const liveTurns = store.buildCliConversationTurns({ messages: mid.messages, running: true, liveText: "", liveTools: mid.liveTools, liveThinking: mid.liveThinking });
  const liveItems = liveTurns.at(-1).items;
  assert.deepEqual(liveItems.map((item) => item.type), ["userMessage", "reasoning", "dynamicToolCall"]);
  assert.equal(liveItems[1].content[0], "先想一想");
  assert.equal(liveItems[2].origin, "cli");
  assert.equal(liveItems[2].tool, "Bash");
  assert.equal(liveItems[2].arguments.command, "ls");
  assert.equal(liveItems[2].progress, "a.txt");
  assert.equal(liveItems[2].status, "completed");
  fire({ type: "cli-session-live", phase: "finished", sessionId: id, ok: true, text: "结果来了", at: 200, tools: [tool], thinking: "先想一想", durationMs: 90 });
  await p;
  const after = store.getCliSessionState(id);
  assert.equal(after.liveTools.length, 0);
  assert.equal(after.liveThinking, "");
  const msg = after.messages.at(-1);
  assert.equal(msg.text, "结果来了");
  assert.equal(msg.tools.length, 1);
  assert.equal(msg.thinking, "先想一想");
  assert.equal(msg.durationMs, 90);
  const turns = store.buildCliConversationTurns({ messages: after.messages, running: false });
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0].items.map((item) => item.type), ["userMessage", "reasoning", "dynamicToolCall", "agentMessage"]);
  assert.equal(turns[0].status, "completed");
  assert.equal(turns[0].durationMs, 90);
  /* 老存档（无 tools/thinking/durationMs）照旧：只有 userMessage + agentMessage，耗时回落时间差 */
  const legacy = store.buildCliConversationTurns({ messages: [{ id: "u9", role: "user", text: "问", at: 100 }, { id: "a9", role: "assistant", text: "答", at: 160 }], running: false });
  assert.deepEqual(legacy[0].items.map((item) => item.type), ["userMessage", "agentMessage"]);
  assert.equal(legacy[0].durationMs, 60);
  sendResult = { ok: true, sessionId: "cli-session:abc", text: "你好，我是 CLI" };
});

test("停止保留运行记录（12-26）：stopped 事件落 stopped 消息（工具/思考/耗时保留，无正文也记），回合还原停止标记", async () => {
  const id = "cli-session:stop1";
  const tool = { id: "t1", name: "Bash", arguments: "{\"command\":\"ls\"}", result: "a.txt", status: "completed", startedAt: 110, durationMs: 25 };
  sendResult = { ok: true, sessionId: id, text: "", stopped: true, tools: [tool], thinking: "想了想", durationMs: 2400 };
  const p = store.sendCliSessionMessage({ sessionId: id, agentId: "claude", agentName: "Claude Code", text: "跑个任务", cwd: "" });
  const turnId = store.cliTurnIdForSession(id);
  assert.match(turnId, /^cli-turn-u-/, "停止标记与 buildCliConversationTurns 的回合 id 同源");
  fire({ type: "cli-session-live", phase: "started", sessionId: id, at: 100 });
  fire({ type: "cli-session-live", phase: "thinking", sessionId: id, text: "想了想" });
  fire({ type: "cli-session-live", phase: "tool", sessionId: id, tool });
  fire({ type: "cli-session-live", phase: "finished", sessionId: id, ok: true, stopped: true, text: "", at: 999, tools: [tool], thinking: "想了想", durationMs: 2400 });
  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(res.stopped, true);
  const after = store.getCliSessionState(id);
  assert.equal(after.running, false);
  const last = after.messages.at(-1);
  assert.equal(last.role, "assistant");
  assert.equal(last.stopped, true, "停止标记必须落到消息（刷新/重载后还在）");
  assert.equal(last.text, "");
  assert.equal(last.tools.length, 1, "停止不能丢工具过程记录");
  assert.equal(last.thinking, "想了想", "停止不能丢思考过程记录");
  assert.equal(last.durationMs, 2400);
  assert.equal(after.messages.filter((m) => m.role === "assistant").length, 1, "finished 事件与发送回包不重复追加");

  const turns = store.buildCliConversationTurns({ messages: after.messages, running: false });
  const turn = turns.at(-1);
  assert.equal(turn.status, "interrupted");
  assert.equal(turn.interruptedAt, 999, "重载后仍能显示「用户已停止」");
  assert.equal(turn.stoppedElapsed, 2);
  assert.equal(turn.durationMs, 2400);
  assert.deepEqual(turn.items.map((item) => item.type), ["userMessage", "reasoning", "dynamicToolCall", "agentMessage"]);
  assert.equal(turn.items[1].content[0], "想了想");
  assert.equal(turn.items[2].tool, "Bash");
  assert.equal(turn.items[3].text, "");
  sendResult = { ok: true, sessionId: "cli-session:abc", text: "你好，我是 CLI" };
});

test("停止保留部分正文：已流出的文字不丢，回合仍带停止标记；老存档「（已停止）」兼容成停止块", () => {
  const partial = store.buildCliConversationTurns({
    messages: [
      { id: "u1", role: "user", text: "写个长回答", at: 10 },
      { id: "a1", role: "assistant", text: "我已经写到一半", at: 55, ok: true, stopped: true, durationMs: 3000 },
    ],
    running: false,
  });
  const turn = partial[0];
  assert.equal(turn.status, "interrupted");
  assert.equal(turn.interruptedAt, 55);
  assert.equal(turn.stoppedElapsed, 3);
  assert.equal(turn.items.at(-1).type, "agentMessage");
  assert.equal(turn.items.at(-1).text, "我已经写到一半", "停止前已经输出的正文必须保留");

  /* 12-26 之前的存档把停止写成「（已停止）」正文 ⇒ 渲染成停止块而不是一条普通回复 */
  const legacy = store.buildCliConversationTurns({
    messages: [{ id: "u2", role: "user", text: "跑", at: 20 }, { id: "a2", role: "assistant", text: "（已停止）", at: 40 }],
    running: false,
  });
  assert.equal(legacy[0].status, "interrupted");
  assert.equal(legacy[0].interruptedAt, 40);
  assert.equal(legacy[0].items.at(-1).text, "");
});

test("停止接口返回回执（成功/失败都能给界面反馈）；读取存档保留 stopped 标记", async () => {
  assert.deepEqual(await store.stopCliSessionRun("cli-session:abc"), { ok: true, killed: 1, error: "" });
  const loaded = await store.ensureCliSessionLoaded("cli-session:stopread");
  const msg = loaded.messages.at(-1);
  assert.equal(msg.role, "assistant");
  assert.equal(msg.stopped, true);
  assert.equal(msg.text, "");
  assert.equal(msg.durationMs, 2400);
  const turn = store.buildCliConversationTurns({ messages: loaded.messages, running: false }).at(-1);
  assert.equal(turn.status, "interrupted");
  assert.equal(turn.interruptedAt, 20);
});
