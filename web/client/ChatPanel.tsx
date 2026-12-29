/**
 * 网页版「对话」页（第二批 MVP）：
 * 侧栏会话列表 + 消息流（思考/步骤/正文流式）+ 输入框（Enter 发送 / Shift+Enter 换行）+ 停止。
 * 后端见 web/server/chat.ts：当前默认演示引擎，配置 WEB_CHAT_ENGINE=codex 后切到服务器上的 Codex 引擎。
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Bot, CheckCircle2, ChevronDown, LoaderCircle, MessageSquarePlus, Pencil, Send, Square, Trash2, UserRound } from "lucide-react";
import { api } from "./api";

type EngineInfo = { kind: "mock" | "codex"; label: string; model: string; demo: boolean; note: string };
type ChatSummary = { id: string; title: string; updatedAt: number; messageCount: number; preview?: string };
type ChatMessage = { id: string; role: "user" | "assistant"; text: string; thinking?: string; steps?: string[]; status?: "streaming" | "done" | "stopped" | "error"; error?: string; createdAt: number };
type ChatSession = { id: string; title: string; messages: ChatMessage[] };

const SUGGESTIONS = [
  "帮我梳理项目里所有待审核的提交和风险",
  "起草一份厂家提交说明模板",
  "总结本周里程碑进展与延期风险",
  "解释项目协同的提交审核流程",
];

/** 轻量 Markdown：围栏代码块 + 行内 **粗体** / `代码`；其余按纯文本换行。 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const lines = text.split("\n");
  const out: ReactNode[] = [];
  lines.forEach((line, li) => {
    if (li > 0) out.push(<br key={`${keyPrefix}-br-${li}`} />);
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter((p) => p !== "");
    parts.forEach((part, pi) => {
      if (part.startsWith("**") && part.endsWith("**")) out.push(<strong key={`${keyPrefix}-${li}-${pi}`}>{part.slice(2, -2)}</strong>);
      else if (part.startsWith("`") && part.endsWith("`")) out.push(<code key={`${keyPrefix}-${li}-${pi}`}>{part.slice(1, -1)}</code>);
      else out.push(<span key={`${keyPrefix}-${li}-${pi}`}>{part}</span>);
    });
  });
  return out;
}

function renderRich(text: string): ReactNode {
  const chunks = String(text ?? "").split("```");
  return chunks.map((chunk, index) => {
    if (index % 2 === 1) {
      const body = chunk.replace(/^[A-Za-z0-9_-]*\r?\n/, "");
      return <pre key={`code-${index}`} className="web-chat-code"><code>{body}</code></pre>;
    }
    if (!chunk.trim()) return null;
    return <div key={`text-${index}`} className="web-chat-para">{renderInline(chunk.replace(/^\n+|\n+$/g, ""), `t${index}`)}</div>;
  });
}

function fmtShortTime(ms: number): string {
  try {
    const d = new Date(ms);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `${d.getMonth() + 1}/${d.getDate()}`;
  } catch { return ""; }
}

/** 对话面板。 */
export function ChatPanel({ onNotice }: { onNotice?: (message: string, tone?: "ok" | "error") => void }) {
  const [engine, setEngine] = useState<EngineInfo | null>(null);
  const [sessions, setSessions] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState("");
  const [session, setSession] = useState<ChatSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [scrollNonce, setScrollNonce] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const composingRef = useRef(false);

  const refreshSessions = useCallback(async (): Promise<ChatSummary[]> => {
    const res = await api<{ sessions: ChatSummary[] }>("/api/web/chat/sessions");
    if (res.ok && Array.isArray(res.sessions)) { setSessions(res.sessions as unknown as ChatSummary[]); return res.sessions as unknown as ChatSummary[]; }
    if (!res.ok) setError(res.error || "读取会话列表失败");
    return [];
  }, []);

  const loadSession = useCallback(async (id: string) => {
    if (!id) { setSession(null); return; }
    const res = await api<{ session: ChatSession }>(`/api/web/chat/sessions/${encodeURIComponent(id)}`);
    if (res.ok && res.session) { setSession(res.session as unknown as ChatSession); setScrollNonce((n) => n + 1); }
    else if (!res.ok) setError(res.error || "读取会话失败");
  }, []);

  useEffect(() => {
    (async () => {
      const info = await api<{ engine: EngineInfo }>("/api/web/chat/info");
      if (info.ok && info.engine) setEngine(info.engine as unknown as EngineInfo);
      const list = await refreshSessions();
      if (list.length > 0) setActiveId(list[0].id);
      setLoading(false);
    })();
  }, [refreshSessions]);

  useEffect(() => { void loadSession(activeId); }, [activeId, loadSession]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [scrollNonce, session?.id]);

  const patchAssistant = useCallback((sid: string, updater: (msg: ChatMessage) => ChatMessage) => {
    setSession((prev) => {
      if (!prev || prev.id !== sid) return prev;
      const messages = [...prev.messages];
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i].role === "assistant") { messages[i] = updater(messages[i]); break; }
      }
      return { ...prev, messages };
    });
  }, []);

  const createSession = useCallback(async (): Promise<string> => {
    const res = await api<{ session: ChatSession }>("/api/web/chat/sessions", { method: "POST", body: {} });
    if (!res.ok || !res.session) { setError(res.error || "新建会话失败"); return ""; }
    const created = res.session as unknown as ChatSession;
    setSessions((prev) => [{ id: created.id, title: created.title, updatedAt: Date.now(), messageCount: 0 }, ...prev]);
    setSession(created);
    setActiveId(created.id);
    inputRef.current?.focus();
    return created.id;
  }, []);

  const send = useCallback(async (raw?: string) => {
    const content = String(raw ?? draft).trim();
    if (!content || sending) return;
    setError("");
    setDraft("");
    let sid = activeId;
    if (!sid) {
      sid = await createSession();
      if (!sid) return;
    }
    const now = Date.now();
    const userMsg: ChatMessage = { id: `local-u-${now}`, role: "user", text: content, createdAt: now };
    const assistantMsg: ChatMessage = { id: `local-a-${now}`, role: "assistant", text: "", thinking: "", steps: [], status: "streaming", createdAt: now + 1 };
    setSession((prev) => (prev && prev.id === sid
      ? { ...prev, messages: [...prev.messages, userMsg, assistantMsg] }
      : { id: sid, title: content.replace(/\s+/g, " ").slice(0, 24), messages: [userMsg, assistantMsg] }));
    setScrollNonce((n) => n + 1);
    setSending(true);
    const controller = new AbortController();
    abortRef.current = controller;

    const applyEvent = (ev: { type?: string; text?: string; error?: string; message?: ChatMessage }) => {
      if (ev.type === "delta" && ev.text) { patchAssistant(sid, (m) => ({ ...m, text: m.text + ev.text })); setScrollNonce((n) => n + 1); }
      else if (ev.type === "thinking" && ev.text) { patchAssistant(sid, (m) => ({ ...m, thinking: `${m.thinking ?? ""}${ev.text}` })); }
      else if (ev.type === "step" && ev.text) { patchAssistant(sid, (m) => ({ ...m, steps: [...(m.steps ?? []), ev.text as string] })); }
      else if (ev.type === "error") { patchAssistant(sid, (m) => ({ ...m, status: "error", error: ev.error || "引擎错误" })); }
      else if (ev.type === "done") {
        const finalMsg = ev.message;
        patchAssistant(sid, (m) => (finalMsg
          ? { ...m, text: finalMsg.text ?? m.text, thinking: finalMsg.thinking ?? m.thinking, steps: finalMsg.steps ?? m.steps, status: finalMsg.status ?? "done", error: finalMsg.error }
          : { ...m, status: m.status === "streaming" ? "done" : m.status }));
        setScrollNonce((n) => n + 1);
      }
    };

    try {
      const res = await fetch(`/api/web/chat/sessions/${encodeURIComponent(sid)}/messages`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-hub-requested-with": "harness-hub" },
        body: JSON.stringify({ text: content }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({} as { error?: string }));
        throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut = buffer.indexOf("\n\n");
        while (cut >= 0) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const line = frame.split("\n").find((l) => l.startsWith("data:"));
          if (line) {
            try { applyEvent(JSON.parse(line.slice(5).trim())); } catch { /* 忽略坏帧 */ }
          }
          cut = buffer.indexOf("\n\n");
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        patchAssistant(sid, (m) => ({ ...m, status: "error", error: message }));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSending(false);
      const list = await refreshSessions();
      const stillThere = list.some((s) => s.id === sid);
      if (stillThere) void loadSession(sid);
    }
  }, [activeId, createSession, draft, loadSession, patchAssistant, refreshSessions, sending]);

  const stop = useCallback(async () => {
    if (!activeId) return;
    const res = await api(`/api/web/chat/sessions/${encodeURIComponent(activeId)}/stop`, { method: "POST", body: {} });
    if (!res.ok) onNotice?.(res.error || "停止失败", "error");
  }, [activeId, onNotice]);

  const renameSession = useCallback(async (item: ChatSummary) => {
    const next = window.prompt("重命名会话", item.title);
    if (next === null) return;
    const title = next.trim();
    if (!title || title === item.title) return;
    const res = await api(`/api/web/chat/sessions/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { title } });
    if (!res.ok) { onNotice?.(res.error || "重命名失败", "error"); return; }
    await refreshSessions();
    if (item.id === activeId) setSession((prev) => (prev ? { ...prev, title } : prev));
  }, [activeId, onNotice, refreshSessions]);

  const removeSession = useCallback(async (item: ChatSummary) => {
    if (!window.confirm(`删除会话「${item.title}」？该操作不可恢复。`)) return;
    const res = await api(`/api/web/chat/sessions/${encodeURIComponent(item.id)}`, { method: "DELETE" });
    if (!res.ok) { onNotice?.(res.error || "删除失败", "error"); return; }
    const list = await refreshSessions();
    if (activeId === item.id) {
      const nextId = list[0]?.id ?? "";
      setActiveId(nextId);
      if (!nextId) setSession(null);
    }
  }, [activeId, onNotice, refreshSessions]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !composingRef.current) {
      event.preventDefault();
      void send();
    }
  };

  const messages = session?.messages ?? [];
  const isEmptySession = messages.length === 0;

  return (
    <div className="web-chat">
      <aside className="web-chat-side">
        <button type="button" className="web-btn is-primary web-chat-new" onClick={() => void createSession()}><MessageSquarePlus size={14} />新建对话</button>
        <div className="web-chat-list" role="list">
          {loading ? <div className="web-chat-list-empty"><LoaderCircle size={14} className="spin" />加载中…</div> : sessions.length === 0 ? (
            <div className="web-chat-list-empty">还没有会话<br />点上方「新建对话」开始</div>
          ) : sessions.map((item) => (
            <div key={item.id} role="listitem" className={`web-chat-item${item.id === activeId ? " is-active" : ""}`}>
              <button type="button" className="web-chat-item-main" onClick={() => setActiveId(item.id)} title={item.title}>
                <b>{item.title}</b>
                <small>{fmtShortTime(item.updatedAt)}{item.preview ? ` · ${item.preview}` : ""}</small>
              </button>
              <span className="web-chat-item-actions">
                <button type="button" title="重命名" onClick={() => void renameSession(item)}><Pencil size={12} /></button>
                <button type="button" title="删除" onClick={() => void removeSession(item)}><Trash2 size={12} /></button>
              </span>
            </div>
          ))}
        </div>
      </aside>

      <section className="web-chat-main">
        <header className="web-chat-head">
          <div className="web-chat-head-title">
            <Bot size={15} />
            <b>{session?.title || "新对话"}</b>
          </div>
          <div className="web-chat-head-meta">
            <span className={`web-chat-engine${engine?.demo ? " is-demo" : ""}`} title={engine?.note || ""}>
              {engine ? (engine.model ? `${engine.label} · ${engine.model}` : engine.label) : "引擎检测中…"}
            </span>
          </div>
        </header>

        {engine?.demo ? (
          <div className="web-chat-demo-note" role="note">
            <b>演示模式</b>：后端尚未配置模型凭据，回复由本地演示引擎生成（可完整体验流式/停止/历史）。
            <span>{engine.note}</span>
          </div>
        ) : null}

        {error ? <div className="web-chat-error" role="alert">{error}</div> : null}

        <div className="web-chat-messages" ref={listRef}>
          {!session || isEmptySession ? (
            <div className="web-chat-empty">
              <div className="web-chat-empty-icon"><Bot size={22} /></div>
              <h2>有什么可以帮你？</h2>
              <p>{engine?.demo ? "当前为演示引擎：发送任意内容可看到流式输出、步骤与停止效果。" : "输入任务，智能体将在服务器工作区中执行并流式返回结果。"}</p>
              <div className="web-chat-suggestions">
                {SUGGESTIONS.map((text) => (
                  <button type="button" key={text} onClick={() => void send(text)}>{text}</button>
                ))}
              </div>
            </div>
          ) : messages.map((msg) => (
            <div key={msg.id} className={`web-chat-msg is-${msg.role}`}>
              <div className="web-chat-avatar">{msg.role === "user" ? <UserRound size={14} /> : <Bot size={14} />}</div>
              <div className="web-chat-bubble">
                {msg.role === "assistant" && (msg.steps?.length || msg.thinking) ? (
                  <details className="web-chat-process" open={msg.status === "streaming"}>
                    <summary><ChevronDown size={12} />运行过程 · {(msg.steps?.length ?? 0) + (msg.thinking ? 1 : 0)} 项</summary>
                    {msg.steps && msg.steps.length > 0 ? (
                      <ul className="web-chat-steps">
                        {msg.steps.map((step, i) => <li key={`${msg.id}-s${i}`}>{step}</li>)}
                      </ul>
                    ) : null}
                    {msg.thinking ? <div className="web-chat-thinking">{msg.thinking}</div> : null}
                  </details>
                ) : null}
                {msg.text ? <div className="web-chat-text">{renderRich(msg.text)}</div> : null}
                {msg.role === "assistant" && msg.status === "streaming" && !msg.text ? (
                  <div className="web-chat-typing"><LoaderCircle size={13} className="spin" />正在生成…</div>
                ) : null}
                {msg.status === "streaming" && msg.text ? <span className="web-chat-cursor" /> : null}
                {msg.status === "stopped" ? <div className="web-chat-stopped">已停止生成</div> : null}
                {msg.status === "error" ? <div className="web-chat-error-inline">{msg.error || "生成失败"}</div> : null}
                {msg.role === "assistant" && msg.status === "done" ? (
                  <div className="web-chat-done"><CheckCircle2 size={12} />完成</div>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <div className="web-chat-composer">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={() => { composingRef.current = false; }}
            placeholder={sending ? "正在回复中…（可点右侧停止）" : "输入任务，Enter 发送，Shift+Enter 换行"}
            rows={2}
            disabled={sending}
          />
          {sending ? (
            <button type="button" className="web-btn web-chat-send is-stop" onClick={() => void stop()} title="停止生成"><Square size={13} />停止</button>
          ) : (
            <button type="button" className="web-btn is-primary web-chat-send" disabled={!draft.trim()} onClick={() => void send()} title="发送"><Send size={13} />发送</button>
          )}
        </div>
      </section>
    </div>
  );
}
