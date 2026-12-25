/**
 * 智能体预设（「新建智能体」）的渲染层共享 store（12-26）。
 *
 * 一份数据三处消费：主界面智能体切换器 / 设置页「智能体管理」/ 专家选择区域。
 * 主进程是唯一落盘处（`electron/agent-presets.ts`，`agentpresets:*` IPC）；
 * 本模块只缓存快照 + 订阅 `agent-presets-changed` 广播，保证三处看到同一份列表。
 * ⛔ useSyncExternalStore 的快照必须稳定引用：只在变更时整体替换 `state`。
 */
import { normalizeAgentPreset } from "./agent-presets.mjs";

const EVENT = "harness:agent-presets-change";

/** @type {{ loaded: boolean, items: any[], experts: any[], cliAgents: Array<{ id: string, name: string, installed: boolean }> }} */
let state = { loaded: false, items: [], experts: [], cliAgents: [] };
let wired = false;

function emit() {
  try { if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") window.dispatchEvent(new Event(EVENT)); } catch { /* 无 window */ }
}

function patch(next) {
  state = { ...state, ...next };
  emit();
}

/** 当前快照（稳定引用，仅变更时替换）。 */
export function getAgentPresetsState() {
  return state;
}

function normalizeList(raw) {
  const rows = Array.isArray(raw?.items) ? raw.items : Array.isArray(raw) ? raw : [];
  return rows.map((item) => normalizeAgentPreset(item)).filter(Boolean);
}

/** 只刷新预设列表（保存/删除后广播触发）。 */
export async function refreshAgentPresets() {
  try {
    const res = await window.codex?.listAgentPresets?.();
    patch({ items: normalizeList(res), loaded: true });
  } catch {
    patch({ loaded: true });
  }
  return state.items;
}

/** 全量刷新上下文：预设列表 + 专家中心清单（头像同步/来源校验）+ 可用 CLI 清单（引擎选项/已装判定）。 */
export async function refreshAgentPresetContext() {
  try {
    const [presets, teams, catalog] = await Promise.all([
      window.codex?.listAgentPresets?.().catch(() => null),
      window.codex?.listExpertTeams?.().catch(() => []) ?? [],
      window.codex?.listDispatchCatalog?.().catch(() => null),
    ]);
    const items = presets ? normalizeList(presets) : state.items;
    const experts = Array.isArray(teams) ? teams : [];
    const cliAgents = (Array.isArray(catalog?.targets) ? catalog.targets : [])
      .filter((target) => target && target.kind === "cli" && target.key)
      .map((target) => ({ id: String(target.key), name: String(target.name ?? target.key), installed: target.installed !== false }));
    patch({ items, experts, cliAgents, loaded: true });
  } catch {
    patch({ loaded: true });
  }
  return state;
}

function wire() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  try {
    window.codex?.onHarnessEvent?.((event) => {
      const type = String(event?.type ?? "");
      if (type === "agent-presets-changed") { void refreshAgentPresets(); return; }
      if (type === "cli-agents-changed") { void refreshAgentPresetContext(); }
    });
  } catch { /* 无 preload */ }
}

/** 订阅预设 store 变更；返回退订函数（首次订阅会拉一次全量上下文）。 */
export function subscribeAgentPresets(fn) {
  wire();
  const handler = () => { try { fn(); } catch { /* 单个订阅者异常不影响其余 */ } };
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(EVENT, handler);
    if (!state.loaded) void refreshAgentPresetContext();
    return () => window.removeEventListener(EVENT, handler);
  }
  return () => {};
}

/** CLI 引擎 id → 是否已安装（供 `agentPresetAvailability` / 菜单置灰用）。 */
export function agentPresetCliInstalledOf(snapshot) {
  const out = {};
  const list = Array.isArray(snapshot?.cliAgents) ? snapshot.cliAgents : [];
  for (const entry of list) out[String(entry.id)] = entry.installed !== false;
  return out;
}
