/**
 * 任务智能体切换器（12-25）—— 侧栏「新建任务」上方。
 *
 * 设计对照 Orca / QwenPaw 的智能体切换：
 *   · 只展示「当前选中的执行智能体」，下拉切换后**只影响下一个新建任务**；
 *   · 已有会话不重置、不改归属（会话归属记在 thread-agent-map，按 threadId 隔离）；
 *   · 列表 = 内置主智能体 + 可调度的 CLI 智能体（agents:catalog，带 installed 标记）；
 *   · 选中的 CLI 若被停用/卸载/删除，自动回落默认并提示（QwenPaw 同款兜底）。
 * ⛔ 不在这里直接派活、不绕过 dispatch 闸门：新任务只是把隐藏指令带进首条消息，
 *    由模型走既有 agent_invoke(kind="cli") 通道。
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Bot } from "lucide-react";
import { AppSelect } from "../../components/AppSelect";
import {
  DEFAULT_TASK_AGENT,
  fallbackAgent,
  getActiveTaskAgent,
  normalizeTaskAgent,
  setActiveTaskAgent,
  subscribeTaskAgent,
  type TaskAgent,
} from "../../lib/task-agent-store.mjs";

type CliOption = { id: string; name: string; bin: string; installed: boolean; description: string };

const DEFAULT_VALUE = "default";
const cliValueOf = (id: string) => `cli:${id}`;

/** 任务智能体切换器：展示当前选择并可切换（只影响之后的新任务）。 */
export function TaskAgentSwitcher({ onNotice }: { onNotice?: (title: string, detail?: string) => void }) {
  const active = useSyncExternalStore<TaskAgent>(subscribeTaskAgent, getActiveTaskAgent, () => DEFAULT_TASK_AGENT);
  const [clis, setClis] = useState<CliOption[]>([]);
  const [loaded, setLoaded] = useState(false);

  const loadCatalog = useCallback(async () => {
    try {
      const [res, listed] = await Promise.all([
        window.codex.listDispatchCatalog?.() as Promise<{ targets?: Array<{ kind?: string; key?: string; name?: string; installed?: boolean; description?: string }> } | undefined>,
        window.codex.listCliAgents?.().catch(() => null) as Promise<{ items?: Array<{ id?: string; bin?: string }> } | null>,
      ]);
      const binOf = new Map((listed?.items ?? []).map((item) => [String(item.id ?? ""), String(item.bin ?? "")]));
      const list = (res?.targets ?? [])
        .filter((t) => t.kind === "cli" && t.key)
        .map((t) => ({ id: String(t.key), name: String(t.name ?? t.key), bin: binOf.get(String(t.key)) ?? "", installed: t.installed !== false, description: String(t.description ?? "") }))
        .sort((a, b) => Number(b.installed) - Number(a.installed) || a.name.localeCompare(b.name));
      setClis(list);
    } catch {
      setClis([]);
    } finally {
      setLoaded(true);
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

  /* 选中项失效（停用 / 卸载 / 删除 / 被移出目录）⇒ 回落默认智能体（只做一次，避免来回弹）。 */
  useEffect(() => {
    if (!loaded || active.kind !== "cli") return;
    const next = fallbackAgent(active, clis);
    if (next.kind === "default") {
      setActiveTaskAgent(DEFAULT_TASK_AGENT);
      onNotice?.("已回落默认智能体", `「${active.name}」当前不可用（未安装或被停用），新任务改由 Codex Harness 执行`);
    }
  }, [active, clis, loaded, onNotice]);

  const options = useMemo(() => [
    { value: DEFAULT_VALUE, label: "Codex Harness · 主智能体（默认）" },
    ...clis.map((cli) => ({ value: cliValueOf(cli.id), label: `${cli.name}${cli.installed ? "" : "（未安装）"}`, disabled: !cli.installed })),
  ], [clis]);

  const current = active.kind === "cli" ? active : null;
  const value = current ? cliValueOf(current.id) : DEFAULT_VALUE;
  const currentCli = current ? clis.find((c) => c.id === current.id) : undefined;
  /* 选中但目录里暂时没有（加载中/刚被删）—— 下拉仍要能显示当前名，避免值不在 options 里显示空白。 */
  const safeOptions = current && !currentCli
    ? [...options, { value: cliValueOf(current.id), label: `${current.name}（未检测到）`, disabled: false }]
    : options;

  const onPick = (next: string) => {
    const agent: TaskAgent = next.startsWith("cli:")
      ? normalizeTaskAgent({ kind: "cli", id: next.slice(4), name: clis.find((c) => c.id === next.slice(4))?.name ?? next.slice(4), bin: clis.find((c) => c.id === next.slice(4))?.bin ?? "" })
      : { ...DEFAULT_TASK_AGENT };
    if (agent.kind === "cli" && agent.id === current?.id) return;
    if (agent.kind === "default" && !current) return;
    setActiveTaskAgent(agent);
    onNotice?.(
      "已切换智能体",
      agent.kind === "cli"
        ? `新任务将由 ${agent.name} 执行；当前会话保持不变（已有会话的状态和归属不受影响）`
        : "新任务将由 Codex Harness 主智能体执行；当前会话保持不变",
    );
  };

  return (
    <div className="agent-switcher" title="任务智能体：决定新建任务由谁执行；切换只影响之后的新任务，已有会话不变">
      <div className="agent-switcher-head">
        <span className="agent-switcher-kicker"><Bot size={12} />当前智能体</span>
        <span className={`agent-switcher-state${currentCli && !currentCli.installed ? " is-muted" : ""}`}>
          {current ? (currentCli?.installed ? "CLI 智能体" : "不可用") : "内置主智能体"}
        </span>
      </div>
      <div className="agent-switcher-row">
        <Bot size={14} className="agent-switcher-icon" aria-hidden />
        <AppSelect
          className="agent-switcher-select"
          value={value}
          options={safeOptions}
          ariaLabel="选择任务智能体"
          onChange={onPick}
        />
      </div>
    </div>
  );
}
