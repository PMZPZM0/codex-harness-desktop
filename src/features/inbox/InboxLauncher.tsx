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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Inbox, RefreshCw, Send, Trash2, CheckCheck, Zap, ShieldAlert, FileCheck2, BookOpen, Search, X, ChevronDown } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { AppSelect } from "../../components/AppSelect";
import { COMM_CHANNELS, commChannelLabel, commSyncOf, peerKindLabel, commChannelOf } from "../../lib/comm-core.mjs";
import { MAIL_CATEGORIES, mailCategoryLabel, resolveMailCategory, normalizeMailCategory, mailCategoryPrefix } from "../../lib/mailbox-spec.mjs";
import { InboxGuideDialog } from "./InboxGuideDialog";

type InboxMessage = {
  id: string; from: string; to: string; subject: string; body: string; kind: string;
  threadId: string; worktree: string; createdAt: number; readAt: number | null;
  wake: boolean; wokenAt: number | null; wakeMethod: string; wakeError: string;
  /* 12-26 统一内部沟通：来源通道 / 收发方类型 / 关联线索（老消息可全空，按「手动」兜底展示）。 */
  channel?: string; fromKind?: string; toKind?: string;
  groupId?: string; taskId?: string; runId?: string; scheduledTaskId?: string;
  /* 12-29：项目协同审批联动 */
  projectId?: string; submissionId?: string; approval?: boolean;
  /* 12-30 邮件分类 / 回复关联 */
  category?: string; replyTo?: string;
};
type InboxListReply = { messages?: InboxMessage[]; unread?: number };

/* 12-30 用户令：手动发消息要能「搜索并选择智能体 / 会话」，不再靠手填名字或会话 ID。 */
type InboxTargetKind = "agent" | "thread" | "cli-session";
type InboxTargetOption = {
  key: string;
  kind: InboxTargetKind;
  /** 发送时真正写入的取值：CLI 智能体=名字（后端按 id/名字匹配）；会话=threadId。 */
  value: string;
  name: string;
  sub: string;
  badge: string;
  /** CLI 智能体未安装时不可选（派活一定失败），但仍展示出来让用户知道原因。 */
  disabled?: boolean;
};
type InboxComposeTarget = { kind: "none" } | { kind: InboxTargetKind; value: string; label: string; badge: string };
const TARGET_GROUPS: { kind: InboxTargetKind; label: string }[] = [
  { kind: "agent", label: "CLI 智能体（选它 = 派活给新子会话）" },
  { kind: "cli-session", label: "CLI 会话（选它 = 唤醒该会话）" },
  { kind: "thread", label: "会话（选它 = 唤醒该会话）" },
];

/** 消息所属通道（老消息没有 channel ⇒ 归「手动」筛选组，展示上仍可无 chip）。 */
function channelKeyOf(item: InboxMessage): string {
  return commChannelOf(item) || "manual";
}

/** 来源 / 收件人类型后缀：如「QwenPaw（CLI 智能体）」。 */
function withPeerKind(name: string, kind?: string): string {
  const label = peerKindLabel(kind);
  return label ? `${name}（${label}）` : name;
}

/** 唤醒结果 → 可读说明（12-26 审查 L2：补 hub / partner / orca 映射，不再只报笼统的「已让目标会话开始处理」）。 */
function wakeMethodText(method?: string): string {
  switch (String(method ?? "")) {
    case "steer": return "已追加到正在运行的回合";
    case "queue": return "已进引擎消息队列等待启动";
    case "start": return "已向目标会话发起新回合";
    case "orca": return "已投给该 CLI 会话开始执行";
    case "orca-dispatch": return "已派给该 CLI 智能体的新子会话执行";
    case "hub": return "已送达协作模式会话";
    case "partner": return "已送达群聊";
    default: return "已让目标会话开始处理";
  }
}

function fmtTime(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 收件箱入口按钮 + 消息面板（未读角标、标记已读、唤醒会话、手动发消息）。
 *  `cwd`：当前项目地址；发给 CLI 智能体派活时作为新子会话的项目目录（缺省会建出没有项目的会话）。 */
export function InboxLauncher({ onNotice, onOpenSettings, cwd }: { onNotice?: (title: string, detail?: string) => void; onOpenSettings?: (page: string) => void; cwd?: string }) {
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const [target, setTarget] = useState<InboxComposeTarget>({ kind: "none" });
  const [targetOptions, setTargetOptions] = useState<InboxTargetOption[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetQuery, setTargetQuery] = useState("");
  const [targetPickOpen, setTargetPickOpen] = useState(false);
  const targetPickerRef = useRef<HTMLDivElement>(null);
  const [wakeTarget, setWakeTarget] = useState(true);
  /** 12-26：按通道筛选（全部 / 智能体工具 / 中枢 / 工作伙伴 / CLI / 定时任务 …）。 */
  const [channelFilter, setChannelFilter] = useState<string>("all");
  /** 12-30：邮件分类筛选 + 手动写信分类 + 使用教程弹窗。 */
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [draftCategory, setDraftCategory] = useState<string>("chat");
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const categoryOf = useCallback((item: InboxMessage) => resolveMailCategory(item.category, { kind: item.kind, channel: item.channel, approval: item.approval === true }), []);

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
      if (res?.ok) onNotice?.("已唤醒会话", wakeMethodText(res.method));
      else onNotice?.("唤醒失败", res?.error ?? "目标会话不可用");
      await refresh();
    } finally { setBusy(false); }
  }, [onNotice, refresh]);

  /** 拉取可选目标：CLI 智能体（含是否已安装）+ CLI 直连会话 + 引擎会话（最近 80 条）。 */
  const loadTargets = useCallback(async () => {
    setTargetsLoading(true);
    try {
      const [catalog, cliSessions, threads] = await Promise.allSettled([
        window.codex.listDispatchCatalog?.(),
        window.codex.listCliSessions?.(),
        window.codex.request?.("thread/list", { limit: 80, sortKey: "updated_at", sortDirection: "desc", archived: false }),
      ]);
      const opts: InboxTargetOption[] = [];
      if (catalog.status === "fulfilled" && Array.isArray((catalog.value as { targets?: unknown[] } | undefined)?.targets)) {
        const list = (catalog.value as { targets: Array<{ kind?: string; key?: string; name?: string; profession?: string; description?: string; installed?: boolean }> }).targets;
        for (const t of list) {
          if (t.kind !== "cli" || !t.name) continue;
          opts.push({
            key: `agent:${t.key ?? t.name}`,
            kind: "agent",
            value: String(t.name),
            name: String(t.name),
            sub: [t.profession, t.description].filter(Boolean).join(" · "),
            badge: "CLI 智能体",
            disabled: t.installed === false,
          });
        }
      }
      /* 目录读取失败/为空时退回 cliagents 列表（仍能按启用项选择）。 */
      if (!opts.some((o) => o.kind === "agent")) {
        try {
          const res = await window.codex.listCliAgents?.();
          for (const item of (res?.items ?? [])) {
            if (!item.enabled || !item.bin || !item.name) continue;
            opts.push({ key: `agent:${item.id}`, kind: "agent", value: item.name, name: item.name, sub: item.description || item.bin, badge: "CLI 智能体" });
          }
        } catch { /* 忽略 */ }
      }
      if (cliSessions.status === "fulfilled") {
        const items = (cliSessions.value as { items?: Array<{ id?: string; agentName?: string; name?: string; preview?: string; cwd?: string; updatedAt?: number }> } | undefined)?.items ?? [];
        for (const item of items) {
          if (!item.id) continue;
          const label = String(item.name || item.preview || item.agentName || `CLI 会话 ${String(item.id).slice(0, 12)}`);
          opts.push({
            key: `cli-session:${item.id}`,
            kind: "cli-session",
            value: String(item.id),
            name: label,
            sub: [item.agentName, item.cwd].filter(Boolean).join(" · "),
            badge: "CLI 会话",
          });
        }
      }
      if (threads.status === "fulfilled") {
        const rows = ((threads.value as { data?: Array<{ id?: string; name?: string; preview?: string; cwd?: string }> } | undefined)?.data ?? []);
        for (const row of rows) {
          if (!row?.id) continue;
          const label = String(row.name || row.preview || `会话 ${String(row.id).slice(0, 10)}`).slice(0, 60);
          opts.push({
            key: `thread:${row.id}`,
            kind: "thread",
            value: String(row.id),
            name: label,
            sub: String(row.cwd || row.preview || "").slice(0, 80),
            badge: "会话",
          });
        }
      }
      setTargetOptions(opts);
    } finally { setTargetsLoading(false); }
  }, []);

  useEffect(() => {
    if (!open) { setTargetPickOpen(false); setTargetQuery(""); return; }
    void loadTargets();
  }, [open, loadTargets]);

  /* 点外部关闭下拉（输入框在该容器内，菜单项点击前 preventDefault 保持焦点）。 */
  useEffect(() => {
    if (!targetPickOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!targetPickerRef.current?.contains(event.target as Node)) setTargetPickOpen(false);
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [targetPickOpen]);

  const targetQ = targetQuery.trim().toLowerCase();
  const filteredTargets = useMemo(
    () => targetOptions.filter((o) => !targetQ || `${o.name} ${o.sub} ${o.badge} ${o.value}`.toLowerCase().includes(targetQ)),
    [targetOptions, targetQ],
  );
  const chooseTarget = (opt: InboxTargetOption) => {
    if (opt.disabled) return;
    setTarget({ kind: opt.kind, value: opt.value, label: opt.name, badge: opt.badge });
    setTargetQuery("");
    setTargetPickOpen(false);
  };
  const clearTarget = () => {
    setTarget({ kind: "none" });
    setTargetQuery("");
  };

  const send = useCallback(async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      const threadId = target.kind === "thread" || target.kind === "cli-session" ? target.value.trim() : "";
      const toAgent = target.kind === "agent" ? target.value.trim() : "";
      const res = await window.codex.sendInbox?.({
        from: "我",
        to: toAgent || (threadId ? threadId.slice(0, 12) : "收件箱"),
        category: normalizeMailCategory(draftCategory) || "chat",
        body,
        ...(String(cwd ?? "").trim() ? { cwd: String(cwd).trim() } : {}),
        ...(threadId ? { threadId } : {}),
        /* 有目标会话就唤醒它；没有会话但选了 CLI 智能体 ⇒ 也允许唤醒（= 派活给该智能体新建子会话）。 */
        wake: threadId ? wakeTarget : Boolean(toAgent) && wakeTarget,
      });
      if (!res?.ok) { onNotice?.("发送失败", res?.error ?? "请填写正文"); return; }
      setDraft("");
      setDraftCategory("chat");
      const w = res.wake;
      if ((threadId || toAgent) && wakeTarget) {
        if (w?.ok) {
          onNotice?.("消息已发送并唤醒", wakeMethodText(w.method));
        } else onNotice?.("消息已发送（未唤醒）", w?.error ?? "目标会话或智能体不可用");
      } else {
        onNotice?.("消息已放入收件箱");
      }
      await refresh();
    } finally { setBusy(false); }
  }, [draft, target, wakeTarget, busy, onNotice, refresh, cwd]);

  const sorted = useMemo(() => [...messages].sort((a, b) => b.createdAt - a.createdAt), [messages]);
  /* 只给出实际出现过的通道（不摆一排永远点不出东西的按钮）；「手动」始终保留（旧消息兜底组）。 */
  const presentChannels = useMemo(() => {
    const seen = new Set(messages.map((item) => channelKeyOf(item)));
    return COMM_CHANNELS.filter((key) => seen.has(key));
  }, [messages]);
  const visible = useMemo(
    () => sorted.filter((item) => (channelFilter === "all" || channelKeyOf(item) === channelFilter) && (categoryFilter === "all" || categoryOf(item) === categoryFilter)),
    [sorted, channelFilter, categoryFilter, categoryOf],
  );

  return (
    <>
      <button
        type="button"
        className="sidebar-tab sidebar-quick-btn inbox-launcher"
        title="收件箱：本机智能体异步消息 / 审批通知 · 跨电脑 AI 互通见 Web 端收件箱中转"
        onClick={() => { setOpen(true); void refresh(); }}
      >
        <Inbox size={15} strokeWidth={2} className="ic-cyan" />
        <span>收件箱</span>
        {unread > 0 ? <em className="inbox-unread-dot" title={`${unread} 条未读`}>{unread > 99 ? "99+" : unread}</em> : null}
      </button>

      {open ? (
        <SettingsDialog
          title="收件箱"
          hint="本机智能体内部沟通与定时任务结果 · 跨电脑 AI 互通见 Web 端「AI 收件箱中转」"
          size="md"
          icon={<Inbox size={16} />}
          onClose={() => setOpen(false)}
        >
          <div className="inbox-panel">
            <div className="inbox-toolbar">
              <button type="button" className="inbox-btn" disabled={busy} onClick={() => void refresh()}><RefreshCw size={12} />刷新</button>
              <button type="button" className="inbox-btn" disabled={!unread} onClick={() => void markRead()}><CheckCheck size={12} />全部已读</button>
              <button type="button" className="inbox-btn" disabled={!messages.some((m) => m.readAt)} onClick={() => void clearRead()}><Trash2 size={12} />清空已读</button>
              <span className="inbox-category-pick">
                <AppSelect
                  className="inbox-category-select"
                  ariaLabel="按邮件分类筛选"
                  value={categoryFilter}
                  onChange={setCategoryFilter}
                  options={[{ value: "all", label: "全部分类" }, ...MAIL_CATEGORIES.map((cat) => ({ value: cat.id, label: `${cat.prefix} ${cat.label}` }))]}
                />
              </span>
              <span className="inbox-toolbar-count">{unread} 条未读 / 共 {messages.length} 条</span>
              <button type="button" className="inbox-btn inbox-guide-btn" title="收件箱使用教程：Web 端中转 / 邮件分类规范 / 配套工具 / 第三方 AI 邮箱" onClick={() => setTutorialOpen(true)}><BookOpen size={12} />使用教程</button>
            </div>
            {presentChannels.length > 1 ? (
              <div className="inbox-filters" role="tablist" aria-label="按来源通道筛选">
                <button type="button" role="tab" aria-selected={channelFilter === "all"} className={`inbox-filter-btn${channelFilter === "all" ? " is-active" : ""}`} onClick={() => setChannelFilter("all")}>
                  全部 <em>{messages.length}</em>
                </button>
                {presentChannels.map((key) => {
                  const count = messages.filter((item) => channelKeyOf(item) === key).length;
                  return (
                    <button type="button" role="tab" aria-selected={channelFilter === key} key={key} className={`inbox-filter-btn${channelFilter === key ? " is-active" : ""}`} onClick={() => setChannelFilter(key)}>
                      {commChannelLabel(key) || key} <em>{count}</em>
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div className="inbox-compose">
              <textarea
                className="inbox-compose-body"
                rows={2}
                placeholder="给收件箱写一条消息（填目标会话 ID 可唤醒该会话；没有会话时把收件人填成 CLI 智能体名 = 派活给它）"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="inbox-compose-row">
                {/* 12-30：目标选择从两个手填框改成「搜索 + 选择」—— 可搜 CLI 智能体 / CLI 会话 / 会话，选中即带出目标。
                    仍保留「按输入值直接发」兜底（没匹配到或想填任意接收方时回车即可）。 */}
                <div className={`inbox-target-picker${targetPickOpen ? " is-open" : ""}`} ref={targetPickerRef}>
                  {target.kind !== "none" ? (
                    <span className={`inbox-target-chip kind-${target.kind}`} title={`${target.badge}：${target.value}`}>
                      <small>{target.badge}</small>
                      <b>{target.label}</b>
                      <button type="button" title="清除目标" aria-label="清除目标" onClick={clearTarget}><X size={11} /></button>
                    </span>
                  ) : null}
                  <span className="inbox-target-field">
                    <Search size={12} />
                    <input
                      role="combobox"
                      aria-expanded={targetPickOpen}
                      aria-controls="inbox-target-list"
                      aria-label="搜索并选择智能体或会话"
                      value={targetQuery}
                      onFocus={() => setTargetPickOpen(true)}
                      onClick={() => setTargetPickOpen(true)}
                      onChange={(e) => { setTargetQuery(e.target.value); setTargetPickOpen(true); }}
                      placeholder={target.kind === "none" ? "搜索并选择智能体或会话（可留空）" : "换一个目标…"}
                      spellCheck={false}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setTargetPickOpen(false); return; }
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const first = filteredTargets.find((o) => !o.disabled);
                          if (first) chooseTarget(first);
                          else if (targetQ) { setTarget({ kind: "agent", value: targetQuery.trim(), label: targetQuery.trim(), badge: "手动填写" }); setTargetQuery(""); setTargetPickOpen(false); }
                        }
                      }}
                    />
                    <ChevronDown size={12} className={targetPickOpen ? "up" : ""} />
                  </span>
                  {targetPickOpen ? (
                    <div className="inbox-target-menu" id="inbox-target-list" role="listbox" aria-label="可选择的智能体与会话">
                      {targetsLoading && !targetOptions.length ? <div className="inbox-target-empty">正在读取智能体与会话…</div> : null}
                      {!targetsLoading && !filteredTargets.length ? (
                        <div className="inbox-target-empty">
                          {targetQ ? `没有匹配「${targetQuery.trim()}」的智能体或会话；回车可按此名字直接发送` : "暂无可选目标，可直接在右侧选择留空仅入箱"}
                        </div>
                      ) : null}
                      {TARGET_GROUPS.map((group) => {
                        const list = filteredTargets.filter((o) => o.kind === group.kind);
                        if (!list.length) return null;
                        return (
                          <div className="inbox-target-group" key={group.kind}>
                            <div className="inbox-target-group-title">{group.label}<small>{list.length}</small></div>
                            {list.slice(0, 40).map((opt) => (
                              <button
                                key={opt.key}
                                type="button"
                                role="option"
                                aria-selected={target.kind === opt.kind && target.value === opt.value}
                                className={`inbox-target-option${target.kind === opt.kind && target.value === opt.value ? " is-selected" : ""}`}
                                disabled={opt.disabled}
                                title={opt.disabled ? "该 CLI 智能体未安装，先在设置 → 专家/专家团 → CLI 智能体中安装" : opt.sub || opt.name}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => chooseTarget(opt)}
                              >
                                <span className="inbox-target-option-body">
                                  <strong>{opt.name}</strong>
                                  {opt.sub ? <small>{opt.sub}</small> : null}
                                </span>
                                <span className={`inbox-target-badge is-${opt.kind}`}>{opt.disabled ? "未安装" : opt.badge}</span>
                              </button>
                            ))}
                          </div>
                        );
                      })}
                      {targetQ && !filteredTargets.some((o) => o.name.toLowerCase() === targetQ) ? (
                        <button type="button" role="option" className="inbox-target-option is-custom" onMouseDown={(e) => e.preventDefault()} onClick={() => { setTarget({ kind: "agent", value: targetQuery.trim(), label: targetQuery.trim(), badge: "手动填写" }); setTargetQuery(""); setTargetPickOpen(false); }}>
                          <span className="inbox-target-option-body"><strong>直接使用「{targetQuery.trim()}」</strong><small>作为接收方名字写入收件箱（不校验是否为已登记智能体）</small></span>
                          <span className="inbox-target-badge">手动</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <label className="inbox-compose-wake">
                  <input type="checkbox" checked={wakeTarget} onChange={(e) => setWakeTarget(e.target.checked)} />
                  <span>唤醒</span>
                </label>
                <AppSelect
                  className="inbox-category-select inbox-compose-category"
                  ariaLabel="邮件分类"
                  title="邮件分类（自动补主题前缀；[任务]/[项目]/[回执]/[提问] 有标准正文分节要求，见使用教程）"
                  value={draftCategory}
                  onChange={setDraftCategory}
                  options={MAIL_CATEGORIES.map((cat) => ({ value: cat.id, label: `${cat.prefix} ${cat.label}` }))}
                />
                <button type="button" className="inbox-btn primary" disabled={busy || !draft.trim()} onClick={() => void send()}><Send size={12} />发送</button>
              </div>
            </div>

            {sorted.length === 0 ? (
              <div className="inbox-empty">
                <strong>还没有消息</strong>
                <p>
                  默认智能体之间、默认智能体与 CLI 智能体之间的内部沟通，以及定时任务结果，都会统一出现在这里。
                  智能体用沟通工具（<code>agent_message</code> / <code>mailbox_send</code>）或 CLI 把 JSON 投到 <code>$HARNESS_INBOX_DIR/outbox/</code>
                  （字段 from / to / subject / body / kind / category / replyTo / threadId / worktree / wake，to 可写会话 id、「中枢」、
                  「partner:群聊名」、「cli:CLI 智能体名」、「用户」），宿主会收进这里并自动投递 / 唤醒。
                  每条消息都标来源通道、邮件分类与同步状态（仅入箱 / 待投递 / 已送达 / 投递失败）。
                </p>
                <p className="inbox-empty-tip">跨电脑 AI 互通（Web 端收件箱中转）、邮件格式规范与配套邮箱工具，点上方「使用教程」查看。</p>
              </div>
            ) : visible.length === 0 ? (
              <div className="inbox-empty">
                <strong>这个通道下还没有消息</strong>
                <p>切回「全部」看其它来源的消息。</p>
              </div>
            ) : (
              <div className="inbox-list">
                {visible.map((item) => {
                  const channel = commChannelOf(item);
                  const sync = commSyncOf(item);
                  const hasWakeTarget = Boolean(item.threadId || item.worktree);
                  return (
                    <div key={item.id} className={`inbox-item${item.readAt ? "" : " is-unread"}`}>
                      <div className="inbox-item-head">
                        {channel === "projecthub" ? (
                          item.approval
                            ? <span className="inbox-approval-icon" title="项目协同 · 待审批" aria-label="待审批"><ShieldAlert size={13} /></span>
                            : <span className="inbox-result-icon" title="项目协同 · 审批结果" aria-label="审批结果"><FileCheck2 size={13} /></span>
                        ) : (
                          <span className="inbox-item-dot" aria-hidden />
                        )}
                        <span className={`inbox-category is-${categoryOf(item)}`} title={`邮件分类：${mailCategoryLabel(categoryOf(item))}`}>{mailCategoryPrefix(categoryOf(item))} {mailCategoryLabel(categoryOf(item))}</span>
                        <strong className="inbox-item-subject" title={item.subject}>{item.subject}</strong>
                        {channel ? <span className={`inbox-channel is-${channel}`} title="来源通道">{commChannelLabel(channel)}</span> : null}
                        <span className="inbox-item-from">{withPeerKind(item.from, item.fromKind)}{item.to && item.to !== "本机" ? ` → ${withPeerKind(item.to, item.toKind)}` : ""}</span>
                        <span className="inbox-item-time">{fmtTime(item.createdAt)}</span>
                      </div>
                      <div className="inbox-item-body">{item.body}</div>
                      <div className="inbox-item-meta">
                        <span className={`inbox-chip inbox-sync is-${sync.state}`} title={sync.detail || undefined}>{sync.label}</span>
                        {item.replyTo ? <span className="inbox-chip" title={`回复邮件 ${item.replyTo}`}>回复 {item.replyTo}</span> : null}
                        {item.threadId ? <span className="inbox-chip" title={item.threadId}>{item.threadId.startsWith("cli-session:") ? "CLI 会话" : "会话"} {item.threadId.slice(0, 18)}</span> : null}
                        {item.groupId ? <span className="inbox-chip" title={item.groupId}>群 {item.groupId.slice(0, 16)}</span> : null}
                        {item.channel === "projecthub" && item.approval ? <span className="inbox-chip inbox-approval-chip" title="项目协同提交待审批">待审批</span> : null}
                        {item.taskId ? <span className="inbox-chip" title={item.taskId}>任务 {item.taskId.slice(0, 14)}</span> : null}
                        {item.scheduledTaskId ? <span className="inbox-chip" title={item.scheduledTaskId}>定时任务 {item.scheduledTaskId.slice(0, 14)}</span> : null}
                        {item.worktree ? <span className="inbox-chip" title={item.worktree}>工作树 {item.worktree.split(/[\\/]/).filter(Boolean).slice(-1)[0] || item.worktree}</span> : null}
                        {item.wakeError ? <span className="inbox-chip is-warn" title={item.wakeError}>失败原因：{item.wakeError.slice(0, 40)}</span> : null}
                      </div>
                      <div className="inbox-item-actions">
                        {channel === "projecthub" ? (
                          <button type="button" className="inbox-btn inbox-approval-action" title="打开项目协同处理这条提交" onClick={() => { void markRead([item.id]); onOpenSettings?.("project-hub"); }}>
                            <ShieldAlert size={12} />{item.approval ? "去项目协同审批" : "查看项目协同"}
                          </button>
                        ) : null}
                        {!item.readAt ? <button type="button" className="inbox-btn" onClick={() => void markRead([item.id])}>标为已读</button> : null}
                        {hasWakeTarget ? (
                          <button type="button" className="inbox-btn" disabled={busy} title="往这个会话投一条消息并唤醒它" onClick={() => void wake(item)}>
                            <Zap size={12} />{item.wokenAt ? "再次唤醒" : "唤醒会话"}
                          </button>
                        ) : null}
                        <button type="button" className="inbox-btn" onClick={() => void remove(item.id)}><Trash2 size={12} />删除</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </SettingsDialog>
      ) : null}
      {tutorialOpen ? (
        <InboxGuideDialog
          onClose={() => setTutorialOpen(false)}
          onOpenProjectHub={onOpenSettings ? () => { setOpen(false); setTutorialOpen(false); onOpenSettings("project-hub"); } : undefined}
          onOpenAiMailbox={onOpenSettings ? () => { setOpen(false); setTutorialOpen(false); onOpenSettings("ai-mailbox"); } : undefined}
        />
      ) : null}
    </>
  );
}
