/**
 * CLI 直连会话主舞台（12-25，二版）：复用 Codex Harness 原生对话展示（12-25 用户令：
 * 「cli 智能体的也接 codexharness 原生对话的展示效果和聊天组件和侧边栏那些，都接同一套」）。
 *
 * 做法：把 CLI 会话消息转成合成 Turn（buildCliConversationTurns），交给引擎时间线同款
 * `MemoTurnView` 渲染 —— 用户气泡、助手卡片、Markdown、复制/引用页脚、运行中计时全部走原组件；
 * ⛔ 不再自绘气泡。引擎会话专属且对 CLI 无意义的动作（分支/编辑重发）替换成明确提示。
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { MemoTurnView } from "../session-turn";
import type { FoldHandlers } from "../session-queue";
import type { Turn } from "../../lib/turn";
import { Bot, LoaderCircle } from "lucide-react";
import {
  buildCliConversationTurns,
  ensureCliSessionLoaded,
  getCliSessionState,
  getCliSessionThreads,
  subscribeCliSession,
} from "../../lib/cli-session-store.mjs";

type CliStageApp = {
  messageHandlers: FoldHandlers;
  showToast?: (title: string, text?: unknown, threadId?: string) => void;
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

  useEffect(() => { void ensureCliSessionLoaded(threadId); }, [threadId]);
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [threadId, state.messages.length, state.liveText, state.running]);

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

  const lastId = turns.length ? turns[turns.length - 1].id : "";

  return (
    <div className="timeline-wrap cli-session-wrap">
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
