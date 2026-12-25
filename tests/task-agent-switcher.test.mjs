import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  bindThreadAgent,
  fallbackAgent,
  getActiveTaskAgent,
  getThreadAgent,
  normalizeTaskAgent,
  setActiveTaskAgent,
  taskAgentInstruction,
  taskAgentNoticeForThread,
  THREAD_AGENT_KEY,
  _resetTaskAgentCacheForTest,
} from "../src/lib/task-agent-store.mjs";
import { formatInlineNotice } from "../src/lib/inline-notices.mjs";

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
  };
}

test("normalizeTaskAgent：缺省/脏值一律回落 default，cli 需 id", () => {
  assert.deepEqual(normalizeTaskAgent(null), { kind: "default" });
  assert.deepEqual(normalizeTaskAgent({ kind: "whatever" }), { kind: "default" });
  assert.deepEqual(normalizeTaskAgent({ kind: "cli" }), { kind: "default" });
  assert.deepEqual(normalizeTaskAgent({ kind: "cli", id: "builtin-claude-code", name: "Claude Code", bin: "claude" }),
    { kind: "cli", id: "builtin-claude-code", name: "Claude Code", bin: "claude" });
});

test("切换只改「新任务默认」；已有会话没绑定就不受影响", () => {
  _resetTaskAgentCacheForTest();
  globalThis.localStorage = fakeStorage();
  try {
    const first = getActiveTaskAgent();
    assert.equal(getActiveTaskAgent(), first, "getSnapshot 必须返回稳定引用（否则 React #185 无限重渲染）");
    assert.deepEqual(first, { kind: "default" });
    setActiveTaskAgent({ kind: "cli", id: "builtin-claude-code", name: "Claude Code", bin: "claude" });
    assert.equal(getActiveTaskAgent().id, "builtin-claude-code");
    // 新任务（无 threadId）用当前选择；已有未绑定会话不受切换影响
    assert.match(taskAgentNoticeForThread("", undefined), /Claude Code/);
    assert.equal(taskAgentNoticeForThread("thread-old", undefined), "");
    // 绑定后按会话归属走（与当前顶栏选择解耦）
    assert.equal(bindThreadAgent("thread-a", getActiveTaskAgent()), true);
    assert.equal(bindThreadAgent("thread-a", { kind: "cli", id: "other", name: "Other" }), false, "已绑定不覆盖");
    setActiveTaskAgent({ kind: "default" });
    const notice = taskAgentNoticeForThread("thread-a", undefined);
    assert.match(notice, /Claude Code/);
    assert.match(notice, /agent_invoke/);
    assert.match(notice, /"cli"/);
    assert.equal(getThreadAgent("thread-b"), null);
    assert.notEqual(localStorage.getItem(THREAD_AGENT_KEY), null);
  } finally { delete globalThis.localStorage; }
});

test("回落：选中的 CLI 停用/卸载/删除 ⇒ default；仍可用则保留", () => {
  const active = { kind: "cli", id: "a", name: "A", bin: "a" };
  assert.deepEqual(fallbackAgent(active, [{ id: "a", installed: true }]), { kind: "cli", id: "a", name: "A", bin: "a" });
  assert.deepEqual(fallbackAgent(active, [{ id: "a", installed: false }]), { kind: "default" });
  assert.deepEqual(fallbackAgent(active, []), { kind: "default" });
  assert.deepEqual(fallbackAgent({ kind: "default" }, []), { kind: "default" });
});

test("隐藏指令只给 CLI 任务，default 为空串，包裹后走既有 harness-notice 剥离格式", () => {
  assert.equal(taskAgentInstruction({ kind: "default" }), "");
  const text = taskAgentInstruction({ kind: "cli", id: "x", name: "Gemini CLI", bin: "gemini" });
  assert.match(text, /Gemini CLI/);
  assert.match(text, /agent_invoke/);
  assert.match(text, /未安装、未登录/);
  const wrapped = formatInlineNotice(text);
  assert.ok(wrapped.includes("<!--harness-notice-->"));
  assert.ok(wrapped.includes("<!--/harness-notice-->"));
});

test("接线：侧栏切换器在新建任务上方；send 注入并绑定；会话行显示徽标", () => {
  const sidebar = fs.readFileSync("src/features/app-view/AppView/01-sidebar-shell.tsx", "utf8");
  const iSwitcher = sidebar.indexOf("<TaskAgentSwitcher");
  const iNewTask = sidebar.indexOf("新建任务</span>");
  assert.ok(iSwitcher > 0 && iNewTask > 0 && iSwitcher < iNewTask, "切换器必须在新建任务上方");
  assert.match(sidebar, /onNotice=\{\(title, detail\) => showToast\(title, detail\)\}/);

  const send = fs.readFileSync("src/features/app-state/parts/part08/02-seg/send.tsx", "utf8");
  assert.match(send, /taskAgentNoticeForThread\(String\(bag\.thread\?\.id \?\? ""\)\)/);
  assert.match(send, /bindThreadAgent\(active\.id, getActiveTaskAgent\(\)\)/);

  const panel = fs.readFileSync("src/features/agent-switcher/TaskAgentSwitcher.tsx", "utf8");
  assert.match(panel, /listDispatchCatalog/);
  assert.match(panel, /AppSelect/);
  assert.match(panel, /fallbackAgent/);
  assert.match(panel, /当前智能体/);
  assert.match(panel, /当前会话保持不变/);

  const rows = fs.readFileSync("src/features/app-state/parts/part02/02-goal-browser-notice/01-goal-review-file-browser/02-thread-attention-rows.tsx", "utf8");
  assert.match(rows, /getThreadAgent\(entry\.id\)/);
  assert.match(rows, /任务智能体：/);
});
