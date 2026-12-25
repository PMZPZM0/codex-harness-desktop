/**
 * 任务智能体切换器（12-25）—— 侧栏「新建任务」上方。
 *
 * 强切换语义（12-25 改版）：选中的 CLI 直接接管会话 —— 新任务由本地 CLI 进程直接执行
 * （electron/cli-sessions.ts），不再让主智能体转派；下方会话列表也跟着当前智能体刷新
 * （内置主智能体 = 引擎会话；某个 CLI = 它的直连会话）。
 * · 已有普通引擎会话不受顶栏选择影响（点开旧会话发消息仍走引擎）；
 * · 选中 CLI 若之后被停用/卸载/删除，自动回落默认并提示。
 * 界面：简洁的一行触发行 + 富信息下拉（分组标题 / 图标 / 状态 / 勾选）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { placePopover } from "../../components/AnchorPopover";
import { AgentAvatar } from "../../components/AgentAvatar";
import {
  DEFAULT_TASK_AGENT,
  fallbackDecisionAfterCatalog,
  getActiveTaskAgent,
  normalizeTaskAgent,
  setActiveTaskAgent,
  subscribeTaskAgent,
  type TaskAgent,
} from "../../lib/task-agent-store.mjs";

type CliOption = { id: string; name: string; bin: string; installed: boolean; description: string };

const DEFAULT_VALUE = "default";
const cliValueOf = (id: string) => `cli:${id}`;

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

/** 任务智能体切换器：展示当前选择并可切换（CLI 直接接管新会话）。 */
export function TaskAgentSwitcher({ onNotice }: { onNotice?: (title: string, detail?: string) => void }) {
  const active = useSyncExternalStore<TaskAgent>(subscribeTaskAgent, getActiveTaskAgent, () => DEFAULT_TASK_AGENT);
  const [clis, setClis] = useState<CliOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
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

  /* 选中项失效（停用 / 卸载 / 删除 / 被移出目录）⇒ 回落默认智能体（只做一次，避免来回弹）。
     ⛔ 只在目录**成功加载过**（loaded）时才判：拉取失败不算「目录里没有它」（见 fallbackDecisionAfterCatalog）。 */
  useEffect(() => {
    if (active.kind !== "cli") return;
    const decision = fallbackDecisionAfterCatalog({ loadOk: loaded, active, availableCli: clis });
    if (!decision.fallback) return;
    setActiveTaskAgent(DEFAULT_TASK_AGENT);
    onNotice?.("已回落默认智能体", `「${active.name}」当前不可用（未安装或被停用），新任务改由 ${DEFAULT_LINE_LABEL} 执行`);
  }, [active, clis, loaded, onNotice]);

  const current = active.kind === "cli" ? active : null;
  const currentCli = current ? clis.find((c) => c.id === current.id) : undefined;
  const currentInstalled = current ? (currentCli ? currentCli.installed : true) : false;
  const triggerName = current ? cliLineLabel(current.name) : DEFAULT_LINE_LABEL;
  const triggerTitle = current
    ? `当前智能体：${triggerName}${currentInstalled ? "" : "（未安装 · 无法执行）"} —— 切换后新任务由它直接执行，下方会话列表跟着切换`
    : `当前智能体：${triggerName} —— 切换后新任务由它直接执行，下方会话列表跟着切换`;
  const triggerValue = current ? cliValueOf(current.id) : DEFAULT_VALUE;

  const openMenu = () => {
    const el = btnRef.current;
    if (!el) return;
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

  const pick = (next: string) => {
    const agent: TaskAgent = next.startsWith("cli:")
      ? normalizeTaskAgent({ kind: "cli", id: next.slice(4), name: clis.find((c) => c.id === next.slice(4))?.name ?? next.slice(4), bin: clis.find((c) => c.id === next.slice(4))?.bin ?? "" })
      : { ...DEFAULT_TASK_AGENT };
    setOpen(false);
    btnRef.current?.focus();
    if (agent.kind === "cli" && agent.id === current?.id) return;
    if (agent.kind === "default" && !current) return;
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
        <span className={`agent-switcher-mark${current ? " is-cli" : ""}`} aria-hidden>
          <AgentAvatar kind="subagent" seed={agentAvatarSeedOf(current)} size={26} />
        </span>
        <span className="agent-switcher-text">
          <strong className="agent-switcher-name">{triggerName}</strong>
        </span>
        {current && !currentInstalled ? <span className="agent-menu-badge">未安装</span> : null}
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
            <div className="agent-menu-section">内置</div>
            <button
              type="button"
              role="option"
              aria-selected={triggerValue === DEFAULT_VALUE}
              className={`agent-menu-item${triggerValue === DEFAULT_VALUE ? " is-selected" : ""}`}
              onClick={(event) => { event.stopPropagation(); pick(DEFAULT_VALUE); }}
            >
              <span className="agent-menu-icon" aria-hidden><AgentAvatar kind="subagent" seed={DEFAULT_AVATAR_SEED} size={24} /></span>
              <span className="agent-menu-main">
                <strong>{DEFAULT_LINE_LABEL}</strong>
              </span>
              {triggerValue === DEFAULT_VALUE ? <Check size={14} className="agent-menu-check" /> : null}
            </button>
            <div className="agent-menu-section">本机 CLI 智能体</div>
            {menuOptions.map((cli) => {
              const value = cliValueOf(cli.id);
              const selected = triggerValue === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  aria-disabled={!cli.installed || undefined}
                  disabled={!cli.installed}
                  title={cli.installed ? `${cli.name}${cli.description ? ` — ${cli.description}` : ""}` : `${cli.name} 未安装（到 设置 → 开发工具 → CLI 智能体 安装）`}
                  className={`agent-menu-item${selected ? " is-selected" : ""}${cli.installed ? "" : " is-disabled"}`}
                  onClick={(event) => { event.stopPropagation(); if (cli.installed) pick(value); }}
                >
                  <span className="agent-menu-icon is-cli" aria-hidden>
                    <AgentAvatar kind="subagent" seed={agentAvatarSeedOf(cli)} size={24} />
                  </span>
                  <span className="agent-menu-main">
                    <strong>{cliLineLabel(cli.name)}</strong>
                  </span>
                  {selected ? <Check size={14} className="agent-menu-check" /> : !cli.installed ? <span className="agent-menu-badge">未安装</span> : null}
                </button>
              );
            })}
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}
