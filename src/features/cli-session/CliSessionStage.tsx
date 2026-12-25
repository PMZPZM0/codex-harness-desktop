/**
 * CLI 直连会话主舞台（12-25，三版）：复用 Codex Harness 原生对话展示（12-25 用户令：
 * 「cli 智能体的也接 codexharness 原生对话的展示效果和聊天组件和侧边栏那些，都接同一套」）。
 *
 * 做法：把 CLI 会话消息转成合成 Turn（buildCliConversationTurns），交给引擎时间线同款
 * `MemoTurnView` 渲染 —— 用户气泡、助手卡片、Markdown、复制/引用页脚、运行中计时全部走原组件；
 * ⛔ 不再自绘气泡。引擎会话专属且对 CLI 无意义的动作（分支/编辑重发）替换成明确提示。
 *
 * 12-25 追加：顶部 worktree 条（每任务独立 worktree + 分支 `harness/<短id>`）：
 * 显示分支/基线/改动文件数，可展开看 diff、合并回主干、丢弃改动（内置终端也落在该 worktree 里）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MemoTurnView } from "../session-turn";
import type { FoldHandlers } from "../session-queue";
import type { Turn } from "../../lib/turn";
import { Bot, GitBranch, LoaderCircle } from "lucide-react";
import {
  buildCliConversationTurns,
  discardCliSessionWorktree,
  ensureCliSessionLoaded,
  fetchCliSessionWorktree,
  getCliSessionState,
  getCliSessionThreads,
  mergeCliSessionWorktree,
  subscribeCliSession,
  type CliWorktreeInfoView,
} from "../../lib/cli-session-store.mjs";

type CliStageApp = {
  messageHandlers: FoldHandlers;
  showToast?: (title: string, text?: unknown, threadId?: string) => void;
  openAppConfirm?: (title: string, text: string, confirmLabel?: string) => Promise<boolean>;
};

/** CLI 直连会话的对话区：原生 TurnView 渲染合成回合，交互回调复用主对话同一套 handlers。 */
export function CliSessionStage({ threadId, app }: { threadId: string; app: CliStageApp }) {
  const state = useSyncExternalStore(subscribeCliSession, () => getCliSessionState(threadId), () => getCliSessionState(threadId));
  const entry = useSyncExternalStore(
    subscribeCliSession,
    () => getCliSessionThreads().find((item) => item.id === threadId),
    () => getCliSessionThreads().find((item) => item.id === threadId),
  );
  const agentName = entry?.cliAgentName || "Orca 智能体";
  const contentRef = useRef<HTMLDivElement>(null);
  const [wt, setWt] = useState<CliWorktreeInfoView | null>(null);
  const [wtBusy, setWtBusy] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

  useEffect(() => { void ensureCliSessionLoaded(threadId); }, [threadId]);
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [threadId, state.messages.length, state.liveText, state.running]);

  const hasWorktree = Boolean(entry?.worktree);
  const refreshWt = useCallback(async () => {
    if (!hasWorktree) { setWt(null); return; }
    const info = await fetchCliSessionWorktree(threadId);
    setWt(info.isolated ? info : null);
  }, [threadId, hasWorktree]);
  useEffect(() => { void refreshWt(); }, [refreshWt, state.running, state.messages.length]);

  /* 已完成回合按 messages 变化才重建（流式增量只改 liveText ⇒ 历史回合对象引用不变，
     原生 MemoTurnView 的 memo 生效，不会每个 chunk 重渲染整段历史）。 */
  const baseTurns = useMemo(
    () => buildCliConversationTurns({ messages: state.messages, running: false }) as unknown as Turn[],
    [state.messages],
  );
  const turns = useMemo<Turn[]>(() => {
    if (!state.running || !baseTurns.length) return baseTurns;
    const last = baseTurns[baseTurns.length - 1];
    if (last.items.some((item) => item.type === "agentMessage")) return baseTurns;
    const items = [...last.items];
    if (String(state.liveText ?? "").trim()) {
      items.push({ id: `cli-live-${last.id}`, type: "agentMessage", text: state.liveText, status: "inProgress" } as Turn["items"][number]);
    }
    return [...baseTurns.slice(0, -1), { ...last, status: "inProgress", items }];
  }, [baseTurns, state.running, state.liveText]);

  /* 主对话同一套 handlers，仅把引擎专属动作（分支 / 编辑重发）换成对 CLI 会话的明确说明。 */
  const handlers = useMemo<FoldHandlers>(() => ({
    ...app.messageHandlers,
    onFork: () => { app.showToast?.("CLI 会话不支持分支", "本会话由本地 CLI 进程直接执行，暂无分支能力"); },
    onEdit: () => { app.showToast?.("CLI 会话不支持编辑重发", "本会话直接在下方重新发送一条消息即可"); },
  }), [app.messageHandlers, app.showToast]);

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

  const lastId = turns.length ? turns[turns.length - 1].id : "";
  const changeCount = wt?.files.length ?? 0;

  return (
    <div className="timeline-wrap cli-session-wrap">
      {wt ? (
        <div className="cli-worktree-bar">
          <div className="cli-worktree-row">
            <GitBranch size={13} className="cli-worktree-icon" />
            <span className="cli-worktree-branch" title={wt.worktree}>{wt.branch}</span>
            <span className="cli-worktree-note">独立 worktree{wt.baseBranch ? ` · 基于 ${wt.baseBranch}` : ""}{changeCount ? ` · ${changeCount} 个文件改动` : " · 暂无改动"}</span>
            <span className="cli-worktree-actions">
              <button type="button" className="cli-worktree-btn" onClick={() => setShowDiff((v) => !v)} disabled={!changeCount && !wt.stat}>
                {showDiff ? "收起改动" : "查看改动"}
              </button>
              <button type="button" className="cli-worktree-btn" onClick={() => void mergeBack()} disabled={wtBusy || state.running || (!changeCount && !wt.stat)}>
                {wtBusy ? "处理中…" : "合并回主干"}
              </button>
              <button type="button" className="cli-worktree-btn is-danger" onClick={() => void discardAll()} disabled={wtBusy || state.running}>
                丢弃
              </button>
            </span>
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
      <div className="timeline cli-session-timeline" ref={contentRef}>
        {!state.loaded && state.messages.length === 0 ? (
          <div className="cli-session-loading" role="status"><LoaderCircle size={14} className="spin" />正在读取会话记录…</div>
        ) : turns.length === 0 && !state.running ? (
          <div className="cli-session-empty">
            <div className="cli-session-empty-icon"><Bot size={22} /></div>
            <p>在下方输入消息，将由 <strong>{agentName}</strong> 直接执行。</p>
            <small>切换顶栏智能体只影响会话列表与之后的会话；本会话归属 {agentName}。</small>
          </div>
        ) : (
          <>
            {turns.map((turn) => (
              <MemoTurnView
                key={turn.id}
                turn={turn}
                threadId={threadId}
                isLastTurn={turn.id === lastId}
                handlers={handlers}
                assistantName={agentName}
              />
            ))}
            {state.running && !String(state.liveText ?? "").trim() && state.progressText ? (
              <div className="cli-run-progress" role="status"><LoaderCircle size={13} className="spin" />{state.progressText}</div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
