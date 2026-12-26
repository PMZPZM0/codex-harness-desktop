/** 排队消息 / 折叠流 / 渐进体（从 src/App.tsx 原样搬来，内容未改）。域公开面见 ./index.ts */
import { useState, useMemo, useEffect, useRef, memo, Fragment } from "react";
import { ChevronDown, ChevronRight, GripVertical, Clock3, Image, ArrowUp, PenLine, Trash2, TerminalSquare, FileCode2, Search, Bot, Brain, Wrench, AlarmClock, X, FileText, Sparkles, Plug, Puzzle, Globe2, CircleCheck, LoaderCircle } from "lucide-react";
import { parseUserRefs } from "../../lib/user-refs";
import type { ParsedUserRefs } from "../../lib/user-refs";
import { isImagePart } from "../../lib/prompt-images";
import { UserRefsRow } from "../inline-cards";
import { ImportedRecordCard } from "../import-records";
import { Fold } from "../shared/Fold";
import { ThreadItem } from "../../lib/thread-item";
import { Turn } from "../../lib/turn";
import { classifyUnit, buildSegments, foldItemStatus, computeFoldSummary, topToolGroup } from "../../lib/turn-fold";
import type { FoldUnit } from "../../lib/turn-fold";
import { CappedToolSequence } from "../session-cards";
import { LiveFileRows } from "../status";
import type { LiveFileChange } from "../status";
import { getTurnLiveFileChanges, subscribeTurnFileChanges } from "../../lib/turn-file-changes.mjs";
import { formatDuration } from "../../lib/format-duration";
import { describeTurnStop, turnHeadline } from "../../lib/turn-stop-reason.mjs";
import { planCompletedFold } from "../../lib/turn-fold-plan.mjs";
import { QueueItem } from "../../lib/queue-item";
import { inputText } from "../../lib/input-text";
import { reasoningDuration } from "../../lib/reasoning-duration";
import { ItemView } from "./ItemView";
import { useDialogFlowMode } from "../../lib/dialog-flow-mode";
import { dialogFlowStepTitle } from "../../lib/dialog-flow-title";
import { useQueueTimerEnabled } from "../../lib/queue-timer-mode";

/** 排队消息列表：显示待发消息与定时发送时间，可设置/取消定时。 */
export function QueuedMessageList({ entries, timers, pendingIds, onSetTimer, onOpenFile, onQuote, onDelete, onStart, onSave, onReorder, dragIndex, setDragIndex }: {
  entries: QueueItem[];
  /** 定时发送表：`{[queuedSubmissionId]: runAt 毫秒}`（当前会话的；无定时的条目键缺失） */
  timers: Record<string, number>;
  /** 11-05 插队消息：已点「立即」的条目（待并入 + 正在并入两种状态都在内）⇒ **不在这里显示**，
   *  改由对话里那条用户消息 + 下面的「撤回」图标承担（同一条消息两处各挂一份就是重复）。 */
  pendingIds?: string[];
  onSetTimer: (entry: QueueItem, runAt: number | null) => void;
  onOpenFile: (path: string) => void;
  onQuote: (text: string) => void;
  onDelete: (id: string) => void;
  onStart: (id?: string) => void;
  onSave: (entry: QueueItem, text: string) => void;
  onReorder: (from: number, to: number) => void;
  dragIndex: number | null;
  setDragIndex: (index: number | null) => void;
}) {
  // 折叠语义（用户 09-13 定稿）：「排队消息只贴在输入框上面展示」+「超过 2 条可以折叠」。
  // 所以：≤2 条全展示、不显示折叠控件；>2 条**默认只展示最新 2 条**，展开/收起由用户控制。
  // （原来 n>=2 就给个手动开关、默认全展示，条数一多就把输入框顶上去。）
  const [expanded, setExpanded] = useState(false);
  /* 11-02 用户令：定时是可选能力，默认关闭；关闭时排队卡**不显示**定时按钮与徽标。 */
  const timerEnabled = useQueueTimerEnabled();
  /* 11-05：已点「立即」的插队条目不在这里出现（它们在对话里以用户消息现身 + 带撤回图标）。 */
  const listed = pendingIds && pendingIds.length ? entries.filter((entry) => !pendingIds.includes(entry.id)) : entries;
  if (!listed.length) return null;
  /* ⛔ 11-03 用户实测：「顺序不对，我发新消息在已排队的上面」。
     数组序 = 引擎队列的发送顺序（FIFO）⇒ **原样渲染**：先排的在上、新发的在最下面。
     折叠时只露**末尾 2 条**（= 最新入队的），不能露前 2 条（新消息会被藏起来）。
     拖拽 index 是显示序 ⇒ 加 offset 映射回原数组序。 */
  const n = listed.length;
  const collapsible = n > 2;
  const visible = collapsible && !expanded ? listed.slice(-2) : listed;
  const hiddenCount = n - visible.length;
  const offset = n - visible.length;
  const mapIndex = (displayIndex: number) => offset + displayIndex;
  return (
    <div className="queued-messages">
      {collapsible && (
        <button type="button" className="queued-collapse-toggle" onClick={() => setExpanded((value) => !value)} title={expanded ? "只看最新 2 条" : `展开全部 ${n} 条`}>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className="">排队消息</span>
          <span className="queued-collapse-count">{n}</span>
          <span className="queued-collapse-hint">{expanded ? "收起" : `展开全部 ${n} 条（还有 ${hiddenCount} 条）`}</span>
        </button>
      )}
      {visible.map((entry, displayIndex) => <QueuedMessageItem key={entry.id} entry={entry} index={displayIndex} position={offset + displayIndex + 1} total={n} timerEnabled={timerEnabled} timerRunAt={timers[entry.id]} onSetTimer={(runAt) => onSetTimer(entry, runAt)} onOpenFile={onOpenFile} onQuote={onQuote} onDelete={onDelete} onStart={onStart} onSave={onSave} onReorder={(from, to) => onReorder(mapIndex(from), mapIndex(to))} dragIndex={dragIndex} setDragIndex={setDragIndex} />)}
    </div>
  );
}

/** 定时选项（分钟）：相对延迟 + 自定义。与「立即」并列的动作入口。 */
const TIMER_PRESET_MINUTES = [5, 15, 30, 60];

/** 排队消息的一项：序号、位置、定时与立即/删除操作。 */
export function QueuedMessageItem({ entry, index, position, total, timerEnabled, timerRunAt, onSetTimer, onOpenFile, onQuote, onDelete, onStart, onSave, onReorder, dragIndex, setDragIndex }: {
  entry: QueueItem; index: number; position: number; total: number;
  timerEnabled: boolean;
  timerRunAt?: number;

  onSetTimer: (runAt: number | null) => void;
  onOpenFile: (path: string) => void; onQuote: (text: string) => void;
  onDelete: (id: string) => void; onStart: (id?: string) => void; onSave: (entry: QueueItem, text: string) => void;
  onReorder: (from: number, to: number) => void; dragIndex: number | null; setDragIndex: (index: number | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => inputText(entry.input));
  const [timerMenuOpen, setTimerMenuOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  // 自定义时间的默认值：下一个整点的下一小时（datetime-local 需要 "YYYY-MM-DDTHH:mm"）
  const [customValue, setCustomValue] = useState(() => {
    const base = new Date(Date.now() + 60 * 60 * 1000);
    base.setMinutes(0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${pad(base.getHours())}:${pad(base.getMinutes())}`;
  });
  useEffect(() => {
    if (!timerMenuOpen) return;
    const close = () => { setTimerMenuOpen(false); setCustomOpen(false); };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [timerMenuOpen]);
  // 总开关被关掉时，已展开的定时菜单立刻收起（否则菜单会挂在一个已消失的按钮上）
  useEffect(() => {
    if (timerEnabled) return;
    setTimerMenuOpen(false);
    setCustomOpen(false);
  }, [timerEnabled]);
  const rawText = inputText(entry.input);
  const refs = useMemo<ParsedUserRefs>(() => parseUserRefs(rawText), [rawText]);
  const images = (entry.input ?? []).filter(isImagePart);
  const saving = () => { setEditing(false); onSave(entry, draft); };
  if (editing) {
    return (
      <div className="queued-message queued-message-editing" data-queued-id={entry.id}>
        <textarea value={draft} autoFocus onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditing(false); else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) saving(); }} placeholder="编辑排队消息内容" />
        <div className="queued-edit-actions">
          <button className="ghost" onClick={() => setEditing(false)}>取消</button>
          <button disabled={!draft.trim() && !images.length} onClick={saving}>保存</button>
        </div>
      </div>
    );
  }
  return (
    <div
      className={`queued-message ${dragIndex === index ? "dragging" : ""}`}
      data-queued-id={entry.id}
      draggable
      onDragStart={() => setDragIndex(index)}
      onDragOver={(event) => { event.preventDefault(); if (dragIndex != null && dragIndex !== index) { onReorder(dragIndex, index); setDragIndex(index); } }}
      onDragEnd={() => setDragIndex(null)}
      title={total > 1 ? "拖动可调整排队顺序" : undefined}
    >
      <span className="queued-grip" aria-hidden="true"><GripVertical size={14} /></span>
      <div className="queued-main">
        <span className="queued-badge"><Clock3 size={11} />{`排队中${total > 1 ? ` ${position}/${total}` : ""}`}</span>
        {timerEnabled && timerRunAt != null && (
          <span className="queued-badge queued-timer-badge" title={`到点自动发送：${new Date(timerRunAt).toLocaleString()}`}>
            <AlarmClock size={11} />{new Date(timerRunAt).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 发送
          </span>
        )}
        <UserRefsRow refs={refs} onOpenFile={onOpenFile} onQuote={onQuote} />
        {refs.threadReferences.map((reference) => <ImportedRecordCard key={reference.id} note={reference.note} content={reference.content} kind="thread" />)}
        {refs.cleanText && <span className="queued-text">{refs.cleanText}</span>}
        {images.map((part: any, idx: number) => <span className="queued-image-chip" key={idx}><Image size={13} />{part.path}</span>)}
      </div>
      <div className="queued-actions">
        <button className="queued-action" title="立即注入思路（不打断当前任务）" onClick={() => onStart(entry.id)}><ArrowUp size={13} />立即</button>
        {timerEnabled && (
        <span className="queued-timer-wrap">
          <button className={`queued-action ${timerRunAt != null ? "armed" : ""}`} title="定时发送：到点自动把这条消息发出" onClick={(event) => { event.stopPropagation(); setCustomOpen(false); setTimerMenuOpen((open) => !open); }}><AlarmClock size={13} />定时</button>
          {timerMenuOpen && (
            <span className="queued-timer-menu" onClick={(event) => event.stopPropagation()}>
              {TIMER_PRESET_MINUTES.map((minutes) => (
                <button type="button" key={minutes} onClick={() => { onSetTimer(Date.now() + minutes * 60 * 1000); setTimerMenuOpen(false); }}>{minutes < 60 ? `${minutes} 分钟后` : "1 小时后"}</button>
              ))}
              <button type="button" onClick={() => setCustomOpen((open) => !open)}>{customOpen ? "收起自定义" : "自定义时间…"}</button>
              {customOpen && (
                <span className="queued-timer-custom">
                  <input type="datetime-local" value={customValue} onChange={(event) => setCustomValue(event.target.value)} />
                  <button type="button" disabled={!customValue} onClick={() => { const runAt = new Date(customValue).getTime(); if (!Number.isFinite(runAt)) return; onSetTimer(runAt); setTimerMenuOpen(false); setCustomOpen(false); }}>确定</button>
                </span>
              )}
              {timerRunAt != null && (
                <button type="button" className="queued-timer-cancel" onClick={() => { onSetTimer(null); setTimerMenuOpen(false); }}><X size={12} />取消定时</button>
              )}
            </span>
          )}
        </span>
        )}
        <button className="queued-action" title="编辑排队消息" onClick={() => { setDraft(inputText(entry.input)); setEditing(true); }}><PenLine size={13} />编辑</button>
        <button className="queued-action danger" title="删除排队消息" onClick={() => onDelete(entry.id)}><Trash2 size={13} />删除</button>
      </div>
    </div>
  );
}

/**
 * 外层“整段运行过程”折叠块**内部**的二次分段（09-23 双层折叠 —— 两个需求因此不再互斥）：
 *   外层 = 一整轮的过程（回合收尾皮肤「耗时 X · 统计」，默认收起 ⇒ **旧消息依旧只有一行**）；
 *   内层 = 外层展开后，夹在正文之间的每段过程各自再收成一个意图词小折叠块（图二的芯片）。
 *
 * ⛔ 这两层是**不同粒度**，不是“对同一批内容折两次”：外层管“整轮收不收”，内层管“这段过程说不说”。
 *    正文一律留在外面（内层只收过程），所以展开外层看到的是「正文 / 芯片 / 正文 / 芯片」。
 */
export function NestedProcessRuns({ units, renderUnit, waitingForApproval, failedCountOf }: {
  units: FoldUnit[];
  renderUnit: (unit: FoldUnit) => React.ReactNode;
  waitingForApproval?: boolean;
  failedCountOf: (group: FoldUnit[]) => number;
}) {
  const parts: { kind: "body" | "run"; units: FoldUnit[] }[] = [];
  let buffer: FoldUnit[] = [];
  const flush = () => { if (buffer.length) parts.push({ kind: "run", units: buffer }); buffer = []; };
  for (const unit of units) {
    if (unit.item.type === "agentMessage" && String(unit.item.text ?? "").trim()) {
      flush();
      parts.push({ kind: "body", units: [unit] });
      continue;
    }
    buffer.push(unit);
  }
  flush();
  // 整段里没有正文把它们切开 ⇒ 不必再包一层（外层已经把它收住了）
  if (!parts.some((part) => part.kind === "body")) {
    return <CappedToolSequence units={units} cap={false} renderUnit={renderUnit} />;
  }
  return <>{parts.map((part, index) => part.kind === "body"
    ? <Fragment key={`npr-body-${index}`}>{renderUnit(part.units[0])}</Fragment>
    : (
      <FoldGroup
        key={`npr-run-${index}`}
        variant="summary"
        /* 内层芯片：标题 = 意图摘要（同外层非首段口径）。
           ⛔ 右侧统计小字已按用户 09-23 要求删除（见 FoldGroup 处注释），不再传 stats。 */
        title={computeFoldSummary(part.units, false, waitingForApproval)}
        leadGroup={topToolGroup(part.units)}
        failedCount={failedCountOf(part.units) || undefined}
      >
        <CappedToolSequence units={part.units} cap={false} renderUnit={renderUnit} />
      </FoldGroup>
    ))}</>;
}

export type FoldHandlers = {
  onCopy: (text: string) => void;
  onQuote: (text: string) => void;
  onImageCopy: (path: string) => void;
  onFork: (turnId: string) => void;
  onEdit: (turnId: string, item: ThreadItem) => void;
  onOpenFile: (path: string) => void;
  onOpenThread?: (id: string) => void;
  /** 把（可能被用户改过的）计划作为一条用户消息交回 —— 计划可编辑构件的出口 */
  onApplyPlan?: (markdown: string) => void;
};

/**
 * 折叠头左侧的**意图图标**（10-29 用户令：编辑文件 / 修改文件 / 深度思考 / 使用技能 … 前方统一加图标）。
 *
 * 词表口径与 `turn-fold.ts` 的 `DEFAULT_GROUP_TEXT`（分组键）逐字对齐，**键 = 分组键**：
 *   read 查看/读取文件 · search 定位代码 · research 收集资料 · modify 编辑/修改文件 ·
 *   command 运行命令 · skill 使用技能 · mcp 调用 MCP · plugin 用插件 · collab 协作分派 ·
 *   reasoning 深度思考 · external 调用外部服务 · other 其他。
 * ⛔ 新增分组必须在这里补一行，否则会掉进兜底的扳手（图标与文字不匹配 —— 用户 10-29 点的正是这个）。
 * ⛔ 图标只表达**语义**，不表达状态（状态是右侧 `wb-fold-state` 那一枚，两者别混）。
 */
const FOLD_GROUP_ICONS: Record<string, typeof Wrench> = {
  read: FileText,
  search: Search,
  research: Search,
  modify: FileCode2,
  command: TerminalSquare,
  skill: Sparkles,
  mcp: Plug,
  plugin: Puzzle,
  collab: Bot,
  reasoning: Brain,
  external: Globe2,
  other: Wrench,
};

/** 折叠组：把一段过程/总结收进可展开的组里，可自动折叠。 */
export function FoldGroup({ title, leadGroup, variant, running, defaultOpen = false, autoFold, animateTitle, children }: {
  title: string;
  leadGroup?: string | null;
  variant: "summary" | "completed" | "process";
  running?: boolean;
  defaultOpen?: boolean;
  autoFold?: boolean;
  /** 标题会随流实时变化时置真：换文案时重播一次淡入（简洁对话流的块头） */
  animateTitle?: boolean;
  failedCount?: number;
  children: React.ReactNode;
}) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const [mountOpen] = useState(() => Boolean(autoFold));
  // 挂载帧保持展开，下一帧再收起 → 浏览器能捕捉到 1fr→0fr 的高度变化，高度过渡才跑得起来。
  // 依赖数组必须用 mountOpen 而不能用「已执行过」的 ref 去挡，StrictMode 下 effect 双调用会
  // 先取消 rAF 再被 ref 挡掉第二次调度，结果永远收不起来。
  useEffect(() => {
    if (!mountOpen) return;
    const raf = requestAnimationFrame(() => setManualOpen(false));
    return () => cancelAnimationFrame(raf);
  }, [mountOpen]);
  const open = manualOpen ?? (mountOpen || defaultOpen);
  const LeadIcon = FOLD_GROUP_ICONS[leadGroup ?? "other"] ?? Wrench;
  return (
    <div className={`wb-fold ${open ? "open" : "collapsed"} wb-fold--${variant} ${running ? "running" : ""}`}>
      <button type="button" className="wb-fold-header" title={open ? "点击收起" : "点击展开过程"} onClick={() => setManualOpen(!open)}>
        {variant === "summary" && <span className="wb-fold-lead" aria-hidden="true"><LeadIcon size={13} /></span>}
        {/* 状态图标：**进行中转圈 / 完成打勾**。
            ⛔⛔ 10-29 用户令：「上面那个红色 ❌ 是什么玩意，删掉，不需要，容易让人误会」
              —— 很多命令非零退出是**正常探测**（`git config --get user.name` 没配就 exit 1、
                 非仓库里 `git status` 也非零、策略拦截也返回非零），整轮打一个红叉会让人以为出错了。
              失败/退出码细节仍在命令卡展开体（`.cmd-exit`）里，真要查的人点开就有。
            ⛔ 也不再加「N 项失败」文字（09-20 已删过一次）。 */}
        {variant === "completed" && (
          <span className={`wb-fold-state ${running ? "running" : "done"}`} aria-hidden="true">
            {running ? <LoaderCircle size={13} className="spin" /> : <CircleCheck size={13} />}
          </span>
        )}
        {/* key={title} 在 `animateTitle` 时让标题随**最新一步**换文案时重挂一次 ⇒ 播一次淡入，
            观感才是"里面的内容在往前走"（不是死板地整体重渲染）。 */}
        <span key={animateTitle ? title : undefined} className={`wb-fold-title ${running ? "shimmer-text" : ""}${animateTitle ? " wb-fold-title-live" : ""}`}>{title}</span>
        {/* 展开/收起箭头：**放在内容之后**，默认隐藏、悬停才显形（09-23 用户：
            「展开折叠图标动态展示在内容后面就行，鼠标放上去展示，不放上去默认隐藏，点击后可以展示」）。
            形态与显隐规则见 03-messages-turns.css 的 .wb-fold-caret。
            ⛔ 放在标题**之前**是旧形态（左对齐箭头），用户明确要求改到内容后面，别改回去。 */}
        <ChevronDown size={12} className="wb-fold-caret" />
        {/* ⛔⛔ 右侧概要统计小字已删（用户 09-23 附截图：「这些文字多余，全部删掉」）——
            即「调用服务 6 次、查看 4 次、深度思考 7 段」/「深度思考 1 段」那一列。
            ⚠️ 知情代价：**展开前看不到本段干了多少活**（这曾是用户 09-23 明确要过的能力，
            同一句话里被推翻）；分类纯函数 src/lib/tool-call-classify.mjs 仍保留，
            想加回来只需在这里补一个 <span className="wb-fold-stats">{stats}</span>。
            历史：09-20 删过「N 项失败」文字（失败由左侧状态图标 `.wb-fold-state.error` 表达），别再扩写文字。 */}
      </button>
      <Fold open={open} bare><div className="wb-fold-body">{children}</div></Fold>
    </div>
  );
}

/** 回合折叠流：按折叠策略把 item 分成 thinking / body / keepVisible 并渲染。 */
export function TurnFoldStream({ items, turn, running, fallbackWindow, waitingForApproval, handlers, finalAgentId, usage, tokenUsage, keepProcessOpen, completedSkin = true, reasoningFloatHost, allowFollowup = false }: {
  items: ThreadItem[];
  turn: Turn;
  running: boolean;
  fallbackWindow?: number;
  waitingForApproval?: boolean;
  handlers: FoldHandlers;
  finalAgentId?: string;
  usage?: any;
  tokenUsage?: any;
  /** 回合被用户主动停止时置真：过程组**默认展开**。
   *  ⛔ 用户 09-18「点停止后运行过程和内容要保持在，方便继续任务」—— 折叠成一行虽然内容没丢，
   *  但用户看不到"刚才做到哪了"，也没法顺着接着交代。所以停止的回合把过程摊开。 */
  keepProcessOpen?: boolean;
  /** 「耗时 X · 停止原因」回合收尾皮肤（10-31）：插队分段渲染时**只有最后一段**带它 ——
   *  耗时属于整个回合，每段各挂一个就是同屏多个「耗时」（与 09-15 修过的重复头同型）。 */
  completedSkin?: boolean;
  /** ⛔ 推理浮窗宿主选择器（默认主对话 `.reasoning-float-host`）。群聊运行中走 TurnView 时必须显式传
   *  `.team-reasoning-float-host`，否则浮窗会挂到主对话那个宿主上、被群窗/设置弹层压住（11-09 回归）。 */
  reasoningFloatHost?: string;
  /** 允许本回合最终答复展示追问建议胶囊（12-26：只有最新回合、且没有新消息在发送时由 TurnView 传 true；
   *  旧回合 / 群聊等其它调用方缺省 false ⇒ 旧回合的追问建议自动隐藏）。 */
  allowFollowup?: boolean;
}) {
  /* ── 对话流：简洁（默认）────────────────────────────────────────────────────
     用户 10-31：「两个正文中间只展示一个把控，里面一直播放最新工具内容，也支持展开查看」。
     实现靠 **一个参数**：`buildSegments(units, true)` 同时做掉两件事 ——
       ① `thinkingLive` 需要 `!turnFinished` ⇒ 传 true 后"正在直播的思考"也算已结束，会被并进过程段
          （于是正文之间只剩**一个**块，而不是"块 + 一张思考卡"）；
       ② `shouldFold = bodyTextAfter || turnFinished` ⇒ 传 true 后**末段也折叠**，
          不再把正在跑的那段铺在正文之间。
     ⛔ 详细模式保持原样（`!running`）：正在跑的末段内联，只有被后续正文隔开的段才折。
     ⛔ 别在这里改 buildSegments 本身的语义 —— 完成态（`!running`）两条分支共用它，改内部会一起变。 */
  const flowMode = useDialogFlowMode();
  const simpleFlow = flowMode === "simple";
  const units = useMemo(() => items
    .filter((item) => !(item.type === "agentMessage" && !String(item.text ?? "").trim()))
    .map((item) => ({ item, kind: classifyUnit(item) })),
  [items]);
  const segments = useMemo(() => buildSegments(units, simpleFlow ? true : !running), [units, running, simpleFlow]);

  /* ── 「编辑 <文件> +N -M」行的**就地锚定**（运行中）+ **收尾冻结块**（结束后常驻可见）─────────
     一改（用户纠正）：「在哪个地方就展示在哪个地方，不是一直在新消息下面，这样多丑」——
     **运行中**：锚点 = 文件**首次出现在 live 数据里的那一刻、流里最后一条工具项**的 id；
     行就渲染在那一项后面（live 每 ~2.5s 由主进程轻量重扫推一次）。
     二改（用户实测）：「运行结束后，我查看过程没有 [这些 +N -M]」——收尾**不清场**：行换成
     最终报告的定格数字，收成**一块始终可见**的 `frozenEditRows`，落在过程与最终答复之间
     （⛔ 不塞回折叠组 —— 收起状态下视觉/文本都是空的，等于没显示；截图实锤过）。 */
  const [liveTick, setLiveTick] = useState(0);
  useEffect(() => subscribeTurnFileChanges((changedTurnId: string) => { if (changedTurnId === turn.id) setLiveTick((v) => v + 1); }), [turn.id]);
  const liveAnchorsRef = useRef<Map<string, string | null>>(new Map());
  useEffect(() => {
    if (!running) return;
    const files = getTurnLiveFileChanges(turn.id);
    const anchorTarget = units.length ? units[units.length - 1].item.id : null;
    for (const file of files) if (!liveAnchorsRef.current.has(file.path)) liveAnchorsRef.current.set(file.path, anchorTarget);
    const alive = new Set(files.map((file) => file.path));
    for (const key of [...liveAnchorsRef.current.keys()]) if (!alive.has(key)) liveAnchorsRef.current.delete(key);
  }, [liveTick, running, turn.id, units]);
  const liveRowsFor = (itemId: string) => {
    if (!running) return null;
    const files = getTurnLiveFileChanges(turn.id).filter((file) => liveAnchorsRef.current.get(file.path) === itemId);
    return files.length ? <LiveFileRows files={files as LiveFileChange[]} /> : null;
  };
  // 还没轮到任何工具项就出现的文件（锚 = null）：落在流的最前面，不至于丢行（仅运行中）。
  const headLiveFiles = running ? getTurnLiveFileChanges(turn.id).filter((file) => liveAnchorsRef.current.get(file.path) === null) : [];
  /* ⛔⛔ 10-10 二改（用户发火纠正）：收尾的「已编辑文件」**富卡片**只由 03-turn-view 的
     `<CompletedChanges>`（汇总消息**下面**）负责 —— 兜底也已搬进它（最终报告缺失时用 live 数据）。
     这里**不要再插**任何收尾编辑块：曾插在「过程与最终答复之间」，折叠口径改掉后它跑到
     汇总**上面**，用户截图痛骂；运行中的就地锚定行（liveRowsFor）不受影响。 */

  const renderItem = (unit: FoldUnit, hideFooter?: boolean, reasoningActive?: boolean) => (
    <MemoItemView
      item={unit.item}
      turn={turn}
      turnActive={unit.item.type === "reasoning" ? Boolean(reasoningActive) : running}
      allowFollowup={Boolean(allowFollowup) && !running && Boolean(finalAgentId) && unit.item.id === finalAgentId}
      usage={unit.item.id === finalAgentId ? usage : null}
      tokenUsage={unit.item.id === finalAgentId ? tokenUsage : null}
      fallbackWindow={fallbackWindow}
      reasoningFloatHost={reasoningFloatHost}
      hideFooter={unit.item.type === "agentMessage" ? hideFooter || undefined : undefined}
      waitingForApproval={waitingForApproval}
      onCopy={handlers.onCopy}
      onQuote={handlers.onQuote}
      onImageCopy={handlers.onImageCopy}
      onFork={unit.item.type === "agentMessage" && unit.item.id === finalAgentId && !hideFooter ? () => handlers.onFork(turn.id) : undefined}
      onOpenFile={handlers.onOpenFile}
      onOpenThread={handlers.onOpenThread}
      onApplyPlan={handlers.onApplyPlan}
      key={unit.item.id}
    />
  );

  const failedCountOf = (group: FoldUnit[]) => group.filter((u) => foldItemStatus(u.item) === "failed" || (u.item.type === "commandExecution" && !running && u.item.exitCode)).length;

  // ⛔ 概要统计（`summarizeToolCalls`）的**展示**已按用户 09-23 要求整条删除：
  //   折叠头右侧那列小字「调用服务 6 次、查看 4 次、深度思考 7 段」/「深度思考 1 段」都不再渲染。
  //   纯函数 src/lib/tool-call-classify.mjs 保留（分类逻辑仍被预检【112】钉着，想恢复展示很方便）。
  //   别再顺手把它挂回折叠头 —— 用户原话「这些文字多余，全部删掉」。

  if (running) {
    // 运行态：正文、工具和多段深度思考按原始顺序逐项存在；各卡片自行完成 live→done。
    // ★ 09-23 用户：「运行过程中，正文中间工具调用没有在下一个正文内容出来后，自动折叠成
    //   运行完成态两个正文中间的效果」。⇒ 已经**被后续正文隔开**的那段过程（工具/已结束的
    //   思考）在运行中也要收成一个折叠块（autoFold 播收起动画），形态与完成态内层芯片一致；
    //   ⛔ 还在长、还在跑的**末段**保持内联（「同一工具 >3 条」那层是它唯一的收敛机制）——
    //   不能合进摘要，否则下一阶段的步骤到来时前一阶段会在视觉上消失（运行态老规矩）。
    const lastReasoningIndex = units.reduce((last, unit, index) => unit.item.type === "reasoning" ? index : last, -1);
    const indexByUnit = new Map(units.map((unit, index) => [unit, index] as const));
    const renderLiveUnit = (unit: FoldUnit) => {
      const index = indexByUnit.get(unit) ?? -1;
      // 上游有时不在 reasoning item 上回传 completed/status，只能用事件顺序兜底：
      // 后面已经出现工具或正文时，前一块思考必然已经结束；只有最后一个无完成标记
      // 的 reasoning 才是当前正在直播的思考。
      const reasoningActive = unit.item.type === "reasoning"
        && (unit.item.status === "inProgress" || unit.item.status === "running"
          || (!unit.item.status && !unit.item.durationMs && !reasoningDuration.has(String(unit.item.id)) && index === lastReasoningIndex))
        && !units.slice(index + 1).some((next) => next.item.type !== "reasoning");
      return renderItem(unit, unit.item.type === "agentMessage" ? true : undefined, reasoningActive);
    };
    return <>{headLiveFiles.length ? <LiveFileRows files={headLiveFiles as LiveFileChange[]} /> : null}{segments.map((seg) => (seg.kind === "foldable" && seg.shouldFold)
      ? (
        <FoldGroup
          key={`fold-live-${seg.units[0].item.id}`}
          variant="summary"
          /* 简洁：块头 = 最新一步（跟着流换）；详细：沿用意图摘要 */
          title={simpleFlow ? dialogFlowStepTitle(seg.units, waitingForApproval) : computeFoldSummary(seg.units, false, waitingForApproval)}
          leadGroup={topToolGroup(seg.units)}
          failedCount={failedCountOf(seg.units) || undefined}
          animateTitle={simpleFlow}
          /* autoFold：挂载帧先展开、下一帧收起 ⇒ 1fr→0fr 的高度过渡跑得起来（不闪）。
              这段已被折叠块收住 ⇒ cap={false}，不再叠「同一工具 >3 条」那层。 */
          autoFold
        >
          <CappedToolSequence units={seg.units} cap={false} renderUnit={renderLiveUnit} renderAfter={(unit) => liveRowsFor(unit.item.id)} />
        </FoldGroup>
      )
      : <CappedToolSequence key={`live-${seg.units[0]?.item.id ?? "tail"}`} units={seg.units} renderUnit={renderLiveUnit} renderAfter={(unit) => liveRowsFor(unit.item.id)} unitLimit={seg.kind === "foldable" ? 8 : undefined} />)}</>;
  }

  // ── 完成态：与流式态同构的分段折叠 ──
  // 复用 segments（回合结束后所有 foldable 段 shouldFold=true），输出与流式态相同的扁平
  // 结构、相同的 key（fold-首单元id / item id）→ 完成瞬间不重挂、动画不重播。
  // 与流式态的差异仅两点：
  //   1. 首个正文之前的工具段保留「已完成 · 用时 X」皮肤作为任务回合收尾标记；其余工具段
  //      用意图摘要标题（computeFoldSummary，如「已搜索：…」）——旧消息展开后正文之间也有
  //      运行状态展示，不再是一坨无结构的正文堆（旧版把正文+工具全塞进一个巨型已完成组）；
  //   2. 不播 autoFold：历史加载保持收起；刚完成的组在流式期已收起，无需重播。
  const duration = turn.durationMs ? formatDuration(turn.durationMs) : null;
  // ⛔ 回合结束时必须说清「为什么结束」（09-18 用户实测「跑长任务老是中途自动停止」，
  //   界面只有「处理出错」四个字，用户既不知道原因也不知道能不能接着跑）：
  //   引擎把原因写在 `turn.error`（`codexErrorInfo` 是分类枚举：contextWindowExceeded /
  //   sandboxError / rateLimitExceeded …）与 `status === "interrupted"`（真机实测
  //   `{status:"interrupted", error:null}` —— 旧实现走「耗时 Xs」分支，完全看不出被中断）上。
  //   分类标签进标题，完整原因（含处置建议）走下面的提示条 + 悬停。
  const stopReason = describeTurnStop(turn);
  const completedTitle = turnHeadline(turn, duration);
  // 完成事件并不总会给 agentMessage 带稳定 id（部分上游只在流式事件里有 id，
  // 最终快照会缺失或更换）。不能因此退回旧分段展示，否则思考和中间正文会全部
  // 暴露在“耗时”折叠外。优先匹配明确 id，匹配不到就以最后一条有正文的消息为总结。
  let finalUnitIndex = -1;
  if (finalAgentId) {
    for (let index = units.length - 1; index >= 0; index--) {
      if (units[index].item.id === finalAgentId && units[index].item.type === "agentMessage") {
        finalUnitIndex = index;
        break;
      }
    }
  }
  if (finalUnitIndex < 0) {
    for (let index = units.length - 1; index >= 0; index--) {
      const item = units[index].item;
      if (item.type === "agentMessage" && Boolean(String(item.text ?? "").trim())) {
        finalUnitIndex = index;
        break;
      }
    }
  }
  const finalUnit = finalUnitIndex >= 0 ? units[finalUnitIndex] : undefined;
  // ⛔ 长正文不许进折叠组（09-12 用户反馈「折叠消息把 codex 最后汇报的也折叠进去了」）。
  // 实测该会话 rollout 的条目序列：… AgentMessage(712字) → DynamicToolCall → Reasoning
  // → AgentMessage(80字)。「最终答复 = 最后一条有正文的消息」只挑中那条 80 字收尾，
  // 于是 712 字的**汇报本身**被当成过程收进了「耗时」折叠组（要点开才看得到）。
  // 现在按 planCompletedFold 排：长正文（≥ FOLD_BODY_ANCHOR_CHARS）与最终答复留在外面，
  // 只有夹在它们之间的过程（工具/思考/一句话过渡）才收进折叠组 ——
  // 即**整段运行过程收成一个折叠块**（旧消息靠它保持简短）。
  // ⛔ 09-23 试过把过渡正文也留在外面（每段正文之间各自成一个折叠块，对标图二），
  //    用户当天否掉：「你先加了一个正文中间折叠，运行过程不折叠吗」⇒ 别再试（见纯函数文件头）。
  if (finalUnit && units.length > 1) {
    const plan = planCompletedFold(units, finalUnit.item.id);
    if (plan.some((entry) => entry.kind === "fold")) {
      // ⛔ 09-15 修复「耗时折叠头重复」：任务回合（长正文把过程切成多段）原来**每个** fold 段
      // 都挂 completedTitle，实测一回合出现两个「耗时 4m49s · 2 项失败」——一个在过程开头、
      // 一个紧跟最终答复，用户当成「又在底部重新渲染了一遍/时长在变大」（相邻任务回合时长
      // 4m49s 与 4m55s 被误认成同一条在增长）。设计意图（见上方注释）是**每回合只有一个**
      // 收尾标记：第一个过程段（lead）挂回合收尾皮肤 + 回合总失败数，其余段用意图摘要标题。
      const leadFoldIndex = plan.findIndex((entry) => entry.kind === "fold");
      const turnFailedTotal = failedCountOf(units);
      return <>
        {plan.map((entry, index) => (
          /* ⛔ key 必须与旧形态逐字一致（fold = fold-completed-…、正文/单元 = item id）——
             换成新前缀会让运行→完成切换时这些元素**整块重挂**，重放揭示动画（用户最烦的
             「回合结束又放一遍」同型问题；上游那段注释点名「相同的 key ⇒ 完成瞬间不重挂」）。 */
          <Fragment key={entry.kind === "fold" ? `fold-completed-${turn.id}-${index}` : entry.unit.item.id}>
            {entry.kind === "fold"
              ? (
                <FoldGroup
                  variant={index === leadFoldIndex && completedSkin ? "completed" : "summary"}
                  /* 非首段：标题用**意图摘要**（09-23 用户选定「收起那一行写意图词，如『运行命令』
                     『修改文件、运行命令：<目标>』」）。首段仍是回合收尾皮肤（耗时/停止原因）——
                     停止标记那边明确定过「耗时由过程组标题负责，同一屏只说一次」（守卫【50】）。
                     ⛔ 右侧统计小字已删（见 FoldGroup 处注释）。 */
                  title={index === leadFoldIndex && completedSkin ? completedTitle : computeFoldSummary(entry.units, false, waitingForApproval)}
                  leadGroup={topToolGroup(entry.units)}
                  failedCount={(index === leadFoldIndex ? turnFailedTotal : failedCountOf(entry.units)) || undefined}
                  defaultOpen={keepProcessOpen}
                >
                  {/* 内层二次分段：外层整段收起保证旧消息简短；展开后正文之间的每段过程再各自
                      收成一个意图词芯片（图二口径）。cap={false}：芯片已负责收敛，
                      再叠「同一工具 >3 条」就是对同一批内容折两次（用户明确要求避免）。 */}
                  <NestedProcessRuns
                    units={entry.units}
                    renderUnit={(unit) => renderItem(unit, unit.item.type === "agentMessage" ? true : undefined)}
                    waitingForApproval={waitingForApproval}
                    failedCountOf={failedCountOf}
                  />
                </FoldGroup>
              )
              : renderItem(entry.unit, true)}
          </Fragment>
        ))}
      </>;
    }
  }
  const out: React.ReactNode[] = [];
  let bodySeen = false;
  for (const seg of segments) {
    if (seg.kind === "foldable") {
      const lead = !bodySeen;
      out.push(
        <FoldGroup
          key={`fold-${seg.units[0].item.id}`}
          variant={lead && completedSkin ? "completed" : "summary"}
          /* 与 planCompletedFold 分支同口径：非首段标题 = 意图摘要（见那处注释，两条分支必须同时改） */
          title={lead && completedSkin ? completedTitle : computeFoldSummary(seg.units, false, waitingForApproval)}
          leadGroup={topToolGroup(seg.units)}
          failedCount={failedCountOf(seg.units) || undefined}
          defaultOpen={keepProcessOpen}
        >
          {/* 同 planCompletedFold 分支：外层折叠块独占"两条正文之间"的收敛，内层不再按 >3 条收一次 */}
          <CappedToolSequence units={seg.units} cap={false} renderUnit={(unit) => renderItem(unit, unit.item.type === "agentMessage" ? true : undefined)} />
        </FoldGroup>,
      );
      continue;
    }
    for (const u of seg.units) {
      if (u.kind === "body") bodySeen = true;
      // 与流式态同构：finalAgent 的 footer 永远不在 inner 渲染，由 TurnView 外层 MessageFooter 统一渲染。
      out.push(renderItem(u, u.item.type === "agentMessage" ? true : undefined));
    }
  }
  return <>{out}</>;
}

const MemoItemView = memo(ItemView, (prev, next) =>
  prev.item === next.item
  && prev.turnActive === next.turnActive
  && prev.allowFollowup === next.allowFollowup
  && prev.usage === next.usage
  && prev.tokenUsage === next.tokenUsage
  && prev.waitingForApproval === next.waitingForApproval
  && prev.hideFooter === next.hideFooter
  && prev.fallbackWindow === next.fallbackWindow,
);
