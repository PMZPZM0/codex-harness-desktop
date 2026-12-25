/**
 * CLI 直连会话主舞台（12-25）：当会话 id 以 `cli-session:` 开头时替代引擎时间线渲染。
 *
 * 消息来自本地存档（打开时读、运行中收 cli-session-live 流式增量）；
 * ⛔ 不走引擎 TurnView（那些回合来自引擎，CLI 直连会话没有引擎回合）。
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Bot, CircleStop, LoaderCircle } from "lucide-react";
import { Markdown } from "../markdown";
import {
  ensureCliSessionLoaded,
  getCliSessionState,
  getCliSessionThreads,
  stopCliSessionRun,
  subscribeCliSession,
} from "../../lib/cli-session-store.mjs";

/** CLI 直连会话的对话区：用户消息 + CLI 回复（流式）+ 停止按钮。 */
export function CliSessionStage({ threadId }: { threadId: string }) {
  const state = useSyncExternalStore(subscribeCliSession, () => getCliSessionState(threadId), () => getCliSessionState(threadId));
  const entry = useSyncExternalStore(
    subscribeCliSession,
    () => getCliSessionThreads().find((item) => item.id === threadId),
    () => getCliSessionThreads().find((item) => item.id === threadId),
  );
  const agentName = entry?.cliAgentName || "CLI 智能体";
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => { void ensureCliSessionLoaded(threadId); }, [threadId]);
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [threadId, state.messages.length, state.liveText, state.running]);

  return (
    <div className="timeline-wrap cli-session-wrap">
      <div className="timeline cli-session-timeline" ref={contentRef}>
        <div className="cli-session-banner" title="本会话不走主智能体转派：你发的每条消息都直接交给本机 CLI 进程执行">
          <span className="cli-session-agent-chip"><Bot size={13} />{agentName}</span>
          <span className="cli-session-banner-text">CLI 进程直接接管本会话 · 消息由它本机执行</span>
        </div>
        {!state.loaded && state.messages.length === 0 ? (
          <div className="cli-session-loading" role="status"><LoaderCircle size={14} className="spin" />正在读取会话记录…</div>
        ) : state.messages.length === 0 && !state.running ? (
          <div className="cli-session-empty">
            <div className="cli-session-empty-icon"><Bot size={22} /></div>
            <p>在下方输入消息，将由 <strong>{agentName}</strong> 直接执行。</p>
            <small>切换顶栏智能体只影响会话列表与之后的会话；本会话归属 {agentName}。</small>
          </div>
        ) : (
          <div className="cli-session-messages">
            {state.messages.map((msg) => msg.role === "user" ? (
              <div className="cli-msg cli-msg-user" key={msg.id}>
                <div className="cli-msg-user-bubble">{msg.text}</div>
              </div>
            ) : (
              <div className={`cli-msg cli-msg-assistant${msg.ok === false ? " is-error" : ""}`} key={msg.id}>
                <div className="cli-msg-head">
                  <span className="cli-msg-avatar"><Bot size={13} /></span>
                  <strong>{agentName}</strong>
                </div>
                <div className="cli-msg-body"><Markdown>{msg.text}</Markdown></div>
              </div>
            ))}
            {state.running && (
              <div className="cli-msg cli-msg-assistant is-live">
                <div className="cli-msg-head">
                  <span className="cli-msg-avatar"><Bot size={13} /></span>
                  <strong>{agentName}</strong>
                  <small className="cli-msg-live-tag">执行中</small>
                  <button type="button" className="cli-msg-stop" onClick={() => void stopCliSessionRun(threadId)}><CircleStop size={13} />停止</button>
                </div>
                <div className="cli-msg-body">
                  {state.liveText
                    ? <Markdown>{state.liveText}</Markdown>
                    : <span className="cli-msg-waiting"><LoaderCircle size={13} className="spin" />{agentName} 正在启动并思考…</span>}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
