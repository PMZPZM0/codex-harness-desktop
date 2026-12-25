/**
 * 任务智能体切换器（12-25）—— 侧栏「新建任务」上方。
 *
 * 强切换语义（12-25 改版）：选中的 CLI 直接接管会话 —— 新任务由本地 CLI 进程直接执行
 * （electron/cli-sessions.ts），不再让主智能体转派；下方会话列表也跟着当前智能体刷新
 * （内置主智能体 = 引擎会话；某个 CLI = 它的直连会话）。
 * · 已有普通引擎会话不受顶栏选择影响（点开旧会话发消息仍走引擎）；
 * · 选中 CLI 若之后被停用/卸载/删除，自动回落默认并提示。
 * 12-26 新增：下拉框里出现「我的智能体」（用户用「新建智能体」创建的智能体预设：Codex 引擎 /
 *   专家智能体 / CLI 引擎）与末尾「新建智能体」入口（打开 AgentPresetDialog）；
 *   ⛔ 原有「Codex（默认）」与「本机 CLI 智能体」两组保持原样、仍可直接选择。
 * 界面：简洁的一行触发行 + 富信息下拉（分组标题 / 图标 / 状态 / 勾选）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, ChevronDown, Plus } from "lucide-react";
import { placePopover } from "../../components/AnchorPopover";
import { AgentAvatar } from "../../components/AgentAvatar";
import { CodexAvatar } from "../../components/CodexAvatar";
import { AgentPresetAvatar, AgentPresetDialog } from "../agent-presets";
import {
  DEFAULT_TASK_AGENT,
  fallbackDecisionAfterCatalog,
  getActiveTaskAgent,
  normalizeTaskAgent,
  setActiveTaskAgent,
  subscribeTaskAgent,
  type TaskAgent,
} from "../../lib/task-agent-store.mjs";
import {
  AGENT_PRESET_TYPE_LABELS,
  agentPresetAvailability,
  agentPresetEngineLabel,
  agentPresetFallbackDecision,
  expertSourceKeysOf,
  type AgentPreset,
} from "../../lib/agent-presets.mjs";
import {
  getAgentPresetsState,
  refreshAgentPresetContext,
  refreshAgentPresets,
  subscribeAgentPresets,
} from "../../lib/agent-presets-store.mjs";

type CliOption = { id: string; name: string; bin: string; installed: boolean; description: string };

const DEFAULT_VALUE = "default";
const cliValueOf = (id: string) => `cli:${id}`;
const agentValueOf = (id: string) => `agent:${id}`;

/** 12-26 用户令：默认项一行写「Codex（默认）」，CLI 项一行写「名字 CLI」（本身已以 CLI 结尾不重复追加）。 */
const DEFAULT_LINE_LABEL = "Codex（默认）";
const DEFAULT_AVATAR_SEED = "codex-harness";
const cliLineLabel = (name: string) => {
  const text = String(name ?? "").trim() || "CLI";
  return /cli$/i.test(text) ? text : `${text} CLI`;
};
/** 头像与「CLI 智能体」设置界面同源（AgentAvatar kind=subagent + 同一个 seed = 智能体 id）。 */
const agentAvatarSeedOf = (cli: { id?: string; name?: string } | null | undefined) =>
  (cli ? String(cli.id || cli.name || "").trim() : "") || DEFAULT_AVATAR_SEED;

/** 智能体预设 → 任务智能体选择值（localStorage 存的形状）。 */
const taskAgentOfPreset = (preset: AgentPreset, clis: CliOption[]): TaskAgent =>
  normalizeTaskAgent({
    kind: "agent",
    id: preset.id,
    name: preset.name,
    engineCliId: preset.engine === "codex" ? "" : preset.engine,
    engineName: agentPresetEngineLabel(preset.engine, clis),
    description: preset.description,
    agentType: preset.type,
  });

/** 任务智能体切换器：展示当前选择并可切换（CLI / 新建智能体直接接管新会话）。
 *  `onOpenCliAgents`：未安装的 CLI 行「去安装」跳转 —— 由侧栏宿主打开「设置 → 专家/专家团 → CLI 智能体」页。 */
export function TaskAgentSwitcher({ onNotice, onOpenCliAgents }: { onNotice?: (title: string, detail?: string) => void; onOpenCliAgents?: () => void }) {
  const active = useSyncExternalStore<TaskAgent>(subscribeTaskAgent, getActiveTaskAgent, () => DEFAULT_TASK_AGENT);
  const presetsState = useSyncExternalStore(subscribeAgentPresets, getAgentPresetsState, getAgentPresetsState);
  const [clis, setClis] = useState<CliOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [presetDialogOpen, setPresetDialogOpen] = useState(false);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; maxHeight: number; openUp: boolean; anchorTop: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const [res, listed] = await Promise.all([
        window.codex.listDispatchCatalog?.() as Promise<{ targets?: Array<{ kind?: string; key?: string; name?: string; installed?: boolean; description?: string }> } | undefined>,
        window.codex.listCliAgents?.().catch(() => null) as Promise<{ items?: Array<{ id?: string; bin?: string }> } | null>,
      ]);
      if (!res || !Array.isArray(res.targets)) throw new Error("dispatch catalog unavailable");
      const binOf = new Map((listed?.items ?? []).map((item) => [String(item.id ?? ""), String(item.bin ?? "")]));
      const list = (res.targets ?? [])
        .filter((t) => t.kind === "cli" && t.key)
        .map((t) => ({ id: String(t.key), name: String(t.name ?? t.key), bin: binOf.get(String(t.key)) ?? "", installed: t.installed !== false, description: String(t.description ?? "") }))
        .sort((a, b) => Number(b.installed) - Number(a.installed) || a.name.localeCompare(b.name));
      setClis(list);
      setLoaded(true);
    } catch {
      /* ⛔ 12-25 审查 medium 修复：瞬态失败（IPC/主进程异常）时**保留上一次成功拉到的目录、且不置 loaded**
         —— 不能把空列表当成「目录里没有这个 CLI」，否则下方回落逻辑会把用户选中的智能体重置成默认并持久化。
         下次 cli-agents-changed 事件或刷新时会自动重试。 */
    }
  }, []);

  useEffect(() => { void loadCatalog(); }, [loadCatalog]);
  /* CLI 目录变化（安装/停用/登录/保存）后重拉：切换器里的「未安装」与可用性要实时。 */
  useEffect(() => {
    const off = window.codex.onHarnessEvent?.((event: unknown) => {
      if ((event as { type?: string } | null)?.type === "cli-agents-changed") void loadCatalog();
    });
    return () => { off?.(); };
  }, [loadCatalog]);

  const cliInstalled = useMemo(() => Object.fromEntries(clis.map((c) => [c.id, c.installed])), [clis]);
  const expertsKeys = useMemo(() => expertSourceKeysOf(presetsState.experts), [presetsState.experts]);

  /* 选中项失效（停用 / 卸载 / 删除 / 被移出目录）⇒ 回落默认智能体（只做一次，避免来回弹）。
     ⛔ 只在目录**成功加载过**（loaded）时才判：拉取失败不算「目录里没有它」（见 fallbackDecisionAfterCatalog）。 */
  useEffect(() => {
    if (active.kind !== "cli") return;
    const decision = fallbackDecisionAfterCatalog({ loadOk: loaded, active, availableCli: clis });
    if (!decision.fallback) return;
    setActiveTaskAgent(DEFAULT_TASK_AGENT);
    onNotice?.("已回落默认智能体", `「${active.name}」当前不可用（未安装或被停用），新任务改由 ${DEFAULT_LINE_LABEL} 执行`);
  }, [active, clis, loaded, onNotice]);

  /* 12-26 新建智能体：选中的智能体预设被删除 / CLI 引擎被卸载 ⇒ 同样回落默认（目录加载成功才判）。 */
  useEffect(() => {
    if (active.kind !== "agent") return;
    const decision = agentPresetFallbackDecision({
      loadOk: loaded && presetsState.loaded,
      active,
      agents: presetsState.items,
      cliInstalled,
      experts: expertsKeys,
    });
    if (!decision.fallback) return;
    setActiveTaskAgent(DEFAULT_TASK_AGENT);
    onNotice?.("已回落默认智能体", `「${active.name}」当前不可用（${decision.reason === "engine-missing" ? "CLI 引擎未安装" : "已被删除"}），新任务改由 ${DEFAULT_LINE_LABEL} 执行`);
  }, [active, presetsState.items, presetsState.loaded, cliInstalled, expertsKeys, loaded, onNotice]);

  /* 预设被编辑（改名 / 换引擎）后，把 localStorage 里的选择值同步成最新（不切会话、不弹提示）。 */
  useEffect(() => {
    if (active.kind !== "agent" || !presetsState.loaded) return;
    const found = presetsState.items.find((item) => item.id === active.id);
    if (!found) return;
    const next = taskAgentOfPreset(found, clis);
    if (next.kind !== "agent") return;
    const changed = active.name !== next.name
      || active.engineCliId !== next.engineCliId
      || active.engineName !== next.engineName
      || active.description !== next.description
      || active.agentType !== next.agentType;
    if (changed) setActiveTaskAgent(next);
  }, [active, presetsState.items, presetsState.loaded, clis]);

  const current = active.kind === "cli" ? active : null;
  const currentCli = current ? clis.find((c) => c.id === current.id) : undefined;
  const currentInstalled = current ? (currentCli ? currentCli.installed : true) : false;
  const activePreset = active.kind === "agent" ? (presetsState.items.find((item) => item.id === active.id) ?? null) : null;
  const activePresetAvailability = active.kind === "agent" && activePreset
    ? agentPresetAvailability(activePreset, { cliInstalled, experts: expertsKeys })
    : null;
  const triggerName = current ? cliLineLabel(current.name) : active.kind === "agent" ? active.name : DEFAULT_LINE_LABEL;
  const triggerTitle = current
    ? `当前智能体：${triggerName}${currentInstalled ? "" : "（未安装 · 无法执行）"} —— 切换后新任务由它直接执行，下方会话列表跟着切换`
    : active.kind === "agent"
      ? `当前智能体：${triggerName}（${AGENT_PRESET_TYPE_LABELS[active.agentType as AgentPreset["type"]] ?? "智能体"}${active.engineName || active.engineCliId ? ` · ${active.engineName || active.engineCliId}` : ""}）${activePresetAvailability && !activePresetAvailability.ok ? `（${activePresetAvailability.reason}）` : ""} —— 切换后新任务由它直接执行，下方会话列表跟着切换`
      : `当前智能体：${triggerName} —— 切换后新任务由它直接执行，下方会话列表跟着切换`;
  const triggerValue = current ? cliValueOf(current.id) : active.kind === "agent" ? agentValueOf(active.id) : DEFAULT_VALUE;

  const openMenu = () => {
    const el = btnRef.current;
    if (!el) return;
    /* 打开时刷新一份上下文（专家中心 / CLI 目录可能刚在设置里改过）。 */
    void refreshAgentPresetContext();
    const r = el.getBoundingClientRect();
    const placed = placePopover(
      { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
      { w: Math.max(r.width, 272), h: Math.min(360, window.innerHeight - 24) },
      { axis: "y", gap: 6 },
    );
    setRect({
      left: placed.left,
      top: placed.top,
      width: placed.width,
      maxHeight: Math.min(360, placed.maxHeight),
      openUp: placed.side === "above",
      anchorTop: r.top,
    });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); setOpen(false); btnRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  /* 12-26：未安装的 CLI 行「去安装」—— 关菜单并跳到 CLI 智能体设置页（装完回来该行自动变为可选）。 */
  const jumpToCliAgents = () => {
    setOpen(false);
    onOpenCliAgents?.();
  };

  const pick = (next: string) => {
    if (next.startsWith("agent:")) {
      const preset = presetsState.items.find((item) => item.id === next.slice("agent:".length));
      if (!preset) return;
      const avail = agentPresetAvailability(preset, { cliInstalled, experts: expertsKeys });
      if (!avail.ok) return;
      setOpen(false);
      btnRef.current?.focus();
      if (active.kind === "agent" && active.id === preset.id) return;
      setActiveTaskAgent(taskAgentOfPreset(preset, clis));
      onNotice?.("已切换智能体", `新任务将由「${preset.name}」执行（${agentPresetEngineLabel(preset.engine, clis)}）；下方会话列表已切换为它的会话`);
      return;
    }
    const agent: TaskAgent = next.startsWith("cli:")
      ? normalizeTaskAgent({ kind: "cli", id: next.slice(4), name: clis.find((c) => c.id === next.slice(4))?.name ?? next.slice(4), bin: clis.find((c) => c.id === next.slice(4))?.bin ?? "" })
      : { ...DEFAULT_TASK_AGENT };
    setOpen(false);
    btnRef.current?.focus();
    if (agent.kind === "cli" && agent.id === current?.id) return;
    if (agent.kind === "default" && active.kind === "default") return;
    setActiveTaskAgent(agent);
    onNotice?.(
      "已切换智能体",
      agent.kind === "cli"
        ? `新任务将由 ${agent.name} 直接执行（不经主智能体转派）；下方会话列表已切换为 ${agent.name} 的会话`
        : `新任务将由 ${DEFAULT_LINE_LABEL} 直接执行；下方会话列表已切换为主智能体会话`,
    );
  };

  /* 选中但目录里暂时没有（加载中/刚被删）—— 额外补一条，避免下拉里没有当前项。 */
  const extraOption: CliOption[] = current && !currentCli
    ? [{ id: current.id, name: `${current.name}（未检测到）`, bin: "", installed: true, description: "" }]
    : [];
  const menuOptions = useMemo<CliOption[]>(() => [...clis, ...extraOption], [clis, current?.id, currentCli]);

  /* 12-26 用户令：默认智能体的头像要与右侧对话里 Codex 的头像一致 —— 即用户中心里配置的 Codex 头像
     （`CodexAvatar`：上传过就用上传的，否则内置默认），⛔ 不再用 subagent 图集的固定 seed。 */
  const triggerAvatar = active.kind === "agent"
    ? (
        <AgentPresetAvatar
          agent={activePreset ?? { id: active.id, type: active.agentType as AgentPreset["type"], avatarSeed: "", expertSource: null }}
          experts={presetsState.experts}
          size={26}
        />
      )
    : current
      ? <AgentAvatar kind="subagent" seed={agentAvatarSeedOf(current)} size={26} />
      : <CodexAvatar size={26} />;

  return (
    <div className="agent-switcher">
      <button
        type="button"
        ref={btnRef}
        className={`agent-switcher-trigger${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="选择执行智能体"
        title={triggerTitle}
        onClick={(event) => { event.stopPropagation(); if (open) setOpen(false); else openMenu(); }}
      >
        {/* 12-26 用户令：外面那个机器人图标改成当前智能体的头像（与菜单 / CLI 智能体界面同源头像）。 */}
        <span className={`agent-switcher-mark${current || active.kind === "agent" ? " is-cli" : ""}`} aria-hidden>
          {triggerAvatar}
        </span>
        <span className="agent-switcher-text">
          <strong className="agent-switcher-name">{triggerName}</strong>
        </span>
        {current && !currentInstalled ? <span className="agent-menu-badge">未安装</span> : null}
        {activePresetAvailability && !activePresetAvailability.ok ? <span className="agent-menu-badge">{activePresetAvailability.reason}</span> : null}
        <ChevronDown size={14} className={`agent-switcher-caret${open ? " is-open" : ""}`} aria-hidden />
      </button>
      {open && rect && createPortal(
        <>
          <div className="app-select-overlay" onPointerDown={() => setOpen(false)} />
          <div
            ref={menuRef}
            className="agent-menu"
            role="listbox"
            aria-label="选择执行智能体"
            style={rect.openUp
              ? { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.anchorTop + 6, maxHeight: rect.maxHeight }
              : { left: rect.left, width: rect.width, top: rect.top, maxHeight: rect.maxHeight }}
          >
            {/* 12-26：新建智能体入口放在菜单最上方 —— 本机 CLI 智能体清单很长（20+ 条，未安装的也列出），
                放末尾时要滚到底才看得见（实测截图）。 */}
            <button
              type="button"
              role="option"
              aria-selected={false}
              className="agent-menu-item is-action"
              title="新建智能体：Codex 引擎智能体 / 专家智能体 / CLI 引擎智能体"
              onClick={(event) => { event.stopPropagation(); setOpen(false); setPresetDialogOpen(true); }}
            >
              <span className="agent-menu-icon" aria-hidden><Plus size={16} /></span>
              <span className="agent-menu-main">
                <strong>新建智能体</strong>
              </span>
            </button>
            <div className="agent-menu-sep" role="separator" />
            <div className="agent-menu-section">内置</div>
            <button
              type="button"
              role="option"
              aria-selected={triggerValue === DEFAULT_VALUE}
              className={`agent-menu-item${triggerValue === DEFAULT_VALUE ? " is-selected" : ""}`}
              onClick={(event) => { event.stopPropagation(); pick(DEFAULT_VALUE); }}
            >
              <span className="agent-menu-icon" aria-hidden><CodexAvatar size={24} /></span>
              <span className="agent-menu-main">
                <strong>{DEFAULT_LINE_LABEL}</strong>
              </span>
              {triggerValue === DEFAULT_VALUE ? <Check size={14} className="agent-menu-check" /> : null}
            </button>
            {presetsState.items.length > 0 && (
              <>
                <div className="agent-menu-section">我的智能体</div>
                {presetsState.items.map((preset) => {
                  const value = agentValueOf(preset.id);
                  const selected = triggerValue === value;
                  const avail = agentPresetAvailability(preset, { cliInstalled, experts: expertsKeys });
                  const engineText = agentPresetEngineLabel(preset.engine, clis);
                  /* 引擎没装的可点：跳到 CLI 智能体安装页；其它不可用（专家来源失效）保持置灰。 */
                  const canJump = !avail.ok && avail.reason === "CLI 引擎未安装";
                  return (
                    <button
                      key={value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      aria-disabled={!avail.ok || undefined}
                      disabled={!avail.ok && !canJump}
                      title={avail.ok ? `${preset.name} — ${AGENT_PRESET_TYPE_LABELS[preset.type]} · ${engineText}${preset.description ? ` · ${preset.description}` : ""}` : canJump ? `${preset.name} 的 CLI 引擎未安装 —— 点击跳到「CLI 智能体」界面安装` : `${preset.name} 暂不可用：${avail.reason}`}
                      className={`agent-menu-item${selected ? " is-selected" : ""}${avail.ok ? "" : canJump ? " is-missing" : " is-disabled"}`}
                      onClick={(event) => { event.stopPropagation(); if (avail.ok) pick(value); else if (canJump) jumpToCliAgents(); }}
                    >
                      <span className="agent-menu-icon is-cli" aria-hidden>
                        <AgentPresetAvatar agent={preset} experts={presetsState.experts} size={24} />
                      </span>
                      <span className="agent-menu-main">
                        <strong>{preset.name}</strong>
                      </span>
                      {selected ? <Check size={14} className="agent-menu-check" /> : !avail.ok ? (canJump ? <span className="agent-menu-link"><ArrowUpRight size={12} />去安装</span> : <span className="agent-menu-badge">{avail.reason}</span>) : null}
                    </button>
                  );
                })}
              </>
            )}
            <div className="agent-menu-section">本机 CLI 智能体</div>
            {menuOptions.map((cli) => {
              const value = cliValueOf(cli.id);
              const selected = triggerValue === value;
              const missing = !cli.installed;
              return (
                <button
                  key={value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  aria-disabled={missing || undefined}
                  title={missing ? `${cli.name} 未安装 —— 点击跳到「CLI 智能体」界面安装` : `${cli.name}${cli.description ? ` — ${cli.description}` : ""}`}
                  className={`agent-menu-item${selected ? " is-selected" : ""}${missing ? " is-missing" : ""}`}
                  /* 12-26 用户令：未安装的 CLI 行加「去安装」跳转（点击整行也可），跳到 CLI 智能体界面安装。 */
                  onClick={(event) => { event.stopPropagation(); if (missing) jumpToCliAgents(); else pick(value); }}
                >
                  <span className="agent-menu-icon is-cli" aria-hidden>
                    <AgentAvatar kind="subagent" seed={agentAvatarSeedOf(cli)} size={24} />
                  </span>
                  <span className="agent-menu-main">
                    <strong>{cliLineLabel(cli.name)}</strong>
                  </span>
                  {selected ? <Check size={14} className="agent-menu-check" /> : missing ? <span className="agent-menu-link"><ArrowUpRight size={12} />去安装</span> : null}
                </button>
              );
            })}
          </div>
        </>,
        document.body,
      )}
      {presetDialogOpen && (
        <AgentPresetDialog
          experts={presetsState.experts}
          cliAgents={presetsState.cliAgents}
          onClose={() => setPresetDialogOpen(false)}
          onSaved={(item) => {
            setPresetDialogOpen(false);
            /* ⛔ 先等列表刷进 store 再设 active：否则 fallback effect 看到「active 指向一个列表里还没有的 id」
               ⇒ 当场判成「已被删除」把刚创建的选择回落成默认（实测复现）。 */
            void (async () => {
              await refreshAgentPresets();
              const avail = agentPresetAvailability(item, { cliInstalled, experts: expertsKeys });
              if (!avail.ok) {
                onNotice?.("已创建智能体", `「${item.name}」已创建（${avail.reason}，装好/修复后即可在左侧下拉框选用）`);
                return;
              }
              setActiveTaskAgent(taskAgentOfPreset(item, clis));
              onNotice?.("已创建智能体", `新任务将由「${item.name}」执行（${agentPresetEngineLabel(item.engine, clis)}）；可在左侧下拉框随时切换`);
            })();
          }}
        />
      )}
    </div>
  );
}
