/**
 * AppView —— 应用主壳的**视图层**（09-22 从 src/App.tsx 分出，纯搬迁）。
 * · App() 只保留「调 useHarnessApp → earlyView 短路 → 渲染本组件」。
 * · 本文件持有原 App() 的 751 个解构绑定与 1,840 行 JSX，**逐字未改**。
 * · props 类型 = useHarnessApp() 的返回类型（type-only import ⇒ 运行时零依赖）。
 */
import { createPortal } from "react-dom";
import { useEffect, useSyncExternalStore, useMemo, useRef, useState, type CSSProperties } from "react";
import { hk } from "../../lib/hk";
import { basename } from "../../lib/basename";
import { setActiveModel } from "../../lib/active-model.mjs";
import { registerRateLimitCancel } from "../../lib/team-runtime.mjs";
import { aliasLabelOf, getAliasState, subscribeAliases } from "../../lib/alias-store.mjs";
import { getPanelMaximized, setPanelMaximized, subscribePanelMaximized } from "../../lib/panel-zoom.mjs";
import { ShortcutsDialog } from "../shortcuts";
import { VaultWriteConfirm } from "../data-access";
import { OpenUiHostProvider } from "../openui/host";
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
} from "lucide-react";
import { takeDialogAnchor, activeDialogAnchor } from "../../lib/dialog-anchor";
import { AnchoredDialogCard, type DialogAnchor } from "../shared/AnchoredDialog";
import VoiceCallFloat from "../../components/VoiceCallFloat";
import { PageInfo, HelpOpenContext } from "../../components/SettingsHead";
import { parseUserRefs, userDisplayText, userMessageMatchesInput, firstUserTextInTurn, cleanThreadDisplayTitle, extractThreadReferenceIds, stripThreadReferenceIds, formatThreadReferenceBlock, buildThreadReferencePayload, type ParsedUserRefs, type ThreadReferencePayload } from "../../lib/user-refs";
import { MarketLogo, MarketPreviewModal, SkillAvatar, SkillInstallModal, SkillRemoveModal, PluginInstallModal } from "../skills-market";
import { ImagePreview, ImageLightbox, SearchPreviewModal, PastedTextEditor } from "../preview";
import { RequestCard, ToolCard, VoiceCallNoticeBridge, VoiceSettingsBridge, admitThreadRuntimeRef, ago, appendDelta, appendIndexedDelta, applyThreadEvent, approvalMenuOptions, armSendAnimationClaim, botChannelName, botOnlineOf, builtinCommandCatalog, categoryLabel, clampRruleNum, collectKnownPaths, collectMessageTexts, createInlineAttachmentChip, cronTemplates, deltaMethods, describeRrule, describeSchedule, displayPath, fmtImportTime, formatTimestamp, greetingForHour, groupThreadsByTime, hydrateTurnUserMessage, idleTemplates, imageExts, isActivityItem, isDeltaMethod, jumpToTurn, loadThreadEffort, loadThreadModel, loadThreadPermissions, loadThreadRuntime, loadThreadRuntimeRaw, localFormatDurationMs, locateMatchEl, markBufferedAgentReveal, markBufferedTurnReveal, matchSkillCatalog, mergeItem, mergeLongerStreams, mergeTurn, modelBadges, modelName, normSkillName, noticeTone, ownRuntimeWrites, parseTeamMemberTitle, pickRunPhrase, pickRunPhraseExact, pluginDescription, pluginDisplayName, pluginMarketCategoryTabs, prettifyHookLabel, reasoningStart, resolveThreadModel, resumeThreadWithTurns, revealStepFor, sandboxMode, sandboxPolicy, saveThreadEffort, saveThreadModel, saveThreadPermissions, saveThreadRuntime, settingsNav, shortSkillName, skillHubCategories, skillHubCategoryName, skillHubCategoryTabs, skillZhNote, slashCommands, stableItem, threadApprovalOf, threadContentChanged, threadSandboxOf, threadStreamMethods, timeAgo, toFileUrl, uniqueModelCount, usageCounterSnapshot, writeThreadRuntimeMirror } from "./helpers";
import type { Model, PendingRequest, SettingsPage, SystemEvent, Thread, TreeEntry } from "./types";
import type { HarnessAppApi } from "../app-state/useHarnessApp";
import { AppViewSidebarShell } from "./AppView/01-sidebar-shell";
import { AppViewMainStage } from "./AppView/02-main-stage";
import { AppViewReviewPanel } from "./AppView/03-review-panel";
import { AppViewRemoteApproval } from "./AppView/04-remote-approval";
import { AppViewTaskComposer } from "./AppView/06-task-composer";
import { TeamOfficePreview } from "../team-office";
import { PetFocusBridge } from "../pet";
/* 云账号「登录即用」的后台联动桥（10-22）：只刷新已接通的云端知识库/记忆，返回 null。 */
import { CloudAccountSyncBridge } from "../settings-cloud";
import { RightFileBridge } from "./AppView/RightFileBridge";
import { CliHostToolBridge } from "./AppView/CliHostToolBridge";
import { FileContextMenuHost } from "../shared/FileContextMenuHost";
import { LinkContextMenuHost } from "../shared/LinkContextMenuHost";
import { subscribeCanvasImage } from "../../lib/canvas-open.mjs";
import { RemoteAskBridge } from "./RemoteAskBridge";
import { CanvasActivityBridge } from "../drama-canvas/CanvasActivityBridge";
import { SettingsDialog } from "../../components/SettingsDialog";
import { WhatsNewDialog } from "../whats-new";
import { ProfileOnboardingWizard } from "../profile-onboarding/ProfileOnboardingWizard";
import { AppViewSettingsSheet } from "./AppView/08-settings-sheet";
import { AppViewFilePreviewEditor } from "./AppView/09-file-preview-editor";
import { ModelViewerBridge } from "../model-viewer";
import { MediaPreviewBridge } from "../media";
/* 图像工坊浮层（image-lab 域，10-09）：Codex 调用 image_generate / image_edit / image_view 时
   弹出实时预览，工具结束自动收起。自挂载、订阅模块级总线，整个应用**只挂一次**。 */
import { ImageLabBridge } from "../image-lab";
/* 语音播报（10-08 新增域）：实时正文播报 + 结束汇总播报。⛔ 整个应用**只挂一次**
   （它订阅模块级总线，挂两次会念两遍）；通话中由 VoiceCallFloat 接管，它自己避让。 */
import { VoiceAnnounceBridge } from "../voice-announce";
/* 悬浮播报（10-31）：群事件 / 语音播报 / 系统提示 / 回合异常 / 等待确认 统一播报中心 */
/* ⛔ 11-08：改从板块**对外出口**导入（此前直接进子文件 ⇒ `event-broadcast/index.ts` 这个
   公共出入口成了孤儿，而它正是「别处要推一条播报」的唯一入口）。⛔ 别再加回子路径。 */
import { BroadcastCollector, BroadcastHost } from "../event-broadcast";
import { PollBridge } from "../polling";
import { WallpaperLayer } from "../wallpaper";
/* HTML 实时预览（10-18 独立板块）：写 .html ⇒ 自动开右栏浏览器 + 加宽 + 文件变更实时重载。
   ⛔ 只在主窗口挂（独立弹窗没有右栏）；它返回 null，不产生 DOM。 */
import { HtmlPreviewBridge } from "../html-preview";
import { PptPreviewBridge } from "../ppt-preview/PptPreviewBridge";
import { RemoteScreenNotice } from "../../components/RemoteScreenNotice";
import { DevPortBridge } from "../dev-port";
/* OpenFilm Studio → 右栏内置浏览器（10-27）：主进程 open 完广播 studio 事件，这里接管打开。 */
import { OpenfilmBridge } from "../openfilm";
/* 汇总卡 → 右栏「审阅」（10-18 用户对照 Qoder）：点文件行打开右栏审阅页。
   与 HTML 预览桥同款：只在主窗口挂，返回 null。 */
import { TurnReviewBridge } from "../status";
// 10-04 阶段 5 渲染层插槽：插件往界面挂内容的唯一入口（未注册时渲染 null ⇒ DOM 不变）。
import { Slot } from "../../runtime/registry";
import { BossGroupPanel, getBossDirDialogState, getBossThreads, isBossSessionContext, openBossDirDialog, subscribeBossDirDialog, subscribeBossThreads } from "../boss-group-view";
import { activeMembersOf, useGroupMembers } from "../boss-group-view";
import { DeclaredPluginSlots } from "../../runtime/declared-plugin-slots";
import { TeamChatOverlay } from "../harness-team";



/* ⛔ 诊断探针（09-30）：localStorage.officeProbe = "1" 时用**内置假团队**打开像素办公室 ——
   e2e profile 里没有活动专家团（办公室按钮只在选中团队时渲染），真机断言全靠它复现。
   默认关闭、只读、不碰业务数据。 */
/* ⭐ 普通会话打开办公室的哨兵值（10-04 引入；⛔ 10-05 起**定义搬到了 team-office 域**的 barrel）。
   入口已从本文件的浮动按钮挪进 `02-main-stage/01-timeline.tsx` 的右侧轨道 ⇒ 常量只在
   timeline 侧使用（放在本文件会形成 AppView ⇄ timeline 的循环 import）。 */

const OFFICE_PROBE_TEAM = {
  teamId: "__office-probe__",
  displayName: { zh: "诊断用团队", en: "Probe Team" },
  profession: { zh: "诊断", en: "Probe" },
  lead: { id: "probe-lead", name: "执舵", profession: { zh: "统筹", en: "Lead" } },
  members: [0, 1, 2, 3].map((i) => ({
    id: `probe-m${i}`,
    name: ["观澜", "察本", "衡值", "执绳"][i],
    profession: { zh: ["工程", "风控", "行情", "文档"][i], en: "-" },
  })),} as unknown as ExpertTeamConfig;

/* 顶栏标题按**字符数**截断（10-06 夜八轮用户令：「那个会话窗口左上角那个字最多 6 个字，
   其他省略」）：CSS 只能按像素裁，同样 6em 在拉丁文下会放进来十几个字符 —— 按 code point
   截到 6 个，超出补「…」（用展开而非 slice：标题可能含 emoji，slice 会劈开代理对）。
   ⛔ 只在**顶栏**用；侧栏会话行按自己的 ellipsis 显示，别顺手套过去。 */
function truncateThreadTitle(text: string, max = 6): string {
  const value = String(text ?? "");
  const chars = [...value];
  return chars.length > max ? chars.slice(0, max).join("") + "…" : value;
}

/** 应用主视图：装配侧栏 / 主舞台 / 右栏 / 设置 / 浮层，并处理侧栏宽度拖动（只改 `--side-w`，⛔ 不换模板）。 */
export function AppView({ app }: { app: HarnessAppApi }) {

  /* ★ 10-31 用户令：「左侧栏也加一个拖动功能」——拖侧栏右缘改宽度（200–420px），
     localStorage 持久化；折叠 / 窄屏 / 独立弹窗三种状态不响应（那里宽度是布局决定的）。
     ⛔ 只改 CSS 变量 --side-w（grid 用它的那条），不换模板：轨道数不变才能插值动画。 */
  /* 11-17 用户令：「默认宽度降低一点，现在有点太宽」——默认 260 → 236，最小 220。 */
  const SIDEBAR_MIN = 236;
  const SIDEBAR_MAX = 420;
  const SIDEBAR_DEFAULT = 236;
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const stored = Number(localStorage.getItem("sidebar-width"));
      /* 旧默认 260 = 用户从没拖过；看作未设置，跟着新默认走（拖过的自定义宽度保留）。 */
      if (stored === 260) return SIDEBAR_DEFAULT;
      return Number.isFinite(stored) && stored >= SIDEBAR_MIN && stored <= SIDEBAR_MAX ? stored : SIDEBAR_DEFAULT;
    } catch { return SIDEBAR_DEFAULT; }
  });
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const sidebarDragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const beginSidebarResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    sidebarDragRef.current = { startX: event.clientX, startWidth: sidebarWidthRef.current };
    /* ⛔ 落盘用闭包里的最新值：pointermove 里 setState 是异步的，pointerup 紧跟着到的话
       sidebarWidthRef 还停在旧值（实测只存到默认 256），下次启动就"拖了没记住"。 */
    let latestWidth = sidebarWidthRef.current;
    const onMove = (move: PointerEvent) => {
      const drag = sidebarDragRef.current;
      if (!drag) return;
      latestWidth = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(drag.startWidth + (move.clientX - drag.startX))));
      setSidebarWidth(latestWidth);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      try { localStorage.setItem("sidebar-width", String(latestWidth)); } catch { /* 隐私模式 */ }
      sidebarDragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };


  // ↓ useHarnessApp() 暴露的视图接口（751 个名字；与原实现的局部作用域逐个对应）
  const {
    TURNS_PAGE, TURN_WINDOW, accountDraft, accountEditing,
    accountMenuOpen, accountMenuRef, accountMenuSub, accountNameRef,
    activateOfficialProvider, activeMember, activeMemberTeam,
    activeThreadRunning, activeTurnId, activityLabel, adaptiveTone,
    addContextItem, addSkillReference, agentAsk, allModels,
    anchorSpacerRef, appConfirm, appPrompt, appPromptInputRef,
    applyGlobalPermissionMode, applyGroup, applyModelIdInput, applyPendingRestart,
    approvalPolicy, archiveToast, attachSubmenu, attachedFiles,
    attachmentMenuOpen, autoCompactRatio, autoFormVisible, availableContextItems,
    awayFromBottom, backupBusy, batchSetConnectorsEnabled, batchSetMcpServersEnabled,
    batchSetPluginEnabled, batchSetSkillEnabled, bootReady, botBindings,
    botStream, bots,
    browserAuto, browserHome, browserOpenReq, cancelPendingRestart,
    cancelPlanExecution, cancelPromptEnhance, cancelQuote, cancelRateLimitRetry,
    capabilityError, capabilityHint, capabilityRows, changeAdaptiveTone,
    changeApproval, changeDownloadSource, changeEffort, changeHardwareAccel,
    changePermissionMode, changePersonality, changePlugin, changeSandbox,
    channelOnline, checkEngineUpdateNow, chooseFiles, chooseModel,
    chooseTeamCwd, chooseWorkspace, clearSelectedMemory, clearTeamCwd,
    closeTab, clusterSplit, codexIdentity, collapsedSections,
    commandBusy, commandBusyKey, commandDelete, commandEditor,
    commandFilter, commandMatches, commandSearch, compactPendingRef,
    compactSpacerRef, compactToast, composerDomValueRef, composerInputRef,
    composerWrapRef, confirmDeleteCommand, confirmPlanExecution, connectorBatchBusy,
    connectorChecked, connectorDraft, connectorEditorOpen, connectorOAuth,
    connectorSaving, connectorSearch, connectorSecret, connectorStatusBusy,
    connectorTemplateModal, connectorTemplateSaving, connectorTemplateValues, connectorTemplates,
    connectors, connectorsManageOnly, contentTailTarget, contextItems,
    contextOpen, copyImage, copyThreadReferenceId, ctxBtnRef, ctxMenuOpen, ctxMenuStyle, currentModelId,
    currentProvider, customCommands, customDraft, customModel,
    delegatedPopupId, delegatedPopupRun, deleteExpertTeam,
    deleteMemoryGroup, deleteMemoryRecord, deleteQueued, deleteSchedule,
    deleteSubAgent, deleteThreadsByCwd, desktopAuto, devRuntimes,
    dictationBaseRef, diff, dismissEnhanceHint, dismissNotice,
    doneExpanded, downloadSource, duplicateSshEntry, earlierLoadingId,
    editSchedule, editingProvider, effort, emptySshDraft,
    emptySshJump, engineCheck, engineUpdateLog, engineUpdatePercent,
    engineUpdateResult, engineUpdateStageText, engineUpdating, engineVersion,
    enhanceBusy, enhanceHint, executeRateLimitRetry, expandedProjects, expertQuery,
    expertTeamDraft, expertTeamEditorOpen, expertTeamMemberDirect, expertTeamMemberRunning,
    expertTeamRunning, expertTeams, exportSshEntries, exportThreadsBackup,
    exportThreadsMarkdown, fileDraft, fileEditing, filePreview,
    fileTabs, fileTruncated, forgetPendingImport, globalPermApproval,
    goalStatus, goalText, goalsAutoGone, goalsDocked,
    goalsExpanded, goalsOpen, greetSub, greeting,
    groupBusy, handleLogout, hardwareAccel,
    hasEnhanceBackup, helpKey, highlightedFilePath, historyMemberRuns,
    hookBusy, hookPulse, hookTrusting, images,
    importConversationMarkdown, importSkill, importSshEntries, importThreadsBackup,
    infoModal, inlineRename, inlineRenameRef, insertComposerFiles,
    installDevRuntime, installMarketPlugin, installMarketSkill,
    installMcpServer, installedTotalCount, installingMarketPlugin, installingMarketSkill,
    interrupt, interruptedTurns, interrupting, isEmpty,
    jumpToTurnInWindow, keepAwake, lastUsage, latestCompletedTurn,
    lightbox, linkedBusy, listThreads, loadEarlierTurns,
    loadPairStates, loadTree, loading, localSkills,
    makeComposerChip, marketLoading, marketPage, marketPageSize,
    marketPreview, marketSkills, marketTotal, maybeAutoContinueAfterPoll, mcpMarketCategory,
    mcpMarketSearch, mcpOverrides, mcpServerBatchBusy, mcpServerChecked,
    mcpServerSearch, mcpServerStatusBusy, mcpToolPermissions, memories,
    memoryCategory, memoryConfigOpen,
    memoryDistilling, memoryDraft, memoryEnabled, memoryGateway,
    memoryGatewayAction, memoryGroups, memoryGroupsFiltered, memoryLayerDirty,
    memoryLayerDraft, memoryLayerSavedAt, memoryLayerScope, memoryLayers,
    memoryManagementWorkspace, memoryMode, memoryPreview, memoryProjectEnabled,
    memoryProjectMenuOpen, memoryProjectOptions, memoryProjectPickerRef, memoryProjectWorkspace,
    memorySaveCategory, memorySavedAt, memoryStatus, memoryVisibleRecords,
    mergedSkillCatalog, messageHandlers, mobileNav, mobileRemoteOpen,
    modelEditor, modelId, modelSuggestions, narrow,
    notices, onComposerKeyDown, onPromptChange, onTimelineScroll,
    openAppConfirm, openAppPrompt, openEditExpertTeam, openEditSubAgent,
    openFeedbackPage, openFile, openInBrowserPane, openModelEditor,
    openNewExpertTeam, openNewSubAgent, openPanelTab, openThread,
    openaiActiveAcct, optimisticConfirmed, optimisticInput, pairApproved,
    pairCode, pairPending, paletteOpen, paletteQuery,
    paletteSections, paletteTab, panelWidth, pasteImage,
    pasteLongText, pastedText, pending, pendingImportThreads,
    pendingRestart, performEngineUpdateNow, persistCommand, personality,
    pinnedThreads, planArmed, planConfirm, planFeedback,
    planOnceRef, planRunning, planSteps, pluginBatchBusy,
    pluginBusy, pluginChecked, pluginInstall, pluginInstalledOnly,
    pluginMarketCategory, pluginMarketItems, pluginMarketLoading, pluginMarketPage,
    pluginMarketPageSize, pluginMarketSearch, pluginMarketTotal, pluginSearch,
    plusSpinTick, ponytailOn, popoutThreadId, popupRun,
    pptokenCardOff, probeActiveProvider, probeOneModel, probeProvider,
    probingProvider, projectGroups, projectMenu,
    prompt, providerAutoOpenRef, providerStatus, providersList,
    queue, queueDragIndex, quickMenuFlipUp, quickMenuPanelRef,
    quickMenuRef,
    quoteItem, railLastByMember, railRunningByMember, railTeam,
    releaseToUserRef,
    rateLimitRetries, rawOpenFile, readMood, recentCompaction,
    refreshActive, refreshCommands, refreshExpertTeams, refreshMarketSkills,
    refreshPluginsPage, refreshSettingsResources, refreshSubAgents, refreshThreads,
    relaunchCountdown, relayActivate, relayActive, relayBusy,

    remoteQr, remoteUrl, removeConnector, removeContextItem,
    removeLocalSkill, removeProvider, removeSshEntries, renameDraft,
    renderClusterList, reorderQueued, resetExpertTeams, resourceError,
    resourceLoading, restartPending, reviewBusy, reviewReport,
    rightOpen, rightTab, rpaRecipes, rpaRunning,
    runActivity, runMemoryDistill, runPhrase, runPromptEnhance,
    runSchedule, runSlashCommand,
    runtimeInstalling, runtimeModal, runtimePercent, runtimeProgress,
    runtimeSpeed, runtimeStage, sandbox, saveAccountName,
    saveConnector, saveConnectorFromTemplate, saveCustomDraft, saveCustomModel,
    saveExpertTeam, saveFilePreview, saveInlineRename, saveMemoryGateway,
    saveMemoryLayer, saveMemoryRecord, saveModelEditor, saveQueued,
    saveSchedule, saveSshEntry, saveSubAgent, savingFile,
    savingSettings, scheduleDraft, scheduleStatus, scheduleSubmenu,
    scheduleSubmenuClose, scheduledTasks, scrollRef, searchPreview,
    selectedModel, selectedSkills, send, sending, paletteHandlersRef, pendingCommandTextRef,
    serverStatus, setAccountDraft, setAccountEditing, setAccountMenuOpen,
    setAccountMenuSub, setAgentAsk, setAppConfirm,
    setAppPrompt, setArchiveToast, setAttachSubmenu, setAttachmentMenuOpen,
    setAutoCompactRatio, setAutoFormVisible, setBotBinding,
    setBotsPersist, setBrowserDraft, setBrowserHome,
    setChannelOnline, setCommandDelete, setCommandEditor, setCommandFilter,
    setCommandSearch, setCompactEventState, setCompactToast, setConnectorChecked,
    setConnectorDraft, setConnectorEditorOpen, setConnectorEnabled, setConnectorMenuOpen,
    setConnectorOAuth, setConnectorSearch, setConnectorSecret, setConnectorTemplateModal,
    setConnectorTemplateValues, setConnectorsManageOnly, setContextOpen, setCtxMenuOpen, setCustomDraft,
    setDelegatedPopupId, setDoneExpanded, setEditingProvider,
    setExpertQuery, setExpertTeamDraft, setExpertTeamEditorOpen, setFileDraft,
    setFileEditing, setFilePreview, setGoalText, setGoalsDocked,
    setGoalsExpanded, setGoalsOpen, setHelpKey, setHookEnabled,
    setInfoModal, setInlineRename, setKeepAwake, setLightbox,
    setLinkedEnabled, setLocalSkills, setMarketPage, setMarketPreview,
    setMcpMarketCategory, setMcpMarketSearch, setMcpServerChecked, setMcpServerEnabled,
    setMcpServerSearch, setMcpToolPermission, setMemoryCategory, 
    setMemoryConfigOpen, setMemoryDraft, setMemoryEnabled,
    setMemoryGateway, setMemoryLayerDraft, setMemoryLayerScope, setMemoryPreview,
    setMemoryProjectEnabled, setMemoryProjectMenuOpen, setMemoryProjectWorkspace, setMemorySaveCategory,
    setMemoryStatus, setMobileNav, setMobileRemoteOpen, setModelEditor,
    setNotice, setOpenaiActiveAcct, setPairCode, setPairPending,
    setPaletteOpen, setPaletteQuery, setPaletteTab, setPastedText,
    setPending, setPlanArmed, setPlanFeedback, setPluginChecked,
    setPluginEnabled, setPluginInstall, setPluginInstalledOnly, setPluginMarketCategory,
    setPluginMarketPage, setPluginMarketSearch, setPluginSearch, setPlusSpinTick,
    setPptokenCardOff, setProjectMenu, setPrompt,
    setProviderEnabled, setQueueDragIndex, setRemoteDevices, setRemoteQr,
    setRemoteStatus, setRemoteUrl, setRenameDraft, setRightOpen,
    setRightTab, setRpaRecipes, setRpaRunning, setRuntimeModal,
    setScheduleDraft, setScheduledTasks, setSearchPreview, setSelectedSkills,
    setSidebarCollapsed, setSidebarFlyout, setSkillChecked,
    setSettingsOpen, setSettingsPage, setShortcutsOpen, setShowApiKey,

    setSkillHubCategory, setSkillHubFilterCategory, setSkillHubSearch, setSkillInstall,
    setSkillManageSearch, setSkillMenuOpen, setSkillQuery, setSkillRemove,
    setSkillsManageOnly, setSshChecked, setSshDraft, setSshEditorTest,
    setSshExecTarget, setSshFilter, setSshQuery, setSshTerminal,
    setSubAgentDraft, setSubAgentEditorOpen, setTaskList, setTeamHistoryMember,
    setTeamPopupRunId, setTheme, setThreadFileQuery, setUiFont,
    setUiLang, setUiZoom, setUsageStats,
    setUserAvatar, setUsername, setViewTab, setWelcomeCwdMenuOpen,
    setWelcomeScratchDir, settingsContentReady, settingsOpen, settingsPage,
    settingsResources, shellRef, shortcutsOpen, showApiKey,
    showLogin, showToast, sidebarAllCollapsed,

    sidebarCollapsed, sidebarFlyout, skillBatchBusy, skillChecked,
    skillCommandMatches, skillHubCategory, skillHubFilterCategory, skillHubSearch,
    skillInstall, skillManageSearch, skillQuery, skillRemove,
    skillsManageOnly, sshBatchBusy, sshBusyId, sshChecked,
    sshCheckedSet, sshDraft, sshDraftValid, sshEditorTest,
    sshExecTarget, sshFilter, sshQuery, sshSaving,
    sshServers, sshTerminal, sshTestingId, sshToggleChecked,
    sshVisible, startConnectorOAuth, startMemberDirectSession, startNewThread,
    startPanelDrag, startQueued, startReview, startTeamSession,
    stats, stickToBottomRef, stopGoalLoop, stoppedElapsed,
    subAgentDraft, subAgentEditorOpen, subAgentRunning, subAgents,
    submenuFlip, submenuTop, submitPlanFeedback, switchingFading,
    switchingMeta, switchingModel, switchingThreadId, systemEvents,
    targetProviderHint, taskList, teamCwdMap, teamHistoryMember,
    testMemoryGateway, testSshBatch, testSshDraft, testSshEntry,
    theme, thread, threadCacheRef, threadFileCandidates,
    threadFileQuery, threads, threadsLoading, timelineWrapRef,
    toggleAllSidebarSections, toggleBrowserAuto, toggleDesktopAuto, toggleExpertTeamEnabled,
    togglePinned, toggleProjectExpanded, toggleSchedule, toggleSection,
    toggleSkillEnabled, toggleSshBatch, toggleSshEntry, toggleSshFavorite,
    toggleSubAgentEnabled, toggleTreeDir, tokenUsage, toolsStatus,
    topbarActionsNode, treeChildren, treeExpanded, treeLoading,
    treePath, trustAllHooks, turnWindow, turnsCursorRef,
    uiFont, uiLang, uiZoom, uninstallDevRuntime,
    updateBotStream, updateMemoryMode, upstreamRetries, usage, useCommand,
    userAvatar, userDataPath, username, viewTab,
    voiceDictating, waitingForApproval, waitingForInput, welcomeCwdMenuOpen,
    welcomeScratchDir, workspace, workspaceMemoryEnabled,
  } = app;
  /* 办公室成员（10-05 用户报「我调度了一个专家，办公室预览里面没有更新成员」）：
     取本会话派出的**委托登记表**（含已完成），⛔ 不是头像轨的 live 表 ——
     委托跑得极快（真机实测 3.7 秒），用 live 表 / 按 running 过滤 ⇒ 点开办公室时
     人已经"下班"了，办公室里永远是空的。 */
  /* ⛔⛔ 10-26 用户令：「办公室预览图标放这里」（中枢成员轨末位）⇒
     办公室在**中枢会话**里坐的是**群里的人**（第三条来源：专家团 / 普通会话委托 / 群成员）。
     ⛔ 群 id 从 bossThreads 里按 bossThreadId 匹配当前会话（与轨道同一份判定）。 */
  const bossThreadsForDir = useSyncExternalStore(subscribeBossThreads, getBossThreads);
  /* ⛔⛔ 11-01 用户（截图：「名字没同步左侧栏这个会话选项呢，这里还是显示未命名任务」）：
     顶栏和侧栏**必须读同一份名字**。侧栏读别名快照（笔名/改名后的名字），顶栏原来只读
     引擎的 `thread.name` ⇒ 没被 `thread/name/set` 写过名的会话（中枢、调度、存量会话）
     两边必然不一致。⇒ 顶栏也先读别名快照，取不到才回落引擎名。 */
  const aliasSnapForTitle = useSyncExternalStore(subscribeAliases, getAliasState);
  const headerAlias = aliasLabelOf(aliasSnapForTitle, thread?.id ?? "");
  const bossDirState = useSyncExternalStore(subscribeBossDirDialog, getBossDirDialogState);
  /* 11-27 用户令：「放大要能整个侧边栏覆盖主对话框」—— 开关状态在右栏标签条上，
     布局属于壳 ⇒ 这里读同一个 store，把 `--right-w` 写成「除侧栏与 1px 分隔外的全部宽度」。 */
  const panelMax = useSyncExternalStore(subscribePanelMaximized, getPanelMaximized, getPanelMaximized);
  /* ⛔ 右栏一关就退出放大态：否则 store 停在 true，主区被藏、右栏又不在 ⇒ 整片空白（11-27 事故）。
     放在壳上而不是只靠右栏组件里的 effect —— 组件卸载/未挂载时那条就没人执行了。 */
  useEffect(() => {
    if (!rightOpen && panelMax) setPanelMaximized(false);
  }, [rightOpen, panelMax]);
  const bossDirContext = isBossSessionContext(bossThreadsForDir, thread?.id);
  const officeBossGroupId = useMemo(() => {
    if (!thread?.id) return "";
    const hit = (bossThreadsForDir.groups ?? []).find((g: any) => String(g?.bossThreadId ?? "") === String(thread?.id));
    return String(hit?.id ?? "");
  }, [bossThreadsForDir.groups, thread?.id]);
  const officeGroupMembers = useGroupMembers(officeBossGroupId);
  /* ⛔ 办公室只坐在群的人（10-27：已移出的不派工位）。useMemo 保住数组身份 ——
     办公室的坐席表是 memo 出来的，每次渲染都换新数组会让它整份重算。 */
  const officeGroupMembersActive = useMemo(
    () => activeMembersOf(officeGroupMembers.snapshot.members),
    [officeGroupMembers.snapshot.members],
  );

  /* ⛔⛔ 11-26：任何地方请求「把图片放到画布」都顺手把右栏开到画布页 ——
     菜单有好几份（全局那份有 openCanvas 回调，附件卡那份在 shared 里拿不到 app），
     与其每份各接一次开栏，不如在这里订阅一次：谁发请求谁就自动带着开栏。 */
  useEffect(() => subscribeCanvasImage(() => { app.setRightTab("canvas"); app.setRightOpen(true); }), [app]);
  /* 11-18：自媒体工作台的「成稿出口」把提示词推过来 ⇒ 填进输入框（⛔ 不自动发送）。
     订阅只挂一次；setPrompt 来自 bag（与设计库/组件库的 onHandoff 同一条路）。 */
  const [incoming, setIncoming] = useState<{ text: string; threadId?: string } | null>(null);
  useEffect(() => {
    const off = window.codex.onAppPrefill?.((payload) => {
      const text = String(payload?.text ?? "");
      if (!text) return;
      if (app.promptRef.current) setIncoming({ text, threadId: app.threadRef.current?.id });
      else app.setPrompt(text);
    });
    return () => { off?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const officeDelegates = Object.values(app.delegateRecords)
    .filter((record) => record.originThreadId === thread?.id && !record.archived)
    .sort((a, b) => a.startedAt - b.startedAt);
  /* ⛔⛔ 顶栏那个「项目地址」= **本会话自己的目录**，⛔ 不是全局 `workspace`。
     10-25 用户实测：「你就是没选地址，他左上角也自动抓到了地址，项目地址这个，你还是要修一下，从根上」
     —— 刚点开一条新指挥中枢、一个字都没发、地址一个都没选，左上角却显示别的会话的 `D:\测试`。
     根因不在显示，在**取值口径**：`workspace` 是「下一个新会话打算用哪个目录」的全局记忆，
     它从来不是「当前这条会话的事实」；只要有人（普通会话 /指挥中枢）选过目录，它就一直挂着，
     于是任何还没选地址的界面都会**借用别人的目录**（这就是用户反复说的「串项」）。
     ⇒ 口径改成：指挥中枢取自己那份（已建会话用 `thread.cwd`；还没建会话用建档前暂存的
       `pendingDir`，两者都没有就是空 ⇒ 显示「尚未选择项目地址」）；
       普通会话维持原样（它们的 workspace 语义就是全局记忆，行为不变）。 */
    const topbarDir = bossDirContext
    ? (thread?.cwd || (thread?.id ? bossDirState.dirByThread?.[thread.id] : bossDirState.pendingDir) || "")
    : (workspace || "");
  /* ⛔ 工作区菜单里那行「选择…目录」的**可用性**（⛔ 不是为了好看，是为了不出现「点了没反应」）：
    指挥中枢一旦已经有自己的地址，**改不了** —— 引擎是用这个 cwd 起的会话，
     再选一次只会写进 dirByThread[已存在的会话]（没有任何读取方，见 part08/01-seg 的
     `sessionCwd`：它只在**建会话那一次**取值）⇒ 菜单项照旧显示就等于骗人。
     ⇒中枢上下文里：没地址才给「选择项目地址」；已有地址就收起这一项（地址只读回显仍在）。 */
  const canPickDir = !bossDirContext || !topbarDir;
  const pickDirLabel = bossDirContext ? "选择项目地址" : topbarDir ? "选择其他目录…" : "选择工作区目录";

  /* ⛔⛔ 11-06 用户：「模型也是死的，一点联动性都没有」「没有运行状态停止按钮很烦，
     一直刷那个提醒」。群聊是独立板块、⛔ 不摸全局 bag，所以由这里把两个渲染层真相
     **单向注入**纯模块（只写不读，不产生循环依赖）：
       ① 当前生效模型 = 主对话模型选择器此刻的 modelId ⇒ 群聊「跟随全局」实时联动，
          且派活时显式下发（覆盖复用子会话里那个旧模型）；
       ② 取消限流重试的能力 ⇒ 群聊「停止」能真掐断后台重试链，而不是只发引擎中断。 */
  useEffect(() => {
    setActiveModel(modelId, modelName(modelId || ""));
  }, [modelId]);
  useEffect(() => registerRateLimitCancel(
    (threadId: string, silent?: boolean) => cancelRateLimitRetry(threadId, silent),
  ), [cancelRateLimitRetry]);

  /* 11-11 用户令：「所有的小窗口就近弹、哪里点击就在哪里、带归属箭头」。
     打开那一刻取走锚点并冻结形态（有锚点 → 气泡，否则居中模态）；⛔ 不逐次渲染重新取。 */
  const promptHostRef = useRef<{ for: unknown; anchor: DialogAnchor | null }>({ for: null, anchor: null });
  const confirmHostRef = useRef<{ for: unknown; anchor: DialogAnchor | null }>({ for: null, anchor: null });
  if (appPrompt && promptHostRef.current.for !== appPrompt) promptHostRef.current = { for: appPrompt, anchor: takeDialogAnchor() ?? activeDialogAnchor() };
  if (!appPrompt && promptHostRef.current.for) promptHostRef.current = { for: null, anchor: null };
  if (appConfirm && confirmHostRef.current.for !== appConfirm) confirmHostRef.current = { for: appConfirm, anchor: takeDialogAnchor() ?? activeDialogAnchor() };
  if (!appConfirm && confirmHostRef.current.for) confirmHostRef.current = { for: null, anchor: null };
  const promptAnchor = promptHostRef.current.anchor;
  const confirmAnchor = confirmHostRef.current.anchor;

  /* 可交互卡片（OpenUI Lang）的动作桥：@ToAssistant 点击后要把文案（+表单值）发回当前会话。
     卡片渲染在 Markdown 深处、拿不到 bag ⇒ 从这里注入 sendPrefilled；用 ref 接最新函数，
     context 值只建一次，避免 AppView 每次渲染都让卡片白重渲。 */
  const openUiSendRef = useRef(app.sendPrefilled);
  useEffect(() => { openUiSendRef.current = app.sendPrefilled; }, [app.sendPrefilled]);
  const openUiHost = useMemo(() => ({ sendToAssistant: (text: string) => openUiSendRef.current({ text }) }), []);

  return (
    // 设置页的「?」要能打开完整帮助弹窗（气泡里的「查看完整帮助」）：用 context 注入 setHelpKey。
    // 不走逐页 prop —— 二十多个设置页头部每处都传一遍回调，漏传的那个会静默点不开。
    <HelpOpenContext.Provider value={setHelpKey}>
    <OpenUiHostProvider value={openUiHost}>
    <div
      ref={shellRef}
      className={`app-shell ${rightOpen ? "with-context" : ""} ${sidebarCollapsed ? "side-collapsed" : ""} ${narrow ? "narrow" : ""} ${popoutThreadId ? "popout-shell" : ""}`}
      data-thread-id={thread?.id ?? ""}
      // 右侧上下文面板（10-31 抽屉化）：**不再 inline 写列模板** —— 模板由 CSS 恒定为
      // 4 条轨道（popout 3 条），这里只给面板宽度变量，`--right-w` 才能在 0 ↔ 面板宽之间插值。
      // ⛔ 别退回"开右栏才 inline 换模板"：轨道数变了不能插值，面板与主区一起瞬移。
      style={{
        "--panel-w": `${panelWidth}px`,
        /* 拖动改的侧栏宽度：只在展开态下写（折叠 / 窄屏 / 独立窗口由布局决定） */
        ...(!sidebarCollapsed && !narrow && !popoutThreadId ? { "--side-w": `${sidebarWidth}px` } : {}),
      } as CSSProperties}
    >
      {/* ★ 10-31 用户令：侧栏右缘可拖动改宽度（折叠 / 窄屏 / 独立窗口不出现） */}
      {!sidebarCollapsed && !narrow && !popoutThreadId && (
        <div className="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="拖动调整侧栏宽度"
          title="拖动调整侧栏宽度（双击恢复默认）"
          onPointerDown={beginSidebarResize}
          onDoubleClick={() => { setSidebarWidth(SIDEBAR_DEFAULT); try { localStorage.setItem("sidebar-width", String(SIDEBAR_DEFAULT)); } catch { /* 隐私模式 */ } }} />
      )}
      {/* 顶部外圈拖拽条（10-31 用户：「上面外面那一圈不能动」）——
          外圈 6px 缝是 app-shell 各卡片 margin 让出来的背景区，它既不是 drag 也不是 no-drag
          ⇒ 鼠标落在最上面那条缝上拖不动窗口。这里铺一条 fixed 的 drag 条补上。
          ⛔ 高度必须 = 顶栏 margin-top（6px），高一点会咬进顶栏、把图标行的点击吃掉。
          ⛔ 原生窗口钮是 overlay、层级高于页面，不受这条遮挡。 */}
      <div className="shell-drag-top" aria-hidden />
      {/* 壁纸层（wallpaper 域）：app-shell 首子元素 + isolation 堆叠上下文，负 z 层透出在
          全应用表面（侧栏/聊天/输入框周边）之下、内容之上；用户关掉时不在 DOM。 */}
      <WallpaperLayer />
      {!popoutThreadId && <HtmlPreviewBridge app={app} />}
      {/* 11-24：模型调 slide_show 时把幻灯片推到右栏页签（可随时叉掉）。
          ⛔ 带上 threadId：deck 按会话归属，后台会话的稿子不许抢这一栏。 */}
      {!popoutThreadId && (
        <PptPreviewBridge
          app={{
            workspace: app.workspace,
            threadId: thread?.id ?? "",
            openInBrowserPane: app.openInBrowserPane,
            setPanelWidth: app.setPanelWidth,
            panelWidth: app.panelWidth,
          }}
        />
      )}
      {/* 本机测试端口（10-29）：当前会话命令输出里出现带端口的 localhost ⇒ 自动开右栏浏览器 + 加宽 */}
      {!popoutThreadId && <DevPortBridge app={app} threadId={thread?.id ?? ""} />}
      {/* 11-28：影片剪辑改右栏「影片剪辑」页 —— 桥只写 store + 请宿主切页，不再自动弹独立窗口 */}
      <OpenfilmBridge app={{ openInBrowserPane: app.openInBrowserPane, setNotice: app.setNotice }} onOpen={() => app.openPanelTab("film", "影片剪辑")} />
      {!popoutThreadId && <CloudAccountSyncBridge />}
      {!popoutThreadId && <RightFileBridge app={app} />}
      {/* 12-26：CLI 智能体 → 渲染层专用工具的桥（slide_show / frontend_get_doc / frontend_apply_doc / open_in_codex）。 */}
      <CliHostToolBridge app={app} />
      <FileContextMenuHost openCanvas={() => { app.setRightTab("canvas"); app.setRightOpen(true); }} />
      {/* 12-13：链接右键菜单（右栏打开 / 系统浏览器 / 复制链接 / 复制文字）—— 与文件菜单同一点挂载。 */}
      <LinkContextMenuHost openBrowser={app.openInBrowserPane} />
      {/* 11-26 用户令：「codex 调用画布工作流就绿灯自动展开，在这里同步展示」。
          ⛔ 宽度只在过窄时放宽（308px 下画布卡片挤成一列），用户之后可用标签条上的缩放按钮改。 */}
      {!popoutThreadId && (
        <CanvasActivityBridge openCanvas={() => {
          app.setRightOpen(true);
          app.setRightTab("canvas");
          if (app.panelWidth < 420) app.setPanelWidth(420);
        }} />
      )}
      {!popoutThreadId && <RemoteAskBridge agentAsk={agentAsk} setAgentAsk={setAgentAsk} />}
      {!popoutThreadId && <TurnReviewBridge onOpen={() => {
        app.setRightOpen(true);
        app.setRightTab("turn-review");
        /* Qoder 同款：审阅面板要能放下文件清单 + diff，太窄会一直横向滚动。 */
        const target = Math.min(560, Math.max(360, Math.round(window.innerWidth * 0.42)));
        if (app.panelWidth < target) app.setPanelWidth(target);
      }} />}
      {/* 思考浮窗宿主（10-06 夜，用户实测「办公室预览被运行中的思考板块盖住」）：思考浮窗原来
          portal 到 body、以 z-index:8 参加**根层**竞争 —— 而 app-shell 是 isolation 层，壳内
          一切 z（办公室 400、设置 80~97、画布 90）都只在壳内比较 ⇒ 全被外面那个 8 压住。
          修法：浮窗改 portal 到**壳内这个宿主**（60 档：高于消息流 <30、低于设置页/画布/整屏浮层）。
          ⛔ 必须挂在壳根（壁纸层旁），不许塞进任何回合卡里 —— .turn-group 上有恒等 transform
          （containing block），fixed 会当场退化（同本轮审查弹窗事故）。 */}
      <div className="reasoning-float-host" aria-hidden />
      {/* 手机看屏的桌面提示（11-06 P1）：手机开始取帧就常驻一条，带「停止查看」 */}
      {!popoutThreadId && <RemoteScreenNotice />}
      {!popoutThreadId && sidebarCollapsed && <div className="sidebar-hotzone" aria-hidden onMouseEnter={() => setSidebarFlyout(true)} />}
        <header className="topbar">
        {sidebarCollapsed && !narrow && <button className="icon-button sidebar-reveal ic-blue" title="展开侧边栏" onClick={() => { setSidebarCollapsed(false); setSidebarFlyout(false); localStorage.setItem("sidebar-collapsed", "false"); }}><Menu size={18} /></button>}
        <button className="icon-button mobile-menu ic-blue" title="打开导航" onClick={() => setMobileNav(!mobileNav)}><Menu size={18} /></button>
        <div className={`task-title ${activeThreadRunning ? "running" : "ready"}`}>
          {/* 工作区上下文（📁）：10-06 夜七轮从右侧操作簇挪到**标题最前**（用户：「把文件图标放到最前面」，
              截图圈的就是右簇那个 📁）。点击开菜单 = 选择/切换工作区目录；窄屏（≤760px）隐藏规则
              见 09-settings-workspace-memory.css；守卫【250】的覆盖率清单跟着本位置走。 */}
          <div className="ctx-picker">
            <button ref={ctxBtnRef} className="icon-button tb-workspace ic-amber" disabled={activeThreadRunning} title={activeThreadRunning ? "本轮运行中，项目地址不可切换（结束后恢复）" : "工作区上下文（当前会话使用的项目目录）"} onClick={() => setCtxMenuOpen((current) => !current)}><FolderOpen size={16} /></button>
            {ctxMenuOpen && (
              /* ⛔ 不渲染 menu-backdrop（10-06 夜八轮用户实测「点图标都不会自动消失、其他地方
                 点不了」）：全屏遮罩挂在顶栏拖拽区子树里，真实鼠标点击被 OS 吞成拖窗口 ⇒ 点击
                 关不掉、还把整个视口圈成拖拽区。关闭改走 part09 的「window mousedown 判外部」
                 （非阻塞：点图标一次就关闭且图标照常生效）+ Esc，⛔ 别把遮罩加回来。 */
              createPortal(
                <div className="task-menu ctx-menu ctx-menu-fixed" role="menu" style={ctxMenuStyle}>
                  {/* 「打开项目地址」（10-06 夜八轮，用户点名加）：目录走 shellReveal = shell.openPath
                      在文件管理器里打开（shell-ipc 对目录的既定行为；工作区在可信根内，主进程放行）。 */}
                  {topbarDir && <button onClick={() => { setCtxMenuOpen(false); void window.codex.shellReveal(topbarDir); }}><FolderOpen size={14} /><span>打开项目地址</span></button>}
                  {canPickDir && <button onClick={() => { setCtxMenuOpen(false); if (bossDirContext) openBossDirDialog(); else void chooseWorkspace(); }}><FolderOpen size={14} />{pickDirLabel}</button>}
                  {topbarDir && <button onClick={() => setCtxMenuOpen(false)}><FolderOpen size={14} /><span className="ctx-current-name">资源管理器 · {basename(topbarDir)}</span><Check size={14} className="ctx-check" /></button>}
                </div>,
                document.body,
              )
            )}
          </div>
          {inlineRename ? <input ref={inlineRenameRef} value={renameDraft} aria-label="任务名称" onChange={(event) => setRenameDraft(event.target.value)} onBlur={saveInlineRename} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); saveInlineRename(); } if (event.key === "Escape") { event.preventDefault(); setInlineRename(false); } }} /> : <strong title="双击改名字" onDoubleClick={() => { if (!thread) return; setRenameDraft(headerAlias || cleanThreadDisplayTitle(thread.name, { preview: thread.preview })); setInlineRename(true); queueMicrotask(() => { inlineRenameRef.current?.focus(); inlineRenameRef.current?.select(); }); }}>{truncateThreadTitle(headerAlias || cleanThreadDisplayTitle(thread?.name, { preview: thread?.preview, fallback: cleanThreadDisplayTitle(switchingMeta?.name, { preview: switchingMeta?.preview, fallback: "新任务" }) }))}</strong>}
          {/* ⛔ 读 `topbarDir`（本会话自己的目录），⛔ 不是全局 `workspace`：否则没选地址的
             指挥中枢会显示成别的会话的项目（用户实测「没选地址，左上角也自动抓到了地址」）。 */}
          <span>{topbarDir || (bossDirContext ? "尚未选择项目地址" : "尚未选择工作区")}</span>
          {subAgentRunning && <span className="subagent-badge" title={`子智能体「${subAgentRunning}」执行中`}><Bot size={13} className="subagent-pulse" /><em>{subAgentRunning}</em><i>执行中</i></span>}
        </div>
        <div className="topbar-actions">{topbarActionsNode}</div>
        {/* 10-04 渲染层插槽：插件可往标题栏右侧挂按钮（标题栏是 titleBarOverlay 的绘制区，
            插件按钮会落进窗口拖拽区右侧，不影响拖动）。守卫【268】盯它有真实消费点。 */}
        <Slot id="topbar.end" loader={() => import("../../runtime/plugin-slots")} />
      </header>
      {/* ⛔ 10-31 审查修正：自绘窗口钮**不在这里** —— 它挂在 main.tsx 的 ErrorBoundary
          **外面**。放壳里的话，一旦渲染层抛错（如 #310），错误边界把整棵树换成错误卡片，
          窗口钮跟着消失 ⇒ 用户连关窗口都点不到（原生窗框时代不存在这个问题）。 */}
      <AppViewSidebarShell app={app} onOpenSettings={(page) => { setSearchPreview(null); setSettingsPage(page as SettingsPage); setSettingsOpen(true); }} />
      {popoutThreadId && <div className="" aria-hidden />}

      <AppViewMainStage app={app} />

      {/* 分隔条**常驻**（10-31 抽屉化）：关右栏时它只淡出（pointer-events: none），
          不卸载 —— 卸载会让那条 1px 线跟着面板一起"啪"地消失。 */}
      <div className="panel-divider" data-state={rightOpen ? "open" : "closed"} onMouseDown={startPanelDrag} />

      <AppViewReviewPanel app={app} />

      {paletteOpen && <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaletteOpen(false); }}>
        <div className="palette">
          <div className="palette-input"><Search size={14} /><input autoFocus value={paletteQuery} onChange={(event) => setPaletteQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setPaletteOpen(false); if (event.key === "Enter") (document.querySelector(".palette-row") as HTMLElement | null)?.click(); }} placeholder="搜索操作、任务或文件" /></div>
          <div className="palette-tabs">
            {[["all", "全部", LayoutGrid], ["ops", "操作", Wrench], ["tasks", "任务", MessageSquare], ["files", "文件", FolderOpen]].map(([key, label, Icon]: any) => <button key={key} className={paletteTab === key ? "active" : ""} onClick={() => setPaletteTab(key)}><Icon size={12} />{label}</button>)}
          </div>
          {paletteSections.map((section) => <div key={section.group}>
            <div className="palette-section">{section.group}</div>
            {section.rows.map((row: any) => { const Icon = row.icon; return (
              <button className="palette-row" key={row.label} onClick={() => { setPaletteOpen(false); row.run(); }}>
                <Icon size={14} />
                <span className="palette-label">{row.label}</span>
                {row.shortcut && <kbd>{hk(row.shortcut)}</kbd>}
              </button>
            ); })}
          </div>)}
          {!paletteSections.length && <div className="switcher-empty">没有匹配的结果</div>}
        </div>
      </div>}
      {/* 10-04 渲染层插槽：全局浮层出口。插件要挂「不依附任何页面」的浮层
      （确认框 / 托盘气泡 / 全局进度）挂这里 —— 页面级插槽只活在那个页面的渲染树里。 */}
      <Slot id="overlay.root" />
      {/* 10-04 B 档：声明式插件的注册器。常驻在这里（不需要被哪个页面加载），
          它自己渲染 null，只把「用户目录里的 JSON 清单」注册进各个插槽。
          ⛔ 与 plugin-slots.tsx 那个自检出口不同：这个有真实消费者（用户能放 JSON 进来）。 */}
      <DeclaredPluginSlots />
      <AppViewRemoteApproval app={app} />
{/* 12-26：机器人连接管理已从远控面板迁入「设置 → 智能体管理」的机器人连接弹窗（原旧面板组件已删除）。 */}
{/* 更新到新版本后的「新功能介绍」（whats-new 域）：自包含，该不该弹由主进程判定 ⇒
    这里**无条件挂载**、组件自己决定画不画。⛔ 别在 AppView 里再判一次版本（判定只能一处）。 */}
      <WhatsNewDialog />
<AppViewTaskComposer app={app} />
      {appPrompt && (promptAnchor ? (
        <AnchoredDialogCard anchor={promptAnchor} ariaLabel={appPrompt.title} onClose={() => { appPrompt.resolve(null); setAppPrompt(null); }}>
          <div className="dialog-anchor-head"><PenLine size={15} /><strong>{appPrompt.title}</strong></div>
          <form className="agent-ask-free app-prompt-form" onSubmit={(e) => { e.preventDefault(); const input = e.currentTarget.elements.namedItem("promptText") as HTMLInputElement | HTMLTextAreaElement; appPrompt.resolve(input.value); setAppPrompt(null); }}>
            {appPrompt.multiline
              ? <textarea ref={(node) => { appPromptInputRef.current = node; }} name="promptText" rows={5} defaultValue={appPrompt.value} />
              : <input ref={(node) => { appPromptInputRef.current = node; }} name="promptText" defaultValue={appPrompt.value} />}
            <div className="app-prompt-actions">
              <button type="button" className="secondary-setting" onClick={() => { appPrompt.resolve(null); setAppPrompt(null); }}>取消</button>
              <button type="submit" className="primary-setting"><Check size={14} />确定</button>
            </div>
          </form>
        </AnchoredDialogCard>
      ) : (
        <div className="modal-backdrop agent-ask-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { appPrompt.resolve(null); setAppPrompt(null); } }}>
          <div className="agent-ask-card" role="dialog" aria-modal="true" aria-label={appPrompt.title}>
            <header><PenLine size={16} /><strong>{appPrompt.title}</strong></header>
            <form className="agent-ask-free app-prompt-form" onSubmit={(e) => { e.preventDefault(); const input = e.currentTarget.elements.namedItem("promptText") as HTMLInputElement | HTMLTextAreaElement; appPrompt.resolve(input.value); setAppPrompt(null); }}>
              {appPrompt.multiline
                ? <textarea ref={(node) => { appPromptInputRef.current = node; }} name="promptText" rows={6} defaultValue={appPrompt.value} />
                : <input ref={(node) => { appPromptInputRef.current = node; }} name="promptText" defaultValue={appPrompt.value} />}
              <div className="app-prompt-actions">
                <button type="button" className="secondary-setting" onClick={() => { appPrompt.resolve(null); setAppPrompt(null); }}>取消</button>
                <button type="submit" className="primary-setting"><Check size={14} />确定</button>
              </div>
            </form>
          </div>
        </div>
      ))}
      {incoming && incoming.threadId === thread?.id && <SettingsDialog title="工作台内容已送达" hint="当前输入框已有草稿" size="sm" onClose={() => setIncoming(null)}>
        <div className="settings-heading-actions">
          <button className="secondary-setting" onClick={() => setIncoming(null)}>保留原稿</button>
          <button className="secondary-setting" onClick={() => { setPrompt(incoming.text); setIncoming(null); }}>替换草稿</button>
          <button className="primary-setting" onClick={() => { setPrompt((draft) => draft ? `${draft}\n\n${incoming.text}` : incoming.text); setIncoming(null); }}>追加到草稿</button>
        </div>
      </SettingsDialog>}
      {appConfirm && (confirmAnchor ? (
        <AnchoredDialogCard anchor={confirmAnchor} ariaLabel={appConfirm.title} onClose={() => { appConfirm.resolve(false); setAppConfirm(null); }}>
          <div className="dialog-anchor-head"><Trash2 size={15} /><strong>{appConfirm.title}</strong></div>
          <p className="dialog-anchor-text">{appConfirm.text}</p>
          <div className="app-prompt-actions">
            <button type="button" className="secondary-setting" onClick={() => { appConfirm.resolve(false); setAppConfirm(null); }}>取消</button>
            <button type="button" className="danger primary-setting" onClick={() => { appConfirm.resolve(true); setAppConfirm(null); }}>{appConfirm.confirmLabel}</button>
          </div>
        </AnchoredDialogCard>
      ) : (
        <div className="modal-backdrop agent-ask-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { appConfirm.resolve(false); setAppConfirm(null); } }}>
          <div className="agent-ask-card app-confirm-card" role="dialog" aria-modal="true" aria-label={appConfirm.title}>
            <header><Trash2 size={16} /><strong>{appConfirm.title}</strong></header>
            <p>{appConfirm.text}</p>
            <div className="app-prompt-actions">
              <button type="button" className="secondary-setting" onClick={() => { appConfirm.resolve(false); setAppConfirm(null); }}>取消</button>
              <button type="button" className="danger primary-setting" onClick={() => { appConfirm.resolve(true); setAppConfirm(null); }}>{appConfirm.confirmLabel}</button>
            </div>
          </div>
        </div>
      ))}
      {memoryPreview && <div className="modal-backdrop agent-ask-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setMemoryPreview(null); }}>
        <div className="agent-ask-card memory-preview-card" role="dialog" aria-modal="true" aria-label="记忆全文">
          <header>
            <span className="memory-category-pill">{memoryPreview.category}</span>
            <strong>记忆全文</strong>
            <button className="icon-button relay-modal-close" title="关闭" onClick={() => setMemoryPreview(null)}><X size={16} /></button>
          </header>
          <div className="memory-preview-body">{memoryPreview.content}</div>
          <small>
            {memoryPreview.sourceThreadId ? `来源 ${memoryPreview.sourceThreadId.slice(0, 8)}` : "手动保存"} · 保存于 {new Date(memoryPreview.updatedAt ?? Date.now()).toLocaleString("zh-CN")}
            {memoryPreview.sourceThreadId && <button className="memory-preview-open" title="跳转到这条记忆来源的会话" onClick={() => { setMemoryPreview(null); void openThread(memoryPreview.sourceThreadId!); }}><MessageSquare size={11} />打开源会话</button>}
          </small>
        </div>
      </div>}
      {/* ⛔⛔ 11-29 用户三次反馈「会话全文弹窗在项目弹窗下面」—— 前两次只调层级/套遮罩都无效。
          根因是**结构性的**：这个预览渲染在 AppView 内、设置弹窗（.modal-backdrop 400）之后，
          同层按 DOM 顺序就被压住；而设置面板的祖先链里有 transform/contain，`position: fixed`
          也会被改写成相对祖先定位（AppSelect.tsx:13 记过同一条）。
          ⇒ 最终修法 = **createPortal 到 document.body**：物理上脱离所有弹窗的 DOM 树与祖先变换，
            再叠 agent-ask-backdrop(950) 压过设置弹窗(400)。⛔ 别再改回原位渲染。 */}
      {searchPreview && createPortal(
        <div
          className="modal-backdrop agent-ask-backdrop"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setSearchPreview(null); }}
        >
          <SearchPreviewModal
            target={searchPreview}
            /* ⛔ 写成块体而不是 `=> setSearchPreview(null)`：后者的结尾是「右括号紧跟右花括号」，
               守卫 11e 用 indexOf 找那个两字符序列来判定 portal 的结束点，会被它提前截断
               （截断后看不到末尾的 document.body ⇒ 误报 ctx-menu 未 portal）。
               ⛔ 注释里也**不要**写出那个两字符序列，守卫是纯文本匹配，注释同样会被算进去。 */
            onClose={() => { setSearchPreview(null); }}
            onOpenThread={(id) => { setSearchPreview(null); setSettingsOpen(false); void openThread(id); }}
            onOpenSettings={(page) => { setSearchPreview(null); setSettingsPage(page as SettingsPage); }}
            onCopyThreadId={(id) => { void copyThreadReferenceId({ id }); }}
          />
        </div>,
        document.body,
      )}
      <AppViewSettingsSheet app={app} />
      {/* 群聊（10-05）：独立板块的全屏壳，开关在板块自己的 store 里 */}
      <TeamChatOverlay
        /* 11-07 用户令「输入框侧边粗条同步」：群输入框左侧的 ComposerRail 需要宿主 app。 */
        app={app}
        /* ⛔ 11-07 用户令「正反向联动做好一点」：群消息的「来源」要真能打开那条会话
           （以前只能复制 id）⇒ 宿主把 openThread 传下去（浮层自己负责关闭）。 */
        onOpenThread={(id) => void openThread(id)}
        onOpenModelSettings={() => {
          /* 与主对话模型下拉末尾的「更多设置…」同款：打开 设置 → 模型，并直接编辑当前模型。 */
          setSettingsPage("model");
          setSettingsOpen(true);
          const live = customModel?.models?.find((m) => m.id === customModel?.model);
          if (live) openModelEditor(live);
        }}
      />
      {/* 登录后的一次性新人配置引导：只有完全没配置过的新 profile 会弹；完成后不再出现。 */}
      <ProfileOnboardingWizard
        install={app.installDevRuntime}
        onExpert={({ team, member }) => app.startMemberDirectSession(team, member)}
        onStart={async (target) => {
          if (target === "media-desk") { if (!(await window.codex.mediaDeskPopout()).ok) throw new Error("工作台未能打开"); return; }
          setSettingsPage(target);
          setSettingsOpen(true);
        }}
        onNotice={showToast}
        onUserAvatar={(avatar) => setUserAvatar(avatar)}
        onApplied={(cfg) => {
          if (cfg.nickname) setUsername(cfg.nickname);
          /* 引导里选的「务实 / 友好 / 默认」要同步到账户级回复风格；用户中心的风格胶囊读的是这个状态。 */
          if (cfg.replyStyle !== undefined) changePersonality(cfg.replyStyle === "友好" ? "friendly" : cfg.replyStyle === "务实" ? "pragmatic" : "none");
          app.setIdentityGreeted(true);
        }}
      />
      {/* 专家团像素办公室（v19）：成员流转轨「办公室」按钮进入。数据面 = teams + railRuns 的
          运行态（引擎事件流归约），无新 IPC；交互只有「点角色 → 打开该成员会话」。 */}
      {/* ⭐ 入口位置（10-05 用户定稿）：**专家团会话** = 成员流转轨末位节点；
          **普通会话** = 调度头像轨末位节点。两处共用 `OfficeRailNode`（`02-rails.tsx`），
          位置/图标一致 —— 原来普通会话那个"左下角浮动胶囊"（`.office-entry-btn`）已整体删除。
          ⛔ 别再把入口挂回 AppView：浮层开在这里，但**开浮层的按钮属于轨道**（轨道在 timeline 里）。 */}
      <TeamOfficePreview
        teamId={app.companyPreviewTeamId}
        onClose={() => app.setCompanyPreviewTeamId(null)}
        teams={app.expertTeams}
        runningByMember={app.railRunningByMember}
        lastByMember={app.railLastByMember}
        /* 普通会话也能开办公室 —— 传本会话派出的子会话（**委托登记表**，含已完成的，
           见文件上方 `officeDelegates` 的由来）。 */
        delegatedRuns={officeDelegates}
        /* ⛔ 中枢会话：办公室坐的是**群里的人**（正在干活的敲键盘，其余待机）。
           ⛔ 10-27 用户实测「办公室还显示已删除的员工」⇒ 快照里带 removed（成员面板要单列），
              办公室只坐在群的人 ⇒ 在**传参这一处**用共享口径过滤（team-office 域不认识群成员语义）。 */
        groupMembers={officeGroupMembersActive}
        /* ⭐ 「我」的工位（10-05 晚）：非专家团模式下把**本会话自己**也放进办公室 ——
           否则本会话的事件（对话框里那些工具步骤）没有任何显示器可演，
           "所有事件接入显示器"就只兑现了一半。 */
        self={thread ? { threadId: thread.id, name: String(thread.name ?? ""), running: Boolean(app.sending || app.activeTurnId) } : null}
        openThread={(threadId) => void openThread(threadId)}
      />
      {typeof localStorage !== "undefined" && localStorage.getItem("officeProbe") === "1" && (
        <TeamOfficePreview
          teamId="__office-probe__"
          onClose={() => { try { localStorage.removeItem("officeProbe"); } catch { /* 忽略 */ } }}
          teams={[OFFICE_PROBE_TEAM]}
          runningByMember={{ "probe-m1": { runId: "p1", leadThreadId: "", teamId: "__office-probe__", memberId: "probe-m1", memberName: "察本", profession: "风控", role: "member", memberThreadId: "", query: "", output: "", status: "running", startedAt: 0 } }}
          lastByMember={{}}
          openThread={() => { /* 探针不跳会话 */ }}
        />
      )}
      {/* ⛔ 11-28 用户令：两个画布不再保留独立界面，全部统一在侧边栏中展示 ——
          这里原来还有一份整屏 overlay 实例（开关 dramaCanvasOpen）；已删，画布只在右栏「画布」页
          渲染（03-review-panel 的 variant="inline"），它的三个闭环回调也一并搬了过去。 */}
      {/* 前端开发（10-05，嵌 m3e-canvas；两轮改名：界面草图 → 手机前端UI → 前端开发）：与画布同档的整屏浮层，从侧栏「···更多」开。
          「交给 Codex 实现」走的是画布那条已验证的通路 —— 关浮层 → 塞 pendingCommandTextRef
          （⛔ 它是 ref，不受 setPrompt 状态滞后影响）→ 直接发送；发送失败兜底成填输入框。 */}
      {/* ⛔ 11-28 用户令：前端开发不再有整屏浮层 —— 已并入右栏「前端开发」标签页
         （03-review-panel 里 variant="inline"，展示与联动跟画布同一套）。 */}
      {shortcutsOpen && <ShortcutsDialog open onClose={() => setShortcutsOpen(false)} />}
      <VaultWriteConfirm />
      {marketPreview && <MarketPreviewModal state={marketPreview} onClose={() => setMarketPreview(null)} />}
      {skillInstall && <SkillInstallModal state={skillInstall} onClose={() => setSkillInstall(null)} onUse={() => { const skill = { name: skillInstall.skill.name, description: skillInstall.skill.description }; setSelectedSkills((current) => current.some((entry) => entry.name === skill.name) ? current : [...current, skill]); setSkillInstall(null); setSettingsOpen(false); setNotice(`已引用技能：${skill.name}`); }} />}
      {skillRemove && <SkillRemoveModal state={skillRemove} onClose={() => setSkillRemove(null)} />}
      {pluginInstall && <PluginInstallModal state={pluginInstall} onClose={() => setPluginInstall(null)} />}
      <AppViewFilePreviewEditor app={app} />
      {/* 视频 / 音频 / 3D 统一预览（media 域，10-20）：自挂载，监听 ui-channels 与 media-preview:open */}
      {/* 11-28：媒体预览改右栏「媒体」页 —— 这份 headless，只收事件并切页 */}
      <MediaPreviewBridge threadId={thread?.id ?? ""} runningTurnIdsRef={app.runningTurnIdsRef} variant="headless" onOpen={() => app.openPanelTab("media", "媒体")} />
      {/* 3D 预览弹窗（model-viewer 域）：自挂载，监听 model-viewer:open 推送（引擎 preview_3d） */}
      {/* 11-28：3D 预览改成右栏「3D」标签页 —— 桥只剩「收事件 + 请宿主切页」，不再渲染浮层 */}
      <ModelViewerBridge onOpen={() => app.openPanelTab("3d", "3D 预览")} />
      {/* 图像工坊浮层（image-lab 域，10-09）：Codex 的图像生成/编辑工具调用时弹出预览，结束自动收起 */}
      {/* 11-28：图像工坊改右栏「图像工坊」页 —— 这份只收事件并请宿主切页（headless，不渲染浮层） */}
      <ImageLabBridge variant="headless" onOpen={() => app.openPanelTab("lab", "图像工坊")} />
      {/* 悬浮球右键菜单里的「语音设置」：把「打开设置并跳到语音页」注册给 VoiceCallFloat
      （悬浮球是 body portal，拿不到这里的 setSettingsPage） */}
      <VoiceCallFloat threadId={thread?.id ?? ""} />
      {/* 悬浮播报（10-31 新增板块 event-broadcast）：群事件从对话流撤出后由它统一播报；
          播报气泡 → 自动收纳成图标（未读角标）→ 点开看历史；图标可拖拽吸附到聊天区四边。
          ⛔ 宿主与采集器**各挂一次**（都在 root 层，全局唯一）——挂两次会把同一条播报念两遍。
              采集器的首屏静默由它自己处理（切会话先对齐基线，只播增量）。 */}
      <BroadcastHost threadId={thread?.id ?? ""} />
      <BroadcastCollector thread={thread} systemEvents={systemEvents} activityLabel={activityLabel} />
      {/*指挥中枢群面板（boss-groups 域）：右侧停靠浮层，全局开关在侧栏「指挥中枢」按钮。
          ⛔ 传入当前会话 id ⇒ 面板里的群/成员**按会话隔离**（指挥中枢可创建多个，各会话互不串项）。 */}
      <BossGroupPanel threadId={thread?.id ?? ""} />
      <VoiceSettingsBridge onOpen={() => { setSettingsPage("voice"); setSettingsOpen(true); }} />
      {/* 语音通话 开/关 → 往对话里发一条告知（10-08 用户要求：让 Codex 感知实时语音何时开、何时关，
          并在语音场景下走「快问快答」）。⛔ 会话闸：通话绑定会话，切走之后到达的告知必须丢弃。 */}
      <VoiceCallNoticeBridge onNotify={(text, threadId) => {
        if (thread?.id !== threadId) return;
        pendingCommandTextRef.current = text;
        void send();
      }} />
      {/* 语音播报（10-08）：非通话时的「只听」播报链路（实时正文 / 结束汇总，各自有开关）。
          通话中的播报由 VoiceCallFloat 负责 —— 它会喂 AEC 参考环、走音量与打断那一套。
          ⛔ threadId = 会话闸：`voice_announce` 工具走主进程广播（全窗口），不能让别的会话插播到这里。 */}
      <VoiceAnnounceBridge threadId={thread?.id ?? ""} />
      {/* 10-22：宠物活动气泡跟随当前会话（切会话立即重排，后台 waiting/running 仍保留）。 */}
      {!popoutThreadId && <PetFocusBridge threadId={thread?.id ?? ""} />}
      {/* 轮询板块（10-09）：把主进程广播的异步任务轮询事件收进本地任务表。
          卡挂在**回合**下（对话流里的独立分支），胶囊挂在输入框左上角 —— 两者读的是同一张表。
          ⛔ turnId 用「正在跑的回合，没有就最后一个回合」：主进程只知道 threadId，
             回合归属只能由本窗口补（少这一步卡就永远不显示）。 */}
      <PollBridge threadId={thread?.id ?? ""} turnId={activeTurnId || String(thread?.turns?.[thread.turns.length - 1]?.id ?? "")} onAbortTool={() => { void interrupt(); }} onPollSettled={maybeAutoContinueAfterPoll} />
    </div>
    </OpenUiHostProvider>
    </HelpOpenContext.Provider>
  );
}
