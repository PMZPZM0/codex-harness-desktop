/**
 * 任务智能体（新建任务时选用的执行智能体）—— 跨组件共享的纯状态与规则模块。
 *
 * 语义（12-25）：
 *   · 顶层选择只决定「**下一个新建任务**用哪个智能体」，绝不改动已开会话的状态与归属；
 *   · default = 本应用内置主智能体（Codex Harness 引擎，原有行为）；
 *   · cli     = 已启用的本机 CLI 智能体（按 id 记，派活走既有 agent_invoke(kind="cli") 通道，
 *               不绕闸门、不破坏会话隔离）；
 *   · 选中的 CLI 若之后被停用/删除/卸载，调用方应回落 default（本模块提供 fallbackAgent）。
 *
 * 存储：localStorage（跨重启保留）。主键 active-task-agent-v1；
 *       threadId → agent 映射键 thread-agent-map-v1（会话归属，只增不改，新任务创建时写入）。
 */
import { agentPresetEngineInstruction } from "./agent-presets.mjs";

export const TASK_AGENT_KEY = "active-task-agent-v1";
export const THREAD_AGENT_KEY = "thread-agent-map-v1";
export const DEFAULT_TASK_AGENT = Object.freeze({ kind: "default" });
export const TASK_AGENT_EVENT = "harness:task-agent-change";

function storage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

let changeVersion = 0;

function emit() {
  changeVersion += 1;
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(TASK_AGENT_EVENT));
    }
  } catch { /* 无 window（测试/SSR） */ }
}

/** 选择/绑定变化版本号（useSyncExternalStore 的稳定快照：数字，变了即重读 thread 绑定）。 */
export function getTaskAgentVersion() {
  return changeVersion;
}

/** 归一化一个选择值；脏值一律回落 default。
 *  12-26 新增 kind="agent"：用户「新建智能体」创建的智能体预设（id = 预设 id；engineCliId 空 = Codex 引擎）。 */
export function normalizeTaskAgent(raw) {
  if (!raw || typeof raw !== "object") return { kind: "default" };
  const kind = String(raw.kind ?? "").trim();
  if (kind === "agent") {
    const id = String(raw.id ?? "").trim();
    if (!id) return { kind: "default" };
    const agentType = String(raw.agentType ?? "").trim();
    return {
      kind: "agent",
      id,
      name: String(raw.name ?? "").trim() || id,
      engineCliId: String(raw.engineCliId ?? "").trim(),
      engineName: String(raw.engineName ?? "").trim(),
      description: String(raw.description ?? "").trim().slice(0, 300),
      agentType: agentType === "expert" || agentType === "cli" || agentType === "codex" ? agentType : "codex",
      /* 12-31 智能体人格（按智能体应用）：随绑定快照一起带；send 时还会用预设目录实时补全（改名/换人格后即刻生效）。 */
      soulSlug: String(raw.soulSlug ?? "").trim().slice(0, 120),
      persona: String(raw.persona ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 8000),
    };
  }
  if (kind !== "cli") return { kind: "default" };
  const id = String(raw.id ?? "").trim();
  if (!id) return { kind: "default" };
  return {
    kind: "cli",
    id,
    name: String(raw.name ?? "").trim() || id,
    bin: String(raw.bin ?? "").trim(),
  };
}

/**
 * 缓存的快照引用：useSyncExternalStore 的 getSnapshot **必须返回稳定引用**
 * （每次 new 对象会让 React 判定快照一直在变 → 无限重渲染，React error #185）。
 */
let cachedActive = null;

function readActiveFromStorage() {
  const store = storage();
  if (!store) return { ...DEFAULT_TASK_AGENT };
  try {
    return normalizeTaskAgent(JSON.parse(store.getItem(TASK_AGENT_KEY) || "null"));
  } catch {
    return { ...DEFAULT_TASK_AGENT };
  }
}

/** 读取当前「新任务默认智能体」（返回缓存快照：未切换时引用不变）。 */
export function getActiveTaskAgent() {
  if (!cachedActive) cachedActive = readActiveFromStorage();
  return cachedActive;
}

/** 切换「新任务默认智能体」并通知订阅者；返回归一后的值。 */
export function setActiveTaskAgent(next) {
  const agent = normalizeTaskAgent(next);
  cachedActive = agent;
  const store = storage();
  if (store) {
    try { store.setItem(TASK_AGENT_KEY, JSON.stringify(agent)); } catch { /* 隐私模式 */ }
  }
  emit();
  return agent;
}

/** 订阅选择变化（返回退订函数）。 */
export function subscribeTaskAgent(fn) {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
  const handler = () => { try { fn(); } catch { /* 单个订阅者异常不影响其余 */ } };
  /* 其它窗口改了 localStorage（storage 事件）时先刷新缓存快照再通知，保证 getSnapshot 仍稳定。 */
  const onStorage = (event) => {
    if (!event || event.key === TASK_AGENT_KEY || event.key === null) cachedActive = readActiveFromStorage();
    handler();
  };
  window.addEventListener(TASK_AGENT_EVENT, handler);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(TASK_AGENT_EVENT, handler);
    window.removeEventListener("storage", onStorage);
  };
}

function readThreadMap() {
  const store = storage();
  if (!store) return {};
  try {
    const raw = JSON.parse(store.getItem(THREAD_AGENT_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** 某个会话绑定的任务智能体（没有映射 = null，表示普通/其它类型会话）。 */
export function getThreadAgent(threadId) {
  const id = String(threadId ?? "").trim();
  if (!id) return null;
  const raw = readThreadMap()[id];
  if (!raw) return null;
  const agent = normalizeTaskAgent(raw);
  return agent.kind === "cli" || agent.kind === "agent" ? agent : null;
}

/** 把新建的任务会话绑定到当前智能体（CLI 智能体或新建智能体预设；只记一次，已绑定保留原值避免串归属）。 */
export function bindThreadAgent(threadId, agent) {
  const id = String(threadId ?? "").trim();
  const normalized = normalizeTaskAgent(agent);
  if (!id || (normalized.kind !== "cli" && normalized.kind !== "agent")) return false;
  const store = storage();
  if (!store) return false;
  const map = readThreadMap();
  if (map[id]) return false;
  map[id] = normalized;
  try { store.setItem(THREAD_AGENT_KEY, JSON.stringify(map)); } catch { return false; }
  /* 12-26：新会话绑定完成后立即通知（主对话时间线据 thread 绑定切换回合头名字/头像）。 */
  emit();
  return true;
}

/** 卸载/停用后的回落：当前选择是 CLI 但已不在可用列表里 ⇒ 回落 default。 */
export function fallbackAgent(active, availableCli) {
  const agent = normalizeTaskAgent(active);
  if (agent.kind !== "cli") return agent;
  const usable = Array.isArray(availableCli) ? availableCli : [];
  const hit = usable.find((entry) => String(entry?.id ?? "") === agent.id && entry?.installed !== false);
  if (!hit) return { ...DEFAULT_TASK_AGENT };
  return normalizeTaskAgent({ kind: "cli", id: hit.id ?? agent.id, name: hit.name ?? agent.name, bin: hit.bin ?? agent.bin });
}

/**
 * 目录加载完成后的回落决策（12-25 代码审查 medium 修复）。
 * ⛔ 目录拉取失败（loadOk=false）时**不能**把空列表当成「目录里没有这个 CLI」—— 那样一次 IPC
 *    瞬态失败就会把用户选中的 CLI 智能体重置成默认并持久化。失败时返回不动，等下次拉取再判。
 */
export function fallbackDecisionAfterCatalog({ loadOk, active, availableCli } = {}) {
  const agent = normalizeTaskAgent(active);
  if (agent.kind !== "cli") return { fallback: false, reason: "not-cli" };
  if (!loadOk) return { fallback: false, reason: "catalog-unavailable" };
  const next = fallbackAgent(agent, availableCli);
  return next.kind === "default" ? { fallback: true, reason: "missing" } : { fallback: false, reason: "ok" };
}

/** 给模型看的隐藏指令（仅 CLI 智能体任务）；default 返回空串。 */
export function taskAgentInstruction(agent) {
  const a = normalizeTaskAgent(agent);
  if (a.kind === "agent") {
    /* 12-26 新建智能体（Codex 引擎执行）：把预设的人设写进隐藏指令（CLI 引擎分支在 sendCliTask 里走角色提示词）。
       12-31：连同智能体人格（persona / soulSlug）一起带上。 */
    return agentPresetEngineInstruction({ name: a.name, description: a.description, persona: a.persona, soulSlug: a.soulSlug });
  }
  if (a.kind !== "cli") return "";
  return [
    `本任务指定的执行智能体是 CLI 智能体「${a.name}」${a.bin ? `（命令 ${a.bin}）` : ""}。`,
    `请通过 agent_invoke 把用户的完整任务交给它执行（kind 填 "cli"，name 填 "${a.name}"，query 写清目标、约束与要交付什么），拿回结果后再整理回复用户。`,
    "不要自己直接改文件或执行命令来替代它；如果它未安装、未登录或执行失败，如实把原因告诉用户（去设置 → 开发工具 → CLI 智能体 安装 / 官方登录）。",
  ].join("\n");
}

/**
 * 发给某一轮用户消息的隐藏任务智能体指令：
 *   · 已有会话：只认 threadId 的绑定映射（没绑定 = 空串，切换顶栏选择不会污染旧会话）；
 *   · 新会话（threadId 为空）：用传入的 active 或当前顶栏选择。
 */
export function taskAgentNoticeForThread(threadId, active) {
  const id = String(threadId ?? "").trim();
  if (id) {
    const bound = getThreadAgent(id);
    return bound ? taskAgentInstruction(bound) : "";
  }
  const agent = active ? normalizeTaskAgent(active) : getActiveTaskAgent();
  return taskAgentInstruction(agent);
}

/** 测试用：清空缓存快照（不参与业务）。 */
export function _resetTaskAgentCacheForTest() {
  cachedActive = null;
}
