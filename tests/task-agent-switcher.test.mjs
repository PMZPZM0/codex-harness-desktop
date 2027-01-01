import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  bindThreadAgent,
  fallbackAgent,
  fallbackDecisionAfterCatalog,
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

test("回落决策：目录拉取失败不得把用户选中的智能体重置为默认（12-25 审查 medium 回归）", () => {
  const active = { kind: "cli", id: "a", name: "A", bin: "a" };
  /* 关键场景：IPC 瞬态失败 ⇒ availableCli=[] 且 loadOk=false ⇒ 不回落（保持用户选择） */
  assert.deepEqual(fallbackDecisionAfterCatalog({ loadOk: false, active, availableCli: [] }), { fallback: false, reason: "catalog-unavailable" });
  assert.deepEqual(fallbackDecisionAfterCatalog({ loadOk: false, active, availableCli: [{ id: "a", installed: true }] }), { fallback: false, reason: "catalog-unavailable" });
  /* 目录确实加载成功且里面没有它（或未安装）⇒ 才回落 */
  assert.deepEqual(fallbackDecisionAfterCatalog({ loadOk: true, active, availableCli: [] }), { fallback: true, reason: "missing" });
  assert.deepEqual(fallbackDecisionAfterCatalog({ loadOk: true, active, availableCli: [{ id: "a", installed: false }] }), { fallback: true, reason: "missing" });
  /* 仍在目录里且已安装 ⇒ 保留 */
  assert.deepEqual(fallbackDecisionAfterCatalog({ loadOk: true, active, availableCli: [{ id: "a", installed: true }] }), { fallback: false, reason: "ok" });
  /* 内置主智能体不需要回落 */
  assert.deepEqual(fallbackDecisionAfterCatalog({ loadOk: true, active: { kind: "default" }, availableCli: [] }), { fallback: false, reason: "not-cli" });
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

test("接线：侧栏切换器在新建任务上方；send 注入并绑定；会话行不再打智能体标签；菜单单行+头像", () => {
  const sidebar = fs.readFileSync("src/features/app-view/AppView/01-sidebar-shell.tsx", "utf8");
  const iSwitcher = sidebar.indexOf("<TaskAgentSwitcher");
  const iNewTask = sidebar.indexOf("新建任务</span>");
  assert.ok(iSwitcher > 0 && iNewTask > 0 && iSwitcher < iNewTask, "切换器必须在新建任务上方");
  assert.match(sidebar, /onNotice=\{\(title, detail\) => showToast\(title, detail\)\}/);
  /* 12-25 用户令：切换智能体对话框内容跟着变 —— 侧栏在切换时按 pickThreadForAgent 决定开哪个会话或回欢迎页 */
  assert.match(sidebar, /pickThreadForAgent\(/);
  assert.match(sidebar, /void openThread\(target\.threadId\)/);
  assert.match(sidebar, /else startNewThread\(\)/);

  const send = fs.readFileSync("src/features/app-state/parts/part08/02-seg/send.tsx", "utf8");
  /* 12-31 智能体人格：send 实时从预设目录补全 persona 后调 taskAgentInstruction；兜底仍走 taskAgentNoticeForThread */
  assert.match(send, /taskAgentInstruction\(\{/);
  assert.match(send, /getAgentPresetsState\(\)\.items\.find/);
  assert.match(send, /taskAgentNoticeForThread\(tid\)/);
  assert.match(send, /bindThreadAgent\(active\.id, getActiveTaskAgent\(\)\)/);

  const panel = fs.readFileSync("src/features/agent-switcher/TaskAgentSwitcher.tsx", "utf8");
  assert.match(panel, /listDispatchCatalog/);
  assert.match(panel, /fallbackDecisionAfterCatalog/);
  assert.match(panel, /onHarnessEvent/);
  assert.match(panel, /setLoaded\(true\)/);
  /* 12-25 审查 medium 回归：loadCatalog 的 catch 分支里**不得**清空列表或标记已加载 ——
     否则一次瞬态失败就会触发回落，把用户选中的 CLI 智能体重置成默认并持久化。 */
  const iCatch = panel.indexOf("} catch {");
  const iEnd = panel.indexOf("}, []);", iCatch);
  const catchBlock = iCatch > 0 && iEnd > iCatch ? panel.slice(iCatch, iEnd) : "";
  assert.ok(catchBlock.length > 0, "找不到 loadCatalog 的 catch 分支（断言锚点需随实现更新）");
  assert.ok(!/setClis\(\[\]\)|setLoaded\(true\)/.test(catchBlock), "目录拉取失败时不得清空列表/置 loaded（会误触发回落重置用户选择）");

  /* 12-26 用户令：切换智能体都是不同的对话，会话行不刻意打智能体标签（原来渲染 QwenPaw 徽标）。 */
  const rows = fs.readFileSync("src/features/app-state/parts/part02/02-goal-browser-notice/01-goal-review-file-browser/02-thread-attention-rows.tsx", "utf8");
  assert.ok(!/任务智能体：/.test(rows) && !/rowTaskAgent/.test(rows));
  assert.ok(!/getThreadAgent\(entry\.id\)/.test(rows));
  /* 12-26 用户令：默认项写「Codex（默认）」，CLI 项单行「名字 CLI」；头像与 CLI 智能体界面同源，触发行头像随当前智能体。 */
  assert.match(panel, /Codex（默认）/);
  assert.match(panel, /cliLineLabel/);
  assert.match(panel, /AgentAvatar/);
  assert.ok(!/内置主智能体 · 引擎直接执行/.test(panel));
  assert.ok(!/CLI 直接执行/.test(panel));
  assert.match(sidebar, /<TaskAgentSwitcher/);
});

test("默认智能体头像与用户中心 Codex 头像同步（CodexAvatar，不再固定 subagent seed）", () => {
  const panel = fs.readFileSync("src/features/agent-switcher/TaskAgentSwitcher.tsx", "utf8");
  assert.match(panel, /import \{ CodexAvatar \} from "\.\.\/\.\.\/components\/CodexAvatar"/);
  assert.match(panel, /<CodexAvatar size=\{26\} \/>/);
  assert.match(panel, /<CodexAvatar size=\{24\} \/>/);
  assert.ok(!/seed=\{DEFAULT_AVATAR_SEED\}/.test(panel));
});
