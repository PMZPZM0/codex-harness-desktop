/**
 * CLI 直连会话的渲染层状态（12-25）。
 *
 * 语义：会话 id 以 `cli-session:` 开头 ⇒ 由本地 CLI 进程直接执行（主进程 electron/cli-sessions.ts 落盘），
 * 不走引擎回合、不经主智能体转派。本模块负责：
 *   · 侧栏会话列表（来自 cliagents:session-list，合并进既有会话列表并按当前智能体过滤）；
 *   · 单个会话的消息状态（打开时读存档、运行中逐块收流式增量、结束后落定）；
 *   · 订阅主进程广播 cli-session-live / cli-sessions-changed。
 * ⛔ useSyncExternalStore 的快照必须是稳定引用：状态对象只在变更时整体替换。
 */
import { getThreadAgent } from "./task-agent-store.mjs";

export const CLI_SESSION_PREFIX = "cli-session:";
const EVENT = "harness:cli-session-change";

/** @type {{ threads: any[], sessions: Map<string, any>, wired: boolean, loadedOnce: boolean }} */
const store = { threads: [], sessions: new Map(), wired: false, loadedOnce: false };

function emit() {
  try { if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") window.dispatchEvent(new Event(EVENT)); } catch { /* 无 window */ }
}

/** 判断某个 id 是否属于本地 CLI 直连会话。 */
export function isCliSessionId(id) {
  return String(id ?? "").startsWith(CLI_SESSION_PREFIX) && String(id).length > CLI_SESSION_PREFIX.length;
}

function emptyState() {
  return { loaded: false, running: false, liveText: "", progressText: "", liveTools: [], liveThinking: "", messages: [], tokenUsage: null };
}

/** 01-01：CLI 会话的 token 用量（主进程 cli-sessions.ts 存的 record.tokenUsage / finished 事件带的）——容错归一，脏值返回 null。 */
function normalizeCliTokenUsage(raw) {
  if (!raw || typeof raw !== "object" || !raw.last || typeof raw.last !== "object") return null;
  const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
  const last = {
    inputTokens: n(raw.last.inputTokens),
    cachedInputTokens: n(raw.last.cachedInputTokens),
    outputTokens: n(raw.last.outputTokens),
    totalTokens: n(raw.last.totalTokens),
  };
  if (!last.inputTokens && !last.outputTokens && !last.totalTokens) return null;
  const win = Number(raw.modelContextWindow);
  const totalRaw = raw.total && typeof raw.total === "object"
    ? { inputTokens: n(raw.total.inputTokens), cachedInputTokens: n(raw.total.cachedInputTokens), outputTokens: n(raw.total.outputTokens), totalTokens: n(raw.total.totalTokens) }
    : null;
  const total = totalRaw && (totalRaw.inputTokens || totalRaw.outputTokens || totalRaw.totalTokens) ? totalRaw : null;
  return {
    ...(Number.isFinite(win) && win > 0 ? { modelContextWindow: win } : {}),
    last,
    /* 01-01：last 是「本轮累计估算」（该 CLI 未回传单次上下文规模）时保留标记与累计值，弹层要写明。 */
    ...(raw.estimated === true ? { estimated: true } : {}),
    ...(total ? { total } : {}),
  };
}

/** 归一一条工具调用（存档 / 实时事件共用；缺字段容错，⛔ 不为旧数据造假）。 */
function normalizeToolCall(raw, index = 0) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim() || `tool-${index + 1}`;
  const statusRaw = String(raw.status ?? "completed");
  const status = statusRaw === "failed" ? "failed" : statusRaw === "running" ? "running" : "completed";
  const durationMs = Number(raw.durationMs);
  return {
    id,
    name: String(raw.name ?? "").trim() || "工具",
    arguments: String(raw.arguments ?? ""),
    result: String(raw.result ?? ""),
    status,
    startedAt: Number(raw.startedAt ?? 0) || 0,
    ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationMs } : {}),
  };
}

function sessionOf(id) {
  let state = store.sessions.get(id);
  if (!state) { state = emptyState(); store.sessions.set(id, state); }
  return state;
}

function setSession(id, next) {
  store.sessions.set(id, next);
  emit();
}

function appendAssistantOnce(id, text, ok, at, meta = {}) {
  const cur = sessionOf(id);
  const clean = String(text ?? "").trim();
  const tools = (Array.isArray(meta?.tools) ? meta.tools : []).map((tool, index) => normalizeToolCall(tool, index)).filter(Boolean);
  const thinking = String(meta?.thinking ?? "").trim();
  const durationMs = Number(meta?.durationMs);
  const stopped = meta?.stopped === true;
  const hasMeta = tools.length > 0 || Boolean(thinking) || (Number.isFinite(durationMs) && durationMs > 0);
  /* 12-26 停止保留记录：被停的那轮可能还没吐字（正文为空），但 stopped 标记 + 工具/思考/耗时仍要落成消息，
     这样过程组和「用户已停止」才会出现（旧实现这里直接 return ⇒ 停止后整轮空白）。 */
  if (!clean && !stopped && !hasMeta) return;
  const last = cur.messages[cur.messages.length - 1];
  if (!clean && stopped && last && last.role === "assistant" && last.stopped) {
    const patch = {
      ...(tools.length ? { tools } : {}),
      ...(thinking ? { thinking: thinking.slice(0, 20000) } : {}),
      ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationMs } : {}),
    };
    if (Object.keys(patch).length) {
      setSession(id, { ...cur, messages: cur.messages.map((entry, index) => (index === cur.messages.length - 1 ? { ...entry, ...patch } : entry)) });
    }
    return;
  }
  if (clean && last && last.role === "assistant" && last.text === clean) {
    if (stopped && !last.stopped) {
      setSession(id, {
        ...cur,
        messages: cur.messages.map((entry, index) => (index === cur.messages.length - 1
          ? { ...entry, stopped: true, ...(tools.length ? { tools } : {}), ...(thinking ? { thinking: thinking.slice(0, 20000) } : {}), ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationMs } : {}) }
          : entry)),
      });
    }
    return;
  }
  setSession(id, {
    ...cur,
    messages: [...cur.messages, {
      id: `a-${at}-${Math.random().toString(36).slice(2, 7)}`,
      role: "assistant",
      text: clean,
      at,
      ok: ok !== false,
      ...(stopped ? { stopped: true } : {}),
      ...(tools.length ? { tools } : {}),
      ...(thinking ? { thinking: thinking.slice(0, 20000) } : {}),
      ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationMs } : {}),
    }],
  });
}

function wire() {
  if (store.wired || typeof window === "undefined") return;
  store.wired = true;
  try {
    window.codex?.onHarnessEvent?.((event) => {
      const type = String(event?.type ?? "");
      if (type === "cli-sessions-changed") { void refreshCliSessionThreads(); return; }
      if (type !== "cli-session-live") return;
      const id = String(event.sessionId ?? "");
      if (!id) return;
      const s = sessionOf(id);
      if (event.phase === "started") {
        setSession(id, { ...s, loaded: true, running: true, liveText: "", progressText: "", liveTools: [], liveThinking: "" });
      } else if (event.phase === "delta") {
        setSession(id, { ...s, running: true, liveText: `${s.liveText}${String(event.text ?? "")}` });
      } else if (event.phase === "progress") {
        setSession(id, { ...s, running: true, progressText: String(event.text ?? "") });
      } else if (event.phase === "tool") {
        /* 12-26：工具调用实时增量（按 id 归并；与 Codex 引擎回合过程项同口径展示成工具卡）。 */
        const incoming = normalizeToolCall(event.tool, (s.liveTools ?? []).length);
        if (incoming) {
          const cur = s.liveTools ?? [];
          const at = cur.findIndex((tool) => tool.id === incoming.id);
          const next = at >= 0 ? cur.map((tool, index) => (index === at ? { ...tool, ...incoming } : tool)) : [...cur, incoming];
          setSession(id, { ...s, running: true, liveTools: next });
        }
      } else if (event.phase === "thinking") {
        setSession(id, { ...s, running: true, liveThinking: String(event.text ?? "").slice(0, 20000) });
      } else if (event.phase === "receipt") {
        /* 派活回执（12-25）：只追加一条助手消息 + 刷新列表；⛔ 不动 running/liveText/progressText ——
           父会话可能正跑着自己的一轮，回执到达不等于该轮结束。 */
        appendAssistantOnce(id, String(event.text ?? ""), event.ok !== false, Number(event.at) || Date.now());
        void refreshCliSessionThreads();
      } else if (event.phase === "finished") {
        const cur = sessionOf(id);
        appendAssistantOnce(id, String(event.text ?? cur.liveText ?? ""), event.ok !== false, Number(event.at) || Date.now(), {
          tools: event.tools ?? cur.liveTools,
          thinking: event.thinking ?? cur.liveThinking,
          durationMs: event.durationMs,
          /* 12-26：停止标记由主进程随 finished 广播（与 Codex 主对话框「用户已停止」同一轮语义）。 */
          stopped: event.stopped === true,
        });
        const after = sessionOf(id);
        /* 01-01：本轮 token 用量随 finished 广播（上下文容量徽标）；没带就保留上一次的值。 */
        const nextUsage = normalizeCliTokenUsage(event.tokenUsage);
        setSession(id, { ...after, running: false, liveText: "", progressText: "", liveTools: [], liveThinking: "", ...(nextUsage ? { tokenUsage: nextUsage } : {}) });
        void refreshCliSessionThreads();
      }
    });
  } catch { /* 无 preload */ }
}

/** 订阅会话/列表变更；返回退订函数。 */
export function subscribeCliSession(fn) {
  wire();
  const handler = () => { try { fn(); } catch { /* 单个订阅者异常不影响其余 */ } };
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(EVENT, handler);
    return () => window.removeEventListener(EVENT, handler);
  }
  return () => {};
}

/** 读取某条 CLI 会话的状态快照（稳定引用）。 */
export function getCliSessionState(id) {
  return sessionOf(String(id ?? ""));
}

/** 把主进程返回的摘要转成侧栏可用的 Thread 形态（携带 cliAgentId / cliAgentName）。 */
export function toCliSessionThread(item) {
  return {
    id: String(item?.id ?? ""),
    name: String(item?.name ?? ""),
    preview: String(item?.preview ?? ""),
    cwd: String(item?.cwd ?? ""),
    updatedAt: Number(item?.updatedAt ?? 0),
    status: null,
    turns: [],
    cliAgentId: String(item?.agentId ?? ""),
    cliAgentName: String(item?.agentName ?? ""),
    branch: String(item?.branch ?? ""),
    worktree: String(item?.worktree ?? ""),
    /* 12-26 新建智能体（CLI 引擎型）会话归属（侧栏按当前智能体过滤与切换用）。 */
    customAgentId: String(item?.customAgentId ?? ""),
  };
}

/** 当前侧栏 CLI 会话列表快照（稳定引用）。 */
export function getCliSessionThreads() {
  return store.threads;
}

/** 拉取主进程 CLI 会话列表并更新快照。 */
export async function refreshCliSessionThreads() {
  try {
    const res = await window.codex.listCliSessions();
    const items = Array.isArray(res?.items) ? res.items : [];
    const next = items.map(toCliSessionThread).filter((t) => isCliSessionId(t.id));
    store.threads = next;
    emit();
    return next;
  } catch {
    return store.threads;
  }
}

/** 首次使用时拉一次列表（之后靠 cli-sessions-changed 推送刷新）。 */
export function ensureCliSessionsLoaded() {
  wire();
  if (store.loadedOnce) return;
  store.loadedOnce = true;
  void refreshCliSessionThreads();
}

/** 新建会话时先在本地登记（不等主进程落盘），返回完整 Thread 对象。 */
export function registerCliSessionThread(input) {
  const thread = {
    id: String(input?.id ?? ""),
    name: String(input?.name ?? ""),
    preview: String(input?.preview ?? ""),
    cwd: String(input?.cwd ?? ""),
    updatedAt: Number(input?.updatedAt ?? Date.now()),
    status: null,
    turns: [],
    cliAgentId: String(input?.agentId ?? ""),
    cliAgentName: String(input?.agentName ?? ""),
    customAgentId: String(input?.customAgentId ?? ""),
  };
  if (!isCliSessionId(thread.id)) return null;
  store.threads = [thread, ...store.threads.filter((t) => t.id !== thread.id)];
  emit();
  return thread;
}

/** 本地重命名（打开中的会话标题即时跟随）。 */
export function renameCliSessionLocal(id, name) {
  store.threads = store.threads.map((t) => (t.id === id ? { ...t, name } : t));
  emit();
}

/** 本地移除（删除会话后侧栏即时消失）。 */
export function removeCliSessionLocal(id) {
  store.threads = store.threads.filter((t) => t.id !== id);
  store.sessions.delete(id);
  emit();
}

/** 读取某条 CLI 会话的完整消息（已加载则直接返回）。 */
export async function ensureCliSessionLoaded(id) {
  wire();
  const state = sessionOf(id);
  if (state.loaded) return state;
  try {
    const record = await window.codex.readCliSession(id);
    const cur = sessionOf(id);
    if (!record) {
      setSession(id, { ...cur, loaded: true });
      return sessionOf(id);
    }
    const messages = (Array.isArray(record.messages) ? record.messages : []).map((m) => {
      const tools = (Array.isArray(m.tools) ? m.tools : []).map((tool, index) => normalizeToolCall(tool, index)).filter(Boolean);
      const thinking = String(m.thinking ?? "").trim();
      const durationMs = Number(m.durationMs);
      const rawText = String(m.text ?? "");
      /* 12-26：老存档里被停那轮写的是「（已停止）」正文 ⇒ 兼容成 stopped 标记（清空正文，按停止块渲染）。 */
      const legacyStopped = rawText.trim() === "（已停止）";
      const stopped = m.stopped === true || legacyStopped;
      return {
        id: String(m.id ?? ""),
        role: m.role === "assistant" ? "assistant" : "user",
        text: legacyStopped && stopped ? "" : rawText,
        at: Number(m.at ?? 0),
        ok: m.ok !== false,
        ...(stopped ? { stopped: true } : {}),
        ...(Array.isArray(m.images) && m.images.length ? { images: m.images.map(String) } : {}),
        ...(tools.length ? { tools } : {}),
        ...(thinking ? { thinking } : {}),
        ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationMs } : {}),
      };
    });
    // 运行中合并：保留正在流的文本，历史以存档为准
    const savedUsage = normalizeCliTokenUsage(record.tokenUsage);
    setSession(id, { ...cur, loaded: true, messages, ...(savedUsage ? { tokenUsage: savedUsage } : {}) });
    return sessionOf(id);
  } catch {
    setSession(id, { ...state, loaded: true });
    return sessionOf(id);
  }
}

/** 发送一条消息给 CLI 直连会话（乐观追加用户消息 + 等待主进程直跑结果）。 */
export async function sendCliSessionMessage(input) {
  wire();
  const sessionId = String(input?.sessionId ?? "");
  const text = String(input?.text ?? "").trim();
  if (!isCliSessionId(sessionId) || !text) return { ok: false, sessionId, error: "会话或消息无效" };
  const cur = sessionOf(sessionId);
  if (cur.running) return { ok: false, sessionId, error: "该会话正在运行，请先停止或等待完成" };
  const imageList = (Array.isArray(input?.images) ? input.images : []).map((p) => String(p ?? "").trim()).filter(Boolean);
  setSession(sessionId, {
    ...cur,
    loaded: true,
    running: true,
    liveText: "",
    progressText: "",
    liveTools: [],
    liveThinking: "",
    messages: [...cur.messages, { id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, role: "user", text, at: Date.now(), ...(imageList.length ? { images: imageList } : {}) }],
  });
  try {
    const res = await window.codex.sendCliSessionMessage({
      sessionId,
      agentId: String(input?.agentId ?? ""),
      agentName: String(input?.agentName ?? ""),
      text,
      cwd: String(input?.cwd ?? ""),
      ...(imageList.length ? { images: imageList } : {}),
      /* 12-26 新建智能体（CLI 引擎型）：角色提示词 / 显示名 / 归属预设 id（首次落盘记录时写入）。 */
      ...(String(input?.rolePrompt ?? "").trim() ? { rolePrompt: String(input.rolePrompt), roleLabel: String(input?.roleLabel ?? "") } : {}),
      ...(String(input?.customAgentId ?? "").trim() ? { customAgentId: String(input.customAgentId) } : {}),
    });
    const after = sessionOf(sessionId);
    const meta = { tools: res?.tools, thinking: res?.thinking, durationMs: res?.durationMs, stopped: res?.stopped === true };
    if (res?.text) appendAssistantOnce(sessionId, res.text, res.ok !== false, Date.now(), meta);
    /* 12-26：被停那轮可能没有任何输出文本 —— stopped 标记 + 工具/思考/耗时照样落成一条消息。 */
    else if (res?.stopped) appendAssistantOnce(sessionId, "", res.ok !== false, Date.now(), meta);
    else if (!res?.ok && res?.error) appendAssistantOnce(sessionId, res.error, false, Date.now(), meta);
    const settled = sessionOf(sessionId);
    const usageNow = normalizeCliTokenUsage(res?.tokenUsage);
    if (settled.running || settled.liveText || settled.progressText || settled.liveThinking || (settled.liveTools ?? []).length || usageNow) {
      setSession(sessionId, { ...settled, running: false, liveText: "", progressText: "", liveTools: [], liveThinking: "", ...(usageNow ? { tokenUsage: usageNow } : {}) });
    }
    return res ?? { ok: false, sessionId, error: "无响应" };
  } catch (error) {
    const message = String(error?.message ?? error ?? "发送失败");
    const cur = sessionOf(sessionId);
    appendAssistantOnce(sessionId, message, false, Date.now(), { tools: cur.liveTools, thinking: cur.liveThinking });
    const settled = sessionOf(sessionId);
    setSession(sessionId, { ...settled, running: false, liveText: "", progressText: "", liveTools: [], liveThinking: "" });
    return { ok: false, sessionId, error: message };
  }
}

/** 停止某条 CLI 会话正在运行的子进程；返回主进程回执（供界面给明确反馈，⛔ 吞错会让停止看起来没接线）。 */
export async function stopCliSessionRun(id) {
  try {
    const res = await window.codex.stopCliSession(String(id ?? ""));
    return { ok: res?.ok !== false, killed: Number(res?.killed ?? 0), error: "" };
  } catch (error) {
    return { ok: false, killed: 0, error: String(error?.message ?? error ?? "停止失败") };
  }
}

/** 当前会话最后一条用户消息对应的原生回合 id（与 buildCliConversationTurns 的 `cli-turn-<msgId>` 同源）。 */
export function cliTurnIdForSession(id) {
  const state = store.sessions.get(String(id ?? ""));
  const messages = Array.isArray(state?.messages) ? state.messages : [];
  const lastUser = [...messages].reverse().find((msg) => msg && msg.role === "user");
  return lastUser?.id ? `cli-turn-${String(lastUser.id)}` : "";
}

/** 读取某条 CLI 会话的 worktree 隔离状态与改动概览（无隔离时 isolated:false）。 */
export async function fetchCliSessionWorktree(id) {
  try {
    const res = await window.codex.cliSessionWorktree(String(id ?? ""));
    return res ?? { isolated: false, branch: "", baseBranch: "", worktree: "", cwd: "", files: [], stat: "", diff: "" };
  } catch {
    return { isolated: false, branch: "", baseBranch: "", worktree: "", cwd: "", files: [], stat: "", diff: "" };
  }
}

/** 把 CLI 会话 worktree 的改动合并回主仓库当前分支（结果原样返回：含冲突清单）。 */
export async function mergeCliSessionWorktree(id) {
  try {
    return await window.codex.cliSessionMerge(String(id ?? ""));
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error ?? "合并失败") };
  }
}

/** 多智能体派活：把任务交给另一个 CLI 智能体的新子会话（立即返回 childSessionId，回执稍后写回本会话）。 */
export async function dispatchCliSessionTask(input) {
  try {
    return await window.codex.cliSessionDispatch(input ?? {});
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error ?? "派发失败") };
  }
}

/** 丢弃 CLI 会话 worktree 的改动（删 worktree + 会话分支，会话本身保留）。 */
export async function discardCliSessionWorktree(id) {
  try {
    return await window.codex.cliSessionDiscard(String(id ?? ""));
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error ?? "丢弃失败") };
  }
}

/**
 * 钉顶触发判定（12-25）：只有「本会话刚追加了一条用户消息」或「新建会话的首条发送（首挂载即 running）」
 * 才把该消息钉到顶部；⛔ 打开历史会话（哪怕只有一条用户消息）不钉顶，走贴底。
 */
export function shouldPinCliAnchor({ prevThreadId = "", prevLen = 0, threadId = "", len = 0, lastRole = "", running = false } = {}) {
  if (!threadId || lastRole !== "user") return false;
  if (prevThreadId === threadId && len === prevLen + 1) return true;
  return prevThreadId === "" && Boolean(running);
}

/**
 * 侧栏会话列表按当前智能体过滤（12-25 六版修正）：**只列属于当前智能体的会话** ——
 * 选内置主智能体 ⇒ 仅引擎会话；选某个 CLI ⇒ 仅该 CLI 自己的直连会话。
 * ⛔ 不因「正在运行」跨智能体显示（用户实测：切到内置主智能体后，QwenPaw 的运行中会话仍混在列表里）。
 *    切走不会中断任务，会话留在它自己的智能体名下继续跑。
 */
export function filterThreadsForAgent({ engineThreads = [], cliThreads = [], activeAgent } = {}) {
  const dedupe = (list) => {
    const seen = new Set();
    return list.filter((entry) => {
      const id = String(entry?.id ?? "");
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  };
  if (activeAgent && activeAgent.kind === "cli") {
    const agentId = String(activeAgent.id ?? "");
    return dedupe(cliThreads.filter((entry) => String(entry?.cliAgentId ?? "") === agentId));
  }
  /* 12-26 新建智能体：CLI 引擎型 ⇒ 列归属该预设的 CLI 会话；Codex 引擎型 ⇒ 列绑定到该预设的引擎会话。 */
  if (activeAgent && activeAgent.kind === "agent") {
    const agentId = String(activeAgent.id ?? "");
    const engineCliId = String(activeAgent.engineCliId ?? "");
    if (engineCliId) {
      return dedupe(cliThreads.filter((entry) => String(entry?.cliAgentId ?? "") === engineCliId && String(entry?.customAgentId ?? "") === agentId));
    }
    return dedupe(engineThreads.filter((entry) => {
      const id = String(entry?.id ?? "");
      if (!id || id.startsWith(CLI_SESSION_PREFIX)) return false;
      const bound = getThreadAgent(id);
      return Boolean(bound && bound.kind === "agent" && bound.id === agentId);
    }));
  }
  /* 12-29：引擎会话可能绑定了「新建智能体」预设（Codex 引擎型，如「知微」）——不属于内置主智能体，
     默认列表不再混进这些会话（此前只排除 cli-session: 前缀 ⇒ 切回默认后别家智能体的会话还留在列表里）。 */
  return dedupe(engineThreads.filter((entry) => {
    const id = String(entry?.id ?? "");
    if (!id || id.startsWith(CLI_SESSION_PREFIX)) return false;
    return !getThreadAgent(id);
  }));
}

/**
 * 切换智能体后，对话框应该切到哪个会话（12-25 用户令：「切换智能体，对话框里面的会话内容也要跟着变」）。
 * 返回 { keep: true }（当前打开的会话已属于新智能体，保持不动）/ { keep:false, threadId }（切到该智能体最近
 * 的会话；threadId 为空表示该智能体还没有会话 ⇒ 调用方回欢迎页/新建任务，由它执行）。
 * ⛔ 没打开任何会话（欢迎页）时保持不动，不主动跳走；别的智能体正在跑的会话也不抢（它留在原智能体名下继续跑）。
 */
export function pickThreadForAgent({ activeAgent, currentThreadId = "", engineThreads = [], cliThreads = [] } = {}) {
  const current = String(currentThreadId ?? "");
  if (!current) return { keep: true, threadId: "" };
  const recentFirst = (list) => [...list].sort((a, b) => Number(b?.updatedAt ?? 0) - Number(a?.updatedAt ?? 0))[0];
  if (activeAgent && activeAgent.kind === "cli") {
    const agentId = String(activeAgent.id ?? "");
    const mine = (Array.isArray(cliThreads) ? cliThreads : []).filter((t) => String(t?.cliAgentId ?? "") === agentId);
    if (mine.some((t) => String(t?.id ?? "") === current)) return { keep: true, threadId: current };
    return { keep: false, threadId: String(recentFirst(mine)?.id ?? "") };
  }
  /* 12-26 新建智能体：CLI 引擎型按归属预设的 CLI 会话；Codex 引擎型按会话绑定映射（thread-agent-map）。 */
  if (activeAgent && activeAgent.kind === "agent") {
    const agentId = String(activeAgent.id ?? "");
    const engineCliId = String(activeAgent.engineCliId ?? "");
    if (engineCliId) {
      const mine = (Array.isArray(cliThreads) ? cliThreads : []).filter((t) => String(t?.cliAgentId ?? "") === engineCliId && String(t?.customAgentId ?? "") === agentId);
      if (mine.some((t) => String(t?.id ?? "") === current)) return { keep: true, threadId: current };
      return { keep: false, threadId: String(recentFirst(mine)?.id ?? "") };
    }
    const mine = (Array.isArray(engineThreads) ? engineThreads : []).filter((t) => {
      const id = String(t?.id ?? "");
      if (!id || id.startsWith(CLI_SESSION_PREFIX)) return false;
      const bound = getThreadAgent(id);
      return Boolean(bound && bound.kind === "agent" && bound.id === agentId);
    });
    if (mine.some((t) => String(t?.id ?? "") === current)) return { keep: true, threadId: current };
    return { keep: false, threadId: String(recentFirst(mine)?.id ?? "") };
  }
  /* 内置主智能体：当前是「未绑定任何任务智能体」的引擎会话才保持；
     绑定了智能体预设的引擎会话（kind:"agent" 且 engineCliId 为空，例如「知微」）属于那个预设 ⇒ 必须跟着切走，
     否则切换智能体后对话框仍停在旧智能体的会话（12-29 用户截图复现）。 */
  const isDefaultEngineThread = (id) => {
    const tid = String(id ?? "");
    if (!tid || tid.startsWith(CLI_SESSION_PREFIX)) return false;
    return !getThreadAgent(tid);
  };
  if (isDefaultEngineThread(current)) return { keep: true, threadId: current };
  const engineOnly = (Array.isArray(engineThreads) ? engineThreads : []).filter((t) => isDefaultEngineThread(t?.id));
  return { keep: false, threadId: String(recentFirst(engineOnly)?.id ?? "") };
}

/**
 * 把 CLI 会话消息转成原生回合结构（Turn[]），交给引擎时间线同款 `TurnView` 渲染（12-25 用户令：
 * CLI 会话也用 Codex Harness 原生对话展示，不再自绘气泡）。
 *   · 每条用户消息起一个回合，后续 assistant 消息并入该回合的 agentMessage；
 *   · 正在运行：把最后一个只有用户消息的回合置为 inProgress，并把流式 liveText 作为 inProgress agentMessage；
 *   · 失败（ok:false）的回复仍按普通 agentMessage 渲染（文案本身已说明原因），不额外造引擎错误条。
 */
export function buildCliConversationTurns({ messages = [], liveText = "", running = false, liveTools = [], liveThinking = "" } = {}) {
  const turns = [];
  let current = null;
  /** 工具入参 → 对象（解析失败按纯文本放进 input，供工具卡的 argSummary 摘要显示）。 */
  const parseToolArgs = (raw) => {
    const text = String(raw ?? "").trim();
    if (!text) return {};
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" ? parsed : { input: parsed };
    } catch { return { input: text }; }
  };
  /** 一条 CLI 工具调用 → 与 Codex 引擎同形的工具过程项（dynamicToolCall；origin="cli" 区分文案为「工具」）。 */
  const toolItem = (tool, keyPrefix, index, forceRunning = false) => {
    const normalized = normalizeToolCall(tool, index);
    if (!normalized) return null;
    const status = forceRunning && normalized.status === "running" ? "inProgress" : normalized.status === "running" ? "inProgress" : normalized.status === "failed" ? "failed" : "completed";
    const result = String(normalized.result ?? "").trim();
    return {
      id: `cli-t-${keyPrefix}-${normalized.id}`,
      type: "dynamicToolCall",
      origin: "cli",
      tool: normalized.name,
      arguments: parseToolArgs(normalized.arguments),
      status,
      ...(result ? { progress: result } : {}),
      ...(Number(normalized.durationMs) > 0 ? { durationMs: Number(normalized.durationMs) } : {}),
    };
  };
  for (const msg of Array.isArray(messages) ? messages : []) {
    const role = msg?.role === "assistant" ? "assistant" : "user";
    if (role === "user") {
      /* 图片 parts 与原生同形（`localImage` + path）：UserMessageView 直接渲染成与引擎会话相同的图片 chip/预览。 */
      const userContent = [{ type: "text", text: String(msg?.text ?? "") }];
      for (const path of Array.isArray(msg?.images) ? msg.images : []) {
        const clean = String(path ?? "").trim();
        if (clean) userContent.push({ type: "localImage", path: clean });
      }
      current = {
        id: `cli-turn-${String(msg?.id ?? "")}`,
        status: "completed",
        startedAt: Number(msg?.at ?? 0) || null,
        completedAt: null,
        items: [{ id: `cli-u-${String(msg?.id ?? "")}`, type: "userMessage", content: userContent }],
      };
      turns.push(current);
    } else {
      if (!current) {
        current = { id: `cli-turn-${String(msg?.id ?? "")}`, status: "completed", startedAt: Number(msg?.at ?? 0) || null, completedAt: null, items: [] };
        turns.push(current);
      }
      const msgKey = String(msg?.id ?? "");
      /* 12-26：思考 / 工具过程项按发生顺序排在最终回复之前 ⇒ TurnFoldStream 与 Codex 会话一样把它们
         收进「已完成 · 耗时 X」折叠组（工具卡 / 折叠箭头 / 耗时分隔线全部复用同一套渲染）。 */
      const thinking = String(msg?.thinking ?? "").trim();
      if (thinking) {
        current.items.push({ id: `cli-r-${msgKey}`, type: "reasoning", summary: [], content: [thinking], status: "completed" });
      }
      (Array.isArray(msg?.tools) ? msg.tools : []).forEach((tool, index) => {
        const item = toolItem(tool, msgKey, index);
        if (item) current.items.push(item);
      });
      /* 12-26 停止保留记录：主进程落盘的 `stopped: true`（老存档兼容「（已停止）」正文）⇒
         回合标成 interrupted + 带 interruptedAt/stoppedElapsed —— 与 Codex 主对话框「用户已停止」
         同一套渲染（停止块 + 过程组默认展开 + 内容保留），重载/换机后也还在。 */
      const rawText = String(msg?.text ?? "");
      const legacyStopped = rawText.trim() === "（已停止）";
      const stopped = msg?.stopped === true || legacyStopped;
      current.items.push({ id: `cli-a-${msgKey}`, type: "agentMessage", text: legacyStopped && stopped ? "" : rawText });
      current.completedAt = Number(msg?.at ?? 0) || current.completedAt;
      const explicit = Number(msg?.durationMs);
      if (Number.isFinite(explicit) && explicit > 0) current.durationMs = explicit;
      if (stopped) {
        const ms = Number.isFinite(explicit) && explicit >= 0
          ? explicit
          : Math.max(0, (Number(current.completedAt) || 0) - (Number(current.startedAt) || 0));
        current.stoppedElapsed = Math.max(1, Math.round((ms || 0) / 1000));
        current.status = "interrupted";
        current.interruptedAt = Number(msg?.at ?? 0) || Date.now();
      }
    }
  }
  /* 回合耗时（与原生回合的「耗时 X」同源）：优先用主进程记录的耗时，老存档回落到时间差。 */
  for (const turn of turns) {
    if (turn.status === "completed" && !(Number(turn.durationMs) > 0) && turn.startedAt && turn.completedAt && turn.completedAt >= turn.startedAt) {
      turn.durationMs = turn.completedAt - turn.startedAt;
    }
  }
  if (running && current && !current.items.some((item) => item.type === "agentMessage")) {
    current.status = "inProgress";
    const liveThink = String(liveThinking ?? "").trim();
    if (liveThink) current.items.push({ id: `cli-live-r-${current.id}`, type: "reasoning", summary: [], content: [liveThink], status: "inProgress" });
    (Array.isArray(liveTools) ? liveTools : []).forEach((tool, index) => {
      const item = toolItem(tool, `live-${current.id}`, index, true);
      if (item) current.items.push(item);
    });
    const live = String(liveText ?? "");
    if (live.trim()) current.items.push({ id: `cli-live-${current.id}`, type: "agentMessage", text: live, status: "inProgress" });
  }
  return turns;
}
