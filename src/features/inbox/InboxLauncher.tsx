/**
 * 收件箱入口 + 消息面板（12-25）—— 侧栏快捷区一行「收件箱」，带未读角标。
 *
 * 能力：
 *   · 订阅 onHarnessEvent：inbox-changed（刷新列表与角标）/ inbox-open（点系统通知后打开面板）；
 *   · 查看消息（来源、收件人、主题、正文、worktree、关联会话、唤醒状态）；
 *   · 标记已读 / 全部已读 / 删除 / 清空已读；对带 threadId（或可按 worktree 匹配）的消息「唤醒会话」重试；
 *   · 手动发一条消息（可填目标会话 ID，默认勾选「唤醒该会话」）。
 * ⛔ 唤醒只是往已有会话投一条消息（主进程 inbox:wake），不新建会话、不改会话归属。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Inbox, RefreshCw, Send, Trash2, CheckCheck, Zap } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";

type InboxMessage = {
  id: string; from: string; to: string; subject: string; body: string; kind: string;
  threadId: string; worktree: string; createdAt: number; readAt: number | null;
  wake: boolean; wokenAt: number | null; wakeMethod: string; wakeError: string;
};
type InboxListReply = { messages?: InboxMessage[]; unread?: number };

function fmtTime(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 收件箱入口按钮 + 消息面板（未读角标、标记已读、唤醒会话、手动发消息）。 */
export function InboxLauncher({ onNotice }: { onNotice?: (title: string, detail?: string) => void }) {
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [targetThread, setTargetThread] = useState("");
  const [targetTo, setTargetTo] = useState("");
  const [wakeTarget, setWakeTarget] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = (await window.codex.listInbox?.()) as InboxListReply | undefined;
      setMessages(Array.isArray(res?.messages) ? res!.messages! : []);
      setUnread(Number(res?.unread ?? 0));
    } catch { /* 读不到就保留现状 */ }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const off = window.codex.onHarnessEvent?.((event: { type?: string; unread?: number } | null) => {
      if (event?.type === "inbox-changed") {
        if (typeof event.unread === "number") setUnread(event.unread);
        void refresh();
      } else if (event?.type === "inbox-open") {
        setOpen(true);
        void refresh();
      }
    });
    return () => { off?.(); };
  }, [refresh]);

  const markRead = useCallback(async (ids?: string[]) => {
    const res = (await window.codex.markInboxRead?.(ids) as InboxListReply | undefined);
    setMessages(Array.isArray(res?.messages) ? res!.messages! : []);
    setUnread(Number(res?.unread ?? 0));
  }, []);

  const remove = useCallback(async (id: string) => {
    const res = (await window.codex.removeInbox?.([id]) as InboxListReply | undefined);
    setMessages(Array.isArray(res?.messages) ? res!.messages! : []);
    setUnread(Number(res?.unread ?? 0));
  }, []);

  const clearRead = useCallback(async () => {
    const res = (await window.codex.clearInbox?.("read") as InboxListReply | undefined);
    setMessages(Array.isArray(res?.messages) ? res!.messages! : []);
    setUnread(Number(res?.unread ?? 0));
    onNotice?.("已清空已读消息");
  }, [onNotice]);

  const wake = useCallback(async (item: InboxMessage) => {
    setBusy(true);
    try {
      const res = await window.codex.wakeInbox?.(item.id);
      if (res?.ok) onNotice?.("已唤醒会话", res.method === "steer" ? "消息已追加进正在运行的回合" : res.method === "queue" ? "已进引擎消息队列等待启动" : "已向目标会话发起新回合");
      else onNotice?.("唤醒失败", res?.error ?? "目标会话不可用");
      await refresh();
    } finally { setBusy(false); }
  }, [onNotice, refresh]);

  const send = useCallback(async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      const threadId = targetThread.trim();
      const toAgent = targetTo.trim();
      const res = await window.codex.sendInbox?.({
        from: "我",
        to: toAgent || (threadId ? threadId.slice(0, 12) : "收件箱"),
        body,
        ...(threadId ? { threadId } : {}),
        /* 有目标会话就唤醒它；没有会话但填了 Orca 智能体名 ⇒ 也允许唤醒（= 派活给该智能体新建子会话）。 */
        wake: threadId ? wakeTarget : Boolean(toAgent) && wakeTarget,
      });
      if (!res?.ok) { onNotice?.("发送失败", res?.error ?? "请填写正文"); return; }
      setDraft("");
      const w = res.wake;
      if ((threadId || toAgent) && wakeTarget) {
        if (w?.ok) {
          const how = w.method === "steer" ? "已追加到正在运行的回合"
            : w.method === "orca" ? "已投给该 Orca 会话开始执行"
            : w.method === "orca-dispatch" ? "已派给该 Orca 智能体的新子会话执行"
            : "已让目标会话开始处理";
          onNotice?.("消息已发送并唤醒", how);
        } else onNotice?.("消息已发送（未唤醒）", w?.error ?? "目标会话或智能体不可用");
      } else {
        onNotice?.("消息已放入收件箱");
      }
      await refresh();
    } finally { setBusy(false); }
  }, [draft, targetThread, targetTo, wakeTarget, busy, onNotice, refresh]);

  const sorted = useMemo(() => [...messages].sort((a, b) => b.createdAt - a.createdAt), [messages]);

  return (
    <>
      <button
        type="button"
        className="sidebar-tab sidebar-quick-btn inbox-launcher"
        title="收件箱：来自 CLI 代理 / 会话的异步消息（可唤醒目标会话）"
        onClick={() => { setOpen(true); void refresh(); }}
      >
        <Inbox size={15} strokeWidth={2} className="ic-cyan" />
        <span>收件箱</span>
        {unread > 0 ? <em className="inbox-unread-dot" title={`${unread} 条未读`}>{unread > 99 ? "99+" : unread}</em> : null}
      </button>

      {open ? (
        <SettingsDialog
          title="收件箱"
          hint="来自 CLI 代理 / 会话的异步消息 · 带会话的消息可一键唤醒"
          size="md"
          icon={<Inbox size={16} />}
          onClose={() => setOpen(false)}
        >
          <div className="inbox-panel">
            <div className="inbox-toolbar">
              <button type="button" className="inbox-btn" disabled={busy} onClick={() => void refresh()}><RefreshCw size={12} />刷新</button>
              <button type="button" className="inbox-btn" disabled={!unread} onClick={() => void markRead()}><CheckCheck size={12} />全部已读</button>
              <button type="button" className="inbox-btn" disabled={!messages.some((m) => m.readAt)} onClick={() => void clearRead()}><Trash2 size={12} />清空已读</button>
              <span className="inbox-toolbar-count">{unread} 条未读 / 共 {messages.length} 条</span>
            </div>

            <div className="inbox-compose">
              <textarea
                className="inbox-compose-body"
                rows={2}
                placeholder="给收件箱写一条消息（填目标会话 ID 可唤醒该会话；没有会话时把收件人填成 Orca 智能体名 = 派活给它）"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="inbox-compose-row">
                <input
                  className="inbox-compose-thread"
                  value={targetThread}
                  onChange={(e) => setTargetThread(e.target.value)}
                  placeholder="目标会话 ID（可空；Orca 会话以 cli-session: 开头）"
                  spellCheck={false}
                />
                <input
                  className="inbox-compose-thread inbox-compose-to"
                  value={targetTo}
                  onChange={(e) => setTargetTo(e.target.value)}
                  placeholder="或填 Orca 智能体名（唤醒=派活）"
                  spellCheck={false}
                />
                <label className="inbox-compose-wake">
                  <input type="checkbox" checked={wakeTarget} onChange={(e) => setWakeTarget(e.target.checked)} />
                  <span>唤醒</span>
                </label>
                <button type="button" className="inbox-btn primary" disabled={busy || !draft.trim()} onClick={() => void send()}><Send size={12} />发送</button>
              </div>
            </div>

            {sorted.length === 0 ? (
              <div className="inbox-empty">
                <strong>还没有消息</strong>
                <p>
                  CLI 代理可以把 JSON 投到 <code>$HARNESS_INBOX_DIR/outbox/</code>（字段 from / to / subject / body / threadId / worktree / wake），
                  宿主会收进这里、弹系统通知，并自动唤醒目标会话（Orca 会话与引擎会话都支持；
                  <code>to</code> 填 Orca 智能体名且 <code>wake: true</code> 时直接给它派一个新子会话执行）。
                </p>
              </div>
            ) : (
              <div className="inbox-list">
                {sorted.map((item) => (
                  <div key={item.id} className={`inbox-item${item.readAt ? "" : " is-unread"}`}>
                    <div className="inbox-item-head">
                      <span className="inbox-item-dot" aria-hidden />
                      <strong className="inbox-item-subject" title={item.subject}>{item.subject}</strong>
                      <span className="inbox-item-from">{item.from}{item.to && item.to !== "本机" ? ` → ${item.to}` : ""}</span>
                      <span className="inbox-item-time">{fmtTime(item.createdAt)}</span>
                    </div>
                    <div className="inbox-item-body">{item.body}</div>
                    <div className="inbox-item-meta">
                      {item.threadId ? <span className="inbox-chip" title={item.threadId}>会话 {item.threadId.slice(0, 8)}</span> : null}
                      {item.worktree ? <span className="inbox-chip" title={item.worktree}>工作树 {item.worktree.split(/[\\/]/).filter(Boolean).slice(-1)[0] || item.worktree}</span> : null}
                      {item.wokenAt ? <span className="inbox-chip is-ok" title={item.wakeMethod}>已唤醒{item.wakeMethod ? ` · ${item.wakeMethod}` : ""}</span> : null}
                      {item.wakeError ? <span className="inbox-chip is-warn" title={item.wakeError}>唤醒失败：{item.wakeError.slice(0, 40)}</span> : null}
                    </div>
                    <div className="inbox-item-actions">
                      {!item.readAt ? <button type="button" className="inbox-btn" onClick={() => void markRead([item.id])}>标为已读</button> : null}
                      {item.threadId || item.worktree ? (
                        <button type="button" className="inbox-btn" disabled={busy} title="往这个会话投一条消息并唤醒它" onClick={() => void wake(item)}>
                          <Zap size={12} />{item.wokenAt ? "再次唤醒" : "唤醒会话"}
                        </button>
                      ) : null}
                      <button type="button" className="inbox-btn" onClick={() => void remove(item.id)}><Trash2 size={12} />删除</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </SettingsDialog>
      ) : null}
    </>
  );
}
