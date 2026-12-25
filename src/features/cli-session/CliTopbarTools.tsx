/**
 * Orca（CLI 直连）会话的顶栏专属工具（12-25 六版，替换原先时间线上方的整条 worktree 条）：
 * 对话区仍完全交给主时间线 MainStageTimeline；这里只把 Orca 专属能力收进**顶栏**：
 *   · 「派给其他智能体」按钮（常驻）→ 弹层选目标 Orca 智能体 + 写任务，派给它的新子会话；
 *   · worktree 胶囊（仅在真的有独立 worktree 时出现）→ 弹层查看改动 / 合并回主干 / 丢弃。
 * ⛔ 弹层必须 portal 到 body + fixed（.topbar 自带 z-index 层叠上下文，面板留在顶栏里会被吞）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, GitBranch, LoaderCircle, Send, Trash2, UserRoundPlus, X } from "lucide-react";
import { AppSelect } from "../../components/AppSelect";
import {
  discardCliSessionWorktree,
  dispatchCliSessionTask,
  fetchCliSessionWorktree,
  getCliSessionState,
  getCliSessionThreads,
  mergeCliSessionWorktree,
  subscribeCliSession,
  type CliWorktreeInfoView,
} from "../../lib/cli-session-store.mjs";

type CliTopbarApp = {
  showToast?: (title: string, text?: unknown, threadId?: string) => void;
  openAppConfirm?: (title: string, text: string, confirmLabel?: string) => Promise<boolean>;
};

type DispatchOption = { id: string; name: string; installed: boolean };

const DISPATCH_WIDTH = 360;
const WORKTREE_WIDTH = 380;

/** 按触发按钮的位置算弹层坐标（右缘对齐按钮，并夹在视口内）。 */
function popPlacement(el: HTMLElement | null, width: number): { left: number; top: number } | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    top: rect.bottom + 8,
  };
}

/** 顶栏工具组：派活按钮 + （有独立 worktree 时的）worktree 胶囊及其弹层。 */
export function CliTopbarTools({ threadId, app }: { threadId: string; app: CliTopbarApp }) {
  const [pop, setPop] = useState<{ kind: "dispatch" | "wt"; left: number; top: number } | null>(null);
  const [wt, setWt] = useState<CliWorktreeInfoView | null>(null);
  const [wtBusy, setWtBusy] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [targets, setTargets] = useState<DispatchOption[]>([]);
  const [targetId, setTargetId] = useState("");
  const [taskText, setTaskText] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [running, setRunning] = useState(false);
  const wtBtnRef = useRef<HTMLButtonElement>(null);
  const dispatchBtnRef = useRef<HTMLButtonElement>(null);

  const entry = useCallback(() => getCliSessionThreads().find((item) => item.id === threadId), [threadId]);
  const refreshWt = useCallback(async () => {
    if (!entry()?.worktree) { setWt(null); return; }
    const info = await fetchCliSessionWorktree(threadId);
    setWt(info.isolated ? info : null);
  }, [threadId, entry]);

  useEffect(() => {
    const read = () => {
      setRunning(Boolean(getCliSessionState(threadId).running));
      void refreshWt();
    };
    read();
    return subscribeCliSession(read);
  }, [threadId, refreshWt]);

  /* 弹层开着时：Esc / 窗口缩放关闭（坐标是按打开时的按钮位置算的）。 */
  useEffect(() => {
    if (!pop) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setPop(null); };
    const onResize = () => setPop(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [pop]);

  /* 派活目标 = 其它已安装可用的 Orca 智能体（排除本会话自己的智能体）。 */
  const openDispatch = useCallback(async () => {
    const placed = popPlacement(dispatchBtnRef.current, DISPATCH_WIDTH);
    if (!placed) return;
    setPop((cur) => (cur?.kind === "dispatch" ? null : { kind: "dispatch", ...placed }));
    try {
      const [catalog, listed] = await Promise.all([
        window.codex.listDispatchCatalog?.() as Promise<{ targets?: Array<{ kind?: string; key?: string; name?: string; installed?: boolean }> } | undefined>,
        window.codex.listCliAgents?.().catch(() => null) as Promise<{ items?: Array<{ id?: string; bin?: string }> } | null>,
      ]);
      const binOf = new Map((listed?.items ?? []).map((item) => [String(item.id ?? ""), String(item.bin ?? "")]));
      const selfId = String(entry()?.cliAgentId ?? "");
      const list = (catalog?.targets ?? [])
        .filter((t) => t.kind === "cli" && t.key && String(t.key) !== selfId)
        .map((t) => ({ id: String(t.key), name: String(t.name ?? t.key), installed: t.installed !== false && Boolean(binOf.get(String(t.key))) }))
        .filter((t) => t.installed)
        .sort((a, b) => a.name.localeCompare(b.name));
      setTargets(list);
      setTargetId((cur) => (cur && list.some((t) => t.id === cur) ? cur : list[0]?.id ?? ""));
    } catch {
      setTargets([]);
    }
  }, [entry]);

  async function doDispatch() {
    const text = taskText.trim();
    if (!text || !targetId || dispatching) return;
    setDispatching(true);
    const res = await dispatchCliSessionTask({ fromSessionId: threadId, targetAgentId: targetId, text });
    setDispatching(false);
    if (res.ok) {
      const target = targets.find((t) => t.id === targetId);
      app.showToast?.("已派发任务", `已交给 ${target?.name ?? targetId} 的新子会话（独立 worktree）执行；可在侧栏点开查看过程，完成后回执写回本会话`);
      setPop(null);
      setTaskText("");
    } else {
      app.showToast?.("派发失败", res.error ?? "派发失败");
    }
  }

  async function mergeBack() {
    if (!wt || wtBusy) return;
    const ok = app.openAppConfirm
      ? await app.openAppConfirm("合并回主干", `会在 worktree 里提交改动，并合并分支 ${wt.branch} 到主仓库当前分支${wt.baseBranch ? `（基线 ${wt.baseBranch}）` : ""}。若冲突会自动回滚合并状态并列出冲突文件。`, "合并")
      : false;
    if (!ok) return;
    setWtBusy(true);
    const res = await mergeCliSessionWorktree(threadId);
    setWtBusy(false);
    if (res.ok) app.showToast?.("已合并回主干", res.committed ? "会话分支改动已提交并合并到主仓库" : "会话分支已合并到主仓库");
    else app.showToast?.("合并未完成", res.error ?? "合并失败");
    await refreshWt();
  }

  async function discardAll() {
    if (!wt || wtBusy) return;
    const ok = app.openAppConfirm
      ? await app.openAppConfirm("丢弃改动", `将删除分支 ${wt.branch} 与它的独立 worktree，本会话在 worktree 里的文件改动会丢失（聊天记录保留；下次发送会重新建干净 worktree）。`, "丢弃改动")
      : false;
    if (!ok) return;
    setWtBusy(true);
    const res = await discardCliSessionWorktree(threadId);
    setWtBusy(false);
    if (res.ok) app.showToast?.("已丢弃改动", "worktree 与分支已删除");
    else app.showToast?.("丢弃失败", res.error ?? "丢弃失败");
    await refreshWt();
  }

  const changeCount = wt?.files.length ?? 0;
  const dispatchOpen = pop?.kind === "dispatch";
  const wtOpen = pop?.kind === "wt";

  return (
    <div className="cli-tb-tools">
      {wt ? (
        <button
          ref={wtBtnRef}
          type="button"
          className="cli-tb-chip"
          title={`独立 worktree：${wt.worktree}`}
          aria-expanded={wtOpen}
          onClick={() => {
            if (wtOpen) { setPop(null); return; }
            const placed = popPlacement(wtBtnRef.current, WORKTREE_WIDTH);
            if (placed) setPop({ kind: "wt", ...placed });
          }}
        >
          <GitBranch size={13} />
          <span className="cli-tb-chip-branch">{wt.branch}</span>
          {changeCount ? <span className="cli-tb-chip-count">{changeCount}</span> : null}
          <ChevronDown size={12} className="cli-tb-caret" />
        </button>
      ) : null}
      <button
        ref={dispatchBtnRef}
        type="button"
        className="cli-tb-dispatch"
        title="派给其他智能体：交给另一个 Orca 智能体的新子会话执行（独立 worktree，完成后回执写回本会话）"
        aria-expanded={dispatchOpen}
        onClick={() => void openDispatch()}
      >
        <UserRoundPlus size={14} />
        <span>派给其他智能体</span>
      </button>

      {pop ? createPortal(
        <>
          <div className="cli-tb-backdrop" onClick={() => setPop(null)} />
          <div
            className="cli-tb-pop"
            role="dialog"
            aria-label={dispatchOpen ? "派给其他智能体" : "会话 worktree"}
            style={{ left: pop.left, top: pop.top, width: dispatchOpen ? DISPATCH_WIDTH : WORKTREE_WIDTH }}
          >
            <div className="cli-tb-pop-head">
              {dispatchOpen ? <UserRoundPlus size={14} /> : <GitBranch size={14} />}
              <strong>{dispatchOpen ? "派给其他智能体" : "独立 worktree"}</strong>
              <button type="button" className="cli-tb-close" title="关闭" onClick={() => setPop(null)}><X size={14} /></button>
            </div>
            {dispatchOpen ? (
              <div className="cli-tb-pop-body">
                <div className="cli-dispatch-row">
                  <span className="cli-dispatch-label">目标 Orca 智能体</span>
                  {targets.length ? (
                    <AppSelect
                      className="cli-dispatch-select"
                      value={targetId}
                      onChange={setTargetId}
                      options={targets.map((t) => ({ value: t.id, label: t.name }))}
                      ariaLabel="选择派发目标智能体"
                    />
                  ) : (
                    <span className="cli-worktree-note">没有其它可用的 Orca 智能体（先在设置里安装并启用）</span>
                  )}
                </div>
                <textarea
                  className="cli-dispatch-input"
                  placeholder="写下要交给它做的任务（会为它新建子会话与独立 worktree，完成后回执写回本会话）"
                  value={taskText}
                  rows={3}
                  autoFocus
                  onChange={(event) => setTaskText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void doDispatch(); }
                  }}
                />
                <div className="cli-dispatch-actions">
                  <span className="cli-worktree-note">Ctrl+Enter 派发</span>
                  <button type="button" className="cli-worktree-btn is-primary" onClick={() => void doDispatch()} disabled={dispatching || !taskText.trim() || !targetId}>
                    {dispatching ? <LoaderCircle size={12} className="spin" /> : <Send size={12} />} 派发
                  </button>
                </div>
              </div>
            ) : wt ? (
              <div className="cli-tb-pop-body">
                <div className="cli-wt-meta">
                  <span className="cli-worktree-branch">{wt.branch}</span>
                  <span className="cli-worktree-note">
                    独立 worktree{wt.baseBranch ? ` · 基于 ${wt.baseBranch}` : ""}{changeCount ? ` · ${changeCount} 个文件改动` : " · 暂无改动"}
                  </span>
                </div>
                <div className="cli-wt-actions">
                  <button type="button" className="cli-worktree-btn" onClick={() => setShowDiff((v) => !v)} disabled={!changeCount && !wt.stat}>
                    {showDiff ? "收起改动" : "查看改动"}
                  </button>
                  <button type="button" className="cli-worktree-btn is-primary" onClick={() => void mergeBack()} disabled={wtBusy || running || (!changeCount && !wt.stat)}>
                    {wtBusy ? <LoaderCircle size={12} className="spin" /> : null}{wtBusy ? "处理中…" : "合并回主干"}
                  </button>
                  <button type="button" className="cli-worktree-btn is-danger" onClick={() => void discardAll()} disabled={wtBusy || running}>
                    <Trash2 size={12} /> 丢弃
                  </button>
                </div>
                {showDiff ? (
                  <div className="cli-worktree-diff">
                    {wt.files.length ? (
                      <ul className="cli-worktree-files">
                        {wt.files.slice(0, 40).map((file) => <li key={file}>{file}</li>)}
                      </ul>
                    ) : null}
                    <pre className="cli-worktree-stat">{wt.stat || "暂无未合并改动"}</pre>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </>,
        document.body,
      ) : null}
    </div>
  );
}
