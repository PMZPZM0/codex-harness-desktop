/**
 * ComposerComposerForm —— MainStageComposer 的 JSX 第 2 段（09-22 从 03-composer.tsx 分出，纯搬迁）。
 * ⛔ 收一个 `app`（类型 HarnessAppApi = hook 的返回类型）并按需解构 ⇒ 类型不落快照。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { RelayBalanceBadge, RelayCenterPage } from "../../../../relay";
/* 云账号板块经它自己的 barrel 取（⛔ 不深链内部文件 —— 分层契约）。 */
import { CloudPointsBadge } from "../../../../settings-cloud";
import { OpenaiBalanceBadge, OpenaiSubscriptionPage } from "../../../../openai";
import { avatarToneOf, AVATAR_GRADIENTS, registerThreadTeam, unregisterThreadTeam, resolveTeamMember } from "../../../../../lib/entity-avatar";
import { bindThreadAgent, setActiveTaskAgent } from "../../../../../lib/task-agent-store.mjs";
/*指挥中枢上下文（域间只走 barrel）—— ⛔ 指挥中枢的项目地址由**欢迎界面**独占设置，
   输入框上方那枚「项目地址」芯片不能出现（它读的是全局 workspace ⇒ 会串到别的会话的目录）。 */
import { getBossDirDialogState, getBossThreads, isBossSessionContext, openBossDirDialog, subscribeBossDirDialog, subscribeBossThreads } from "../../../../boss-group-view";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bot,
  Brain,
  Camera,
  Crop,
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
  RefreshCw,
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
  AtSign,
} from "lucide-react";
import { CardStatusIcon, Spinner, useCardOpen, type ActionStatus } from "../../../../../components/CardShell";
import { EffortPicker } from "../../../../../components/EffortPicker";
import { ComposerEditor, ComposerMenu, ThreadFilePicker } from "../../../../composer";
import { ComposerRail } from "../../../../composer-rail/ComposerRail";
import { basename } from "../../../../../lib/basename";
import { acceleratorLabel } from "../../../../../lib/hotkey.mjs";
import { isMacPlatform } from "../../../../../lib/is-mac-platform";
import { contextTriggerOf, filterMentionTargets, mentionEnterPlan, mentionKeyOf, mentionKindLabel } from "../../../../../lib/dispatch-mention.mjs";
import { agentAvatarKindOf } from "../../../../../lib/agent-avatars.mjs";
import { AgentAvatar } from "../../../../../components/AgentAvatar";
import { effortLabels } from "../../../../../lib/effort-labels";
import { clampEffortToLevels, effortLevelsForModel } from "../../../../../lib/model-specs";
import { expertRoleLabel } from "../../../../../lib/expert-role-label";
import { ComposerStatusLights, RunningProcessTime, CompletedChanges, ContextRing, UsageCounterSnapshot, ContextUsageBadge } from "../../../../status";
import { requestVoiceDictation, setVoiceDictationSendHandler, setVoiceOpenSettingsHandler, subscribeVoiceStage } from "../../../../../voice/wave-level";
import { RequestCard, ToolCard, VoiceSettingsBridge, admitThreadRuntimeRef, ago, appendDelta, appendIndexedDelta, applyThreadEvent, approvalMenuOptions, armSendAnimationClaim, botChannelName, botOnlineOf, builtinCommandCatalog, categoryLabel, clampRruleNum, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, cronTemplates, deltaMethods, describeRrule, describeSchedule, displayPath, fmtImportTime, formatTimestamp, greetingForHour, groupThreadsByTime, hydrateTurnUserMessage, idleTemplates, imageExts, isActivityItem, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntime, loadThreadRuntimeRaw, localFormatDurationMs, locateMatchEl, markBufferedAgentReveal, markBufferedTurnReveal, matchSkillCatalog, mergeItem, mergeLongerStreams, mergeTurn, modelBadges, modelName, normSkillName, noticeTone, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDescription, pluginDisplayName, pluginMarketCategoryTabs, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, revealStepFor, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, settingsNav, shortSkillName, skillHubCategories, skillHubCategoryName, skillHubCategoryTabs, skillZhNote, slashCommands, stableItem, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, toFileUrl, uniqueModelCount, usageCounterSnapshot, writeThreadRuntimeMirror } from "../../../helpers";
import type { HarnessAppApi } from "../../../../app-state/useHarnessApp";
import { Slot } from "../../../../../runtime/Slot";

/** 欢迎页菜单「清空历史项目」：被隐藏的项目路径（归一化小写）记在这个 localStorage 键里。 */
const WELCOME_CWD_HISTORY_DISMISSED_KEY = "welcome-cwd-history-dismissed-v1";
/** 项目路径归一化键：去尾部斜杠 + 小写（Windows 大小写不敏感，同目录只算一条）。 */
const projectPathKey = (cwd: string) => String(cwd || "").replace(/[\\/]+$/, "").toLowerCase();

/** 输入框表单：文本/附件/提及/模型与档位；中枢会话的项目地址读**会话自己的目录**（⛔ 不读全局 workspace，会串项目）。 */
export function ComposerComposerForm({ app }: { app: HarnessAppApi }) {
  /*指挥中枢上下文：指挥中枢的「项目地址」**不读全局 workspace**（那是别的会话的目录，会串项），
     改读会话自己的目录。控件位置与普通会话完全一致（输入框左上角那枚 chip），
     ⛔ 但**不自动弹窗** —— 10-25 用户令：「不要进指挥欢迎界面就弹，改成点击那个选项再弹」。 */
  const bossThreads = useSyncExternalStore(subscribeBossThreads, getBossThreads);
  const bossDirState = useSyncExternalStore(subscribeBossDirDialog, getBossDirDialogState);
  const isBossSession = isBossSessionContext(bossThreads, app.thread?.id);
  /* 还没建会话时用建档前暂存的 pendingDir；已建会话用自己的 cwd（= 当初选的那个目录）。 */
  const bossDir = isBossSession ? (app.thread?.cwd || bossDirState.pendingDir || "") : "";
  const {
    activeThreadRunning,
    addContextItem,
    addSkillReference,
    agentAsk,
    allModels,
    approvalPolicy,
    attachSubmenu,
    attachedFiles,
    attachmentMenuOpen,
    availableContextItems,
    cancelPromptEnhance,
    cancelQuote,
    activeDispatch,
    changeEffort,
    changePermissionMode,
    chooseFiles,
    chooseModel,
    chooseWorkspace,
    compactPendingRef,
    composerDomValueRef,
    composerInputRef,
    connectorSearch,
    connectors,
    contextItems,
    contextQuery,
    dispatchInfo,
    addDispatchMention,
    removeDispatchMention,
    dispatchMentions,
    contextOpen,
    currentModelId,
    customModel,
    dictationBaseRef,
    dictationWrittenRef,
    dismissEnhanceHint,
    effort,
    effortAuto,
    changeEffortAuto,
    layaInstalled,
    layaReady,
    autoEffortApplied,
    enhanceBusy,
    enhanceHint,
    expertQuery,
    expertTeams,
    expertTeamRunning,
    favoriteQuery,
    favorites,
    goalStatus,
    goalText,
    hasEnhanceBackup,
    images,
    insertComposerFiles,
    insertFavorite,
    interrupt,
    interrupting,
    isEmpty,
    makeComposerChip,
    mergedSkillCatalog,
    modelId,
    onComposerKeyDown,
    onPromptChange,
    openModelEditor,
    openaiActiveAcct,
    pasteImage,
    pasteLongText,
    planArmed,
    planOnceRef,
    planRunning,
    plusSpinTick,
    prompt,
    projectGroups,
    queue,
    queueTimers,
    quickMenuFlipUp,
    quickMenuPanelRef,
    quickMenuRef,
    quoteItem,
    recentCompaction,
    refreshFavorites,
    relayActive,
    removeContextItem,
    rpaRunning,
    runPromptEnhance,
    sandbox,
    scheduleSubmenu,
    scheduleSubmenuClose,
    selectedSkills,
    send,
    sendFavorite,
    setAttachSubmenu,
    setAttachmentMenuOpen,
    setCompactEventState,
    setConnectorMenuOpen,
    setConnectorSearch,
    setContextOpen,
    setExpertQuery,
    setFavoriteQuery,
    setLocalSkills,
    setNotice,
    setPlanArmed,
    setPlusSpinTick,
    setPrompt,
    setSelectedSkills,
    setSettingsOpen,
    setSettingsPage,
    setSkillMenuOpen,
    setSkillQuery,
    setThreadFileQuery,
    setWelcomeCwdMenuOpen,
    setWelcomeScratchDir,
    setWorkspace,
    showToast,
    skillCommandMatches,
    skillQuery,
    startMemberDirectSession,
    subAgentRunning,
    submenuFlip,
    submenuTop,
    thread,
    threadFileCandidates,
    threadFileQuery,
    tokenUsage,
    voiceDictating,
    welcomeCwdMenuOpen,
    welcomeScratchDir,
    workspace,
    workspaceRef,
  } = app;
  /* 12-26 修复「专家选择区域无法选择 CLI 智能体」：+ → 专家 子面板除专家团成员外，也列出已接入的 CLI 智能体；
     点一下即进入该 CLI 的对话会话（与点专家进直连会话同一种体验）。
     ⛔ 原有直接选 CLI 的路径（左侧智能体下拉框 / @ 点名）保持不变；这里的 CLI 区只做追加，不影响专家列表。 */
  const startCliAgentDirect = useCallback(async (cliId: string, cliName: string) => {
    try {
      const created = await window.codex.createRoleCliSession({ agentId: cliId, name: cliName, cwd: String(workspace ?? "") });
      if (!created?.ok || !created.sessionId) {
        showToast("无法进入 CLI 对话", created?.error ?? "所选 CLI 智能体不可用");
        return;
      }
      setActiveTaskAgent({ kind: "cli", id: cliId, name: cliName, bin: String(created.bin ?? "") });
      bindThreadAgent(created.sessionId, { kind: "cli", id: cliId, name: cliName, bin: String(created.bin ?? "") });
      await app.openThread(created.sessionId);
      void app.refreshThreads?.();
    } catch (error) {
      showToast("无法进入 CLI 对话", String((error as Error)?.message ?? error));
    }
  }, [app, showToast, workspace]);
  /* 输入框按自身宽度自适应（10-21 用户：右侧面板打开后输入框被挤扁，底栏与上方胶囊挤在一起）。
     ⛔ 不能用 viewport 媒体查询：右栏开合只改工作区宽度，viewport 仍是 1280/1920。
     这里观察 **form 自己**（局部 ref，不受共享 composerWrapRef 多实例影响）。 */
  const composerFormRef = useRef<HTMLFormElement>(null);
  const composerObserverRef = useRef<ResizeObserver | null>(null);
  const [composerWidth, setComposerWidth] = useState(0);
  /* 12-25 用户令（选「只清空菜单里的历史列表」）：欢迎页菜单「清空历史项目」只记住被清掉的项目路径
     （localStorage），不删侧栏项目、会话与磁盘文件夹；用户重新选中/切到某项目时自动取消隐藏。 */
  const [historyDismissed, setHistoryDismissed] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(WELCOME_CWD_HISTORY_DISMISSED_KEY) || "[]");
      return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === "string" && Boolean(value)) : [];
    } catch { return []; }
  });
  const persistHistoryDismissed = useCallback((next: string[]) => {
    setHistoryDismissed(next);
    try { localStorage.setItem(WELCOME_CWD_HISTORY_DISMISSED_KEY, JSON.stringify(next)); } catch { /* 隐私模式 */ }
  }, []);
  const prevWorkspaceKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = projectPathKey(workspace);
    if (prevWorkspaceKeyRef.current === null) { prevWorkspaceKeyRef.current = key; return; }
    if (prevWorkspaceKeyRef.current === key) return;
    prevWorkspaceKeyRef.current = key;
    if (!key) return;
    setHistoryDismissed((current) => {
      if (!current.includes(key)) return current;
      const next = current.filter((item) => item !== key);
      try { localStorage.setItem(WELCOME_CWD_HISTORY_DISMISSED_KEY, JSON.stringify(next)); } catch { /* 隐私模式 */ }
      return next;
    });
  }, [workspace]);
  /* 12-30：项目地址气泡弹窗 —— 点外部 / Esc 关闭（旧下拉只能再点 chip 或选一项才关）。 */
  const welcomeCwdPickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!welcomeCwdMenuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (welcomeCwdPickerRef.current?.contains(event.target as Node)) return;
      setWelcomeCwdMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setWelcomeCwdMenuOpen(false); };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown, true); window.removeEventListener("keydown", onKey); };
  }, [welcomeCwdMenuOpen, setWelcomeCwdMenuOpen]);
  /* 回调 ref：元素真正挂上/卸载时才接/断观察器（StrictMode 下 effect 的 ref 时序不稳，
     直接 observe 在二次挂载时可能拿到 null 后不再触发）。 */
  const attachComposerForm = useCallback((el: HTMLFormElement | null) => {
    composerFormRef.current = el;
    composerObserverRef.current?.disconnect();
    composerObserverRef.current = null;
    if (!el) return;
    const read = () => setComposerWidth(el.clientWidth);
    read();
    try {
      const observer = new ResizeObserver(read);
      observer.observe(el);
      composerObserverRef.current = observer;
    } catch { /* 老环境无 ResizeObserver：下面的 layout effect 仍会在每次渲染校正 */ }
  }, []);
  /* 每次渲染后再校正一次：右侧面板开合/工作区变化时，即使 ResizeObserver 没回调也能跟上。 */
  useLayoutEffect(() => {
    const el = composerFormRef.current;
    if (!el) return;
    const width = el.clientWidth;
    setComposerWidth((prev) => (prev === width ? prev : width));
  });
  const composerSizeClass = composerWidth > 0 && composerWidth < 480
    ? " composer-micro"
    : composerWidth > 0 && composerWidth < 640
      ? " composer-narrow"
      : "";
  /* ── 输入框上下拖动（10-06 夜三轮，用户对照 Qoder 图二：「输入框加一个上下拖动功能，最高能拖动的
     高度记得设置好，还有最低的」）──────────────────────────────────────────
     把手 = 输入框顶部的细条；拖动改**输入区高度**（--composer-editor-h / --composer-editor-max
     两个 CSS 变量写到 form 上，样式里 .composer-editor 消费）。
     ⛔ 上下限是硬约束：MIN = 48（与 .composer-editor 的 min-height 同口径，拖不小）；
     MAX = min(55vh, 560px)（半个窗多一点，别把消息区挤没）。持久化 localStorage、双击复位。 */
  const COMPOSER_EDITOR_MIN = 48;
  const composerEditorMax = () => Math.min(Math.round(window.innerHeight * 0.55), 560);
  const [composerEditorHeight, setComposerEditorHeight] = useState<number | null>(() => {
    try {
      const raw = Number(localStorage.getItem("composer-editor-height"));
      return Number.isFinite(raw) && raw >= COMPOSER_EDITOR_MIN ? Math.min(raw, composerEditorMax()) : null;
    } catch { return null; }
  });
  const composerDragRef = useRef<{ startY: number; startH: number; last: number } | null>(null);
  const [composerDragging, setComposerDragging] = useState(false);
  /* ⛔ 拖动用 **window 级监听**（不在把手上用 pointer capture）：指针离开把手后事件仍被收到，
     真实拖拽与合成派发（验收/e2e）走同一条路径；capture 在无活动指针的合成事件上会直接抛。
     监听只在 dragging 期间挂（不常驻全局）。 */
  useEffect(() => {
    if (!composerDragging) return;
    const move = (event: PointerEvent) => {
      const drag = composerDragRef.current;
      if (!drag) return;
      const next = Math.max(COMPOSER_EDITOR_MIN, Math.min(drag.startH - (event.clientY - drag.startY), composerEditorMax()));
      drag.last = next;
      setComposerEditorHeight(next);
    };
    const up = () => {
      const drag = composerDragRef.current;
      composerDragRef.current = null;
      setComposerDragging(false);
      if (drag) { try { localStorage.setItem("composer-editor-height", String(drag.last)); } catch { /* 存储不可用：本次会话内有效 */ } }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [composerDragging]);

  /* ── 「+」菜单里的截图按键（11-12 用户令：「把设置里面的截图快捷键，和按键放这里面来」）──
     两种模式各一个按键，右侧小键帽显示当前快捷键。
     ⛔ 快捷键必须**联动**（用户原话「万一修改了，也要联动展示」）：打开菜单取一次主进程设置，
        主进程每次改设置/改键都广播 screenshot-settings-changed；没有这条订阅，
        设置页改完键、菜单里还是旧键帽。⛔ 展示走 lib/hotkey 的 acceleratorLabel（与设置页同源）。 */
  const [shotSettings, setShotSettings] = useState<ScreenshotSettingsSnapshot | null>(null);
  useEffect(() => {
    if (!attachmentMenuOpen) return;
    let alive = true;
    void window.codex.screenshotSettingsGet()
      .then((snapshot) => { if (alive) setShotSettings(snapshot); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [attachmentMenuOpen]);
  useEffect(() => window.codex.onHarnessEvent((event: unknown) => {
    const payload = event as { type?: string; settings?: ScreenshotSettings; registered?: ScreenshotSettingsSnapshot["registered"]; errors?: ScreenshotSettingsSnapshot["errors"] } | null;
    const nextSettings = payload?.settings;
    if (payload?.type !== "screenshot-settings-changed" || !nextSettings) return;
    setShotSettings((current) => (current
      ? { ...current, settings: nextSettings, registered: payload.registered ?? current.registered, errors: payload.errors ?? current.errors }
      : current));
  }), []);
  /** 键帽文案：未启用或没设置时显示「未设置」，不让一个空键帽冒充可用快捷键。 */
  const shotHotkeyText = (mode: ShotMode) => {
    const slot = shotSettings?.settings?.[mode];
    if (!slot?.enabled || !slot.accelerator) return "未设置";
    return acceleratorLabel(slot.accelerator, isMacPlatform() ? "darwin" : "win32");
  };
  /** 点菜单里的截图按键：复用 screenshot:capture 正式通道（与快捷键、设置页「试试截图」同一条链路），
   *  成功后主进程推 screenshot:captured ⇒ 图自动进输入框；这里只负责关菜单与失败提示。 */
  const takeShot = (mode: ShotMode) => {
    setAttachmentMenuOpen(false);
    setAttachSubmenu("none");
    void window.codex.screenshotCapture(mode).then((result) => {
      if (result.ok) return;
      if (result.canceled) setNotice("已取消截图");
      else setNotice(`截图失败：${result.error ?? "未知原因"}`);
    }).catch((error: unknown) => setNotice(`截图失败：${(error as { message?: string } | null)?.message ?? String(error)}`));
  };
  /** 「截图前隐藏本窗口」：与设置页同一个 hideWindow（单一真相源），
   *  改了落盘到主进程并广播 ⇒ 设置页与菜单两处同时变。 */
  const setShotHideWindow = (value: boolean) => {
    setShotSettings((current) => (current ? { ...current, settings: { ...current.settings, hideWindow: value } } : current));
    void window.codex.screenshotSettingsSet({ hideWindow: value })
      .then((snapshot) => setShotSettings(snapshot))
      .catch((error: unknown) => setNotice(`保存失败：${(error as { message?: string } | null)?.message ?? String(error)}`));
  };
  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const form = event.currentTarget.closest(".composer") as HTMLElement | null;
    const editor = form?.querySelector(".composer-editor") as HTMLElement | null;
    const base = composerEditorHeight ?? Math.max(COMPOSER_EDITOR_MIN, editor?.offsetHeight ?? COMPOSER_EDITOR_MIN);
    composerDragRef.current = { startY: event.clientY, startH: base, last: base };
    setComposerDragging(true);
    event.preventDefault();
  };
  const onResizeDoubleClick = () => {
    setComposerEditorHeight(null);
    try { localStorage.removeItem("composer-editor-height"); } catch { /* 同上 */ }
  };
  /* 11-08 用户令「选那个模型，有几个档位，就显示那几个档位」「保证选到的档位都是有用的」：
     档位按官方规格表（model-specs）联动；切模型后旧档位夹到最近可用档，
     界面显示与实际提交都用夹后的值（⛔ 不再出现菜单里没有、实际却按旧档发）。 */
  const effortLevels = effortLevelsForModel(currentModelId);
  const shownEffort = clampEffortToLevels(effort, effortLevels);
  /* 12-24 用户：「历史项目好几个，这里自动选了一个改不了」——老版欢迎页只列当前 workspace 一项。
     历史项目 = 侧栏 projectGroups 同源（按最近活动排序）+ 当前 workspace，去重后全部列出可选；
     12-25：「清空历史项目」只清这份菜单（被清掉的项目记在 historyDismissed，侧栏/会话不动）。 */
  const historyProjects: string[] = (() => {
    const seen = new Set<string>();
    const dismissed = new Set(historyDismissed);
    const list: string[] = [];
    const add = (cwd: string) => {
      const key = projectPathKey(cwd);
      if (!key || seen.has(key) || dismissed.has(key)) return;
      seen.add(key);
      list.push(cwd);
    };
    if (workspace) add(workspace);
    for (const [cwd] of projectGroups) add(cwd);
    return list;
  })();
  /* 12-30 用户反馈「上面容易展示不出来」：气泡默认向上弹，窗口较矮 / 输入框靠上时
     顶部会被窗口边界裁掉。开弹窗时量 chip 上下剩余空间：上方放得下就向上（超出则
     把高限定在剩余空间内，由网格区内部滚动），上方不够且下方更宽裕才翻到下方。 */
  const [welcomeCwdMenuLayout, setWelcomeCwdMenuLayout] = useState<{ placement: "up" | "down"; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    if (!welcomeCwdMenuOpen) { setWelcomeCwdMenuLayout(null); return; }
    const picker = welcomeCwdPickerRef.current;
    const chip = picker?.querySelector<HTMLElement>(".welcome-cwd-chip");
    if (!picker || !chip) return;
    const update = () => {
      const menu = picker.querySelector<HTMLElement>(".welcome-cwd-menu");
      const rect = chip.getBoundingClientRect();
      const MARGIN = 12; // 距窗口上下沿留白
      const GAP = 16;    // 菜单与 chip 的间距（含小尾巴）
      const above = Math.floor(rect.top - MARGIN - GAP);
      const below = Math.floor(window.innerHeight - rect.bottom - MARGIN - GAP);
      const desired = menu ? Math.ceil(menu.scrollHeight) : 320;
      const placement: "up" | "down" = above >= desired || above >= below ? "up" : "down";
      const space = Math.max(0, placement === "up" ? above : below);
      const maxHeight = Math.min(desired, space);
      setWelcomeCwdMenuLayout((prev) => (prev && prev.placement === placement && prev.maxHeight === maxHeight ? prev : { placement, maxHeight }));
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [welcomeCwdMenuOpen, historyProjects.length, workspace, welcomeScratchDir]);
  /** 项目显示名：与侧栏一致，优先本地改过的项目名，其次目录末段。 */
  const projectLabelOf = (cwd: string) => {
    try {
      const overrides = JSON.parse(localStorage.getItem("project-name-overrides-v1") || "{}") as Record<string, string>;
      const custom = String(overrides?.[cwd] ?? "").trim();
      if (custom) return custom;
    } catch { /* 忽略损坏的本地覆盖表 */ }
    return basename(cwd);
  };
  const sameProjectPath = (a: string, b: string) => projectPathKey(a) === projectPathKey(b);
  /** 欢迎页点选历史项目：切换本次会话的项目地址（state / ref / localStorage 三处同步，与侧栏「在项目新建任务」同口径）。 */
  const pickHistoryProject = (cwd: string) => {
    setWelcomeCwdMenuOpen(false);
    if (!cwd) return;
    if (welcomeScratchDir) setWelcomeScratchDir(null);
    setWorkspace(cwd);
    workspaceRef.current = cwd;
    try { localStorage.setItem("workspace", cwd); } catch { /* 隐私模式 */ }
    showToast("已切换项目地址", projectLabelOf(cwd));
  };
  /** 清空欢迎页菜单里的历史项目列表：只记住被清掉的项目路径，不删侧栏项目、会话与磁盘文件夹。 */
  const clearHistoryProjects = () => {
    setWelcomeCwdMenuOpen(false);
    const keys = new Set(historyDismissed);
    for (const cwd of historyProjects) keys.add(projectPathKey(cwd));
    persistHistoryDismissed([...keys]);
    showToast("已清空历史项目列表", "只清空这份菜单，侧栏项目与历史会话都保留");
  };
  return (
    <form ref={attachComposerForm} className={`composer${composerSizeClass}`} onSubmit={send}
      style={composerEditorHeight ? ({ "--composer-editor-h": `${composerEditorHeight}px`, "--composer-editor-max": `${composerEditorHeight}px` } as CSSProperties) : undefined}>
      {/* 上下拖动把手（10-06 夜三轮，用户对照 Qoder 图二）：拖 = 改输入区高度（48 ~ min(55vh,560px)），双击复位 */}
      <div className="composer-resize-handle" role="separator" aria-orientation="horizontal" aria-label="拖动调整输入框高度（双击恢复默认）"
        onPointerDown={onResizePointerDown} onDoubleClick={onResizeDoubleClick}>
        <span className="composer-resize-grip" aria-hidden />
      </div>
      {/* 10-27 用户令：输入框左侧那条竖条（收藏夹 / 密码本 / 开发日记 / 心情表情）。
          挂在这里 ⇒ 每个会话都是同一个组件（跨会话一致）；默认只露一根粗条。 */}
      <ComposerRail app={app} threadId={thread?.id ?? ""} />
                        {/* ⛔ 09-19 用户明令删除输入框内的「还没配模型」提示条（原话：「排版太丑，不要吸在
                            输入框上面吧」「输入框里面的删了」）。入口改为**左侧栏的「模型配置」菜单**
                            （sidebar-tabs），那里才是配置类功能的固定位置。别再把它塞回输入框。 */}
            {/* 欢迎页「项目地址」选择（仅空态显示，发送首条消息后随欢迎态消失）：
                            与右上角 📁 同一全局 workspace 联动；「无项目」模式每次自动新建独立临时目录 */}
                        {/*指挥中枢的项目地址（10-25 用户令）：**位置与普通会话同一处**（输入框左上角），
                            ⛔ 进来不自动弹窗 —— 点这枚 chip 才弹「选择项目地址 / 自动新建」对话框。
                            地址取本会话自己的（pendingDir / thread.cwd），⛔ 不取全局 workspace。 */}
                        {isEmpty && isBossSession && (
                          <div className="welcome-cwd-picker">
                            <button type="button" className="welcome-cwd-chip boss-cwd-chip"
                              title={bossDir ? "协作模式项目地址：" + bossDir + "（点击更换）" : "协作模式还没选项目地址（点击选择）"}
                              onClick={() => openBossDirDialog()}>
                              <Crown size={12} />
                              <span>{bossDir ? bossDir.split(/[\\/]/).filter(Boolean).pop() || "项目地址" : "选择项目地址"}</span>
                              <ChevronDown size={11} />
                            </button>
                          </div>
                        )}
                        {isEmpty && !isBossSession && (
                          <div className="welcome-cwd-picker" ref={welcomeCwdPickerRef}>
                            <button type="button" className={`welcome-cwd-chip ${welcomeScratchDir ? "scratch" : ""}`} title={welcomeScratchDir ? "无项目 · 本会话使用独立临时目录（点击更改）" : "项目地址：" + (workspace || "未选择（点击选择）")} onClick={() => setWelcomeCwdMenuOpen((open) => !open)}>
                              {welcomeScratchDir ? <FileQuestion size={12} /> : <FolderOpen size={12} />}
                              <span>{welcomeScratchDir ? "无项目 · 临时目录" : workspace ? workspace.split(/[\\/]/).filter(Boolean).pop() || "项目地址" : "选择项目地址"}</span>
                              <ChevronDown size={11} className={welcomeCwdMenuOpen ? "up" : ""} />
                            </button>
                            {welcomeCwdMenuOpen && (
                              /* 12-30 用户令：向下长列表盖住输入框，改成向上弹出的气泡弹窗（两列网格 + 底部操作区）。 */
                              <div className={`welcome-cwd-menu${welcomeCwdMenuLayout?.placement === "down" ? " is-down" : ""}`} role="menu" aria-label="切换项目地址" style={welcomeCwdMenuLayout ? { maxHeight: `${welcomeCwdMenuLayout.maxHeight}px` } : undefined}>
                                <span className="welcome-cwd-tail" aria-hidden />
                                <div className="welcome-cwd-head">
                                  <span className="welcome-cwd-menu-label">历史项目地址</span>
                                  {historyProjects.length > 0 ? <span className="welcome-cwd-count">{historyProjects.length}</span> : null}
                                  {historyProjects.length > 0 && (
                                    <button type="button" role="menuitem" className="welcome-cwd-clear" title="只清空这份菜单的历史列表，侧栏项目与历史会话保留" onClick={clearHistoryProjects}>
                                      <Trash2 size={12} /><span>清空历史</span>
                                    </button>
                                  )}
                                </div>
                                {historyProjects.length > 0 ? (
                                  <div className="welcome-cwd-grid">
                                    {/* 12-24：历史项目全部列出（不止当前 workspace 一项），点哪个切哪个；
                                        12-30：气泡内两列紧凑卡片，长路径省略。 */}
                                    {historyProjects.map((cwd) => {
                                      const active = !welcomeScratchDir && sameProjectPath(cwd, workspace);
                                      return (
                                        <button key={cwd} type="button" role="menuitemradio" aria-checked={active} className={`welcome-cwd-item${active ? " active" : ""}`} title={cwd} onClick={() => pickHistoryProject(cwd)}>
                                          <span className="welcome-cwd-item-icon" aria-hidden><FolderOpen size={15} /></span>
                                          <span className="welcome-cwd-item-text"><strong>{projectLabelOf(cwd)}</strong><small>{cwd}</small></span>
                                          {active ? <Check size={14} className="welcome-cwd-check" aria-hidden /> : null}
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <div className="welcome-cwd-empty">还没有历史项目，先在下方选一个项目地址</div>
                                )}
                                <div className="welcome-cwd-menu-sep" role="separator" />
                                <div className="welcome-cwd-actions">
                                  <button type="button" role="menuitem" className="welcome-cwd-action" onClick={async () => {
                                    setWelcomeCwdMenuOpen(false);
                                    setWelcomeScratchDir(null);
                                    await chooseWorkspace();
                                  }}>
                                    <span className="welcome-cwd-action-icon" aria-hidden><FolderPlus size={15} /></span>
                                    <span className="welcome-cwd-action-text"><strong>新项目地址</strong><small>{workspace ? "另选一个目录作为本次的项目地址" : "选择一个目录作为本次的项目地址"}</small></span>
                                  </button>
                                  <button type="button" role="menuitem" className={`welcome-cwd-action${welcomeScratchDir ? " active" : ""}`} onClick={async () => {
                                    setWelcomeCwdMenuOpen(false);
                                    if (welcomeScratchDir) return;
                                    try {
                                      const dir = await window.codex.createScratchDir();
                                      setWelcomeScratchDir(dir);
                                      showToast("无项目模式", "本次会话将使用自动创建的独立临时目录");
                                    } catch (error: any) { setNotice(`临时目录创建失败：${error.message}`); }
                                  }}>
                                    <span className="welcome-cwd-action-icon" aria-hidden><FileQuestion size={15} /></span>
                                    <span className="welcome-cwd-action-text"><strong>不使用项目地址</strong><small>自动创建独立临时目录（每个会话单独一个）</small></span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                        {quoteItem && <div className="quote-bar">
                          <Quote size={13} className="quote-bar-icon" />
                          <span className="quote-bar-label">引用</span>
                          <em className="quote-bar-text" title={quoteItem.text}>{quoteItem.text}</em>
                          <button type="button" title="取消引用" onClick={cancelQuote}><X size={13} /></button>
                        </div>}
                        {(contextItems.length > 0 || selectedSkills.length > 0 || dispatchMentions.length > 0) && <div className="context-chip-row" aria-label="已点名对象与引用上下文">{dispatchMentions.map((target) => <span className={`context-chip mention-chip kind-${target.kind}`} key={mentionKeyOf(target)} title={`点名：${target.name}`}>{/* ★ 10-31 用户令：@ 之后输入框里的芯片也展示头像 */}<AgentAvatar kind={agentAvatarKindOf(target.kind)} seed={target.key || target.name} size={15} className="mention-chip-avatar" /><b>{mentionKindLabel(target.kind)}</b><em>{target.name}</em><button type="button" title="取消点名" onClick={() => removeDispatchMention(mentionKeyOf(target))}><X size={12} /></button></span>)}{contextItems.map((item) => <span className="context-chip" key={item.id}><Quote size={12} /><b>{item.role}</b><em>{item.text}</em><button type="button" title="移除引用" onClick={() => removeContextItem(item.id)}><X size={12} /></button></span>)}{selectedSkills.map((skill) => <span className="context-chip" key={skill.name}><Zap size={12} /><b>技能</b><em>{skill.name}</em><button type="button" title="移除技能" onClick={() => setSelectedSkills((current) => current.filter((entry) => entry.name !== skill.name))}><X size={12} /></button></span>)}</div>}
                        <div className="composer-input-shell">
                        {(planArmed || planRunning) && <button type="button" className={`mode-chip-float chip-plan ${planRunning ? "running" : ""}`} title={planRunning ? "计划模式 · 方案生成中（点击中断）" : "计划模式 · 下一条消息先出方案（点击退出）"} onClick={() => { if (planRunning) { void interrupt(); } else { planOnceRef.current = false; setPlanArmed(false); showToast("计划模式已退出", "下一条消息按普通模式执行"); } }}><ListChecks size={13} /></button>}
                          <ComposerEditor value={prompt} placeholder="向 Codex 提问，使用 / 选择命令、* 引用上下文、# 引用技能、@ 点名专家/子智能体/CLI/专家团" editorRef={composerInputRef} domValueRef={composerDomValueRef} makeChip={makeComposerChip} onValueInput={onPromptChange} onKeyDown={(event) => { if (skillCommandMatches.length && event.key === "Enter") { event.preventDefault(); addSkillReference(skillCommandMatches[0]); return; } if (skillCommandMatches.length && event.key === "Escape") { event.preventDefault(); setPrompt(""); return; } if (contextOpen && event.key === "Enter") { /* ⛔⛔ 面板已按 @ / * 拆开（10-30）：Enter 只在**当前唤起的那一半**里采纳 —— `*` 模式下绝不把专家塞进点名、`@` 模式下绝不把历史消息塞进输入框。 ⛔ 候选全被置灰（未开通 / CLI 未装）时**什么都不做**：既不许采纳灰行，也不许掉进另一半分支 */ const mode = contextTriggerOf(prompt).mode; if (mode === "history") { if (availableContextItems[0]) { event.preventDefault(); addContextItem(availableContextItems[0]); return; } } else { const plan = mentionEnterPlan(dispatchInfo?.targets ?? [], contextQuery, activeDispatch); if (plan.target) { event.preventDefault(); addDispatchMention(plan.target as DispatchTargetEntry); return; } if (plan.disabledOnly) { event.preventDefault(); return; } if (availableContextItems[0]) { event.preventDefault(); addContextItem(availableContextItems[0]); return; } } } if (event.key === "Escape" && contextOpen) { event.preventDefault(); setContextOpen(false); return; } onComposerKeyDown(event); }} onBlur={() => setTimeout(() => setContextOpen(false), 120)} onPasteImage={(text) => void pasteImage(text)}                   onPasteFiles={(paths) => {
                                const added = paths.filter((p) => !attachedFiles.includes(p));
                                if (!added.length) return;
                                insertComposerFiles(added);
                                setNotice(`已粘贴 ${added.length} 个文件附件`);
                              }} onPasteLongText={(text) => void pasteLongText(text)} />
                        </div>
                        <div className="composer-actions">
                          <div className="composer-left">
                            <div className="composer-quick-menu" ref={quickMenuRef}>
                              <button
                                type="button"
                                className="icon-button plus-spin-button"
                                title="添加文件、技能或连接器"
                                aria-expanded={attachmentMenuOpen}
                                onClick={() => {
                                  setPlusSpinTick((tick) => tick + 1);
                                  setAttachmentMenuOpen((current) => {
                                    if (current) setAttachSubmenu("none");
                                    return !current;
                                  });
                                  setSkillMenuOpen(false);
                                  setConnectorMenuOpen(false);
                                }}
                              ><Plus key={plusSpinTick} size={19} className="plus-spin" /></button>
                              {attachmentMenuOpen && <div ref={quickMenuPanelRef} className={`composer-quick-pop ${quickMenuFlipUp ? "flip-main-up" : ""}`}>
                                <button type="button" data-submenu-open={attachSubmenu === "files" || undefined} onMouseEnter={() => scheduleSubmenu("files")} onMouseLeave={scheduleSubmenuClose} onClick={() => setAttachSubmenu((current) => current === "files" ? "none" : "files")}><Plus size={16} /><span>添加文件</span><ChevronDown size={14} className="submenu-chevron" /></button>
                                <button type="button" data-submenu-open={attachSubmenu === "thread-files" || undefined} onMouseEnter={() => scheduleSubmenu("thread-files")} onMouseLeave={scheduleSubmenuClose} onClick={() => { setAttachSubmenu((current) => current === "thread-files" ? "none" : "thread-files"); setThreadFileQuery(""); }}><Quote size={16} /><span>引用对话中的文件</span><ChevronDown size={14} className="submenu-chevron" /></button>
                                <button type="button" data-submenu-open={attachSubmenu === "experts" || undefined} onMouseEnter={() => scheduleSubmenu("experts")} onMouseLeave={scheduleSubmenuClose} onClick={() => { setAttachSubmenu((current) => current === "experts" ? "none" : "experts"); setExpertQuery(""); }}><Users size={16} /><span>专家</span><ChevronDown size={14} className="submenu-chevron" /></button>
                                <button type="button" data-submenu-open={attachSubmenu === "skills" || undefined} onMouseEnter={() => { scheduleSubmenu("skills"); // 打开时实时刷新已安装技能：localSkills 只在启动时拉一次，中途装的技能不刷新就看不到（同步问题）
                                  void window.codex.listLocalSkills().then(setLocalSkills).catch(() => undefined); }} onMouseLeave={scheduleSubmenuClose} onClick={() => { setAttachSubmenu((current) => current === "skills" ? "none" : "skills"); setSkillQuery(""); void window.codex.listLocalSkills().then(setLocalSkills).catch(() => undefined); }}><Zap size={16} /><span>技能</span><ChevronDown size={14} className="submenu-chevron" /></button>
                                <button type="button" data-submenu-open={attachSubmenu === "connectors" || undefined} onMouseEnter={() => scheduleSubmenu("connectors")} onMouseLeave={scheduleSubmenuClose} onClick={() => { setAttachSubmenu((current) => current === "connectors" ? "none" : "connectors"); setConnectorSearch(""); }}><Link2 size={16} /><span>连接器</span><ChevronDown size={14} className="submenu-chevron" /></button>
                                {/* 收藏夹（09-24）：列出收藏，点一下插入输入框，右侧箭头一键发送。
                                    打开时实时刷新一次 —— 与技能子菜单同款：收藏可能被设置页/另一个窗口
                                    改过，镜像不刷新就会显示过期列表（删掉的还在、新加的看不到）。 */}
                                <button type="button" data-submenu-open={attachSubmenu === "favorites" || undefined} onMouseEnter={() => { scheduleSubmenu("favorites"); void refreshFavorites(); }} onMouseLeave={scheduleSubmenuClose} onClick={() => { setAttachSubmenu((current) => current === "favorites" ? "none" : "favorites"); setFavoriteQuery(""); void refreshFavorites(); }}><Star size={16} /><span>收藏夹</span>{favorites.length > 0 && <em className="submenu-count">{favorites.length}</em>}<ChevronDown size={14} className="submenu-chevron" /></button>
                                {/* 截图（11-12 用户令）：直接做成两个按键，右侧键帽显示快捷键并随设置联动。 */}
                                <div className="quick-menu-sep" role="separator" />
                                <button type="button" data-shot-action="full" title="全屏截图（可框选与标注，成功后放进输入框）" onClick={() => takeShot("full")}><Camera size={16} /><span>全屏截图</span><kbd className="quick-menu-kbd">{shotHotkeyText("full")}</kbd></button>
                                <button type="button" data-shot-action="region" title="框选截图（拖框选区、可标注，成功后放进输入框）" onClick={() => takeShot("region")}><Crop size={16} /><span>框选截图</span><kbd className="quick-menu-kbd">{shotHotkeyText("region")}</kbd></button>
                                {/* 隐藏窗口（11-12 用户令「框选跟全屏都加一个是否隐藏窗口选项」）：
                                    与设置页同一个 hideWindow，两种截图都按它执行。 */}
                                <label className="quick-menu-toggle" title="勾选 = 截图前先把本应用窗口藏起来（全屏 / 框选都生效）">
                                  <EyeOff size={16} />
                                  <span>隐藏本窗口</span>
                                  <input type="checkbox" disabled={!shotSettings} checked={Boolean(shotSettings?.settings.hideWindow)} onChange={(event) => setShotHideWindow(event.target.checked)} />
                                  <i className="quick-menu-switch" aria-hidden />
                                </label>
            
                            {/* 添加文件子菜单：暂只保留本地文件（云端入口待定，不留占位） */}
                            {attachSubmenu === "files" && <div className={`composer-quick-pop submenu-pop files-submenu ${submenuFlip ? "flip-left" : ""}`} data-submenu-panel="files" style={{ "--submenu-top": `${submenuTop}px` } as CSSProperties}>
                              <button type="button" onClick={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); void chooseFiles(); }}><FileUp size={15} /><span>本地文件</span></button>
                            </div>}
                            {/* 引用对话中的文件：带搜索框的子面板（过滤当前会话消息里出现过的文件路径） */}
                            {attachSubmenu === "thread-files" && <div className={`composer-quick-pop submenu-pop thread-files-submenu ${submenuFlip ? "flip-left" : ""}`} data-submenu-panel="thread-files" style={{ "--submenu-top": `${submenuTop}px` } as CSSProperties}>
                              <ThreadFilePicker
                                query={threadFileQuery}
                                onQuery={setThreadFileQuery}
                                candidates={threadFileCandidates}
                                onPick={(path) => { if (!attachedFiles.includes(path)) insertComposerFiles([path]); setAttachmentMenuOpen(false); setAttachSubmenu("none"); setNotice(`已引用文件：${basename(path)}`); }}
                                onClose={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); }}
                              />
                            </div>}
                            {/* 专家子面板：搜索 + 专家团成员列表 + 召唤更多（进专家团设置页） */}
                            {attachSubmenu === "experts" && <div className={`composer-quick-pop submenu-pop experts-submenu ${submenuFlip ? "flip-left" : ""}`} data-submenu-panel="experts" style={{ "--submenu-top": `${submenuTop}px` } as CSSProperties}>
                              <div className="submenu-search"><Search size={13} /><input autoFocus value={expertQuery} onChange={(event) => setExpertQuery(event.target.value)} placeholder="搜索专家" /></div>
                              <div className="submenu-list">
                                {expertTeams.filter((team) => team.enabled).flatMap((team) => [team.lead, ...team.members].filter((member) => !expertQuery.trim() || expertRoleLabel(member, member.id === team.lead.id).includes(expertQuery.trim())).map((member) => (
                                  <button type="button" key={`${team.teamId}:${member.id}`} onClick={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); void startMemberDirectSession(team, member); }}>
                                    <span className={`expert-menu-avatar${member.id === team.lead.id ? " is-lead" : ""}`} style={member.id === team.lead.id ? undefined : { background: AVATAR_GRADIENTS[avatarToneOf(member.id || member.name)] }}>{expertRoleLabel(member, member.id === team.lead.id).slice(0, 1)}</span>
                                    <span className="expert-menu-name">{expertRoleLabel(member, member.id === team.lead.id)}</span>
                                    <small>{team.profession.zh || team.displayName.zh}</small>
                                  </button>
                                )))}
                                {!expertTeams.some((team) => team.enabled) && <p className="submenu-empty">还没有启用的专家团</p>}
                              </div>
                              {(() => {
                                /* 12-26：CLI 智能体也列进这个「专家」选择面板（按搜索词过滤；未安装的置灰不可点）。 */
                                const q = expertQuery.trim().toLowerCase();
                                const cliRows = (dispatchInfo?.targets ?? []).filter((target) => target && target.kind === "cli" && target.key
                                  && (!q || `${String(target.name ?? "")} ${String(target.description ?? "")}`.toLowerCase().includes(q)));
                                if (!cliRows.length) return null;
                                return (
                                  <>
                                    <div className="submenu-divider" role="separator" />
                                    <div className="submenu-section-label">CLI 智能体</div>
                                    <div className="submenu-list">
                                      {cliRows.map((cli) => (
                                        <button
                                          key={`cli:${String(cli.key)}`}
                                          type="button"
                                          disabled={cli.installed === false}
                                          title={cli.installed === false ? `${cli.name} 未安装（到 设置 → CLI 智能体 安装）` : `进入 ${cli.name} 的会话（CLI 直接执行）`}
                                          onClick={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); void startCliAgentDirect(String(cli.key), String(cli.name ?? cli.key)); }}
                                        >
                                          <AgentAvatar kind="subagent" seed={String(cli.key || cli.name)} size={18} />
                                          <span className="expert-menu-name">{cli.name}</span>
                                          <small>{cli.installed === false ? "未安装" : "CLI 智能体"}</small>
                                        </button>
                                      ))}
                                    </div>
                                  </>
                                );
                              })()}
                              <button type="button" className="submenu-manage" onClick={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); setSettingsPage("teams"); setSettingsOpen(true); }}><ArrowUpRight size={14} /><span>召唤更多专家</span></button>
                            </div>}
                            {/* 技能子面板：搜索 + 已安装技能列表 + 管理入口（贴一级菜单，同专家面板形态） */}
                            {attachSubmenu === "skills" && <div className={`composer-quick-pop submenu-pop skills-submenu ${submenuFlip ? "flip-left" : ""}`} data-submenu-panel="skills" style={{ "--submenu-top": `${submenuTop}px` } as CSSProperties}>
                              <div className="submenu-search"><Search size={13} /><input autoFocus value={skillQuery} onChange={(event) => setSkillQuery(event.target.value)} placeholder="搜索已安装技能" /></div>
                              <div className="submenu-list">
                                {(() => {
                                  // 数据源统一走 mergedSkillCatalog（本地 + 引擎，规范化去重，附中文注释）：
                                  // 原先此处只显示前 8 条，列表一长就看不到后面的技能（自我进化技能就是这样"没透"）。
                                  // 面板本身有 max-height + overflow-y，直接全量展示由滚动承载。
                                  const q = skillQuery.trim().toLowerCase();
                                  return mergedSkillCatalog
                                    .filter((skill) => !q || skill.name.toLowerCase().includes(q) || skill.note.toLowerCase().includes(q) || skill.description.toLowerCase().includes(q))
                                    .map((skill) => <button type="button" key={skill.name} title={`${skill.name}：${skill.note}`} onClick={() => { addSkillReference(skill); setAttachmentMenuOpen(false); setAttachSubmenu("none"); }}><Zap size={15} /><span className="expert-menu-name">{skill.name}</span><small>{skill.note}</small></button>);
                                })()}
                                {!skillQuery.trim() && !mergedSkillCatalog.length && <p className="submenu-empty">还没有安装技能</p>}
                              </div>
                              <button type="button" className="submenu-manage" onClick={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); setSettingsPage("skills"); setSettingsOpen(true); }}><ArrowUpRight size={14} /><span>管理技能中心</span></button>
                            </div>}
                            {/* 连接器子面板：搜索 + 已配置连接器列表 + 管理入口 */}
                            {attachSubmenu === "connectors" && <div className={`composer-quick-pop submenu-pop connectors-submenu ${submenuFlip ? "flip-left" : ""}`} data-submenu-panel="connectors" style={{ "--submenu-top": `${submenuTop}px` } as CSSProperties}>
                              <div className="submenu-search"><Search size={13} /><input autoFocus value={connectorSearch} onChange={(event) => setConnectorSearch(event.target.value)} placeholder="搜索已配置连接器" /></div>
                              <div className="submenu-list">
                                {connectors.filter((connector) => connector.name.includes(connectorSearch) || connector.id.includes(connectorSearch)).slice(0, 8).map((connector) => <button type="button" key={connector.id} onClick={() => { setPrompt((current) => `${current}${current ? "\n" : ""}[本轮可使用连接器：${connector.name}]`); setAttachmentMenuOpen(false); setAttachSubmenu("none"); }}><Link2 size={15} /><span className="expert-menu-name">{connector.name}</span><small>{connector.transport === "stdio" ? connector.command : connector.url}</small></button>)}
                                {!connectors.length && <p className="submenu-empty">尚未配置真实 MCP 连接器</p>}
                              </div>
                              <button type="button" className="submenu-manage" onClick={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); setSettingsPage("mcp"); setSettingsOpen(true); }}><ArrowUpRight size={14} /><span>管理连接器</span></button>
                            </div>}
                            {/* 收藏架子面板（09-24）：搜索 + 列表（点行=插入，箭头=一键发送）+ 管理入口。
                                形态刻意与技能/连接器面板一致 —— 同一套一级菜单里的子面板不该有三种交互语言。 */}
                            {attachSubmenu === "favorites" && <div className={`composer-quick-pop submenu-pop favorites-submenu ${submenuFlip ? "flip-left" : ""}`} data-submenu-panel="favorites" style={{ "--submenu-top": `${submenuTop}px` } as CSSProperties}>
                              <div className="submenu-search"><Search size={13} /><input autoFocus value={favoriteQuery} onChange={(event) => setFavoriteQuery(event.target.value)} placeholder="搜索收藏（标题 / 内容 / 标签）" /></div>
                              <div className="submenu-list">
                                {(() => {
                                  const q = favoriteQuery.trim().toLowerCase();
                                  const list = favorites.filter((item) => !q
                                    || item.title.toLowerCase().includes(q)
                                    || item.content.toLowerCase().includes(q)
                                    || item.tags.some((tag) => tag.toLowerCase().includes(q)));
                                  if (!list.length) return <p className="submenu-empty">{favorites.length ? "没有匹配的收藏" : "还没有收藏 —— 在任意消息上点 ☆ 即可收藏"}</p>;
                                  return list.map((item) => (
                                    <div className="favorite-row" key={item.id}>
                                      <button type="button" className="favorite-main" title={`插入到输入框：${item.content}`} onClick={() => { insertFavorite(item); setAttachmentMenuOpen(false); setAttachSubmenu("none"); }}>
                                        {item.kind === "image" ? <Image size={14} /> : item.kind === "file" ? <FileText size={14} /> : item.kind === "link" ? <Link2 size={14} /> : <Quote size={14} />}
                                        <span className="favorite-title">{item.title || item.content.slice(0, 40)}</span>
                                        <small>{item.content.replace(/\s+/g, " ").slice(0, 40)}</small>
                                      </button>
                                      <button type="button" className="favorite-send" title="一键发送" aria-label="一键发送" onClick={() => { void sendFavorite(item); setAttachmentMenuOpen(false); setAttachSubmenu("none"); }}><Send size={13} /></button>
                                    </div>
                                  ));
                                })()}
                              </div>
                              <button type="button" className="submenu-manage" onClick={() => { setAttachmentMenuOpen(false); setAttachSubmenu("none"); setSettingsPage("favorites"); setSettingsOpen(true); }}><ArrowUpRight size={14} /><span>管理收藏夹</span></button>
                            </div>}
                              </div>}
                            </div>
                            <ComposerMenu icon={ShieldCheck} label="权限" title={activeThreadRunning ? "本轮运行中，权限暂不可修改（结束后恢复）" : "权限模式"} disabled={activeThreadRunning} tone={sandbox === "danger-full-access" ? "danger" : undefined} value={sandbox === "danger-full-access" ? "never" : approvalPolicy} options={approvalMenuOptions(sandbox === "danger-full-access")} onChange={changePermissionMode} />
                            {/* 动态状态灯（10-12）：权限胶囊右侧的空位 —— 后台有状态就亮一盏小图标
                                （目标模式 / 等待选择 / 挂起消息 / 配方 / 子智能体 / 专家团）。
                                最多亮一盏、多盏每 3s 轮流（组件内）；窗口变窄 CSS 自适应隐藏。 */}
                            <ComposerStatusLights
                              goalText={goalText}
                              goalStatus={goalStatus}
                              agentAskThreadId={agentAsk && (!thread || agentAsk.threadId === thread.id) ? agentAsk.threadId : null}
                              queuedCount={queue.length}
                              scheduledCount={thread ? Object.values(queueTimers[thread.id] ?? {}).filter(Boolean).length : 0}
                              rpaRunning={rpaRunning}
                              subAgentRunning={subAgentRunning}
                              expertTeamRunning={expertTeamRunning}
                            />
                          </div>
                          <div className="composer-right">
                            <div className="model-controls">
                              {relayActive && customModel?.provider === relayActive.provider && <RelayBalanceBadge active={relayActive} />}
                              {customModel?.provider === "openai-official" && <OpenaiBalanceBadge accountKey={openaiActiveAcct ?? "openai-official"} />}
                              {/* 云端积分：与上面两枚同位置（上下文环**左边**），未登录云账号时不占位。 */}
                              {/* ⛔ 10-17：只有**云端模型是当前供应商**时才占位（与其他两枚余额徽标同规则）；
                                  停用或切到别的供应商 ⇒ 组件返回 null，不占位也不轮询。 */}
                              <CloudPointsBadge active={customModel?.provider === "cloud"} />
                              <ContextUsageBadge tokenUsage={tokenUsage} fallbackWindow={customModel?.models?.find((m) => m.id === customModel?.model)?.contextWindow ?? customModel?.contextWindow} recentCompaction={recentCompaction} running={activeThreadRunning} compacting={app.compactToast?.state === "running" && app.compactToast.threadId === (thread?.id ?? "")} onCompact={() => { if (thread?.id) { compactPendingRef.current.add(thread.id); setCompactEventState("running"); window.codex.request("thread/compact/start", { threadId: thread.id }).catch((error: any) => { compactPendingRef.current.delete(thread.id); setCompactEventState("error", error.message); }); } }} />
                              <ComposerMenu icon={Bot} label="模型" title="模型" disabled={!customModel} value={modelId} width={400} onOpen={() => {
                                /* 打开下拉顺手拉一次云目录：source/倍率可能还没同步过（10-25 用户「没看见倍率」）。 */
                                if (customModel?.provider !== "cloud") return;
                                void (window.codex as any).cloudModelsSync?.({ force: false }).then((result: any) => {
                                  if (result?.ok) app.refreshActive?.();
                                }).catch(() => undefined);
                              }} options={[...allModels.map((model) => ({
                                value: model.id,
                                title: model.model,
                                // 当前供应商不需要重复说明；跨供应商模型只补充供应商名称用于区分。
                                desc: model.isActive ? "" : model.providerName,
                                // 徽标顺序刻意「能不能看图 → 能吞多少」：新用户最关心的两件事排前两位
                                badges: modelBadges(model),
                                credits: model.credits,
                                tone: avatarToneOf(model.providerName || model.provider || model.model),
                                monogram: model.model.replace(/^[^A-Za-z0-9]+/, "").slice(0, 1).toUpperCase() || "M",
                              })), { value: "__model_settings__", title: "更多设置…" }]} toneOf={(option) => option.value === "__model_settings__" ? undefined : avatarToneOf(option.desc || option.title)} onChange={(value) => {
                                if (value === "__model_settings__") { setSettingsPage("model"); setSettingsOpen(true); const live = customModel?.models?.find((m) => m.id === customModel?.model); if (live) openModelEditor(live); return; }
                                chooseModel(value);
                              }} />
                              {/* 思考强度：底栏一个档位按钮，点开是**宽彩色动态条**的弹窗（09-17 用户两次要求：
                                  「改成彩色横向拖动进度条，每个等级颜色都不一样」→「弹窗拖动，不是输入框直接
                                  一个长条，gpt 那种宽的彩色动态条」）。档位**恒为全集**（09-18 起不再按模型
                                  声明过滤 —— 档位是会话级选择），不支持的档位由发送失败自动降档兜底
                                  （effort-support.ts）。拖动中只跟手、释放才提交，原因见 EffortPicker 注释。 */}
                              <EffortPicker
                                levels={effortLevels}
                                value={shownEffort}
                                labels={effortLabels}
                                modelId={currentModelId}
                                autoMode={effortAuto}
                                autoAvailable={layaReady}
                                autoApplied={autoEffortApplied}
                                autoHint={layaInstalled ? "Laya 服务未就绪（首次启动要下载权重，见设置 → 开发工具）" : "未安装 —— 设置 → 开发工具 里安装 Laya"}
                                onAutoToggle={changeEffortAuto}
                                onCommit={changeEffort}
                              />
                            </div>
                            {/* 增强按钮：只要输入框有内容（或还有可还原的原文备份）就显示。
                                ⛔ 不再按「回合是否在跑」隐藏（09-23 用户要求）：运行中输入框里输入的
                                是**下一条**消息的草稿，增强改的是草稿本身，与在跑的回合互不相干；
                                以前按 running 隐藏，用户在长任务里写草稿时按钮凭空消失。 */}
                            {(prompt.trim() || hasEnhanceBackup) && (
                              <div className="enhance-wrap">
                                {enhanceHint && (
                                  /* 气泡本体是 div 而非 button：内部还要放一个关闭按钮，
                                     button 里嵌 button 是无效的嵌套交互元素（键盘与读屏都会乱）。 */
                                  <div
                                    className="enhance-hint"
                                    role="button"
                                    tabIndex={0}
                                    title="点击开始优化"
                                    onClick={() => { dismissEnhanceHint(); void runPromptEnhance(); }}
                                    onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); dismissEnhanceHint(); void runPromptEnhance(); } }}
                                  >
                                    <span className="enhance-hint-text">{enhanceHint}</span>
                                    <button type="button" className="enhance-hint-close" aria-label="不再提示" title="关掉这条提示" onClick={(event) => { event.stopPropagation(); dismissEnhanceHint(); }}><X size={11} /></button>
                                  </div>
                                )}
                                <button
                                  type="button"
                                  className={`enhance-button ${enhanceBusy ? "loading" : ""} ${hasEnhanceBackup && !enhanceBusy ? "revert" : ""}`}
                                  title={enhanceBusy ? "增强中，点击取消" : hasEnhanceBackup ? "还原为原文" : "AI 优化提示词"}
                                  aria-label={enhanceBusy ? "增强中，点击取消" : hasEnhanceBackup ? "还原为原文" : "AI 优化提示词"}
                                  disabled={enhanceBusy ? false : !prompt.trim()}
                                  onClick={() => {
                                    dismissEnhanceHint();   // 用户已经知道这个按钮是干什么的了，不必再提醒
                                    if (enhanceBusy) { cancelPromptEnhance(); return; }
                                    void runPromptEnhance();
                                  }}
                                >
                                  {enhanceBusy ? <Spinner /> : hasEnhanceBackup ? <RotateCcw size={16} /> : <Sparkles size={16} />}
                                </button>
                              </div>
                            )}
                            {/* 输入框语音听写：只展示图标。点击一次开始/停止，识别字幕实时回填 composer。 */}
                            <button
                              type="button"
                              className={`composer-mic-button ${voiceDictating ? "recording" : ""}`}
                              title={voiceDictating ? "结束语音输入" : "语音输入（长按快捷键也可说话）"}
                              aria-label={voiceDictating ? "结束语音输入" : "语音输入"}
                              onClick={() => {
                                if (!voiceDictating) {
                                  dictationBaseRef.current = prompt;
                                  // 新一轮听写：位标清零（否则会拿上一条字幕当"我们写过的内容"去比对）
                                  dictationWrittenRef.current = "";
                                }
                                requestVoiceDictation();
                              }}
                            >
                              {voiceDictating ? <span className="composer-recording-bars" aria-hidden><i /><i /><i /></span> : <Mic size={18} />}
                            </button>
            
                            {/* 始终只有一个主操作按钮：
                                - 空闲：发送图标
                                - 运行中且输入框为空：暂停/停止图标
                                - 运行中输入了新内容：同一个按钮平滑过渡成发送图标，点击加入排队
                                - 排队发送后输入框清空：同一个按钮自动过渡回暂停图标 */}
                            {(() => {
                              const hasDraft = Boolean(prompt.trim() || quoteItem || images.length || attachedFiles.length);
                              const runningCanQueue = activeThreadRunning && hasDraft;
                              const showPause = activeThreadRunning && !hasDraft;
                              return (
                                <button
                                  type={runningCanQueue || !activeThreadRunning ? "submit" : "button"}
                                  className={`send-button morph-action ${showPause ? "is-pause" : "is-send"}`}
                                  title={showPause ? "停止当前任务" : runningCanQueue ? "发送（任务运行中，将加入排队）" : "发送"}
                                  aria-label={showPause ? "停止当前任务" : "发送"}
                                  disabled={showPause ? interrupting : !hasDraft}
                                  onClick={showPause ? () => void interrupt() : undefined}
                                >
                                  <span className="morph-action-icon">
                                    {interrupting && showPause ? <Spinner /> : showPause ? <Pause size={18} fill="currentColor" /> : <Send size={18} />}
                                  </span>
                                </button>
                              );
                            })()}
                          </div>
                        </div>
                        {/* 10-04 第 8 个插槽位：**输入框上方工具条下方**（composer-actions 之后、
                            form 之内）。位置语义：输入区的一部分 —— 快捷操作 / 提示 / 轻量状态，
                            而不是应用级入口（那是 sidebar.top / topbar.end）。
                            ⛔ 放在 composer-actions **之后**而不是里面：composer-left/right 各自
                            已有 flex 布局与 min-width约束，插进去会挤掉附件按钮或模型选择器。
                            ⛔ 放form 内而非外：外层是 composer 容器（有边框/圆角），插槽内容
                            会在边框外漂着，视觉上不属于输入区。 */}
                        <Slot id="composer.above-actions" />
                      </form>
  );
}
