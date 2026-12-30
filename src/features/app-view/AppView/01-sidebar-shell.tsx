/**
 * AppViewSidebarShell —— AppView 的 JSX 第 1 段（09-22 从 AppView.tsx 分出，纯搬迁）。
 * ⛔ 收一个 `app`（类型 HarnessAppApi = hook 的返回类型）并按需解构 ⇒ 类型不落快照。
 */
import { UpdateBadge, UpdateMenuRow } from "../../app-update/UpdateBadge";
import { TaskAgentSwitcher } from "../../agent-switcher/TaskAgentSwitcher";
import { InboxLauncher } from "../../inbox/InboxLauncher";
import { featureAllowed, useHubAccountAccess } from "../../hub-auth/account-access";
import { ensureLaunchUpdateCheck, getBrandUpdateState, subscribeBrandUpdate } from "../../app-update/launch-check.mjs";
import { getActiveTaskAgent, subscribeTaskAgent } from "../../../lib/task-agent-store.mjs";
import { getCliSessionThreads, pickThreadForAgent } from "../../../lib/cli-session-store.mjs";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import { ThemeQuickSwitch } from "../../../components/ThemeQuickSwitch";
import { BossProjectDirDialog, bossShortcutLabel, clearBossHomeIntent, closeBossDirDialog, getBossDirDialogState, getBossThreads, hasBossHomeIntent, markBossHomeIntent, setBossDirChosen, setBossHomeThreadId, setBossPending, subscribeBossDirDialog, subscribeBossThreads } from "../../boss-group-view";
/* ⛔ 中枢登记守卫要认「这是不是群聊伙伴会话」（伙伴永远不是中枢）。 */
import { getTeamTalkThreads, subscribeTeamTalkThreads } from "../../../lib/team-talk-threads.mjs";
import { FunctionMenu, FunctionMenuEditorHost, FunctionMenuTourHost, maybeShowFunctionMenuTour, setFunctionMenuActionHandler, setFunctionMenuSettingsOpener, setFunctionMenuSettingsTargets, useFunctionMenuConfig } from "../../function-menu";
import { settingsNav } from "../helpers";
import { hk } from "../../../lib/hk";
import { getEntityTagState, openTagEditor, subscribeEntityTags } from "../../../lib/entity-tags.mjs";
import { getThreadRowColors, subscribeThreadRowColors } from "../../../lib/thread-row-colors.mjs";
import { setDialogAnchor, type DialogAnchorRect } from "../../../lib/dialog-anchor";
import { EntityTagEditorHost } from "../../../components/EntityTagEditor";
import { AnchorPopover } from "../../../components/AnchorPopover";
import { useShortcuts } from "../../shortcuts";
import { bindingMatches } from "../../../lib/shortcut-catalog.mjs";
import { isMacPlatform } from "../../../lib/is-mac-platform";
import { ipcErrorMessageOf } from "../../../lib/ipc-error.mjs";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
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
  FileWarning,
  Folder,
  FolderOpen,
  FolderPlus,
  ImagePlus,
  Image,
  GitBranch,
  Globe2,
  GripVertical,
  CornerDownRight,
  Heart,
  Info,
  KeyRound,
  LayoutGrid,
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
  Settings,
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
  Tags,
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
  MessageCirclePlus,
  Video,
  Bell,
  CheckCheck,
  MessagesSquare,
  History,
} from "lucide-react";
import { basename } from "../../../lib/basename";
import { copyTextToClipboard } from "../../../lib/clipboard";
import { runVisualSwitch, themeLabelOf } from "../../../lib/visual-switch";
import { refreshWithReceipt } from "../../../lib/refresh-receipt.mjs";
import type { HarnessAppApi } from "../../app-state/useHarnessApp";
// 10-04 阶段 5 渲染层插槽：插件往界面挂内容的唯一入口（未注册时渲染 null ⇒ DOM 不变）。
import { Slot } from "../../../runtime/registry";
import { NewbieGuide } from "../../newbie-guide";
import { SidebarGuideModal, type SidebarGuideKey, type SidebarGuideTarget } from "./SidebarGuideModal";
import { LoginManagerModal, type LoginManagerTarget } from "./LoginManagerModal";
import { NewProjectDialog } from "./NewProjectDialog";
import { useEscapeLayer } from "../../../hooks/useEscapeLayer";

/** 项目「⋯」按钮矩形：项目改名/删除气泡贴着**项目行**弹（⛔ 不用菜单项 X 位置，否则飘在侧栏中间）。 */
let projectMenuTriggerRect: DOMRect | null = null;

/**
 * 项目菜单里「改名 / 删除」的确认锚点（11-22 用户两次截图纠正后定稿）。
 * ⛔ 必须**与项目行垂直对齐**：跟着菜单项会飘到行下面一截，跟着「打开菜单那一刻」的旧矩形
 *    又会因列表重排错位 ⇒ 当场按 `data-project-cwd` 查行元素，拿到的就是用户此刻看到的位置。
 */
function projectDialogAnchor(cwd: string): DialogAnchorRect | null {
  const need = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(cwd) : cwd.replace(/"/g, '\\"');
  const live = document.querySelector<HTMLElement>(`[data-project-cwd="${need}"]`)?.getBoundingClientRect() ?? null;
  return live ?? projectMenuTriggerRect;
}

/** 侧栏壳：项目/会话树、团队条、指挥中枢入口。⛔ 中枢就是**一个普通会话**（点按钮 = openThread(bossThreadId)），不是覆盖层。 */
export function AppViewSidebarShell({ app, onOpenSettings }: { app: HarnessAppApi; onOpenSettings?: (page: string) => void }) {
  /* ── 指挥中枢 = **一个普通会话**（10-25 用户令，推翻覆盖层）──────────────────
     用户原话：「一个正常对话框不会做嘛，新建一个会话，常驻成指挥中枢，不就好了嘛」。
     ⇒ 点按钮就是 `openThread(群.bossThreadId)`：正常时间线、正常输入框、正常消息渲染，
        不再有任何覆盖层/专属界面。
     ⇒ 「选中效果」是**派生量**（当前会话 id 命中某个群的 boss 线程），⛔ 不再用 store 的
        stage 布尔值 —— 那个布尔值和真实会话状态会对不上（用户实测：切走了按钮还亮着）。
     ⇒ 还没建群时用 localStorage 里的 `homeId` 当锚点：**同一个指挥中枢一直走**，
        ⛔ 不每点一次就多一个「未命名任务」（用户 10-25 第二点）。 */
  const bossThreads = useSyncExternalStore(subscribeBossThreads, getBossThreads);
  /* 12-30：项目看板合并入口 —— 点击弹出「归属」气泡（个人看板 / 项目协同 两个选项，AnchorPopover portal 贴按钮右侧）。 */
  const [boardPickOpen, setBoardPickOpen] = useState(false);
  const boardPickBtnRef = useRef<HTMLButtonElement>(null);
  const accountAccess = useHubAccountAccess();
  /* ⛔⛔ 11-13 用户（截图外挂会话）：「外面还是会显示那个伙伴会话，就是成员艾特成员的时候，
     这里会显示调度会话，离谱」。
     根因：上面的隐藏集只取了 `bossThreads.memberIds`（= **BOSS 群** 成员），
     工作伙伴群（`grp_*`）的成员会话一个都不在里面 ⇒ 成员互相 @ 时新建/复用的那条
     伙伴会话照样透到主侧栏三个视图（还挂着「调度」标签）。
     ⇒ 权威判据并进来：`talkThreads.byId`（主进程群聊台账，⛔ 别按标题「伙伴」猜）。
     ⛔ 只做显示层过滤（同一处 `visibleEntries`，三视图共用），不动数据、不动别的消费方。 */
  const talkThreads = useSyncExternalStore(subscribeTeamTalkThreads, getTeamTalkThreads);
  /* ⛔⛔ 11-12 用户令（多次）：「工作伙伴的会话不该透到主侧栏来」「标签也不对（不该是调度）」。
     工作伙伴/中枢群的**成员会话**只该在工作伙伴窗口里出现 ⇒ 主侧栏所有视图（项目 / 任务 / 分类）
     都不列它们。⛔ 这里只做**显示层过滤**：不动数据、不动别的消费方；真正的会话类型隔离
     （workPartner 类型 / 正确标签）由正在推进的 session-kind 那条统一收口，落地后这层可并入。
     ⛔ 只藏成员会话（memberIds）；中枢本体会话（bossIds）保持可见（指挥中枢仍要在侧栏用）。 */
  const hiddenSidebarThreadIds = new Set([
    ...(bossThreads.memberIds ?? []).map(String),
    ...Object.keys(talkThreads.byId ?? {}),
  ]);
  const visibleEntries = <T extends { id?: unknown }>(entries: T[]): T[] =>
    hiddenSidebarThreadIds.size ? entries.filter((e) => !hiddenSidebarThreadIds.has(String(e?.id ?? ""))) : entries;
  /* 10-25 用户令：项目支持自定义标签（文字 + 颜色），默认无标签。 */
  const entityTags = useSyncExternalStore(subscribeEntityTags, getEntityTagState, getEntityTagState);
  /* 11-17 用户令：「一键隐藏标签」——侧栏（会话 + 项目）徽标统一开关，落 localStorage。 */
  const [hideSidebarTags, setHideSidebarTags] = useState<boolean>(() => {
    try { return localStorage.getItem("sidebar-hide-tags") === "1"; } catch { return false; }
  });
  const toggleHideSidebarTags = () => {
    setHideSidebarTags((value) => {
      const next = !value;
      try { localStorage.setItem("sidebar-hide-tags", next ? "1" : "0"); } catch { /* 隐私模式 */ }
      return next;
    });
  };
  /* 11-19 用户令：「这个滚动条默认隐藏，滚动再展示」——列表滚动时才给滚动条上色，停 900ms 收回。 */
  const [listScrolling, setListScrolling] = useState(false);
  const listScrollTimer = useRef<number | null>(null);
  useEffect(() => () => { if (listScrollTimer.current) window.clearTimeout(listScrollTimer.current); }, []);
  const markListScrolling = () => {
    setListScrolling(true);
    if (listScrollTimer.current) window.clearTimeout(listScrollTimer.current);
    listScrollTimer.current = window.setTimeout(() => setListScrolling(false), 900);
  };
  /* 11-17 用户令：「把这个改成三个点，点击右边菜单」——原来的悬浮图标条改成常驻 ⋯，
     点击在它右侧弹菜单（不再随 hover 出现、也不在窄侧栏里压住 tab）。 */
  const [moreMenu, setMoreMenu] = useState<{ left: number; top: number } | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const openMoreMenu = () => {
    const rect = moreBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 188;
    /* 与 CSS 实测对齐：5 行 × 30 + 4 个 1px 间距 + 上下 6px padding + 2px 边框 = 168。
       少算 6px 弹层中心会偏低 3px（用户点名「上下居中，不要靠下」）。 */
    const height = 5 * 30 + 4 + 12 + 2;
    const left = Math.max(8, Math.min(rect.right + 8, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(rect.top + rect.height / 2 - height / 2, window.innerHeight - height - 8));
    setMoreMenu({ left, top });
  };
  useEffect(() => {
    if (!moreMenu) return;
    const onDown = (event: PointerEvent) => {
      const hit = (event.target as HTMLElement | null)?.closest?.(".view-more-menu, .view-more-btn");
      if (!hit) setMoreMenu(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMoreMenu(null); };
    const onScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".view-more-menu")) return;
      setMoreMenu(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [moreMenu]);
  /* 10-31 用户令：会话行底色自选 —— 订阅让选色立刻重渲染本列表（行组件读 store 取色）。 */
  useSyncExternalStore(subscribeThreadRowColors, getThreadRowColors, getThreadRowColors);
  /* 10-31 用户令（截图点名）：「标签一列、会话列表开头一列，中间别留一大截」——
     标签列宽**自适应**：量出当前所有行里最宽的标签内容，钉成根上的 `--tag-col-w`，
     所有行共用 ⇒ 名称起点仍逐行对齐，但标签与名称之间不再有定宽列留下的空白。
     每次渲染后重量（标签 / 徽标 / 选中态变化即时跟上）；⛔ 没有标签的列表列宽为 0。 */
  useLayoutEffect(() => {
    /* ⛔ 10-31 用户实测：「展开子会话，上面和下面的正常对话行也跟着变，标签就一个，展开不影响对齐」。
       两层根因：
       ① 顶层列宽曾经把**展开出来的子行**也算进去 ⇒ 展开就把整列撑宽、所有顶层行的标题一起右移；
       ② 嵌套列宽写在 **html 根**上一个变量 ⇒ 展开 A 组的子行会改 B 组子行的标题起点。
       ⇒ 顶层只用顶层行定宽（子行一律不参与），嵌套列宽**按簇各自一份**（挂在簇容器上继承）。 */
    /* ⛔ 11-01 用户令：「普通会话也要留好标签的位置，不要完全靠左了」——
       没有标签的行不能把列宽缩到 0（标题会贴最左、与有标签的行错位）⇒ 保底留出**一个标签位**。 */
    const TAG_COL_MIN = 30;
    let maxTop = 0;
    for (const el of document.querySelectorAll(".thread-row-tags")) {
      if (el.closest(".dispatch-child, .team-cluster-body")) continue;   // 子行不参与顶层测量
      const kids = Array.from(el.children) as HTMLElement[];
      const w = kids.reduce((s, c) => s + c.offsetWidth, 0) + Math.max(0, kids.length - 1) * 4;
      if (w > maxTop) maxTop = w;
    }
    document.documentElement.style.setProperty("--tag-col-w", `${Math.min(Math.max(maxTop, TAG_COL_MIN), 96)}px`);
    /* 每个簇容器自己一份嵌套列宽（`--tag-col-w-nested` 走 CSS 变量继承，只影响自己簇里的子行）。
       ⛔ 不要写回 html 根：那会让"展开这个簇"波及到别的簇 / 别的项目。 */
    for (const host of Array.from(document.querySelectorAll<HTMLElement>(".dispatch-children, .team-cluster-body"))) {
      let maxNested = 0;
      for (const el of Array.from(host.querySelectorAll<HTMLElement>(".thread-row-tags"))) {
        if (el.closest(".dispatch-children, .team-cluster-body") !== host) continue;   // 更深层的簇各自算
        const kids = Array.from(el.children) as HTMLElement[];
        const w = kids.reduce((s, c) => s + c.offsetWidth, 0) + Math.max(0, kids.length - 1) * 4;
        if (w > maxNested) maxNested = w;
      }
      host.style.setProperty("--tag-col-w-nested", `${Math.min(Math.max(maxNested, TAG_COL_MIN), 96)}px`);
    }
  });
  /* 10-25 用户令：新建指挥中枢时弹**应用内**对话框选项目地址（两个选项），
     ⛔ 不用系统 messageBox、⛔ 不用 toast 内联提示。
     ⛔ 开关走**全局 store**（boss-dir-dialog-store）：点侧栏「指挥中枢」先落进欢迎界面，
        弹窗由欢迎界面里的「选择项目地址并开始」按钮叫出来 ⇒ 两处要能开同一个弹窗。 */
  const bossDirState = useSyncExternalStore(subscribeBossDirDialog, getBossDirDialogState);
  const bossDirOpen = bossDirState.open;
  const [bossDirBusy, setBossDirBusy] = useState(false);
  const [bossDirError, setBossDirError] = useState("");
  /* 每次打开都从干净状态开始：上一次的失败原因不该跟到这一次 */
  useEffect(() => { if (bossDirOpen) setBossDirError(""); }, [bossDirOpen]);

  /* 新建指挥中枢的项目地址对话框（应用内模态，两个选项）
     ⛔ 10-25 用户实测：「点指挥中枢」应**先落进欢迎界面**，再由界面上的
        「选择项目地址并开始」叫出这个对话框 ⇒ 选地址这个动作不再由侧栏按钮直接触发。
     ⛔ 这里**不再调 startNewThread()**：进入欢迎界面时已经起过一个新的空会话了，
        再调一次会把用户刚在欢迎界面上打的提示词清掉（saveDraft + setPrompt("")）。 */
  const onBossProjectDir = async (choice: "pick" | "auto" | "cancel") => {
    if (choice === "cancel") { closeBossDirDialog(); setBossDirError(""); return; }
    setBossDirBusy(true);
    setBossDirError("");
    try {
      let dir = "";
      if (choice === "pick") {
        const picked = await window.codex.chooseDirectory();
        if (!picked) return;                       // 在系统目录选择器里取消 ⇒ 对话框继续开着，让他重选
        dir = String(picked);
      } else {
        dir = String(await window.codex.createBossProjectDir());
      }
      /* ⛔ 主进程没返回绝对路径 = 没建成。原先这里直接往下走 ⇒ 记了个空目录、弹窗照关，
         界面表现就是"闪一下什么都没变"（10-31 用户：「点了没法确认」）。 */
      if (!dir || !dir.trim()) throw new Error("没有拿到项目目录（主进程未返回路径）");
      /* ⛔⛔⛔ **不写全局 workspace**（10-25 用户实测：「下面已经自动选了别的会话的项目地址，
         你这还有别的」「每次指挥中枢都不要自动选择旧的会话项目地址」）：
        中枢的目录是**它自己会话的 cwd**，写进全局 workspace 会让：
           ① 普通会话的顶栏/项目地址芯片显示成中枢的目录（串项）；
           ② 下一个新会话继承中枢的目录。
         ⇒ 这里只把目录记到指挥中枢自己的登记表（setBossDirChosen），
            发首条消息建会话时由 createEmptyThread 用它当 cwd（见 part08/01-seg.tsx）。 */
      closeBossDirDialog();
      setBossDirError("");
      /* ⛔ 目录**按会话**记（10-25 用户令：指挥中枢可创建多个，互不干扰）——
         会话还没建出来（thread id 未分配）⇒ 暂存 pendingDir，会话建成后再按 id 落位。 */
      setBossDirChosen(dir, currentThreadId);
      setBossPending(true);                        // 空态继续显示中枢引导卡
      markBossHomeIntent();              // 这个新会话登记为指挥中枢（拿到 id 后）
    } catch (error) {
      /* ⛔ 不许再静默：失败要把原因写在弹窗里（"点了没反应"是最难自查的一类故障）。
         常见两种：① 主进程那条通道没有实现（invoke 到空 handler ⇒ 直接 reject）；
                   ② 盘根不可写 / 权限被拦。
         ⛔ 11-02 mac 截图：`[ERR_INVOKE_FAILED] app:boss-project-dir: Error invoking remote method
            …` 三层壳全糊在弹窗里 —— 统一用 ipcErrorMessageOf 只留最后的原因。 */
      setBossDirError(ipcErrorMessageOf(error, "自动新建失败，请手动选择项目地址"));
    }
    finally { setBossDirBusy(false); }
  };
  const currentThreadId = app.thread?.id ?? "";
  /* ⛔⛔ 10-25 用户令：「我选中下面已建的指挥中枢时候，上面那个指挥中枢选项不要亮」
     —— 顶部这个按钮是**动作**（新建一条指挥中枢），不是**状态**（我在不在指挥中枢里）。
     把「当前会话是中枢」映射成按钮高亮/`aria-pressed`，等于给它挂了个跟它自己用途无关的状态：
     选下面任意一条老指挥中枢，上面就跟着亮（前几轮已为此返工过一次），用户这次要求彻底去掉。
     ⇒ 按钮恒为普通态；当前会话的身份只由**会话列表里的选中行**表达。
     ⛔ 别再引入任何 `bossOn` 之类的派生高亮。 */
  /* 点「协作模式」新建的那个会话，等它拿到 id 后记成 home（首条消息发出后引擎才分配）。
     12-30：意图标记挪进 boss-threads-store（普通会话欢迎界面的「协作模式」按钮也走同一份）。 */
  useEffect(() => {
    if (!currentThreadId || !hasBossHomeIntent()) return;
    /* ⛔⛔ 11-09 用户截图「伙伴会话还被识别成中枢会话」：这个意图是**全局**的，
       点了协作模式后改点别的已有会话时它仍为真 ⇒ 把那条会话误登记成协作模式。
       ⇒ 登记前两道闸：① 过渡态已经被清掉（切过别的会话）⇒ 作废；
                          ② 目标会话是群聊伙伴会话 ⇒ 永远不是协作模式，作废。 */
    const boss = getBossThreads();
    const isPartner = Boolean(getTeamTalkThreads().byId[currentThreadId]);
    if (!boss.pending || isPartner) {
      clearBossHomeIntent();
      return;
    }
    setBossHomeThreadId(currentThreadId);
    clearBossHomeIntent();
  }, [currentThreadId]);
  const {
    setWorkspace,
    workspaceRef,
    accountDraft,
    accountEditing,
    accountMenuOpen,
    accountMenuRef,
    accountMenuSub,
    accountNameRef,
    collapsedSections,
    deleteThreadsByCwd,
    expandedProjects,
    handleLogout,
    listThreads,
    loadPairStates,
    loading,
    mobileNav,
    narrow,
    openFeedbackPage,
    openThread,
    pinnedThreads,
    popoutThreadId,
    projectGroups,
    projectMenu,
    refreshThreads,
    renderClusterList,
    saveAccountName,
    setAccountDraft,
    setAccountEditing,
    setAccountMenuOpen,
    setAccountMenuSub,
    setMobileNav,
    openPanelTab,
    setMobileRemoteOpen,
    setPaletteOpen,
    setPaletteQuery,
    setPaletteTab,
    setProjectMenu,
    unregisterKnownProject,
    setRemoteDevices,
    setRemoteQr,
    setRemoteStatus,
    setRemoteUrl,
    setSettingsOpen,
    setSettingsPage,
    setSidebarCollapsed,
    setSidebarFlyout,
    setTheme,
    setUiLang,
    setUiZoom,
    setViewTab,
    showToast,
    buildStamp,
    bundleFile,
    sidebarAllCollapsed,
    sourcedThreads,
    sourcedChildrenOf,
    sourcedChildIds,
    expandedDispatchBlocks,
    toggleDispatchBlock,
    clusterSplit,
    renderClusterRow,
    expandedTeamClusters,
    renderThreadRow,
    sidebarCollapsed,
    sidebarFlyout,
    startNewThread,
    theme,
    threads,
    toggleAllSidebarSections,
    toggleProjectExpanded,
    toggleSection,
    uiLang,
    uiZoom,
    userAvatar,
    username,
    viewTab,
    workspace,
  } = app;

  /* 分类视图已撤（10-25）：旧偏好 "source" 落到 projects（⛔ 副作用走 effect，不写在 JSX 里）。 */
  useEffect(() => { if (viewTab === "source") setViewTab("projects"); }, [viewTab]);

  /* ⛔ 11-28 用户令（截图「这怎么多出来一个这个按键」+「去掉」）：撤掉 11-26 并行线接力进来的
     侧栏第三页「文件」—— 它和右栏「文件」面板高度重叠（点开还是回右栏），还挤占标签条宽度。
     ⇒ `sidebarPane` 这一层镜像状态一并删掉，直接用 `viewTab`（两态：projects / tasks）。 */

  // ⛔ 10-21 用户要求：侧栏能力入口按用途分行（前端 UI / 技能插件 MCP / 智能体 / 人格记忆知识库），
  //   点击弹窗看教程；纯局部 UI 状态，不跨组件共享、不进 bag。
  const [guideKey, setGuideKey] = useState<SidebarGuideKey | null>(null);
  /* 登录管理（10-21 用户要求）：三处账户一处直达，纯局部弹窗状态。 */
  const [loginMgrOpen, setLoginMgrOpen] = useState(false);
  /* 项目菜单定位（11-08 用户：「往右边展示，不要放侧边栏里面」+「不会自适应往上吗」）：
     portal 到 body 向行右侧弹出；空间不够按视口钳制（整体上移/左收），⛔ 不再嵌在滚动容器里。 */
  const [projectMenuPos, setProjectMenuPos] = useState<{ top: number; left: number; arrowTop: number } | null>(null);
  /* 11-07 优化：项目菜单补「点外部关闭 + Esc」——原来只靠 mouseleave，键盘/触屏会关不掉。 */
  useEffect(() => {
    if (!projectMenu) return;
    const onDown = (event: PointerEvent) => {
      const hit = (event.target as HTMLElement | null)?.closest?.(".project-menu, .project-item-menu-btn");
      if (!hit) setProjectMenu(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setProjectMenu(null); };
    /* 菜单是 body 级 fixed：侧栏滚动时锚点行会跑、菜单不跟着 ⇒ 滚动即收（菜单自己滚除外）。 */
    const onScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".project-menu")) return;
      setProjectMenu(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [projectMenu, setProjectMenu]);
  /* 新手教程（10-21 侧栏重排）：入口挪进底部导航组 ⇒ 打开状态提到这里（受控交给 NewbieGuide）。 */
  const [newbieOpen, setNewbieOpen] = useState(false);
  /* 拓展功能（10-24 立，10-25 更名；原「功能入口」）：可配置排序 / 更多分组 / 两种展示位置（上下移动），动作经总线回到侧栏壳。
     ⛔ 必须在下方浮层定位 effect 之前取（依赖数组会立刻求值，晚声明会 TDZ）。 */
  const functionMenu = useFunctionMenuConfig();
  /* 功能入口（10-26 用户：「向右边展示会不会更好，这样不占用上下空间」）。
     ⛔ 侧栏里只留一行折叠头，入口组改为**右侧浮层**（portal 到 body）：
        · 侧栏不再被 7 行入口吃掉 ~250px 高度，会话列表是主场；
        · 浮层不受 .sidebar/.thread-list 的 overflow 裁剪，也不会把账户行顶走。
     ⛔ 浮层是临时浮层：**每次启动一律收起**（打开态不落盘）——否则上次展开过，
        下次开机就自动盖住聊天区。 */
  const [optionsCollapsed, setOptionsCollapsed] = useState(true);
  const optionsToggleRef = useRef<HTMLButtonElement | null>(null);
  const optionsFlyoutRef = useRef<HTMLDivElement | null>(null);
  const [optionsFlyoutStyle, setOptionsFlyoutStyle] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  /* 启动一律收起，并把旧的「展开」偏好改回 true（升级用户/上一版展开态不自动弹浮层）。 */
  useEffect(() => {
    setOptionsCollapsed(true);
    try { localStorage.setItem("sidebar-options-collapsed", "true"); } catch { /* 隐私模式 */ }
    try { void window.codex?.saveAppSettings?.({ sidebarOptionsCollapsed: true })?.catch(() => undefined); } catch { /* 桥不可用 */ }
  }, []);
  const persistOptionsCollapsed = useCallback((next: boolean) => {
    setOptionsCollapsed(next);
    try { localStorage.setItem("sidebar-options-collapsed", String(next)); } catch { /* 隐私模式写不进属正常，别拦切换 */ }
    try { void window.codex?.saveAppSettings?.({ sidebarOptionsCollapsed: next })?.catch(() => undefined); } catch { /* 桥不可用 */ }
  }, []);
  /* 打开只是本次会话的浮层（不写偏好）；关闭才落盘，保证下次启动仍是收起。 */
  const toggleOptions = () => {
    if (optionsCollapsed) setOptionsCollapsed(false);
    else persistOptionsCollapsed(true);
  };
  const closeOptions = useCallback(() => persistOptionsCollapsed(true), [persistOptionsCollapsed]);

  /* 浮层贴折叠头右侧：底部队列以折叠头底边为锚向上展开，顶部队列以顶边为锚向下展开；
     只跟窗口尺寸走（侧栏本身不滚动），超出视口自动收 maxHeight 自己滚。 */
  useLayoutEffect(() => {
    if (optionsCollapsed) { setOptionsFlyoutStyle(null); return; }
    const place = () => {
      const toggle = optionsToggleRef.current;
      if (!toggle) return;
      const rect = toggle.getBoundingClientRect();
      const sidebarRect = toggle.closest(".sidebar")?.getBoundingClientRect();
      const width = 232;
      const left = Math.max(8, Math.min((sidebarRect?.right ?? rect.right) + 8, window.innerWidth - width - 8));
      const maxHeight = Math.max(160, window.innerHeight - 24);
      if (functionMenu.location === "bottom") {
        setOptionsFlyoutStyle({
          left,
          bottom: Math.max(8, window.innerHeight - rect.bottom),
          maxHeight: Math.min(maxHeight, Math.max(160, rect.bottom - 8)),
        });
      } else {
        setOptionsFlyoutStyle({
          left,
          top: Math.max(8, rect.top),
          maxHeight: Math.min(maxHeight, Math.max(160, window.innerHeight - rect.top - 8)),
        });
      }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [optionsCollapsed, functionMenu.location]);

  /* 点外部 / Esc 收起浮层（⛔ 折叠头自身不算外部：click 还要走 toggleOptions）。
     ⛔ 「更多」弹层是 portal 到 body 的兄弟节点，不算外部；否则 pointerdown 先关浮层，
        弹层里的菜单项会在 click 前被卸载 —— 用户看到的就是「点了没反应」。 */
  useEffect(() => {
    if (optionsCollapsed) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (optionsFlyoutRef.current?.contains(target) || optionsToggleRef.current?.contains(target)) return;
      if (target.closest(".function-menu-popover")) return;
      closeOptions();
    };
    /* 具体入口/更多项：等它自己的 onClick 跑完再收浮层（⛔ 不能用 capture —— 会先卸载按钮）。 */
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      const row = target.closest(".sidebar-options-flyout .sidebar-cap-row");
      const item = target.closest(".function-menu-popover-item");
      if ((row && !row.classList.contains("function-menu-more")) || item) closeOptions();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("click", onClick);
    };
  }, [optionsCollapsed, closeOptions]);
  useEscapeLayer(!optionsCollapsed, () => closeOptions());
  /*指挥中枢按钮（历史与实测依据收在 scripts/guards/22-boss-groups.mjs，此处只留行为契约）：
     ① **先跳到 欢迎界面，再弹项目地址对话框**（10-25 用户实测：「点指挥中枢，先出来
        这个弹窗，不会跳转到 欢迎界面，再跳这个弹窗」⇒ 顺序反了）——
        先建一个空的指挥中枢（pending=true ⇒ 时间线渲染 BossThreadIntro 欢迎界面），
        再由欢迎界面（已渲染出来）弹地址对话框（走 boss-dir-dialog-store 的自动弹出标记）。
     ② ⛔⛔ **在已有指挥中枢里再点也必须能建**（10-25 用户实测第二轮：「这种情况我点不了上面
       指挥中枢选项，切不到指挥中枢界面，没修好啊」截图就是「当前在指挥中枢哈喽里」）——
        原来这里第一行是 `if (bossOn) return;`，等于**当前是指挥中枢就点不动**（按钮变死按钮）。
        行为对齐「新建任务」：每点一次 = 一条全新的指挥中枢（可无限建、各自独立）。
     ③ 唯一不重复建的情形：**已经停在待发消息的 欢迎界面**（pending 且还没有 thread id）
        ⇒ 再点不重置，免得把用户刚打的提示词清掉、并重复弹对话框。 */
  const openBossSession = () => {
    if (bossThreads.pending && !currentThreadId) return;
    /* ① 起一个全新空会话，**然后**才置 pending ⇒ 落进欢迎界面。
       ⛔⛔ 顺序不能反：`startNewThread()` 是所有「新建普通会话」的统一漏斗，它在开头会
          `setBossPending(false)`（10-25 用户实测：项目行的 ＋ 不清这个标记 ⇒ 停在 欢迎界面时
          点项目新建，标签页换了、界面却还卡在中枢引导卡）。所以中枢入口必须**在它之后**置 true，
          否则刚置上就被它清掉、按钮点了进不去欢迎界面。
       ⛔ 会话是在**选定项目地址之后**才真正建（引擎发首条消息时才分配 id），这里只把界面切过去。 */
    markBossHomeIntent();              // 这个新会话登记为指挥中枢（拿到 id 后）
    startNewThread({ boss: true });              // ⛔ 每次都是全新会话；boss=true ⇒ 未选地址的提示用琥珀色
    setBossPending(true);                        // 必须在 startNewThread 之后（它会清这个标记）
    /* ⛔⛔ 10-25 用户令：「不要进指挥欢迎界面就弹，改成点击那个选项再弹」
       ⇒ 这里**不再**自动弹项目地址对话框；入口在输入框左上角那枚项目地址 chip
         （`02-composer-form.tsx` 的 `boss-cwd-chip`，位置与普通会话欢迎界面一致），点它才弹。 */
  };
  const { bindings: bossShortcutBindings } = useShortcuts();
  /* 10-25 用户：指挥中枢快捷键（Win/Linux = Ctrl+M；mac 的 Cmd+M 是系统最小化，沿用 Cmd+Shift+B）。
     ⛔ 键位**单一真相源**在 boss-group-view/boss-shortcut.ts（侧栏 kbd 徽标、欢迎界面、快捷键清单共用）。 */
  useEffect(() => {
    /* 10-28：中枢键同样读用户配置（默认两套：Ctrl+M / Ctrl+Shift+B ——
       mac 上 ⌘M 被系统最小化占用，第二套才是 mac 的常用键）。
       ⛔ 键位只写在 src/lib/shortcut-catalog.mjs 的 boss-session，这里不写死。 */
    const mac = isMacPlatform();
    const bossKeys = bossShortcutBindings["boss-session"] ?? [];
    const onKey = (event: KeyboardEvent) => {
      if (!bossKeys.some((binding) => bindingMatches(event, binding, mac))) return;
      event.preventDefault();
      openBossSession();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bossThreads.pending, currentThreadId, bossShortcutBindings]);

  /* 10-25：新建项目弹窗（ZCode 式三选一）。选完目录后与 chooseWorkspace 同款落地：
     workspace 三处同步（state/ref/localStorage）—— 不只改 state，侧栏项目分组才认。 */
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  /* 10-25 用户：项目名可改（只影响侧栏显示，不动磁盘目录）；存 localStorage。 */
  const [projectNames, setProjectNames] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem("project-name-overrides-v1") || "{}") as Record<string, string>; } catch { return {}; }
  });
  const projectNameOf = (cwd: string) => (projectNames[cwd] ?? "").trim() || basename(cwd);
  const renameProject = (cwd: string, name: string) => {
    const next = { ...projectNames };
    const trimmed = name.trim();
    if (trimmed) next[cwd] = trimmed; else delete next[cwd];
    setProjectNames(next);
    try { localStorage.setItem("project-name-overrides-v1", JSON.stringify(next)); } catch { /* 隐私模式 */ }
  };
  const applyNewProject = (dir: string) => {
    setNewProjectOpen(false);
    setWorkspace(dir);
    workspaceRef.current = dir;
    try { localStorage.setItem("workspace", dir); } catch { /* 隐私模式 */ }
  };

  /* 10-25：项目行的「+」= 在该项目下开新会话。先切 workspace（三处同步：state/ref/localStorage，
     与 chooseWorkspace 同口径），再 startNewThread —— 新会话首条消息的 cwd 取 workspace。 */
  const bagSetWorkspaceForProject = (cwd: string) => {
    setWorkspace(cwd);
    workspaceRef.current = cwd;
    try { localStorage.setItem("workspace", cwd); } catch { /* 隐私模式 */ }
    startNewThread();
  };

  /* 拓展功能动作经总线回到侧栏壳。 */
  useEffect(() => {
    setFunctionMenuActionHandler((id) => {
      if (id === "schedule") { setSettingsPage("schedule"); setSettingsOpen(true); setMobileNav(false); return; }
      /* 10-29 用户：「功能入口里面帮我加个开发工具跳转按键」 */
      if (id === "devtools") { setSettingsPage("devtools"); setSettingsOpen(true); setMobileNav(false); return; }
      if (id === "favorites") { setSettingsPage("favorites"); setSettingsOpen(true); setMobileNav(false); return; }
      /* 11-18：自媒体工作台从侧栏顶部常驻挪进功能入口 ⇒ 动作在这里派发。 */
      if (id === "media") { void window.codex.mediaDeskPopout(); setMobileNav(false); return; }
      if (id === "login") { setLoginMgrOpen(true); return; }
      if (id === "newbie") { setNewbieOpen(true); return; }
      if (id === "team") { setGuideKey("agents"); return; }
      /* 类型收窄：media / extensions 已在上面分流，其余都是教程键。 */
      const guideId = id as Parameters<typeof setGuideKey>[0];
      setGuideKey(guideId);
    });
    return () => setFunctionMenuActionHandler(null);
  }, [setSettingsPage, setSettingsOpen, setMobileNav]);

  /* 10-29：功能入口「自定义添加」的可选项与跳转 —— 唯一来源是本页的 settingsNav（⛔ 不另立清单）；
     功能菜单只消费，不反向依赖 AppView。 */
  useEffect(() => {
    setFunctionMenuSettingsTargets(settingsNav.flatMap((group) => group.items.map(([page, label]) => ({ page: page as string, label: String(label), group: group.group }))));
    setFunctionMenuSettingsOpener((page) => { setSettingsPage(page as any); setSettingsOpen(true); setMobileNav(false); });
    return () => { setFunctionMenuSettingsTargets([]); setFunctionMenuSettingsOpener(null); };
  }, [setSettingsPage, setSettingsOpen, setMobileNav]);

  /** 侧栏里只留折叠头；入口组是**右侧浮层**（portal 到 body），不再占用纵向空间。
      ⛔ 浮层必须 portal：`.sidebar` 与 `.thread-list` 都有 overflow:hidden/auto，留在里面会被裁掉。 */
  const renderOptionsGroup = (menuLocation: "top" | "bottom") => (
    <div className={`sidebar-options ${menuLocation === "top" ? "sidebar-options-top" : ""}`}>
      {/* 新建指挥中枢：项目地址对话框（应用内模态；⛔ 不用系统弹窗 / 内联 toast） */}
      <BossProjectDirDialog open={bossDirOpen} busy={bossDirBusy} error={bossDirError} onChoose={(choice) => void onBossProjectDir(choice)} />
      <button
        ref={optionsToggleRef}
        type="button"
        className="sidebar-options-toggle"
        aria-expanded={!optionsCollapsed}
        aria-controls="sidebar-options-body"
        title={optionsCollapsed ? "展开功能入口" : "收起功能入口"}
        onMouseEnter={(event) => maybeShowFunctionMenuTour(menuLocation, event.currentTarget)}
        onClick={toggleOptions}
      >
        <LayoutGrid size={15} className="ic-accent" />
        <span>功能入口</span>
        <ChevronDown size={13} className={`sidebar-options-chevron ${optionsCollapsed ? "" : "open"}`} />
      </button>
      {!optionsCollapsed && optionsFlyoutStyle && createPortal(
        <div
          ref={optionsFlyoutRef}
          className={`sidebar-options-body sidebar-options-flyout ${optionsCollapsed ? "is-collapsed" : ""}`}
          style={{ left: optionsFlyoutStyle.left, top: optionsFlyoutStyle.top, bottom: optionsFlyoutStyle.bottom, maxHeight: optionsFlyoutStyle.maxHeight }}
          role="dialog"
          aria-label="功能入口"
        >
          <div className="sidebar-nav sidebar-nav-bottom" id="sidebar-options-body" role="group" aria-label="功能入口" aria-hidden={optionsCollapsed}>
            <FunctionMenu location={menuLocation} />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );

  /** 能力卡片本身就是跳转入口：侧栏统一把 target 翻译成设置页 / 画布。 */
  const navigateGuideTarget = (target: SidebarGuideTarget) => {
    switch (target) {
      case "component-library": app.setRightOpen(true); openPanelTab("library", "组件库"); setMobileNav(false); break;
      /* ⛔ 11-28：前端开发不再开浮层 —— 与画布同落点（右栏标签页）。 */
      case "ui-sketch": app.setRightOpen(true); openPanelTab("sketch", "前端开发"); setMobileNav(false); break;
      /* ⛔ 11-28 用户令：「两个画布不再保留独立界面，全部统一在侧边栏中展示」——
         原来这里开的是整屏浮层；现在统一成「开右栏 + 切到画布页」，与右栏标签条同一个落点。 */
      case "drama-canvas": app.setRightOpen(true); openPanelTab("canvas", "画布"); setMobileNav(false); break;
      case "skills": setSettingsPage("skills"); setSettingsOpen(true); setMobileNav(false); break;
      case "plugins": setSettingsPage("plugins"); setSettingsOpen(true); setMobileNav(false); break;
      case "mcp": setSettingsPage("mcp"); setSettingsOpen(true); setMobileNav(false); break;
      /* ⛔ 10-21：专家 / 专家团 / 子智能体直接进各自内页，不再落到 agentteam 外层再点一次
         （用户截图：点完卡片还停在「智能体团队」/「专家中心」的入口层）。 */
      case "expert-center": setSettingsPage("expert-center"); setSettingsOpen(true); setMobileNav(false); break;
      case "teams": setSettingsPage("teams"); setSettingsOpen(true); setMobileNav(false); break;
      case "agents": setSettingsPage("agents"); setSettingsOpen(true); setMobileNav(false); break;
      case "soul-market": setSettingsPage("soul-market"); setSettingsOpen(true); setMobileNav(false); break;
      case "memory": setSettingsPage("memory"); setSettingsOpen(true); setMobileNav(false); break;
      case "knowledge-base": setSettingsPage("knowledge-base"); setSettingsOpen(true); setMobileNav(false); break;
    }
  };

  /** 复制「我正在跑的是哪一份构建」的诊断信息（09-23）。
   *  目的很具体：用户报「改了没生效」时，第一件要排除的就是**跑的产物不是最新构建**（09-23 真实事故，
   *  当时只能靠"请你重启一次"来猜）。把版本/构建/产物/引擎信息一次复制出来，双方都能对账。
   *  引擎信息取不到就退化（best-effort，不阻塞复制）。 */
  const copyBuildDiagnostics = async () => {
    /* 版本号现取：11-21 重写后渲染层不再持有更新状态，这里问一次主进程（只读，不下载）。 */
    let appVersionForDiagnostics = "";
    try { const versionReply = (await window.codex.updateCheck?.()) as { state?: { currentVersion?: string } } | undefined;
      appVersionForDiagnostics = String(versionReply?.state?.currentVersion ?? ""); } catch { /* 取不到就留空 */ }
    let engine: string = "（未取到）";
    try {
      const info = await window.codex.engineInfo();
      engine = JSON.stringify(info);
      if (engine.length > 500) engine = engine.slice(0, 500) + "…";
    } catch { /* 引擎没起来时取不到属正常 */ }
    const text = [
      `应用版本：v${appVersionForDiagnostics || "—"}`,
      `构建指纹：${buildStamp}`,
      `渲染层产物：${bundleFile}`,
      `引擎信息：${engine}`,
      `平台：${navigator.platform} · UA：${navigator.userAgent}`,
    ].join("\n");
    await copyTextToClipboard(text);
    showToast("已复制诊断信息", "含构建指纹与产物名，可直接粘贴到反馈里");
  };

  /* 调度归属的统一渲染（09-25 用户：「项目里面也这样展示可以嘛」）：
     顶层会话渲染后，紧跟它**调度出去的会话**（缩进 + ↳ 标签），与「分类」视图完全一致。
     ⛔ 两个视图**共用这一份实现** —— 免得日后再分叉成「分类有、项目没有」。
     ⛔ 调用方必须先用 sourcedChildIds 把子会话从**顶层**剔除，否则同一会话会显示两遍。
     ⛔⛔ **必须先对整批做 expert 聚簇，再逐个挂子会话**（09-25 用户实测「专家团成员都在外面当成
        主代理重复展示」）：早先写成 `entries.map(e => renderClusterList([e]))` ⇒ 每个**成员会话**
        各自把本团那一簇再渲染一遍（成员都在 memberIds 里 ⇒ singles 为空、clusters 命中本团），
        于是 1 个团 4 个成员 = 4 行重复的主会话行。整批切分一次才对。
     ⛔ 默认**收起**（用户：「默认被调度和专家团会话都折叠状态」）：只显示「↳ 调度会话 · N」头，点开才展开。 */
  const renderDispatchedList = (rawEntries: typeof listThreads) => {
    /* ⛔ 11-12：工作伙伴/中枢的成员会话不进主侧栏（项目 / 任务 / 分类 三个视图共用这一处 ⇒ 一起藏）。 */
    const entries = visibleEntries(rawEntries);
    const { clusters, singles } = clusterSplit(entries);
    /* ⛔⛔ 11-26 用户（望舒·中枢）：「没有跟其他会话那样可以展开折叠看调度会话选项」。
       根因：子会话这里原来也按 `hiddenSidebarThreadIds` 过滤，而**中枢的成员会话全在
       `bossThreads.memberIds` 里** ⇒ 过滤后子会话数恒为 0 ⇒ 连折叠箭头都不渲染。
       那张表的本意是「不把成员会话当**顶层**行列出来」（`visibleEntries` 已负责），
       ⛔ 不是「连父行下面也不许看」。⇒ 子行不再过这一层，顶层照旧过滤。 */
    const childRowsOf = (children: Array<{ threadId: string }>) => children.map((child) => {
      const childThread = listThreads.find((t) => t.id === child.threadId);
      // ⛔ 子会话用聚类渲染：它本身可能就是某个**专家团的主会话**（成员已被顶层剔除，
      //    走 renderThreadRow 会把那一批成员会话整块漏掉）。
      return childThread ? <div className="dispatch-child" key={child.threadId}>{renderClusterList([childThread])}</div> : null;
    });
    /** 11-06 用户令（截图）：「子会话展开折叠放到会话选项里面，居中小长条」——
        单会话行的折叠键搬进行内（extras.footer），收起时不再多占一整行；展开体仍在行下面。 */
    const dispatchInfoOf = (threadId: string) => {
      const children = threadId ? (sourcedChildrenOf[threadId] ?? []) : [];
      if (!children.length) return null;
      const dispatchKey = `dispatch:${threadId}`;
      const collapsed = !expandedDispatchBlocks.has(dispatchKey);
      /* ⛔ 11-06 用户令：「子会话文字不要，就一个展开折叠图标就行了」——
         长条里只留箭头（数量与状态交给 title/aria-label，不在行内占字）。
         行外的专家团「子会话 · N」块仍保留文字（那是分组头，带数量有意义）。 */
      const bar = (
        <button type="button" className="thread-child-bar" title={collapsed ? `展开 ${children.length} 个子会话` : "收起子会话"} aria-label={collapsed ? `展开 ${children.length} 个子会话` : "收起子会话"} onClick={() => toggleDispatchBlock(dispatchKey)}>
          <ChevronDown size={9} className={`conv-section-chevron ${collapsed ? "" : "open"}`} />
        </button>
      );
      return { children, collapsed, bar };
    };
    const childrenAfter = (threadId: string) => {
      const info = dispatchInfoOf(threadId);
      if (!info) return null;
      return (
        <div className={`dispatch-children ${info.collapsed ? "collapsed" : "expanded"}`}>
          <button type="button" className="dispatch-children-label" title={info.collapsed ? `展开 ${info.children.length} 个子会话` : "收起子会话"} onClick={() => toggleDispatchBlock(`dispatch:${threadId}`)}>
            <ChevronDown size={11} className={`conv-section-chevron ${info.collapsed ? "" : "open"}`} />
            <CornerDownRight size={11} />子会话 · {info.children.length}
          </button>
          {!info.collapsed && childRowsOf(info.children)}
        </div>
      );
    };
    return (
      <>
        {clusters.map((cluster) => {
          /* ⛔⛔ **簇里的成员也要挂子会话**（09-25 代码审查抓到「会话消失」）：
             `sourcedChildIds` 会把**所有**被调度会话从顶层剔除，而成员会话自己也可能调度出东西
             （成员 → 子智能体）。成员只渲染在簇体内、不在顶层 ⇒ 只对 lead 调 childrenAfter 的话，
             这些孙会话**一处都不渲染 = 从侧栏彻底消失**（已在纯模块取证：childrenOf 的键是成员 id）。
             成员只在簇**展开**时可见 ⇒ 它们的子块同样只在展开时渲染（收起时一并收起，符合直觉）。 */
          const clusterOpen = expandedTeamClusters.has(cluster.teamId);
          const memberChildren = clusterOpen ? cluster.members.filter((member) => (sourcedChildrenOf[member.id] ?? []).length > 0) : [];
          return (
            <div className="dispatch-parent" key={`cluster-${cluster.teamId}`}>
              {renderClusterRow(cluster)}
              {childrenAfter(cluster.lead?.id ?? "")}
              {memberChildren.map((member) => (
                <Fragment key={`member-children-${member.id}`}>{childrenAfter(member.id)}</Fragment>
              ))}
            </div>
          );
        })}
        {singles.map((entry) => {
          const block = dispatchInfoOf(entry.id);
          return (
          <div className="dispatch-parent" key={entry.id}>
            {/* 10-04 扩展面：**走会话行自带的 extras.actions 插入点**（02-thread-attention-rows
                里 {extras?.actions} 就在行内部）—— 不另插兄弟节点，那样内容会落到行外面。
                ⛔ 只对单会话行给（专家团簇与调度子会话由 renderClusterRow /
                dispatch-children 自己管）。
                ⛔⛔ variant 必须传 **undefined** 而不是 "lead"：该参数会走
                `variant === "lead" ? leadBadge` 分支 ⇒ 给**每一行**都加上 lead 徽章
                （02-thread-attention-rows:213）—— 那是行为变更，不是加个插槽。
                ⛔ 传 threadId 是必需的：行级插槽必须知道自己在哪一行。
                11-06：子会话折叠键走 extras.footer 进**行内**（居中小长条）；展开体留在行下面。*/}
            {renderThreadRow(entry, undefined, {
              actions: <Slot id="sidebar.thread-row-actions" props={{ threadId: entry.id, thread: entry }} />,
              footer: block?.bar,
            })}
            {block && !block.collapsed ? <div className="dispatch-children expanded">{childRowsOf(block.children)}</div> : null}
          </div>
          );
        })}
      </>
    );
  };

  /* 12-25：品牌下方的版本号 + 更新绿点（启动只查一次，订阅 update 状态推送）。 */
  const brandUpdate = useSyncExternalStore(subscribeBrandUpdate, getBrandUpdateState, getBrandUpdateState);
  useEffect(() => { ensureLaunchUpdateCheck(); }, []);
  /* 12-25：侧栏会话列表跟随当前智能体（选 CLI 时只列它的直连会话）—— 空列表给一句引导。 */
  const activeSwitcherAgent = useSyncExternalStore(subscribeTaskAgent, getActiveTaskAgent, () => ({ kind: "default" } as const));
  /* 12-25 用户令：「切换智能体，对话框里面的会话内容也要跟着变」——
     切换后（且只在切换那一刻）：当前打开的会话已属于新智能体就保持；否则切到该智能体最近的会话；
     该智能体还没有会话 ⇒ startNewThread() 回欢迎页（新任务的 cwd/归属由当前智能体决定）。
     ⛔ 不碰别的智能体正在跑的会话（仍留在侧栏，用户可点开）；欢迎页（没有会话）时保持不动。 */
  const prevSwitcherAgentRef = useRef(activeSwitcherAgent);
  useEffect(() => {
    const prev = prevSwitcherAgentRef.current;
    prevSwitcherAgentRef.current = activeSwitcherAgent;
    /* 12-29：判同必须带 id（旧写法只比 cli 的 id ⇒ 预设↔预设切换被误判没换，对话框不跟着切）。 */
    const agentKey = (a: { kind: string; id?: string }) => (a.kind === "cli" || a.kind === "agent" ? `${a.kind}:${String(a.id ?? "")}` : a.kind);
    if (agentKey(prev) === agentKey(activeSwitcherAgent)) return;
    const target = pickThreadForAgent({
      activeAgent: activeSwitcherAgent,
      currentThreadId,
      engineThreads: threads,
      cliThreads: getCliSessionThreads(),
    });
    if (target.keep) return;
    if (target.threadId) void openThread(target.threadId);
    else startNewThread();
  }, [activeSwitcherAgent, currentThreadId, threads, openThread, startNewThread]);

  return (
    <>
    {!popoutThreadId ? (
      <aside className={`sidebar ${mobileNav ? "mobile-open" : ""} ${sidebarFlyout ? "flyout-open" : ""}${hideSidebarTags ? " hide-tags" : ""}`} onMouseEnter={() => sidebarCollapsed && setSidebarFlyout(true)} onMouseLeave={() => sidebarCollapsed && setSidebarFlyout(false)}>        <div className="brand-row">
              <button className={`brand-mark sidebar-toggle ${sidebarCollapsed ? "is-collapsed" : "is-expanded"}`} aria-label={narrow ? "Codex Harness" : sidebarCollapsed ? "展开侧栏" : "收起侧栏"} title={narrow ? "Codex Harness" : sidebarCollapsed ? "展开侧栏" : "收起侧栏"} onClick={() => { if (narrow) return; const next = !sidebarCollapsed; setSidebarCollapsed(next); localStorage.setItem("sidebar-collapsed", String(next)); }}>
                <img className="ch-logo ch-logo-img" src={`${import.meta.env.BASE_URL}icon.png`} alt="" aria-hidden="true" />
                <span className="sidebar-toggle-arrow"><ArrowLeft size={13} strokeWidth={2.4} /></span>
              </button>
              {!sidebarCollapsed && <div className="brand-text">
                <strong className="brand-name">Codex Harness</strong>
                {/* 12-25：品牌下方显示版本号；每次打开应用查一次更新，发现新版本时显示绿点。 */}
                <span className="brand-meta" title={brandUpdate.hasUpdate ? `发现新版本${brandUpdate.latestVersion ? ` v${brandUpdate.latestVersion}` : ""}（可在「检查更新」里下载安装）` : "当前版本"}>
                  <span className="brand-version">{brandUpdate.currentVersion ? `v${brandUpdate.currentVersion}` : "v—"}</span>
                  {brandUpdate.hasUpdate ? <span className="brand-update-dot" role="status" aria-label="发现新版本" /> : null}
                </span>
              </div>}
            </div>
            <div className="sidebar-tabs" role="navigation" aria-label="导航">
              <div className="sidebar-quick">
                {/* 12-25：任务智能体切换（在「新建任务」上方）—— 只影响之后的新任务，已有会话不变。 */}
                {!sidebarCollapsed && <TaskAgentSwitcher onNotice={(title, detail) => showToast(title, detail)} onOpenCliAgents={() => { setSettingsPage("cli-agents"); setSettingsOpen(true); }} />}
                <button className="sidebar-tab sidebar-quick-btn" title={`新建任务（${hk("Ctrl+N")}）`} onClick={() => startNewThread()}>
                  <MessageCirclePlus size={16} strokeWidth={2} className="ic-blue" /><span>新建任务</span><kbd className="quick-kbd">{hk("Ctrl+N")}</kbd>
                </button>
                {/* 12-29：普通账号「功能展示」范围 —— 未开放的功能入口隐藏（主进程 IPC 同步拦截）。 */}
                {featureAllowed(accountAccess, "harness-team") ? (
                  <>
                    <button
                      className="sidebar-tab sidebar-quick-btn sidebar-quick-boss ic-accent"
                      title={`新建协作模式会话（${bossShortcutLabel()}）：先选项目地址，再进欢迎界面；可建多个、互不干扰`}
                      onClick={() => openBossSession()}
                    >
                      <Crown size={15} /><span>协作模式</span><kbd className="quick-kbd">{bossShortcutLabel()}</kbd>
                    </button>
                    {/* 10-05 用户令：群聊入口放在「协作模式」下面（独立板块 src/features/harness-team）
                        12-30 用户令：入口名从「工作伙伴」改回「群聊」；侧栏会话上的「群调度」标记不动（那是"这条会话哪来的"）。 */}
                    <button
                      className="sidebar-tab sidebar-quick-btn sidebar-quick-boss ic-accent"
                      title="群聊：团队成员 + 伙伴，@ 一下就派活"
                      onClick={() => { void window.codex.popoutTeam(); }}
                    >
                      <MessagesSquare size={15} /><span>群聊</span>
                    </button>
                  </>
                ) : null}
                {/* 12-30 用户令：项目协同 + 个人看板合并成「项目看板」一个入口 —— 点击在按钮右侧弹出归属气泡，
                    由用户选进「个人看板」（个人能力、免登录）或「项目协同」（普通账号未开放项目协同上级联隐藏该项）。 */}
                <button
                  ref={boardPickBtnRef}
                  className="sidebar-tab sidebar-quick-btn sidebar-quick-board"
                  aria-haspopup="menu"
                  aria-expanded={boardPickOpen}
                  title="项目看板：点击选择归属 —— 个人看板（Git 提交 + 开发时间线，免登录）或 项目协同（甲方多厂家项目总控）"
                  onClick={() => setBoardPickOpen((v) => !v)}
                >
                  <Briefcase size={15} className="ic-cyan" /><span>项目看板</span>
                  <ChevronRight size={12} className="sidebar-quick-sub-arrow" />
                </button>
                <AnchorPopover
                  open={boardPickOpen}
                  anchor={boardPickBtnRef.current}
                  onClose={() => setBoardPickOpen(false)}
                  ignoreRef={boardPickBtnRef}
                  axis="x"
                  prefer="right"
                  align="center"
                  width={232}
                  height={176}
                  gap={10}
                  className="board-pick-bubble"
                  role="menu"
                  ariaLabel="项目看板归属"
                >
                  <div className="board-pick-title">项目看板 · 选归属</div>
                  <button
                    type="button"
                    role="menuitem"
                    className="board-pick-item"
                    onClick={() => { setBoardPickOpen(false); setSettingsPage("myboard"); setSettingsOpen(true); }}
                  >
                    <History size={15} className="ic-green" />
                    <span className="board-pick-text"><b>个人看板</b><small>Git 提交 + 开发时间线 · 免登录</small></span>
                  </button>
                  {featureAllowed(accountAccess, "project-hub") ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="board-pick-item"
                      onClick={() => { setBoardPickOpen(false); setSettingsPage("project-hub"); setSettingsOpen(true); }}
                    >
                      <Briefcase size={15} className="ic-cyan" />
                      <span className="board-pick-text"><b>项目协同</b><small>甲方多厂家项目总控 · 提交审核 / 会议 / 记忆</small></span>
                    </button>
                  ) : null}
                </AnchorPopover>

                {/* 12-25：收件箱（异步消息 + 唤醒），未读角标实时更新。 */}
                {!sidebarCollapsed && <InboxLauncher onNotice={(title, detail) => showToast(title, detail)} onOpenSettings={(page) => onOpenSettings?.(page)} />}
                {/* 11-18 用户令：「把自媒体工作台和功能拓展放到功能入口里面」
                    ⇒ 这两颗常驻按钮已移除；入口与动作统一由 function-menu 派发
                       （media → 独立窗口 / extensions → 拓展功能引导）。 */}
              </div>
            </div>
            {functionMenu.location === "top" && renderOptionsGroup("top")}
            {guideKey && <SidebarGuideModal guideKey={guideKey} onNavigate={navigateGuideTarget} onClose={() => setGuideKey(null)} />}
            <NewProjectDialog open={newProjectOpen} onClose={() => setNewProjectOpen(false)} onCreate={applyNewProject} />
            {/* 直达：关弹窗 + 直接开对应设置页（⛔ 不再经「设置 → 账户与模型」多一层） */}
            {loginMgrOpen && (
              <LoginManagerModal
                onNavigate={(page: LoginManagerTarget) => {
                  setSettingsPage(page);
                  setSettingsOpen(true);
                  setMobileNav(false);
                  setLoginMgrOpen(false);
                }}
                onClose={() => setLoginMgrOpen(false)}
              />
            )}
            {/* 10-25 用户令（对照其图二）：视图行 = 「项目」tab + 「任务」tab + 刷新 + 🔍搜索任务
                + 筛选（展开/折叠全部）+ 新建项目。
                ⛔ 刷新会话列表按钮是用户点名要保留的（重排时曾被挤掉，守卫【11u】钉着动作名）。
                ⛔ 分类视图（09-25）入口撤下：本地存过 "source" 的旧偏好由 useEffect 一次性回落 projects，
                口径与渲染仍保留在 lib/thread-source.mjs（守卫【156】仍在用其数据）。 */}
            <div className="view-tabs" role="tablist" aria-label="侧栏视图">
              <button className={`view-tab ${viewTab === "projects" ? "active" : ""}`} onClick={() => setViewTab("projects")} title="按项目分组查看" role="tab" aria-selected={viewTab === "projects"}><FolderOpen size={14} className="ic-amber" /><span>项目</span></button>
              <button className={`view-tab ${viewTab === "tasks" ? "active" : ""}`} onClick={() => setViewTab("tasks")} title="平铺全部任务（不分组）" role="tab" aria-selected={viewTab === "tasks"}><ListChecks size={14} className="ic-blue" /><span>任务</span></button>
              <button
                ref={moreBtnRef}
                type="button"
                className={`view-more-btn${moreMenu ? " is-open" : ""}`}
                title="会话列表操作"
                aria-haspopup="menu"
                aria-expanded={Boolean(moreMenu)}
                onClick={() => (moreMenu ? setMoreMenu(null) : openMoreMenu())}
              >
                <MoreHorizontal size={16} />
              </button>
              {moreMenu && createPortal(
                <div className="view-more-menu" role="menu" style={{ left: moreMenu.left, top: moreMenu.top }}>
                  <button className="view-more-item" role="menuitem" title="刷新会话列表" onClick={() => { setMoreMenu(null); void refreshWithReceipt((text: string) => showToast(text), "刷新会话列表", refreshThreads); }}>
                    <span className="view-toolbar-btn ic-blue"><ListRestart size={14} /></span><span>刷新会话列表</span>
                  </button>
                  <button className="view-more-item" role="menuitem" title="搜索任务" onClick={() => { setMoreMenu(null); setPaletteOpen(true); setPaletteQuery(""); setPaletteTab("all"); }}>
                    <span className="view-toolbar-btn ic-cyan"><Search size={14} /></span><span>搜索任务</span>
                  </button>
                  <button className="view-more-item" role="menuitem" disabled={viewTab !== "projects" || !projectGroups.length} title={viewTab === "tasks" ? "任务视图不分组，切到「项目」才能折叠" : sidebarAllCollapsed ? "展开全部项目" : "折叠全部项目"} onClick={() => { setMoreMenu(null); toggleAllSidebarSections(); }}>
                    <span className="view-toolbar-btn ic-violet">{sidebarAllCollapsed ? <Maximize2 size={14} /> : <Minimize2 size={14} />}</span><span>{sidebarAllCollapsed ? "展开全部项目" : "折叠全部项目"}</span>
                  </button>
                  <button className="view-more-item" role="menuitem" title={hideSidebarTags ? "显示会话 / 项目标签" : "隐藏会话 / 项目标签"} aria-pressed={hideSidebarTags} onClick={() => { setMoreMenu(null); toggleHideSidebarTags(); }}>
                    <span className={`view-toolbar-btn ic-violet${hideSidebarTags ? " is-on" : ""}`}><Tags size={14} /></span><span>{hideSidebarTags ? "显示标签" : "隐藏标签"}</span>
                  </button>
                  <button className="view-more-item" role="menuitem" title="新建项目（选择 / 创建 / 输入路径）" onClick={() => { setMoreMenu(null); setNewProjectOpen(true); }}>
                    <span className="view-toolbar-btn ic-green"><FolderPlus size={14} /></span><span>新建项目</span>
                  </button>
                </div>,
                document.body,
              )}
            </div>
            {/* 10-04 渲染层插槽：侧栏顶部（在会话列表之上）。插件放这里 = 常驻可见的入口
        （筛选器 / 快速操作 / 状态指示）。挂在 thread-list 里的话会随会话滚动，位置不固定。 */}
            <Slot id="sidebar.top" props={{ onOpenSettings }} loader={() => import("../../settings-devtools/DomainsPanel")} />
{/* 10-04 第 7 个插槽位：**侧栏中部**（工具条下方、会话列表之上，紧随 sidebar.top）。
                与 sidebar.top 的分工：那个是「应用级入口」（状态提醒类，一眼要看到），
                这个是「侧栏的一部分」（筛选器 / 视图内操作）—— 两个位置视觉相邻但语义不同，
                分开放是为了插件能按自己的性质选，不必都挤在同一个位置。
                ⛔ DOM 顺序是**契约的一部分**（守卫【268】钉死已登记插槽位不许被删），
                   所以只允许追加在既有插槽之后，不许插到既有按钮之间。*/}
            <Slot id="sidebar.middle" props={{ onOpenSettings }} loader={() => import("../../settings-devtools/DomainsPanel")} />
            <div className={`thread-list${viewTab === "tasks" ? " is-tasks" : ""}${listScrolling ? " is-scrolling" : ""}`} onScroll={markListScrolling}>
              {!loading && activeSwitcherAgent.kind === "cli" && listThreads.length === 0 ? (
                <div className="thread-list-empty-agent">
                  <p>还没有 {activeSwitcherAgent.name} 的会话</p>
                  <small>点「新建任务」发出第一条消息，就会由它直接执行</small>
                </div>
              ) : null}
              {loading ? Array.from({ length: 5 }).map((_, index) => <div className="thread-skeleton shimmer" key={index} />) : viewTab === "tasks" ? (
                /* 10-25 用户令：「项目选项旁边加一个任务选项」= 平铺全部会话（置顶优先、按最近活动排；
                   与项目视图共用 renderDispatchedList 同一渲染器）。
                   10-27 用户令（截图）：「已经显示调度会话，任务列表外面又全部显示一次」
                   ⇒ 与项目视图同口径：**先按 sourcedChildIds 把被调度会话从顶层剔除**，
                      它们缩进挂在发起调度的会话下面（同一个「↳ 调度会话 · N」折叠块），不再平铺重复。
                   ⛔ 这是 renderDispatchedList 的既有契约（见上面那段注释），漏了就是每个子会话多一行。 */
                <>{renderDispatchedList([...listThreads]
                  .filter((entry) => !sourcedChildIds.has(entry.id))
                  .sort((a, b) => Number(pinnedThreads.includes(b.id)) - Number(pinnedThreads.includes(a.id)) || b.updatedAt - a.updatedAt))}</>
              ) : viewTab === "projects" ? (
                <div className="project-list">
                  {projectGroups.length ? projectGroups.map(([cwd, items]) => {
                    const expanded = expandedProjects.has(cwd);
                    const projectTag = entityTags.projects[cwd];
                    /* ⛔ 11-01 用户令（对照截图）：「普通会话的项目 logo 蓝色，中枢会话的项目 logo 黄色」
                       ⇒ 配色按**项目里有没有指挥中枢会话**决定，而不是一律琥珀色。
                         中枢会话的判定与徽标同源（bossIds = 群 boss 线程，sessionIds = 已登记中枢）。 */
                    const hasBossThread = items.some((entry) => bossThreads.bossIds.includes(entry.id) || (bossThreads.sessionIds ?? []).includes(entry.id));
                    return (
                      <div key={cwd} data-project-cwd={cwd} className={`project-item ${expanded ? "expanded" : "collapsed"} ${projectMenu === cwd ? "menu-open" : ""} ${items.length ? "" : "is-empty"}`}>
                        <div className="project-item-head">
                          <button className="project-item-toggle" title={expanded ? "折叠项目" : "展开项目"} onClick={() => toggleProjectExpanded(cwd)}>
                            {/* 11-19 用户令：「展开折叠图标删了，项目图标左边对齐上面；项目图标做两张」
                                ⇒ 去掉独立箭头，文件夹图标自己表示状态：展开 = 打开的文件夹，折叠 = 闭合文件夹。
                                11-01 用户令：普通项目蓝、含指挥中枢的项目琥珀色 —— 一眼区分"这是中枢那个盘"。 */}
                            {expanded
                              ? <FolderOpen size={13} className={hasBossThread ? "ic-amber" : "ic-blue"} />
                              : <Folder size={13} className={hasBossThread ? "ic-amber" : "ic-blue"} />}
                            {projectTag && <span className="entity-tag project-custom-tag" style={{ "--tag-color": projectTag.color } as any} title={`标签：${projectTag.text}`}>{projectTag.text}</span>}
                            <strong>{projectNameOf(cwd)}</strong>
                          </button>
                          {/* 10-25 用户令（对照 ZCode）：项目行加「新建会话」图标（··· 之前）——
                              点击 = 切 workspace 到该项目 → 开新会话（首条消息发出时 cwd 落到该项目）。 */}
                          <button className="project-item-new-btn" title={"在 " + projectNameOf(cwd) + " 新建任务"} onClick={(event) => { event.stopPropagation(); event.currentTarget.blur(); bagSetWorkspaceForProject(cwd); }}><MessageCirclePlus size={13} /></button>
                          <button className="project-item-menu-btn" title="项目操作" aria-expanded={projectMenu === cwd} onClick={(event) => {
                            event.stopPropagation();
                            const open = projectMenu !== cwd;
                            if (open) {
                              /* 11-08 用户令：向侧栏右边弹出（portal 到 body）；右边/下边空间不够 ⇒ 按视口钳制
                                 （整体上移 = 「自适应往上」），⛔ 别嵌回 .thread-list（overflow 会裁掉）。
                                 ⛔ 横锚取**侧栏右缘**而不是按钮右缘：.sidebar 有 10px 右内边距 + 滚动条，
                                 锚按钮会让菜单左缘落进侧栏里（实测 240 < 256，看着还是"内嵌"）。 */
                              const rect = event.currentTarget.getBoundingClientRect();
                              projectMenuTriggerRect = rect;
                              const side = document.querySelector(".sidebar")?.getBoundingClientRect();
                              const width = 216;
                              /* 11-19 用户令「项目后面的三个点弹窗也一样，上下居中」：
                                 原 top = 按钮 top − 4 整块挂在下方（中心偏低 50px）；改成按按钮中心居中。
                                 133 = 实测高度（4 行 × 31 + padding/边框）。 */
                              const height = 133;
                              const left = Math.max(8, Math.min((side ? side.right : rect.right) + 6, window.innerWidth - width - 8));
                              const top = Math.max(8, Math.min(rect.top + rect.height / 2 - height / 2, window.innerHeight - height - 8));
                              const arrowTop = Math.max(top + 12, Math.min(rect.top + rect.height / 2, top + height - 12));
                              setProjectMenuPos({ top, left, arrowTop });
                            }
                            setProjectMenu(open ? cwd : null);
                          }}><MoreHorizontal size={14} /></button>
                          {projectMenu === cwd && createPortal(<>
                            {projectMenuPos && (
                              <span className="project-menu-arrow" style={{ top: projectMenuPos.arrowTop, left: projectMenuPos.left - 6 }} />
                            )}
                            <div className="project-menu" style={projectMenuPos ? { top: projectMenuPos.top, left: projectMenuPos.left } : undefined}>
                              <button onClick={() => { setProjectMenu(null); setDialogAnchor(projectDialogAnchor(cwd)); void app.openAppPrompt("修改项目名称", projectNameOf(cwd)).then((next) => { if (next != null) renameProject(cwd, next); }); }}><PenLine size={14} />编辑项目名称</button>
                              <button onClick={() => { setProjectMenu(null); openTagEditor({ kind: "project", id: cwd, title: projectNameOf(cwd), value: projectTag ?? null }); }}><Tag size={14} />{projectTag ? "编辑标签" : "添加标签"}</button>
                              <button onClick={() => { setProjectMenu(null); void window.codex.shellReveal(cwd).catch(() => undefined); }}><FolderOpen size={14} />打开项目文件</button>
                              <button className="danger" onClick={async () => {
                                setProjectMenu(null);
                                /* ⛔ 11-22 三次定稿：锚点 = 项目行**实时**矩形（与行垂直对齐）。
                                   跟菜单项会飘到行下面；用打开菜单那一刻的旧矩形会因重排错位。 */
                                setDialogAnchor(projectDialogAnchor(cwd));
                                if (!(await app.openAppConfirm("删除项目", `项目「${projectNameOf(cwd)}」下的全部会话与记录将被永久删除，此操作无法撤销。`, "永久删除"))) return;
                                unregisterKnownProject(cwd); void deleteThreadsByCwd(cwd, { confirmed: true });   /* 上面已确认过，别再弹第二个 */
                              }}><Trash2 size={14} />删除项目（含全部会话）</button>
                            </div>
                          </>,
                            document.body,
                          )}
                        </div>
                        {expanded && <div className="project-item-body">{items.length ? renderDispatchedList(
                          [...items]
                            // 子会话从顶层剔除（它们缩进挂在发起调度的会话下面，见 renderDispatchedList）
                            .filter((entry) => !sourcedChildIds.has(entry.id))
                            .sort((a, b) => Number(pinnedThreads.includes(b.id)) - Number(pinnedThreads.includes(a.id)) || b.updatedAt - a.updatedAt),
                        ) : <div className="empty-list">暂无任务</div>}</div>}
                      </div>
                    );
                  }) : <div className="empty-list">暂无项目</div>}
                </div>
              ) : (
                sourcedThreads.length ? <>{sourcedThreads.map((g) => (
                  <section className="conv-section" key={g.key}>
                    <button className="conv-section-label" title="折叠/展开分类" onClick={() => toggleSection(g.key)}>
                      <ChevronDown size={12} className={`conv-section-chevron ${collapsedSections.has(g.key) ? "" : "open"}`} />
                      <span>{g.label}</span><em>{g.items.length}</em>
                    </button>
                    {!collapsedSections.has(g.key) && <div className="conv-section-body">
                      {/* 顶层会话渲染后紧跟它**调度出去的会话**（缩进）—— 与项目视图共用同一实现。 */}
                      {renderDispatchedList(g.items)}
                    </div>}
                  </section>
                ))}</> : <div className="empty-list">{threads.length ? "当前筛选下暂无任务" : "暂无任务"}</div>
              )}
            </div>
            {/* 10-04 第 10 个插槽位：**侧栏底部**（会话列表之下、拓展功能组（bottom 位置）/账户行之上的常驻位）。
                用户指定的位置（截图里红框处）。语义 =「贴在侧栏下沿的常驻入口」——
                刚好是 sidebar.top（最上沿）的镜像，插件想"一直在但不抢顶部"就挂这里。
                ⛔ 位置在 thread-list **之外**、account-row **之上**：插进thread-list 会
                随会话滚动（位置不固定），插到 account-row 里会与账户/设置按钮抢位。
                ⚠️ 这里空间紧（下面紧邻可折叠的入口组 + 固定 42px 的账户行），**插槽内容宜少不宜多**
                —— 一个统计数字、一个开关那种；别往这里塞长列表。 */}
            <Slot id="sidebar.bottom" props={{ onOpenSettings }} loader={() => import("../../settings-devtools/DomainsPanel")} />
            {/* ── 底部入口组（10-22 用户要求：加折叠/展开；用户名行压在最底、折叠时 0 位移）──────────
                顺序 = [折叠头] → 自动化 → 前端开发 → 拓展 → 团队 → 个性化&记忆 → 登录管理 → 新手教程，
                最后一条才是账户行（用户名 + 手机/设置）。
                ⛔ 名字是用户逐条指定的（不再强求 4 字）；全称仍留在 title 与弹窗标题里。
                ⛔ 折叠**只收本组**（入口 `hidden` + 本组 `flex:none`）⇒ 空出来的高度被 `.thread-list`
                   （flex:1 1 0）吃掉；⛔ 别给账户行加占位/补白、⛔ 别把它挪进本组 —— 它是贴底的锚，
                   位置只由「侧栏最后一条」决定，与展开/折叠无关。 */}
            {functionMenu.location === "bottom" && renderOptionsGroup("bottom")}
            <FunctionMenuTourHost />
            <FunctionMenuEditorHost />
            <div className="account-row">
              <button className="account-avatar" title="账户菜单" onClick={() => { setAccountMenuSub(null); setAccountMenuOpen(!accountMenuOpen); }}>{userAvatar?.type === "image" && userAvatar.value ? <img src={userAvatar.value} alt="头像" /> : userAvatar?.type === "emoji" && userAvatar.value ? <span className="account-avatar-emoji">{userAvatar.value}</span> : <span className="account-avatar-letter">{username.trim().charAt(0).toUpperCase() || "?"}</span>}</button>
              {accountEditing ? (
                <input ref={accountNameRef} className="account-name-input" aria-label="修改名称" maxLength={24} autoFocus onFocus={(event) => event.currentTarget.select()} value={accountDraft} onChange={(event) => setAccountDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); saveAccountName(); } if (event.key === "Escape") { event.preventDefault(); setAccountEditing(false); } }} onBlur={saveAccountName} />
              ) : (
                <button className="account-name" title="账户菜单" onClick={() => { setAccountMenuSub(null); setAccountMenuOpen(!accountMenuOpen); }}>{username}</button>
              )}
              <UpdateBadge />

              {accountMenuOpen && (
                <div className="account-menu" role="menu" ref={accountMenuRef}>
                  {accountMenuSub === null && <>
                    <button className="account-menu-item" onClick={() => setAccountMenuSub("lang")}><Globe2 size={15} className="ic-cyan" /><span>界面语言</span><ChevronRight size={14} className="account-menu-arrow" /></button>
                    <div className="account-menu-item account-menu-theme" role="menuitem">
                      <Sun size={15} className="ic-pink" /><span>界面主题</span>
                        {/* 10-07：与设置页主题卡同一条切换链（过渡 + 完成后回执）——见 lib/visual-switch。
                            10-31：控件本体换成 ThemeQuickSwitch（滑轨胶囊 + 自绘日/月）；两枚按钮仍各走
                            `runVisualSwitch`，且 setTheme 用 flushSync 包住 —— 涟漪转场要求"回调返回时
                            DOM 已经是新主题"，否则拍到的两张快照一模一样，看着就是没动。 */}
                        <ThemeQuickSwitch
                          theme={theme}
                          onLight={() => runVisualSwitch("主题", themeLabelOf("light"), () => flushSync(() => setTheme("light")), showToast)}
                          onDark={() => runVisualSwitch("主题", themeLabelOf("dark"), () => flushSync(() => setTheme("dark")), showToast)}
                        />
                    </div>
                    <button className="account-menu-item" onClick={() => setAccountMenuSub("zoom")}><ZoomIn size={15} className="ic-violet" /><span>界面缩放</span><ChevronRight size={14} className="account-menu-arrow" /></button>
                    <button className="account-menu-item" onClick={() => setAccountMenuSub("update")}>
                      <RefreshCw size={15} className="ic-green" />
                      <span>检查更新</span>
                      <ChevronRight size={14} className="account-menu-arrow" />
                    </button>
                    <div className="account-menu-sep" />
                    <button className="account-menu-item" onClick={() => { setAccountMenuOpen(false); setSettingsPage("usage"); setSettingsOpen(true); }}><CircleGauge size={15} className="ic-blue" /><span>使用统计</span></button>
                    <button className="account-menu-item" onClick={() => { setAccountMenuOpen(false); setSettingsPage("user"); setSettingsOpen(true); setMobileNav(false); }}><UserRound size={15} className="ic-blue" /><span>用户中心</span></button>
                    <button className="account-menu-item" onClick={() => { setAccountMenuOpen(false); void window.codex.openExternal("https://dl.ppz123.asia/feedback.html"); }}><MessageSquarePlus size={15} className="ic-amber" /><span>问题反馈</span><ExternalLink size={12} className="account-menu-arrow" /></button>
                    <div className="account-menu-sep" />
                    <button className="account-menu-item" onClick={() => { setAccountMenuOpen(false); handleLogout(); }}><LogOut size={15} /><span>退出登录</span></button>
                  </>}
                  {accountMenuSub === "lang" && <>
                    <button className="account-menu-item account-menu-back" onClick={() => setAccountMenuSub(null)}><ChevronLeft size={14} /><span>界面语言</span></button>
                    {/* 10-07 审计补漏：English 那项早有回执（"英文界面即将上线"），
                        「简体中文」却一直静默 —— 同类操作两种待遇。补上同一条 showToast。 */}
                    <button className={`account-menu-item ${uiLang === "zh" ? "current" : ""}`} onClick={() => { setUiLang("zh"); setAccountMenuSub(null); showToast("界面语言已切换", "简体中文"); }}><span>简体中文</span>{uiLang === "zh" && <Check size={14} />}</button>
                    <button className={`account-menu-item ${uiLang === "en" ? "current" : ""}`} onClick={() => { setUiLang("en"); setAccountMenuSub(null); showToast("英文界面即将上线", "当前版本先提供简体中文"); }}><span>English</span>{uiLang === "en" && <Check size={14} />}</button>
                  </>}
                  {accountMenuSub === "zoom" && <>
                    <button className="account-menu-item account-menu-back" onClick={() => setAccountMenuSub(null)}><ChevronLeft size={14} /><span>界面缩放</span></button>
                    {[0.8, 0.9, 1, 1.1, 1.25].map((factor) => (
                      <button key={factor} className={`account-menu-item ${uiZoom === factor ? "current" : ""}`} onClick={() => { setUiZoom(factor); setAccountMenuSub(null); }}>
                        <span>{Math.round(factor * 100)}%</span>{uiZoom === factor && <Check size={14} />}
                      </button>
                    ))}
                  </>}
                  {accountMenuSub === "update" && <>
                    <button className="account-menu-item account-menu-back" onClick={() => setAccountMenuSub(null)}><ChevronLeft size={14} /><span>检查更新</span></button>
                    <div className="account-menu-section">
                      <div className="account-menu-row"><span className="account-menu-label">构建</span><span className="account-menu-value mono" title="构建期写进包体的指纹（YYYYMMDD-HHmm）">{buildStamp}</span></div>
                      <div className="account-menu-row"><span className="account-menu-label">产物</span><span className="account-menu-value mono" title="正在执行的渲染层 bundle（含内容 hash）">{bundleFile}</span></div>
                    </div>
                    {/* 11-21 重写：状态与动作都在 app-update 里，这里只挂一行 UI。 */}
                    <UpdateMenuRow />
                    <button className="account-menu-item" onClick={() => void copyBuildDiagnostics()}>
                      <ClipboardList size={15} /><span>复制诊断信息</span>
                    </button>
                  </>}
                </div>
              )}
              <button className="account-icon ic-cyan" title="移动端远程控制" onClick={() => { setMobileRemoteOpen(true); void window.codex.remoteStart().then((r) => setRemoteUrl(r.url)).catch(() => undefined); void window.codex.remoteStatus().then((s) => { setRemoteStatus(s.status); setRemoteDevices(s.devices); setRemoteUrl(s.url); }).catch(() => undefined); void window.codex.remoteQrcode().then((svg) => setRemoteQr(svg)).catch(() => undefined); void loadPairStates(); }}><Smartphone size={15} /></button>
              <button className="sidebar-settings ic-blue" title="设置" onClick={() => { setSettingsPage("appearance"); setSettingsOpen(true); setMobileNav(false); }}><Settings size={16} /></button>
            </div>
            {/* 受控：传 open ⇒ NewbieGuide 不再画自己那行入口（否则底部会出现两个「新手」） */}
            <NewbieGuide open={newbieOpen} onOpenChange={setNewbieOpen} onOpenSettings={onOpenSettings} />
          </aside>
    ) : null}
    {/* 11-20 用户令：「右上角的更新提醒弹窗就不要了，不要烦用户」——
        就绪状态只体现在账户行的蓝色胶囊上（点它安装），⛔ 不再弹提示条。 */}
    {/* ⛔ 10-13 关闭确认弹窗（应用内卡片，替代原生系统框）：自包含组件（自己订阅
        close-confirm:ask / 自己回包），主进程关窗守卫 preventDefault 后推事件到这里。 */}
    {/* 工作区外文件预览的授权确认（10-18，应用内模态；⛔ 不用系统弹窗） */}
    {/* 会话 / 项目标签编辑（10-25）：自订阅，portal 到 body。 */}
    <EntityTagEditorHost />
    </>
  );
}
