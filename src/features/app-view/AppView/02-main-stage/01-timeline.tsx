/**
 * MainStageTimeline —— AppViewMainStage 的 JSX 第 1 段（09-22 从 02-main-stage.tsx 分出，纯搬迁）。
 * ⛔ 收一个 `app`（类型 HarnessAppApi = hook 的返回类型）并按需解构 ⇒ 类型不落快照。
 */
import { compactionStateOf, reportCompactionState } from "../../../../lib/compaction-state.mjs";
import { isCompactionItem } from "../../../../lib/compaction-item.mjs";
import { compactionRecordFor, compactionVersion, subscribeCompactions } from "../../../../lib/compaction-records.mjs";
import { resolveCompactionAnchor } from "../../../../lib/compaction-anchor.mjs";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { BossThreadIntro, getBossPanelState, getBossThreads, resolveSelectedGroup, subscribeBossPanel, subscribeBossThreads } from "../../../boss-group-view";
import { avatarToneOf, AVATAR_GRADIENTS, registerThreadTeam, unregisterThreadTeam, resolveTeamMember } from "../../../../lib/entity-avatar";
import { getCliSessionThreads, isCliSessionId, subscribeCliSession } from "../../../../lib/cli-session-store.mjs";
import { AgentAvatar } from "../../../../components/AgentAvatar";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bot,
  Brain,
  QrCode,
  Star,
  Check,
  ChevronDown,
  CircleGauge,
  Clock3,
  CircleStop,
  Cloud,
  CloudOff,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Edit3,
  FileCode2,
  FileText,
  FileWarning,
  FolderOpen,
  FolderPlus,
  FolderTree,
  ImagePlus,
  Image,
  GitBranch,
  Globe2,
  GripVertical,
  Hash,
  Info,
  KeyRound,
  LayoutGrid,
  Layers3,
  Link2,
  ListFilter,
  Maximize2,
  Megaphone,
  Menu,
  BarChart3,
  PenTool,
  MessageSquare,
  MessageSquarePlus,
  MessagesSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  Plus,
  Quote,
  Paperclip,
  PanelLeftClose,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Play,
  PowerOff,
  ArrowLeft,
  ArrowRight,
  Download,
  Upload,
  Search,
  Send,
  Settings2,
  Shield,
  Smartphone,
  ShieldCheck,
  Sparkles,
  Store,
  TerminalSquare,
  Target,
  Trash2,
  Type,
  Sun,
  User,
  Wrench,
  Wifi,
  X,
  ChevronUp,
  FileUp,
  Minimize2,
  Zap,
  MonitorUp,
  BookOpen,
  BookmarkPlus,
  Home,
  Lock,
  CircleCheck,
  CircleX,
  ZoomIn,
  ZoomOut,
  ListRestart,
  Keyboard,
  Server,
  WifiOff,
  UserRound,
  Rocket,
  BookMarked,
  Users,
  ListChecks,
  LoaderCircle,
  GitPullRequest,
  ShieldAlert,
  RotateCcw,
  Briefcase,
  Tag,
  Workflow,
  LogOut,
  ChevronRight,
  ChevronLeft,
  ExternalLink,
  Pin,
  Wallet,
  LogIn,
  Database,
  Headphones,
  Mic,
  Pause,
  FileQuestion,
  ClipboardList,
  DraftingCompass,
  FlaskConical,
  Crown,
  TrendingUp,
  Microscope,
  Calculator,
  Telescope,
  CircleHelp,
  Video,
  Bell,
  CheckCheck,
  /* 运行状态行的前置图标（10-28 用户：状态文字前面加对应图标）
     ⛔ 只补原本没导入的：Globe2 / PenLine / Send / Wrench 文件里已有（重复导入 = TS2300）。 */
  Timer,
  Hourglass,
  Pencil,
  Terminal,
  /* 10-29：「正在使用技能」用 Sparkles（文件上部已导入，别重复导入 = TS2300） */
  FilePlus2,
  Layers,
  ShieldQuestion,
} from "lucide-react";
import { CardStatusIcon, Spinner, useCardOpen, type ActionStatus } from "../../../../components/CardShell";

/**
 * 运行状态 → 前置图标（10-28 用户：「正在执行命令和正在编辑文件和文件生成中前面加上这种对应图标」
 * 「其他映射状态的文字前面也都加上对应图标」）。
 * ⛔ 这只是**视觉映射**，不参与状态判定（判定在 part06 的 runActivity，单一出口）。
 * ⛔ 新增状态必须在这里补一行，否则状态行只有文字没有图标（用户会立刻看出来不一致）。
 */
const RUN_ACTIVITY_ICONS: Record<string, typeof Timer> = {
  "准备中": Timer,
  "发送中": Send,
  "等待模型回复": Hourglass,
  "生成回复中": PenLine,
  "正在编辑文件": Pencil,
  "正在运行命令": Terminal,
  "正在使用技能": Sparkles,
  "正在生成文件": FilePlus2,
  "正在搜索网页": Globe2,
  "正在调用工具": Wrench,
  "正在整理上下文": Layers,
  "等待模型收尾": Hourglass,
  "等待你确认": ShieldQuestion,
};
// 启动页分派（10-11）：档位开启时播 550C 片头，否则回落既有启动页。逻辑属外观域，经其 barrel 消费。
import { BootIntroGate } from "../../../settings-appearance";
import { HelpDialog, type HelpTopic } from "../../../../components/HelpDialog";
import { CodexAvatar, useCodexName } from "../../../../components/CodexAvatar";
/* 12-26：主对话回合头跟随「新建智能体」预设（名字 + 头像；专家型跟随专家中心）。 */
import { AgentPresetAvatar } from "../../../agent-presets";
import { getAgentPresetsState, subscribeAgentPresets } from "../../../../lib/agent-presets-store.mjs";
import { getActiveTaskAgent, getTaskAgentVersion, getThreadAgent, subscribeTaskAgent } from "../../../../lib/task-agent-store.mjs";
import { contentOffsetTop, historyPinStateFor, jumpToBottom, scrollToOffsetInstant } from "../../../../components/scroll-utils";
import { visibleTurnWindow, mergeTurnListsById, turnHistoryPlan } from "../../../../lib/turn-order.mjs";
import { setTurnHeightEstimate, setTurnWindowTail, subscribeTurnHistory, turnHistoryFor, turnHistoryVersion } from "../../../../lib/turn-history.mjs";
import { ExpertTeamEditorModal, SubAgentEditorModal, TeamMemberRail, TeamMemberHistory, DelegatedRail, DelegatedRunPopup, TeamRunPopup } from "../../../experts-teams";
import { BossGroupMemberRail } from "../../../boss-group-view/BossGroupMemberRail";
/* 11-09：群聊伙伴会话在外面显示**伙伴本人**的名字/头像（与群聊一致；历史回合也实时跟随）。 */
import { MemberAvatar } from "../../../harness-team";
import { getTeamTalkThreads, subscribeTeamTalkThreads } from "../../../../lib/team-talk-threads.mjs";
import { activeMembersOf, useGroupMembers } from "../../../boss-group-view/group-members-store";
/* ⭐ 10-05：普通会话的办公室入口迁到本文件的右侧轨道上 ⇒ 需要那个哨兵 teamId
   （从 team-office 域的 barrel 取，域间只许走 barrel）。 */
import { OFFICE_SESSION_TEAM_ID } from "../../../team-office";
import { expertRoleLabel } from "../../../../lib/expert-role-label";
import { ImportedRecordCard, PendingImportSlot } from "../../../import-records";
import { ImagePreview, ImageLightbox, SearchPreviewModal, PastedTextEditor, type TextEditorTransport } from "../../../preview";
import { decodeText } from "../../../../hooks/useFilePreview";

/** 会话工作区文件的弹窗编辑读写通道（pastedText.kind==="file" 时用）：读 = fs:read（base64→
 *  与右栏预览同一 decodeText 口径，GBK 兜底）；写 = fs:write。
 *  ★ 10-29 用户令：预览 / 编辑不再有授权环节（主进程 fs 通道已放开可信根，任意文件可读可写）
 *  ⇒ 这里就是直读直写，不再有 OUTSIDE_TRUST / fs:allow 的重试逻辑（那套已整体删除）。 */
const fileEditTransport: TextEditorTransport = {
  read: async (path: string) => {
    const result = await window.codex.readFile(path);
    const binary = atob(result.dataBase64 ?? "");
    return decodeText(Uint8Array.from(binary, (value) => value.charCodeAt(0)));
  },
  save: (path: string, content: string) => window.codex.writeFile(path, content, ""),
};

import { Markdown, MdCode, MdBlock, FilePreviewCode } from "../../../markdown";
import { ItemView, PendingSteerBubbles } from "../../../session-queue";
import { TurnView, MemoTurnView, MessageRuler, MemoMessageRuler } from "../../../session-turn";
import { SelectionActionBar } from "../../../shared/SelectionActionBar";
import { RequestCard, ToolCard, VoiceSettingsBridge, admitThreadRuntimeRef, ago, appendDelta, appendIndexedDelta, applyThreadEvent, approvalMenuOptions, armSendAnimationClaim, botChannelName, botOnlineOf, builtinCommandCatalog, categoryLabel, clampRruleNum, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, cronTemplates, deltaMethods, describeRrule, describeSchedule, displayPath, fmtImportTime, formatTimestamp, greetingForHour, groupThreadsByTime, hydrateTurnUserMessage, idleTemplates, imageExts, isActivityItem, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntime, loadThreadRuntimeRaw, localFormatDurationMs, locateMatchEl, markBufferedAgentReveal, markBufferedTurnReveal, matchSkillCatalog, mergeItem, mergeLongerStreams, mergeTurn, modelBadges, modelName, normSkillName, noticeTone, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDescription, pluginDisplayName, pluginMarketCategoryTabs, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, revealStepFor, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, settingsNav, shortSkillName, skillHubCategories, skillHubCategoryName, skillHubCategoryTabs, skillZhNote, slashCommands, stableItem, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, toFileUrl, uniqueModelCount, usageCounterSnapshot, writeThreadRuntimeMirror } from "../../helpers";
import type { HarnessAppApi } from "../../../app-state/useHarnessApp";

/** 主舞台时间线：渲染回合窗口、空态引导（中枢有自己的引导语）与懒加载。 */
export function MainStageTimeline({ app }: { app: HarnessAppApi }) {
  /* 10-25 用户令：指挥中枢的空态要有自己的引导语（「你好中枢…」），发送后自然消失。
     ⛔ 用共享 store 判断，别在这里再拉一次 listBossGroups。 */
  const bossThreads = useSyncExternalStore(subscribeBossThreads, getBossThreads);
  const {
    TURN_WINDOW,
    activeMember,
    activeMemberTeam,
    activeTurnId,
    activityLabel,
    anchorSpacerRef,
    awayFromBottom,
    bootReady,
    codexIdentity,
    compactSpacerRef,
    compactToast,
    contentTailTarget,
    copyImage,
    customModel,
    delegatedPopupId,
    delegatedPopupRun,
    delegatedRailRuns,
    earlierLoadingId,
    forgetPendingImport,
    greetSub,
    greeting,
    helpKey,
    historyMemberRuns,
    hookPulse,
    interruptedTurns,
    isEmpty,
    jumpToTurnInWindow,
    lastUsage,
    latestCompletedTurn,
    lightbox,
    loadEarlierTurns,
    messageHandlers,
    onTimelineScroll,
    optimisticConfirmed,
    optimisticInput,
    pastedText,
    pendingImportThreads,
    popupRun,
    railLastByMember,
    railRunningByMember,
    railTeam,
    releaseToUserRef,
    runActivity,
    runPhrase,
    scrollRef,
    selfScrollUntilRef,
    sending,
    serverStatus,
    setCompactToast,
    setDelegatedPopupId,
    setHelpKey,
    setLightbox,
    setPastedText,
    setSettingsOpen,
    setSettingsPage,
    setCompanyPreviewTeamId,
    setTeamHistoryMember,
    setTeamPopupRunId,
    showLogin,
    stickToBottomRef,
    stoppedElapsed,
    subAgentRunning,
    switchingFading,
    switchingMeta,
    switchingThreadId,
    systemEvents,
    teamHistoryMember,
    thread,
    threadsLoading,
    timelineWrapRef,
    tokenUsage,
    turnWindow,
    turnsCursorRef,
    waitingForApproval,
    waitingForInput,
  } = app;
  /* ⛔ 11-09 用户令「伙伴会话跟其他会话区分开」：群聊伙伴会话的回合头显示伙伴的名字/头像，
     ⛔ 不是全局 Codex 身份。身份来自主进程台账（按群成员表现算）⇒ 群内改名/换头像即时跟上，
     历史回合也一样（渲染期解析，⛔ 不存快照、不用刷新）。 */
  const talkThreads = useSyncExternalStore(subscribeTeamTalkThreads, getTeamTalkThreads);
  const partnerRow = thread?.id ? (talkThreads.byId[thread.id] ?? null) : null;
  /* 12-25：CLI 智能体（直连）会话也走主时间线 —— 回合头名字显示该会话所属的 CLI 智能体（不是全局 Codex）。
     12-26 用户令「头像同步」：回合头头像也必须跟着 CLI 智能体（原来没传 assistantAvatar ⇒ 回落 Codex 自己的头像，
     和名字「QwenPaw」对不上）。seed 用 cliAgentId —— 与侧栏切换器 / CLI 智能体设置面板同源同 seed ⇒ 同一张脸。 */
  const cliThreadsForName = useSyncExternalStore(subscribeCliSession, getCliSessionThreads, getCliSessionThreads);
  const cliThreadEntry = useMemo(() => {
    const id = String(thread?.id ?? "");
    if (!id || !isCliSessionId(id)) return null;
    return cliThreadsForName.find((entry) => entry.id === id) ?? null;
  }, [thread?.id, cliThreadsForName]);
  const cliAgentName = cliThreadEntry?.cliAgentName || "";
  /* 12-26 用户反馈「新建的专家，对话框里面的头像跟名字没有同步，还是默认 Codex」：
     主对话回合头的名字/头像此前只认 CLI 直连会话与群聊伙伴；用「新建智能体」（kind=agent，
     专家 / Codex 引擎型走引擎会话、CLI 引擎型走 CLI 会话）时没读 thread 绑定 ⇒ 回落全局 Codex 身份。
     这里按会话归属解析智能体预设（引擎会话看 thread-agent 映射；CLI 会话看 customAgentId 归属），
     名字用预设名、头像用 AgentPresetAvatar（专家型跟随专家中心实时解析，其它按预设 avatarSeed）。
     ⛔ 渲染期解析不存快照：预设改名 / 专家头像变化即时跟随。 */
  const agentPresetsSnapshot = useSyncExternalStore(subscribeAgentPresets, getAgentPresetsState, getAgentPresetsState);
  const taskAgentVersion = useSyncExternalStore(subscribeTaskAgent, getTaskAgentVersion, getTaskAgentVersion);
  const activeTaskAgent = useSyncExternalStore(subscribeTaskAgent, getActiveTaskAgent, getActiveTaskAgent);
  const boundThreadAgent = useMemo(
    () => (thread?.id ? getThreadAgent(thread.id) : null),
    [thread?.id, taskAgentVersion],
  );
  /* 乐观气泡阶段新会话还没有 thread.id：与 taskAgentNoticeForThread 同口径，用顶栏当前选择（新建智能体时）。 */
  const ownedAgentId = useMemo(() => {
    if (boundThreadAgent && boundThreadAgent.kind === "agent") return boundThreadAgent.id;
    if (!thread?.id && activeTaskAgent.kind === "agent") return activeTaskAgent.id;
    return cliThreadEntry?.customAgentId || "";
  }, [boundThreadAgent, thread?.id, activeTaskAgent, cliThreadEntry?.customAgentId]);
  const threadPreset = useMemo(() => {
    if (!ownedAgentId) return null;
    const hit = agentPresetsSnapshot.items.find((entry) => entry.id === ownedAgentId);
    if (hit) return hit;
    /* 预设列表未加载 / 预设被删：按会话绑定快照兜底名字与默认头像（仍不回落全局 Codex 身份）。 */
    if (boundThreadAgent && boundThreadAgent.kind === "agent") {
      return {
        id: boundThreadAgent.id,
        type: boundThreadAgent.agentType === "expert" ? "expert" : boundThreadAgent.agentType === "cli" ? "cli" : "codex",
        name: boundThreadAgent.name,
        description: boundThreadAgent.description || "",
        avatarSeed: boundThreadAgent.id,
        expertSource: null,
        engine: boundThreadAgent.engineCliId || "codex",
        createdAt: 0,
        updatedAt: 0,
      } as const;
    }
    return null;
  }, [ownedAgentId, agentPresetsSnapshot.items, boundThreadAgent]);
  const presetName = threadPreset?.name || "";
  const presetAvatar = useMemo(
    () => (threadPreset ? <AgentPresetAvatar agent={threadPreset} experts={agentPresetsSnapshot.experts} size={22} /> : null),
    [threadPreset, agentPresetsSnapshot.experts],
  );
  const cliAgentAvatar = useMemo(
    () => (cliThreadEntry
      ? <AgentAvatar kind="subagent" seed={cliThreadEntry.cliAgentId || cliThreadEntry.cliAgentName || "cli"} size={22} />
      : null),
    [cliThreadEntry?.cliAgentId, cliThreadEntry?.cliAgentName],
  );
  const partnerAvatar = useMemo(
    () => (partnerRow
      ? <MemberAvatar
          member={{
            id: partnerRow.memberId,
            name: partnerRow.name,
            avatar: partnerRow.avatar,
            kind: partnerRow.kind,
            targetKind: partnerRow.targetKind,
            targetKey: partnerRow.targetKey,
          }}
          size={22}
        />
      : null),
    [partnerRow?.memberId, partnerRow?.name, partnerRow?.avatar, partnerRow?.kind, partnerRow?.targetKind, partnerRow?.targetKey],
  );
  /* ⛔⛔ 10-31 用户令：「调度得专家，显示那个弹窗输出内容，输出完成，弹窗不会自动隐藏」——
     两个调度弹窗（专家团成员 TeamRunPopup / 普通调度 DelegatedRunPopup）**跑完自动收起**。
     口径：
       · 只在 running → done 的**那一刻**关（留 1.6s 让人看到最后一行）；⛔ 不是立刻关，否则最后一句被吞掉；
       · ⛔ 打开一条**已经跑完**的历史 run 时不自动关（那不是"刚跑完"，用户是来翻记录的）；
       · `failed` 不关（失败要能被看到、被复述），只能手动关；
       · 记录消失（归档/gc/切会话）⇒ 渲染守卫已经挡住，这里只负责收 id。
     ⛔ 别把「自动关」写进弹窗组件内部：那个组件是纯展示，关闭权在宿主（这里）。 */
  /* ⛔⛔ 两个弹窗必须各记各的基线（10-31 审查实测）：早先两个 effect 共用一个 ref，
     同时/交替出现时会互相覆盖 prev ⇒ 第一个弹窗从 running→done 时判断成「不是同一条」
     ⇒ **永远不自动关**（正是用户报的那个 bug 的复发路径）。 */
  const delegatedCloseRef = useRef<{ id: string; status: string }>({ id: "", status: "" });
  useEffect(() => {
    const id = String(delegatedPopupId ?? "");
    if (!id) { delegatedCloseRef.current = { id: "", status: "" }; return; }
    const status = String(delegatedPopupRun?.status ?? "");
    const prev = delegatedCloseRef.current;
    delegatedCloseRef.current = { id, status };
    if (prev.id !== id || prev.status !== "running" || status !== "done") return;
    const timer = window.setTimeout(() => setDelegatedPopupId(""), 1600);
    return () => window.clearTimeout(timer);
  }, [delegatedPopupId, delegatedPopupRun?.status]);
  const teamCloseRef = useRef<{ id: string; status: string }>({ id: "", status: "" });
  useEffect(() => {
    const id = String(popupRun?.memberId ?? "");
    if (!id) { teamCloseRef.current = { id: "", status: "" }; return; }
    const status = String(popupRun?.status ?? "");
    const prev = teamCloseRef.current;
    teamCloseRef.current = { id, status };
    if (prev.id !== id || prev.status !== "running" || status !== "done") return;
    const timer = window.setTimeout(() => setTeamPopupRunId(""), 1600);
    return () => window.clearTimeout(timer);
  }, [popupRun?.memberId, popupRun?.status]);
  /* 压缩记录变化 ⇒ 本组件主动重渲染（10-07）：广播/重播到达时若恰好没有其它 state 更新，
     压缩线要等下一次被动重渲染才出现（竞态）。订阅记录模块的版本号，一变即重渲染；
     线本体仍在下方的 IIFE 里按 thread 取（这里只负责触发）。 */
  void useSyncExternalStore(subscribeCompactions, compactionVersion);
  /* 虚拟滚动条（10-21）：订阅后台拉回的全量回合元数据。它只影响滚动高度与「还剩多少条」
     文案，不影响真实回合内容（内容仍按 turnWindow 窗口懒渲染）。 */
  void useSyncExternalStore(subscribeTurnHistory, turnHistoryVersion, turnHistoryVersion);
  const renderedTurnLimit = thread ? (turnWindow[thread.id] ?? TURN_WINDOW) : TURN_WINDOW;
  const timelineWindow = visibleTurnWindow(thread?.turns, renderedTurnLimit);
  const historySnapshot = thread ? turnHistoryFor(thread.id) : null;
  const hasEarlierCursor = thread ? Boolean(turnsCursorRef.current.get(thread.id) ?? (thread as any).__turnsCursor) : false;
  const historyTail = thread ? (historySnapshot?.windowTail ?? 0) : 0;
  const historyPlan = turnHistoryPlan(historySnapshot?.stubs, timelineWindow.ordered, renderedTurnLimit, hasEarlierCursor, historyTail);
  /* 每个未水合回合的估算高度：打开会话后量一次（最后 6 个真实回合并取平均）并固定下来。
     ⛔ 不要每帧重算 —— 占位区高度随流式/折叠变化会让滚动条本身变成新的抖动源。 */
  const historyTurnEstimate = historySnapshot?.estimate || 420;
  const historySpacerHeight = Math.round(historyPlan.hiddenCount * historyTurnEstimate);
  /* 窗口后面的已加载回合也折成占位高度。顶部与底部都用同一个估算值 ⇒ 窗口滑动时
     一个变矮、一个变高，总高度不变，滚动条长度不会跟着抖。 */
  const historyBottomSpacerHeight = Math.round(historyPlan.hiddenBelow * historyTurnEstimate);
  useLayoutEffect(() => {
    const id = thread?.id;
    const el = scrollRef.current;
    if (!id || !el) return;
    if (turnHistoryFor(id).estimate > 0) return;
    const nodes = [...el.querySelectorAll<HTMLElement>(".timeline > .turn-group")].slice(-6);
    const heights = nodes.map((node) => node.getBoundingClientRect().height).filter((height) => height > 60);
    if (!heights.length) return;
    const average = heights.reduce((sum, height) => sum + height, 0) / heights.length;
    setTurnHeightEstimate(id, Math.max(160, Math.min(8000, Math.round(average))));
  }, [thread?.id, thread?.turns.length, scrollRef]);
  /* 历史水合的首帧补偿（10-21）：loadEarlierTurns 在 setState 前登记锚点状态，这里在
     **paint 之前**把"上方新增内容 − 占位区收缩"的净高度补进 scrollTop。
     ⛔ 只靠 rAF 会晚一帧（大会话渲染时可能是一整屏的闪跳）；后续延迟布局
     （图片/代码块）仍由 loadEarlierTurns 的 rAF 循环继续跟。 */
  useLayoutEffect(() => {
    const id = thread?.id;
    const el = scrollRef.current;
    if (!id || !el) return;
    const pin = historyPinStateFor(el);
    if (!pin || pin.threadId !== id || pin.applied) return;
    const tailNow = historyTail;
    const lengthNow = timelineWindow.ordered.length;
    if (pin.direction > 0) {
      if (tailNow < pin.expectedTail || lengthNow < pin.expectedLength) return;
    } else if (tailNow > pin.expectedTail) return;
    if (pin.inSpacer) {
      const spacer = el.querySelector<HTMLElement>(".timeline-history-spacer");
      const height = spacer?.offsetHeight ?? 0;
      if (Math.abs(height - pin.spacerBefore) <= 1) return;
      selfScrollUntilRef.current = Date.now() + 80;
      scrollToOffsetInstant(el, Math.max(0, height));
      pin.applied = true;
      return;
    }
    const anchor = pin.anchorId ? document.getElementById(pin.anchorId) : null;
    if (!anchor || !el.contains(anchor)) {
      /* 锚点不在新窗口里：落到新窗口上沿（顶部占位区下边缘），别停在空白占位区。 */
      const spacer = el.querySelector<HTMLElement>(".timeline-history-spacer");
      selfScrollUntilRef.current = Date.now() + 80;
      scrollToOffsetInstant(el, Math.max(0, spacer?.offsetHeight ?? 0));
      pin.applied = true;
      return;
    }
    const contentNow = contentOffsetTop(anchor, el);
    const delta = contentNow - pin.contentBefore;
    if (Math.abs(delta) <= 0.5) return;
    selfScrollUntilRef.current = Date.now() + 80;
    scrollToOffsetInstant(el, el.scrollTop + delta);
    pin.contentBefore = contentNow;
    pin.applied = true;
  }, [thread?.id, renderedTurnLimit, thread?.turns.length, historyTail, scrollRef, selfScrollUntilRef]);
  /* 贴底时收缩渲染窗口（把已看过的回合换回占位高度）会让上方内容瞬间变矮/占位变高；
     在 layout effect 里、首帧绘制前把内容底部贴回视口底，避免「回到底部时画面先跳一下」。
     ⛔ 只在窗口变小（collapse）且确实处于贴底时生效；上滚扩窗走 loadEarlierTurns 的锚点补偿。 */
  const prevRenderedLimitRef = useRef<{ id: string; limit: number }>({ id: "", limit: 0 });
  useLayoutEffect(() => {
    const id = thread?.id ?? "";
    const prev = prevRenderedLimitRef.current;
    prevRenderedLimitRef.current = { id, limit: renderedTurnLimit };
    const el = scrollRef.current;
    if (!el || !id || prev.id !== id) return;
    if (renderedTurnLimit < prev.limit && stickToBottomRef.current) {
      selfScrollUntilRef.current = Date.now() + 80;
      scrollToOffsetInstant(el, contentTailTarget(el));
    }
  }, [thread?.id, renderedTurnLimit, scrollRef, contentTailTarget, stickToBottomRef, selfScrollUntilRef]);
  /* 滑窗收回到 tail=0（贴底时的 collapse / 点「回到底部」）同样要贴回真底：
     窗口大小没变（仍是 5），但顶部占位区变高、底部占位区消失。 */
  const prevTailRef = useRef<{ id: string; tail: number }>({ id: "", tail: 0 });
  useLayoutEffect(() => {
    const id = thread?.id ?? "";
    const prev = prevTailRef.current;
    prevTailRef.current = { id, tail: historyTail };
    const el = scrollRef.current;
    if (!el || !id || prev.id !== id) return;
    if (historyTail === 0 && prev.tail > 0 && stickToBottomRef.current) {
      selfScrollUntilRef.current = Date.now() + 80;
      scrollToOffsetInstant(el, contentTailTarget(el));
    }
  }, [historyTail, thread?.id, scrollRef, contentTailTarget, stickToBottomRef, selfScrollUntilRef]);
  /* 新回合追加到底部时，若用户正在读历史（tail>0），把 tail 同步增大同样多 ——
     否则窗口会整体往下滑、正在看的那几行被顶走。 */
  const prevTurnsLenRef = useRef<{ id: string; len: number }>({ id: "", len: 0 });
  useLayoutEffect(() => {
    const id = thread?.id ?? "";
    const len = thread?.turns.length ?? 0;
    const prev = prevTurnsLenRef.current;
    prevTurnsLenRef.current = { id, len };
    if (!id || prev.id !== id || len <= prev.len) return;
    if (historyTail > 0 && !stickToBottomRef.current) {
      const rendered = turnWindow[id] ?? TURN_WINDOW;
      setTurnWindowTail(id, Math.min(Math.max(0, len - rendered), historyTail + (len - prev.len)));
    }
  }, [thread?.id, thread?.turns.length, historyTail, turnWindow, stickToBottomRef]);
  /* 刻度尺上的绿色压缩标记（10-18 用户：「刻度线里面如那两个中间产生压缩线，就在那两个中间产生一个绿色线」）。
     ⛔ 与时间线压缩线**同源**：同一个状态推导 + 同一个纯函数 ⇒ 两处口径不可能分叉。 */
  /* ⛔ 压缩 toast 是**全局一份**、切换会话不会清（成功提示要留给用户看）⇒ 用它推导状态前
     必须先按 threadId 过滤。否则在 A 会话做过压缩后切到 B，B 的刻度尺会凭空长出一条绿线
     （10-24 用户实测：「这个绿色线，我没有压缩啊」）。 */
  const threadCompactToast = thread && compactToast && compactToast.threadId === thread.id ? compactToast : null;
  const compactionMark = (() => {
    if (!thread) return { turnId: "", atEnd: false };
    /* 刻度尺/压缩线也跟**滑动窗口**走（不是“尾巴最后 5 个”）。 */
    const win = { ordered: timelineWindow.ordered, visible: historyPlan.visible };
    const cs = compactionStateOf(win.ordered, threadCompactToast?.state);
    const record = compactionRecordFor(thread.id);
    /* ⛔⛔ 10-26 用户两条实测：「都没压缩过，好多绿线」「绿线跟着滚轮跑，压根不是压缩线的位置」。
       根因：**没有任何压缩证据时也照调 resolveCompactionAnchor("", {at:0})**，而它的兜底是
       「visible 的最后一回合」⇒ 每个没压缩过的会话都会凭空长出一条绿线，窗口一滚它就跟着跑。
       ⇒ 两道闸：
         ① 没有压缩证据（渲染层窗口里没有压缩项 / 该会话没有压缩记录 / 没有该会话的 toast）⇒ 不画；
         ② 有证据但**定不了位置**（既没有回合 id，也没有毫秒时间）⇒ 也不画（宁可不画，不画错位置）。 */
    const hasEvidence = cs.state === "done" || cs.state === "compacting" || Boolean(record);
    if (!hasEvidence) return { turnId: "", atEnd: false };
    const boundary = cs.turnId || String(record?.turnId ?? "");
    const compactionAt = Number(record?.at ?? 0);
    if (!boundary && !(compactionAt > 0)) return { turnId: "", atEnd: false };
    const at = resolveCompactionAnchor(win.visible, boundary, { compactionAt });
    if (at < 0) return { turnId: "", atEnd: false };
    /* ⛔ 刻度尺只给**用户消息**画刻度：压缩落在空回合（手动压缩）上时，锚点那个回合没有刻度 ⇒
       绿色段要挂在「锚点位置之后第一个有用户消息的回合」的刻度之前；后面一个都没有 = 末尾。 */
    const hasUser = (turn: any) => ((turn?.items ?? []) as any[]).some((item) => item?.type === "userMessage");
    let j = at;
    while (j < win.visible.length && !hasUser(win.visible[j])) j += 1;
    return { turnId: j < win.visible.length ? String(win.visible[j]?.id ?? "") : "", atEnd: j >= win.visible.length };
  })();
  /*指挥中枢的空态判定（10-25）：当前会话是某群 boss 线程，或刚点「指挥中枢」还没落 id（pending）。
     ⛔⛔ 不能只判「是 boss 线程」：会话已建出来但**一条消息都没有**时 `isEmpty` 为 false
        （它的定义是 `!thread && !allItems.length`，要求 thread 为 null）⇒ 空态分支进不去 ⇒ 整片空白。
        所以这里自己判 0 回合（thread 存在但 turns 为空也算空态）。 */
  const noTurns = (thread?.turns ?? []).length === 0;
  const isBossThreadNow = Boolean(thread?.id) && bossThreads.bossIds.includes(String(thread?.id));
  /* 还有第三种：**还没建群、但已经有 home 锚点**的那个指挥中枢（它是普通会话、不在群账本里，
     只看 bossIds 会漏 ⇒ 进去看到的是普通欢迎页/空白）。用户 10-25：「就算没有创建会话，
     进指挥中枢也要直接进去会话界面，不要在欢迎界面加载」。 */
  const isBossHome = Boolean(thread?.id) && (bossThreads.sessionIds ?? []).includes(String(thread?.id));
  const isBossEmpty = (bossThreads.pending || isBossThreadNow || isBossHome) && noTurns;

  /* ⛔⛔ 10-26 用户令：指挥中枢会话的**右侧群成员轨**（头像 + 工作中绿灯/光圈）。
     ⛔ 群 id 从 bossThreads.groups 里按 bossThreadId 匹配当前会话（与顶栏成员按钮同一份判定）。
     ⛔ 成员状态走**共享 store**（group-members-store）⇒ 与顶栏成员面板同一份快照 ⇒ 状态联动。 */
  /* ⛔ 11-06 用户令：「这个（右侧成员轨）要联动变化」—— 群下拉切到哪个群，
     右侧成员轨就跟哪个群。用弹窗/面板**同一份解析**（explicit 选中优先 → 绑定的 boss 群），
     并订阅 panel store ⇒ 切群立刻重渲染；成员快照走同一个共享 store。 */
  const bossPanelState = useSyncExternalStore(subscribeBossPanel, getBossPanelState);
  const bossGroupId = useMemo(() => {
    if (!thread?.id) return "";
    return resolveSelectedGroup(bossThreads.groups ?? [], bossPanelState.groupIdByThread?.[String(thread.id)], String(thread.id));
  }, [bossThreads.groups, bossPanelState, thread?.id]);
  const bossGroupMembers = useGroupMembers(bossGroupId);

  return (
    <div className="timeline-wrap" ref={timelineWrapRef}>
                  {thread && <MemoMessageRuler turns={thread.turns} scrollRef={scrollRef} containerRef={timelineWrapRef} onJump={jumpToTurnInWindow} compactionTurnId={compactionMark.turnId} compactionAtEnd={compactionMark.atEnd} />}
                  {/*指挥中枢的空白态：与 timeline 同级（绝对定位相对 .timeline-wrap），
                     不进滚动内容流 —— 普通会话完全不受影响。
                     ⛔ 传入**本会话自己的 cwd** ⇒ 多个指挥中枢各显示各的项目地址（不串项）。 */}
                  {isBossEmpty ? <BossThreadIntro /> : null}
                  <div className={`timeline ${isEmpty ? "empty-state" : ""}`} ref={scrollRef} onScroll={onTimelineScroll} data-history-hidden={historyPlan.hiddenCount} data-history-below={historyPlan.hiddenBelow} data-history-total={historyPlan.hiddenStubs + timelineWindow.ordered.length}>
                  {/*指挥中枢的空白态是**它自己的一套**（10-25 用户令：跟欢迎界面没关系）——
                     普通会话仍走 welcome-state，这里两者互不影响。 */}
                  {isEmpty && !isBossEmpty ? (
                    <div className="welcome-state">
                      <div className="welcome-mark"><Code2 strokeWidth={0.5} size={96} /></div>
                      <h1 className="welcome-greet">{greeting}</h1>
                      <p className="welcome-sub">{greetSub}</p>
                      {/* 12-30 用户令：普通会话欢迎界面三键切换模式（普通会话 / 协作模式 / 进入群聊）。
                          协作模式走 app.openBossSession（与侧栏「协作模式」同一语义：新建一条协作模式会话 + 欢迎界面）；
                          进入群聊打开群聊独立窗口（与侧栏「群聊」同一动作）。 */}
                      <div className="welcome-mode-switch" role="group" aria-label="切换会话模式">
                        <button type="button" className="welcome-mode-btn is-active" aria-pressed="true" title="当前为普通会话" onClick={() => app.composerInputRef.current?.focus()}>
                          <MessageSquare size={13} /><span>普通会话</span>
                        </button>
                        <button type="button" className="welcome-mode-btn" aria-pressed="false" title="协作模式：新建一条协作模式会话（先选项目地址，群编排 / 派活 / 验收都在这里）" onClick={() => app.openBossSession()}>
                          <Crown size={13} /><span>协作模式</span>
                        </button>
                        <button type="button" className="welcome-mode-btn" aria-pressed="false" title="进入群聊：打开群聊窗口（团队成员 + 伙伴，@ 一下就派活）" onClick={() => { void window.codex.popoutTeam(); }}>
                          <MessagesSquare size={13} /><span>进入群聊</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {/* 导入会话记录后、尚未发送首条消息：记录预览卡常驻消息区顶部；发送后转为消息内的导入卡 */}
                  {thread && (thread.turns ?? []).length === 0 && pendingImportThreads[thread.id] ? <PendingImportSlot key={thread.id} threadId={thread.id} onDiscard={() => forgetPendingImport(thread.id)} /> : null}
                  {/* 长会话窗口化 + 虚拟滚动条（10-21）：
                      · 未水合回合全部折成顶部一段占位高度 = 回合数 × 平均回合高 ⇒ 滚动条长度覆盖整段历史；
                      · 只挂最近 TURN_WINDOW 个回合；滚动到占位区边界时按页水合（内存展开优先，其次拉游标）。
                      ⛔ 占位区是**空白**，不会渲染几千个骨架节点；水合时占位区同步变矮、真实内容长高，
                         两边高度差由 loadEarlierTurns 的锚点补偿吃掉 ⇒ 视口不跳。 */}
                  {thread && historyPlan.hiddenCount > 0 && (
                    <div className="timeline-history-spacer" style={{ height: historySpacerHeight }} data-hidden-turns={historyPlan.hiddenCount} aria-hidden="true">
                      {/* 占位区只参与滚动几何，不挂真实回合；底部给几行骨架，快滚到边界时
                          不会看到「一片空白」——它表示更早的回合还等着按页水合。 */}
                      <div className="timeline-history-skeleton"><i /><i /><i /></div>
                    </div>
                  )}
                  {/* ⛔ 空会话不显示「加载更早」（10-25 用户令：没有消息的时候可以隐藏掉）——
                      空会话里那条按钮既没有可加载的内容，又把欢迎语顶下去。 */}
                  {thread && !isEmpty && !noTurns && (historyPlan.hiddenCount > 0 || hasEarlierCursor) && (
                    <button type="button" className="load-earlier-turns" aria-busy={earlierLoadingId === thread.id} onClick={() => void loadEarlierTurns(thread.id)}>
                      <ChevronDown size={13} style={{ transform: "rotate(180deg)" }} />
                      {earlierLoadingId === thread.id
                        ? "正在载入更早的消息…"
                        : historyPlan.hiddenCount > 0
                          ? `显示更早的 ${historyPlan.hiddenCount} 条消息`
                          : "加载更早的消息"}
                      <small>向上滚动会自动继续加载</small>
                    </button>
                  )}
                  {thread && earlierLoadingId === thread.id && historyPlan.hiddenCount === 0 && (
                    <div className="load-earlier-hint" role="status">正在载入更早的消息…</div>
                  )}
                  {(() => {
                    // ⛔ 09-15：渲染前按时序规范化（防合并乱序——「更早消息按钮与内容对不上」的兜底），
                    // isLastTurn / 窗口切片都以规范序列为准
                    const ordered = timelineWindow.ordered;
                    /* ⛔ 渲染必须用滑窗切片（historyPlan.visible），不是 visibleTurnWindow
                       的“最后 N 个”—— 否则窗口滑动时占位区在动、真实内容却一直是最新 5 个。 */
                    const visible = historyPlan.visible;
                    const lastId = String(ordered[ordered.length - 1]?.id ?? "");
                    // ⛔ 压缩线 timeline 层归位（09-26 二次修 + 10-07 夜十一轮改锚点）：
                    //    09-26 的修法 = 插在「**最新一条**用户消息回合」正上方 —— 当时解决了「线被引擎
                    //    末尾的压缩回合带到新消息下面」；但它每帧重算 ⇒ 之后每来一条新消息，线都跟着
                    //    往下跑（永远黏在最新消息上方），不随历史一起上移（用户 10-07：「这个压缩线跟着
                    //    历史消息往上走」）。
                    //    10-07 改锚 = **以压缩 item 自己所在回合为界**，取该回合（含）之前最近一条用户
                    //    消息回合的正上方 —— 新消息到来时线**不动**（它是历史项，随内容一起被顶上去）；
                    //    再次压缩时新 item 在后 => 锚点随新边界下移，语义正确。
                    //    与 pruneSupersededCompactions 同口径：只渲染最新一条。
                    let compactionLine: ReactNode = null;
                    let insertBefore = -1;
                    /* 11-22：本轮「压缩刚完成」时该由**哪个回合**把压缩项让出来（空串 = 谁也不让）。 */
                    let suppressCompactionTurnId = "";
                    if (thread) {
                      /* ⛔ 压缩状态统一由 compaction-state.mjs 推导（10-17 用户令：四态可观测）。
                         之前这里自己扫一遍 item 判 in-progress，与 ItemView / compactToast 三处各写一份 ⇒
                         形状一变只有一处断（症状：没有压缩线、只剩通用工具卡）。 */
                      const cs = compactionStateOf(ordered, threadCompactToast?.state);
                      /* ⛔⛔ 11-22（用户：「压缩完成后，反馈成功的那个没了」）：刚完成那一刻，压缩项在回合内
                         跟着过程组一起折叠 ⇒ 看不见。⇒ 这个窗口内改由时间线画（常驻、带 × 关闭），
                         同时把该回合的压缩项交给 suppressCompaction 剔除，同屏只留一条。 */
                      const justCompacted = Boolean(threadCompactToast && threadCompactToast.state === "success");
                      reportCompactionState(thread.id, cs);
                      const lastCompaction: any = cs.state === "done" ? cs.item : null;
                      const lastCompactionTurnId = cs.state === "done" ? cs.turnId : "";
                      /* ⛔ 11-03 审查修正：`compactionStateOf` 的优先级是「有 in-progress 压缩项 ⇒ 一律
                         compacting」，而 `cancelCompaction` **只清 pendingRef + 设 cancelled，不 prune 压缩项**
                         ⇒ 用户点「停止」后残留项会让 state 永远是 compacting。运行线现已挪到时间线末尾，
                         若这里仍按 compacting 挡掉回合区，底部那条又因 toast 不是 running 不画
                         ⇒ 取消后**一条线都没有**（比改前更差：改前至少能看到「正在压缩」）。
                         所以：终态 toast（已取消 / 失败 / 成功）优先，让下面的 else 链去画对应那条。 */
                      const toastTerminal = compactToast?.state === "cancelled"
                        || compactToast?.state === "error"
                        || compactToast?.state === "success";
                      const runningCompactionTurnId = cs.state === "compacting" && !toastTerminal ? cs.turnId : "";
                      /* 压缩线第三源（10-07）：当前引擎的压缩 item 不进 turns API/事件流（实测）——
                         引擎 item 找不到时，退回主进程 `compaction-watch` 的侦测记录（thread-compacted-host，
                         宿主侧按 rollout 对账、落盘、resume 重播）。锚点语义与引擎 item 完全一致：以压缩
                         所在回合为界、取该回合(含)之前最近一条用户消息的正上方。 */
                      const hostCompaction = lastCompaction ? null : compactionRecordFor(thread.id);
                      const boundaryTurnId = lastCompactionTurnId || String(hostCompaction?.turnId ?? "");
                      /* ⛔ 10-18：锚点计算收进纯函数（守卫【165】跑真值表）。旧实现在「边界回合不在已加载窗口」时
                         回退到最后一回合 ⇒ 线被钉在最新消息上方（用户：「每次发新消息他都在上面」）。 */
                      /* ⛔ 10-18 二次修（用户：「我刚刚压缩的，压缩完成就不见了」）：手动压缩跑成**空回合**，
                         时间线把空推进回合整组过滤掉 ⇒ 记录里的 turnId 在回合列表里根本不存在。
                         ⇒ 用**记录时间**定位：落在最后一个「先于压缩」的回合之后（压缩发生处；
                         再来新消息也不会把线拽下去）。 */
                      const compactionAt = Number(hostCompaction?.at ?? 0);
                      /* 11-22：把完整回合列表一起传进去 —— 手动压缩跑成的独立回合永远不在 visible
                         （整组不渲染），只能靠结构定位找「它之前最近一个可见回合」；旧代码在这种
                         情况（有 id、无时间）回落 ③ ⇒ 返回 0 ⇒ 线跑到窗口**顶部**，用户同样看不见。 */
                      insertBefore = resolveCompactionAnchor(visible, boundaryTurnId, { compactionAt, ordered });
                      /* ⛔⛔ 11-23 用户实测（第二次）：「刚刚手动压缩完，还是没线」。
                         有压缩证据（已完成 / 进行中 / 宿主记录）却算不出插入位置时，**必须**回落末尾 ——
                         旧行为是 `insertBefore = -1`，而下面带 `insertBefore >= 0` 的分支全被跳过
                         ⇒ 线一条都不画。宁可放末尾（至少看得见），也不要静默消失。 */
                      if ((cs.state === "done" || cs.state === "compacting" || Boolean(hostCompaction)) && insertBefore < 0) {
                        insertBefore = visible.length;
                      }
                      /* ⛔⛔ 11-03 用户令（两次澄清后定稿，原话：「运行过程的压缩线留在它产生的位置，
                         等压缩完成后，再放到回合消息上面」/「运行过程中，压缩线跟着历史消息往上走，
                         压缩先就是一个历史记录」）：
                         · 运行中 —— 它**就是一个历史项**：锚在**它产生的那一刻**（用引擎 item 的
                           startedAtMs 走 resolveCompactionAnchor 的时间分支），于是压缩发生在回合中途
                           就落在该回合之后，并**跟着历史消息一起往上走**；
                           ⛔ 不贴底、也不提前钉到回合开头。
                         · 完成后 —— 再上移到**所属回合的用户消息上方**（传 boundaryTurnId 走 ① 分支）。
                         ⛔ 两种锚点必须分开传：运行中「空 turnId + 时间」、完成「turnId」。
                           传反的结果分别是「提前上移」和「永不归位」。 */
                      /* ⛔ 11-03 用户令（「压缩线就一个记录在里面，在哪里压缩就一个历史记录在哪里
                         展示这样」）：压缩项现在会留在**回合过程列表**里（见 03-turn-view 的 foldItems）——
                         只要它所属回合**还有别的 item**，回合内就已经按发生顺序渲染了那一条
                         ⇒ 这里必须让位，否则同一时刻会出现两条线。
                         ⛔ 只有「整回合只有压缩项」时（手动 /compact 跑成的独立压缩回合，整组不渲染）
                           才继续由这里画 —— 那是 10-18 修过的「刚压缩完就不见了」不能回退。 */
                      const compactionOwnerTurnId = runningCompactionTurnId
                        || lastCompactionTurnId
                        || String(hostCompaction?.turnId ?? "");
                      const compactionOwnerTurn = visible.find((t) => String((t as { id?: unknown })?.id ?? "") === compactionOwnerTurnId);
                      /* ⛔ 只对**已完成**让位：运行中必须由这里画 —— `ItemView` 的 running 分支没有
                         停止按钮，而「压缩要能手动停止」只能由这条提供（09-26 用户要求）。 */
                      /* ⛔⛔ 11-03 审查修正（两个会让「线消失 / 显示错状态」的时序）：
                         ① 老引擎或事件丢失时**只有宿主记录**（`lastCompaction` 为空、hostCompaction 有值）——
                            回合内根本没有压缩项可渲染，一旦让位就是**一条线都没有**；
                            ⇒ 必须要求「引擎真给了已完成的 item」才让位。
                         ② 用户点「停止」或压缩失败时，items 里残留的仍是 in-progress 的压缩项，
                            `ItemView` 会画成「正在压缩」——让位就等于显示错状态，还把真正的
                            「已取消 / 失败」那条挡掉；⇒ 终态为 cancelled / error 时不让位。 */
                      const toastAborted = compactToast?.state === "cancelled" || compactToast?.state === "error";
                      /* 11-22：刚压缩完成 ⇒ 线由时间线画（常驻可关），该回合的压缩项先剔除（同屏只一条）。 */
                      if (justCompacted) suppressCompactionTurnId = compactionOwnerTurnId;
                      const compactionRenderedInTurn = !runningCompactionTurnId
                        && !toastAborted
                        && !justCompacted
                        && Boolean(lastCompaction)
                        && Boolean(compactionOwnerTurn
                          && ((compactionOwnerTurn as { items?: unknown[] }).items ?? []).some((i) => !isCompactionItem(i)));
                      if (compactionRenderedInTurn) {
                        compactionLine = null;
                      } else if (runningCompactionTurnId) {
                        const startedAt = Number((cs.item as { startedAtMs?: number } | null | undefined)?.startedAtMs ?? 0);
                        insertBefore = resolveCompactionAnchor(visible, "", { compactionAt: startedAt });
                        /* 空列表才会走到这（有回合时上面的函数至少给 list.length - 1） */
                        if (insertBefore < 0) insertBefore = Math.max(0, visible.length - 1);
                        compactionLine = (
                          <div className="compact-divider compact-divider--running" role="status" aria-label="上下文压缩状态" key={`compact-running-${thread.id}`}>
                            <i className="compact-divider-line" aria-hidden />
                            <span className="compact-divider-text">
                              <LoaderCircle size={13} className="spin" />
                              {compactToast?.state === "running" && compactToast.threadId === thread.id ? compactToast.message : "正在自动压缩上下文…（完成后会把摘要留给后面的回合）"}
                            </span>
                            <button type="button" className="compact-divider-cancel" title="停止压缩" onClick={() => app.cancelCompaction()}>
                              <CircleStop size={12} />停止
                            </button>
                            <i className="compact-divider-line" aria-hidden />
                          </div>
                        );
                      } else if (!justCompacted && lastCompaction && insertBefore >= 0) {
                        /* ⛔ 刚压缩完成时**跳过**这条（引擎 item 版无关闭按钮 ⇒ toast 永不清、窗口永不结束），
                           让下面的 toast 分支画那条带 × 的成功线。 */
                        compactionLine = <ItemView item={lastCompaction} onCopy={messageHandlers.onCopy} onQuote={messageHandlers.onQuote} key={`compact-${lastCompaction.id}`} />;
                      } else if (hostCompaction && insertBefore >= 0) {
                        compactionLine = (
                          <div className="compact-divider compact-divider--success compact-divider--settled" role="status" aria-label="上下文压缩状态" key={`compact-host-${hostCompaction.turnId}`}>
                            <i className="compact-divider-line" aria-hidden />
                            <span className="compact-divider-text"><CircleCheck size={13} />上下文已自动压缩</span>
                            <i className="compact-divider-line" aria-hidden />
                          </div>
                        );
                      } else if (compactToast && compactToast.state !== "running" && compactToast.threadId === thread.id) {
                        // ⛔ 时间线里没有压缩 item 时才用 toast 兜底 —— 而且**渲染在同一个归位位置**，
                        //    不再单独挂在时间线尾部（09-26 两条线就是「归位的一条 + 尾部兜底一条」）。
                        compactionLine = (
                          <div className={`compact-divider compact-divider--${compactToast.state} compact-divider--settled`} role="status" aria-label="上下文压缩状态" key={`compact-toast-${compactToast.threadId}`}>
                            <i className="compact-divider-line" aria-hidden />
                            <span className="compact-divider-text">
                              {compactToast.state === "error" ? <CircleX size={13} /> : compactToast.state === "cancelled" ? <CircleStop size={13} /> : <CircleCheck size={13} />}
                              {compactToast.message}
                            </span>
                            <button type="button" className="compact-divider-close" title="关闭此条记录" aria-label="关闭" onClick={() => setCompactToast(null)}><X size={12} /></button>
                            <i className="compact-divider-line" aria-hidden />
                          </div>
                        );
                      }
                    }
                    return [
                      ...visible.map((turn, i) => (
                      <Fragment key={turn.id}>
                        {compactionLine && i === insertBefore && compactionLine}
                        <MemoTurnView turn={turn} threadId={thread?.id ?? ""} isLastTurn={String(turn.id) === lastId} allowFollowup={String(turn.id) === lastId && !(optimisticInput && !optimisticConfirmed)} usage={turn.usage ?? (turn.id === latestCompletedTurn?.id ? lastUsage : null)} tokenUsage={turn.id === latestCompletedTurn?.id || turn.id === activeTurnId ? tokenUsage : null} fallbackWindow={customModel?.contextWindow} waitingForApproval={waitingForApproval && turn.id === activeTurnId} interruptedAt={interruptedTurns[turn.id] ?? turn.interruptedAt} elapsedSeconds={stoppedElapsed[turn.id] ?? turn.stoppedElapsed} suppressCompaction={String(turn.id) === suppressCompactionTurnId} handlers={messageHandlers} hooks={hookPulse.hooks.length > 0 && turn.id === latestCompletedTurn?.id ? hookPulse.hooks : null} assistantName={presetName || cliAgentName || partnerRow?.name || undefined} assistantAvatar={partnerAvatar ?? presetAvatar ?? cliAgentAvatar ?? undefined} />
                      </Fragment>
                    )),
                      /* ⛔ 末尾插槽：手动压缩的锚点 = 压缩发生处（最后一回合之后） */
                      compactionLine && insertBefore === visible.length ? <Fragment key="compact-tail">{compactionLine}</Fragment> : null,
                    ];
                  })()}
                  {/* 滑动窗口后面的已加载回合（最新方向）折成占位区：只参与滚动几何，
                     不挂 React 回合。这样即便整段历史都加载过，切会话也只挂 5 个回合。 */}
                  {thread && historyPlan.hiddenBelow > 0 && (
                    <div className="timeline-history-bottom-spacer" style={{ height: historyBottomSpacerHeight }} data-hidden-turns={historyPlan.hiddenBelow} aria-hidden="true">
                      <div className="timeline-history-bottom-skeleton"><i /><i /><i /></div>
                    </div>
                  )}
                  {/* ⛔ 状态条（run-activity-bar）必须排在 #chat-anchor（乐观气泡）**之后**（09-17 用户实测
                      「这个怎么到这个位置了」）：原先它排在最前面，于是「发送后 · 引擎回声前」这段时间里，
                      状态条显示在刚发出的那条消息**上方**；而气泡阶段时间线里只有「你的消息 + 状态条」，
                      正确顺序应当是 消息 → 状态条（与真实阶段的「回合内容 → 状态条」一致）。见下方插入处。 */}
                  {optimisticInput && !optimisticConfirmed && <>
                    <div id="chat-anchor"><ItemView item={optimisticInput} pending onCopy={messageHandlers.onCopy} onQuote={messageHandlers.onQuote} onImageCopy={messageHandlers.onImageCopy} onOpenFile={messageHandlers.onOpenFile} /></div>
                    {/* 乐观回合标识：引擎回声前就先把 Codex 的「头像 + 名字」摆出来 —— 09-17 用户
                        「Codex 名字和头像没有第一时间出来」。引擎要 1~2s 才 turn/started + userMessage 落地
                        （实测：1002ms 回合已在跑、1904ms userMessage 才到），这段窗口原先只有气泡和状态条。
                        与 TurnView 的 .turn-head 同构同位置，回声后由真实回合接管，视觉上不跳。
                        ⛔ 这里**不放**「正在处理 N 秒」：那段计时归真实回合的 .running-process-time，
                        两处都挂会各自从 0 计时、接管时数字跳回去。 */}
                    <div className="turn-head">
                      <span className="turn-head-avatar">{partnerAvatar ?? presetAvatar ?? cliAgentAvatar ?? <CodexAvatar size={22} />}</span>
                      <span className="turn-head-name">{partnerRow?.name || presetName || cliAgentName || codexIdentity.name}</span>
                    </div>
                  </>}
                  {/* 插队消息的「待并入」气泡（11-05 用户令）：已点「立即」但还没交给引擎的那条，
                      以用户消息的形态挂在**乐观气泡之后、状态条之前**（与真实消息流的顺序一致），
                      消息**上面**挂一枚「撤回」图标；进入 sending（steer 在飞）图标自己消失。 */}
                  <PendingSteerBubbles threadId={String(thread?.id ?? "")} handlers={messageHandlers} onWithdraw={(id) => void app.deleteQueued(id)} />
                  {/* 生成过程状态条：**必须排在乐观气泡之后**（09-17 用户实测「这个怎么到这个位置了」）——
                      排在前面时，发送后那段「你的消息已上屏、引擎还没回声」的窗口里状态条会显示在消息**上方**；
                      气泡阶段时间线里只有「你的消息 + 状态条」，顺序应与真实阶段「回合内容 → 状态条」一致。
                      运行时反证：改回原顺序 → 气泡 top=80 / 状态条 top=51（正是用户截图的比例）。 */}
                  {runActivity && (
                    <div className="run-activity-bar" role="status" aria-live="polite">
                      {/* ⛔ 10-28 用户令：去掉状态前的三个点（原来那组跳动的 i 就是"前面的省略号"）——
                          状态由**文字本身**表达，动画改在文字上（CSS 扫光 + 呼吸，见 .run-activity-text）。 */}
                      {(() => {
                        const ActivityIcon = RUN_ACTIVITY_ICONS[runActivity];
                        return ActivityIcon ? <span className="run-activity-icon" aria-hidden><ActivityIcon size={13} /></span> : null;
                      })()}
                      <span className="run-activity-text shimmer-text" key={runActivity}>{runActivity}</span>
                      {/* ⛔ 准备中 / 发送中 不配随机短语：那是"回答阶段"的话术，放在发送阶段自相矛盾。 */}
                      {runPhrase && runActivity !== "准备中" && runActivity !== "发送中" && <span className="run-activity-phrase">· {runPhrase}</span>}
                    </div>
                  )}
                  {lightbox && <ImageLightbox path={lightbox.path} alt={lightbox.alt} onClose={() => setLightbox(null)} onCopy={() => void copyImage(lightbox.path)} />}
                  {pastedText && <PastedTextEditor path={pastedText.path} name={pastedText.name} onClose={() => setPastedText(null)} transport={pastedText.kind === "file" ? fileEditTransport : undefined} />}
                  {/* ⛔ 首启「环境体检」弹窗 + 后台安装角标已删（10-07 用户令：有新手引导入口了）。
                     缺工具去「设置 → 开发工具」按需下载；别在这里复活 EnvCheckDialog。 */}
                  {/* 归档后提示浮层已挪到 composer（09-23 用户：「放对话框上方正中间」）——
                     见 02-main-stage/03-composer.tsx 里 `.composer-wrap` 内的 ArchiveToast。 */}
                  <HelpDialog helpKey={helpKey}
                    onClose={() => setHelpKey(null)}
                    onNavigate={(page) => {
                      // 总览里的页名 = settingsNav 的展示文案，反查回页面 key 后跳转
                      const hit = settingsNav.flatMap((group) => group.items).find(([, label]) => label === page);
                      if (hit) setSettingsPage(hit[0]);
                    }}
                  />
                  {/* 启动加载页（渲染层接手段）：挂载瞬间从 index.html 那份手里接过来，
                      盖到首屏会话数据到达（或需要登录）才淡出。实测挂载后还要等 1.3~2.1s，
                      此前这段界面上什么反馈都没有。阶段由真实状态驱动，不是放假进度条。 */}
                  <BootIntroGate
                    stage={!serverStatus || serverStatus === "starting" ? "starting" : serverStatus !== "ready" ? "engine" : threadsLoading ? "threads" : "ready"}
                    done={bootReady || Boolean(showLogin)}
                  />
                  {systemEvents.map((event) => <div className={`system-event ${event.tone ?? "info"}`} key={event.id}><strong>{event.tone === "success" ? <CircleCheck size={13} className="system-event-icon" /> : null}{event.title}</strong><Markdown>{event.text}</Markdown></div>)}
                  {/* ⛔ 成功/失败的压缩线**只在上面的归位处渲染一处**（09-26 用户截图「两条压缩线」：
                      归位一条 + 这里尾部兜底一条）。这条尾部兜底已删除——任何时序下同屏只可能有一条
                      「已完成」压缩线。进行中的转圈（running）仍留在底部贴输入框，见下方。 */}
                  {/* ⛔ 运行线回到回合区之后（见上方「运行中 = 历史项」那段），这条只是**兜底**：
                      引擎还没推 item/started、只有 toast 是 running 的那一小段窗口才用它。
                      所以必须保留「时间线里已有 in-progress 压缩项就不显示」，否则同一时刻会有两条线。 */}
                  {compactToast && compactToast.state === "running" && compactToast.threadId === thread?.id && !(thread?.turns ?? []).some((t) => (t.items ?? []).some((i) => isCompactionItem(i) && (i.status === "inProgress" || i.status === "running"))) && (
                    <div className={`compact-divider compact-divider--running`} role="status" aria-label="上下文压缩状态">
                      <i className="compact-divider-line" aria-hidden />
                      <span className="compact-divider-text">
                        <LoaderCircle size={13} className="spin" />
                        {compactToast.message}
                      </span>
                      {/* 压缩与运行状态一样可手动停止（09-26 用户要求）：本地立即落成「已取消」再中断引擎
                          ——中断后完成事件可能永远不来，靠事件熄灯会永久转圈。 */}
                      <button type="button" className="compact-divider-cancel" title="停止压缩" onClick={() => app.cancelCompaction()}>
                        <CircleStop size={12} />停止
                      </button>
                      <i className="compact-divider-line" aria-hidden />
                    </div>
                  )}
                  {/* ⛔ 审批卡已迁到 composer-wrap（贴输入框上方，09-13 用户定稿：原消息流内的大卡
                      太占屏、弹窗窗口里也看不到——贴输入框的卡片与 agent-ask 同款布局，主窗/弹窗一致） */}
                  {/* ⛔ thread 在场才渲染（10-10 用户截图「欢迎界面串别的会话的状态」同型）：
                      activityLabel 是**全局**状态（等待确认/子智能体执行中来自任意会话），
                      欢迎页（还没有会话）显示它就是把别的会话的状态串进来。 */}
                  {thread && activityLabel && <div className={`working-indicator ${waitingForApproval || waitingForInput ? "paused" : ""}`}>
                    {activeMember
                      ? <span className="expert-working-avatar" style={{ background: AVATAR_GRADIENTS[avatarToneOf(activeMember.id || activeMember.name)] }} aria-hidden="true">{expertRoleLabel(activeMember, activeMember.id === activeMemberTeam?.lead.id).slice(0, 1)}</span>
                      : waitingForApproval ? <ShieldCheck size={15} />
                      : waitingForInput ? <MessageSquarePlus size={15} />
                      : subAgentRunning ? <Bot className="process-running-icon subagent-pulse" size={15} />
                      : <Bot className="process-running-icon" size={15} />}
                    <span>{activityLabel}</span>
                  </div>}
                  {/* 底部留白只按回合状态：活跃回合给 compact 跟随留白；空闲态一律不留空白。
                      乐观气泡不再触发大缓冲（它会在服务端消息确认后消失，大缓冲会残留成空白）。
                      ⚠️ 留白**不参与落点计算**：contentBottomOf 会扣掉它的高度（见该函数注释）。 */}
                  {(activeTurnId || sending || (optimisticInput && !optimisticConfirmed)) ? <div className="timeline-bottom-spacer compact" ref={compactSpacerRef} aria-hidden />
                    : null}
                  {/* ⛔ 排队消息**不再**在对话区里渲染（用户 09-13 定稿：「排队消息只贴在输入框上面展示就行」）。
                      原来这里还有一份 `.timeline-queue` 浅色气泡，与输入框上方那张管理卡是**同一份数据的两处展示**
                      —— 既是重复展示的来源（引擎把它变成真实气泡后本地没摘干净就并存两份），
                      也让队列管理有两个入口。队列只有输入框上方一处（QueuedMessageList，>2 条自动折叠）。 */}
                  {/* 锚顶留白（高度由钉顶逻辑按「视口高 − 锚点高」动态设置）：
                      让短消息下方也有一屏空间，scrollTop 才够得着锚点、消息才能钉在顶部。
                      非钉顶时高度为 0（inline style 控制），不占位、不影响贴底。
                      注意它必须排在 #chat-anchor（乐观气泡）之后。 */}
                  <div className="timeline-bottom-spacer anchor-pad" ref={anchorSpacerRef} style={{ height: 0 }} aria-hidden />
                </div>
                  {switchingThreadId && (
                    <div className={`thread-switch-overlay ${switchingFading ? "fading" : ""}`} role="status">
                      <Spinner /><span>正在恢复会话…</span>
                      {/* 09-14（学 WorkBuddy 骨架优先）：冷加载时先把这个会话的形态画出来——
                          列表里已有的名称与预览先行占位，用户立刻知道"打开的是哪个会话"，
                          而不是盯着一句「正在恢复会话…」的纯等待。真实内容到达后整体替换。 */}
                      {switchingMeta && (
                        <div className="thread-switch-skeleton" aria-hidden="true">
                          {switchingMeta.name ? <div className="skeleton-line title">{switchingMeta.name}</div> : null}
                          {switchingMeta.preview ? <div className="skeleton-line">{switchingMeta.preview.slice(0, 120)}</div> : null}
                          <div className="skeleton-line short" />
                        </div>
                      )}
                    </div>
                  )}
                  {awayFromBottom && (
                    <button
                      className="jump-bottom"
                      title="回到底部"
                      onClick={() => {
                        if (thread) setTurnWindowTail(thread.id, 0);
                        releaseToUserRef.current("button");
                        stickToBottomRef.current = true;
                        const el = scrollRef.current;
                        if (el) scrollToOffsetInstant(el, contentTailTarget(el));
                      }}
                    ><ArrowDown size={16} /></button>
                  )}
                  {/* 专家团成员头像轨 + 成员工作弹窗 + 历史记录（09-14 用户要求）。
                      头像轨是 timeline-wrap 的 flex 子项（占 92px / 紧凑 52px，容器窄了自动收起）；
                      两个面板绝对定位浮在消息区上，不遮输入框。 */}
                  {/* ⛔⛔ 10-26：指挥中枢会话的**群成员轨**（头像 + 工作中绿灯/光圈 + 可滚动）。
                     ⛔ 与下面两条轨**互斥**（同一时刻只能有一条右轨，否则两条叠在一起）：
                       · 中枢会话 ⇒ 本轨；
                       · 专家团会话 ⇒ TeamMemberRail；
                       · 普通会话 ⇒ DelegatedRail。 */}
                  {bossGroupId && !railTeam && (
                    <BossGroupMemberRail
                      /* ⛔ 已移出的成员不再出现在轨上（10-27：与办公室/成员名单同口径） */
                      members={activeMembersOf(bossGroupMembers.snapshot.members)}
                      /* ⛔⛔ 10-26 用户令：「办公室预览图标放这里」—— 群成员轨**末位**。
                         ⛔ 传的是**群 id**：办公室靠它认出"这是中枢会话"（坐的是群里的人）。 */
                      onOpenOffice={() => setCompanyPreviewTeamId(bossGroupId)}
                    />
                  )}
                  {railTeam && (
                    <TeamMemberRail
                      team={railTeam}
                      containerRef={timelineWrapRef}
                      runningByMember={railRunningByMember}
                      lastByMember={railLastByMember}
                      activeMemberId={teamHistoryMember || popupRun?.memberId || ""}
                      onOpenMember={(memberId) => { setTeamPopupRunId(""); setTeamHistoryMember(memberId); }}
                      /* ⛔ 办公室预览**接口保留位**（09-30 用户：「太丑了，直接删了这个功能；接口可以保留，
                         按键保留」）。实现（team-office 域）已整体删除；重做时在这里接回预览浮层。 */
                      onOpenOffice={() => setCompanyPreviewTeamId(railTeam.teamId)}
                    />
                  )}
                  {railTeam && popupRun && (
                    <TeamRunPopup
                      team={railTeam}
                      run={popupRun}
                      onClose={() => setTeamPopupRunId("")}
                      onOpenHistory={(memberId) => { setTeamPopupRunId(""); setTeamHistoryMember(memberId); }}
                    />
                  )}
                  {railTeam && teamHistoryMember && (
                    <TeamMemberHistory
                      team={railTeam}
                      memberId={teamHistoryMember}
                      runs={historyMemberRuns}
                      onClose={() => setTeamHistoryMember("")}
                    />
                  )}
                  {/* 调度头像轨 + **办公室入口**（09-16 / 10-05）：运行中亮头像，跑完停留 20 秒。
                      ⭐ 10-05 用户要求：普通会话的办公室入口从"左下角浮动胶囊"改到**这条右侧轨道**上，
                         图标与位置跟专家团成员轨末位那个办公室节点**完全一致**（共用 OfficeRailNode）。
                      ⛔ 门槛是 `!railTeam` 而**不是** runs.length：
                         · 专家团会话走上面的 TeamMemberRail（它自带办公室节点）⇒ 这里必须让开，否则两个办公室入口；
                         · `!runs.length` 时轨道也会渲染（只有一个办公室节点），
                           否则"没调度过"的普通会话根本没有右侧轨道、入口无处安放。 */}
                  {!railTeam && !bossGroupId && (
                    <DelegatedRail
                      containerRef={timelineWrapRef}
                      runs={delegatedRailRuns}
                      activeId={delegatedPopupId}
                      onOpen={(tid) => setDelegatedPopupId(tid)}
                      onOpenOffice={() => setCompanyPreviewTeamId(OFFICE_SESSION_TEAM_ID)}
                    />
                  )}
                  {delegatedPopupRun && delegatedPopupRun.originThreadId === thread?.id && (
                    <DelegatedRunPopup run={delegatedPopupRun} onClose={() => setDelegatedPopupId("")} />
                  )}
                  {/* 选中文字浮出的「复制 / 添加到对话」（10-05）：动作复用 messageHandlers 那两条现成通道
                      （onCopy = copyMessage、onQuote = quoteMessage 引用条），不另造实现。 */}
                  <SelectionActionBar containerRef={timelineWrapRef} onCopy={messageHandlers.onCopy} onAppend={messageHandlers.onQuote} />
                </div>
  );
}
