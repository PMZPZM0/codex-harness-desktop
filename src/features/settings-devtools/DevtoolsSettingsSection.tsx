/**
 * 设置页 · devtools（10-10 两级 IA；11-01 用户令：**工具分类做一级，明细进二级**）。
 *
 * ⛔ 11-01 改版（用户原话）：「把这个工具分类，改成外面只展示分类名字，二级弹窗预览内容，
 *   预览里面可以手动下载，外面卡片就是一键安装；做好下载/安装/卸载进度条，下载中和安装中可取消」。
 *   ⇒ 一级页不再有「运行时与工具链」这张总卡：7 个工具分类（基础运行时 / 桌面与浏览器自动化 /
 *   开发工具链 / 媒体与文档 / 本地智能 / 系统级安装 / 其它按需下载）+「工具自检与清单」直接成卡；
 *   每张分类卡带「一键安装（N）」，点卡进二级弹窗逐项手动下载 / 卸载 / 取消。
 *
 * ⛔ 两级 IA 契约不变（守卫【dtIA】）：一级只渲染分类卡片，面板内容只在 SettingsDialog 里出现。
 * ⛔ 一键安装的批处理状态挂在**本页**（不在弹窗里）：关掉弹窗后循环要继续、卡片上要看得到进度与取消。
 * ⛔ 两个声明式插槽 id 没改（`settings.devtools.bottom` / `settings.devtools.declared-plugins`）：
 *   它们是 electron/declared-plugins.ts 的 KNOWN_SLOTS 白名单项、也是用户 JSON 插件能挂的位置。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * 【专家联动铁律】（2026-11-18 用户令，新增工具/卡片时必读）
 *
 *   用户原话：「以后往里面加东西，都要配套联动已有或者新建专家；专家顾名思义专业人员，
 *   专家肯定要上来技能齐全，专业工具齐全。」「自媒体还要联动自媒体工作台，深度联动。」
 *
 *   ⇒ 加任何一张卡 / 一个运行时工具，必须**同时**回答三个问题，缺一条不算完成：
 *     ① 谁用它？  —— 归属哪个**大类**（下表五类之一，或明确新增一类）；
 *     ② 凭什么专业？ —— 该专家声明**技能**（skills）与**专业工具**（tools）清单；
 *     ③ 怎么串起来？ —— 有一条「交给 X 专家」→ 开该专家会话并预填任务
 *                        （⛔ 只给安装按钮 = 没联动）。
 *
 *   ⛔ 不许这样：只加安装/下载卡片，不写专家归属、不写技能与工具清单。
 *     结果就是用户装完一堆工具，不知道谁用、什么时候用 —— 这正是 11-17「功能太分散」的根因。
 *
 *   ── 五个大类（用户 11-18：「分的太细了，大类就行」）────────────────────────
 *
 *   A. 开发与环境  → 「筑基」（新建）
 *      含：基础运行时 · 开发工具链 · 系统级安装（Docker/OpenSSL）· 工具自检 · 能力链路 · Laya
 *      技能：环境诊断 / 版本探测 / 依赖修复        工具：bundled-tool、engine
 *
 *   B. 自动化与设备 → 「掌控」（新建）
 *      含：桌面与浏览器自动化（Nuphus/ponytail/Ego Lite）· 手机控制 · ApkStart · Husk
 *      技能：浏览器自动化 / adb 截图 / 侧载        工具：computer-use、nuphus、phone-harness
 *
 *   C. 办公与文档  → 「通译」（新建）
 *      含：飞书 CLI · Filee · markitdown · 知识库语义检索（kb-embedding）· 精选技能包
 *      技能：lark-* 全套 · 文档转换 · 知识库构建    工具：lark CLI、markitdown、kb-embedding
 *
 *   D. 创作与自媒体 → 文枢团（内容）+ 剪承团（视频）+ 知微（流量）+ 拔节团（增长）+「造物」
 *      含：FFmpeg · Craft 全家桶 · OpenFilm · MoeKoe · OpenMAIC · **自媒体工作台（media-desk）**
 *      「造物」补视觉体系（品牌/版式/动效）；课程与音乐暂挂造物。
 *
 *      ⭐ 自媒体工作台要**深度联动**（用户 11-18 点名）——现状与缺口：
 *       · 已有：`media_desk` 工具（state / capture / draft / produce / schedule / metric /
 *         insights / style / delete / undo），专家在群聊派活时读写的是**同一份** state.json
 *         （`<userData>/media-desk-host/media-desk/state.json`），不是复制一份数据。
 *       · 缺口 ①：工作台自己的排期（上游 `schedule_item`）与系统排期（scheduler-ipc）**不互通**
 *         ⇒ 排到点的内容不会自动开跑，用户以为"排期了就会发"。
 *       · 缺口 ②：工作台成稿没有「交群评审」「派给剪承团做视频」「按设计参考改视觉」三条出口。
 *       · 缺口 ③：复盘（metric / insights）没有喂给观澜团，也不回写下一轮选题。
 *       · 缺口 ④：界面里没有专家入口（只有 Codex 工具能调，用户看不见"找谁"）。
 *
 *   E. 前端与设计  → 「执矩团」（已有）+「造物」（新建）
 *      含：**设计参考库**（design-library，84 份 DESIGN.md）· **前端开发画布**（ui-sketch）·
 *          **组件库**（component-library）· 技能 frontend-ui-design
 *      技能：frontend-ui-design、design_md（参考检索）、frontend_get_doc / apply_doc（画布）
 *      缺口：三处**互不相通**（设计库 ↔ 画布 ↔ 组件库 无互跳，画布只「交给 Codex」），
 *            且都没有专家入口。⛔ 禁忌：**画布内不许再嵌组件库面板**（用户 11-15 已否），
 *            要联动就「跳出去 / 带过去」。
 *
 *   F. 逆向分析    → 已有专家「洞见」（REA），不新建
 *
 *   ⇒ 新增卡片先归类到 A~E；五类都装不下才允许新增第六类，并在本表与
 *     docs/DEVTOOLS-EXPERT-MAP.md 同步登记。⛔ 缺口只允许变少。
 * ══════════════════════════════════════════════════════════════════════════
 */
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Activity, AlertTriangle, Bot, Box, Boxes, Brain, ChevronRight, Copy, Files, Film, Gamepad2, GraduationCap, LayoutTemplate, Music2, PackageOpen, Palette, Puzzle, Smartphone, TerminalSquare, Trash2, X, Sparkles } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { copyTextToClipboard } from "../../lib/clipboard";
import { Slot } from "../../runtime/Slot";
import { RuntimeToolsPanel } from "./RuntimeToolsPanel";
import { ToolsHealthPanel } from "./ToolsHealthPanel";
import { PhoneHarnessCard } from "./PhoneHarnessCard";
import { LayaCard } from "./LayaCard";
import { OpenfilmCard } from "../openfilm";
import { MoeKoeCard } from "./MoeKoeCard";
import { FeishuCliCard } from "./FeishuCliCard";
import { CliToolCard } from "./CliToolCard";
import { ModelingSuiteCard } from "./ModelingSuiteCard";
import { ModelingToolCard } from "./ModelingToolCard";
import { OrenCutCard } from "./OrenCutCard";
import { FrontendDesignCard } from "./FrontendDesignCard";
import { FileeCard } from "./FileeCard";
import { ApkStartCard } from "./ApkStartCard";
import { ArtCraftSuite } from "./ArtCraftSuite";
import { OpenMaicCard } from "./OpenMaicCard";
import { HuskCard } from "./HuskCard";
import { SkillPacksPanel } from "../skill-packs";
import { useEscapeLayer } from "../../hooks/useEscapeLayer";
import { RUNTIME_GROUPS, groupOfCardKey, isInstallable, isRemovable, readyLabel, runtimeGroupItems, type RuntimeBatch, type RuntimeGroup, type RuntimeRow } from "./runtime-groups";

export type DevtoolsSettingsSectionProps = {
  /** 11-18：卡片 → 负责专家（点一下去专家中心）。没传就不显示这一行。 */
  onOpenExperts?: (expert: string, tool: string) => void; downloadSource?: any; setNotice: any; devRuntimes: any; runtimeInstalling: any; runtimeUninstalling: any; runtimePercent: any; runtimeStage: any; runtimeSpeed: any; runtimeProgress: any; installDevRuntime: any; uninstallDevRuntime: any; cancelDevRuntime: any; runtimeModal: any; setRuntimeModal: any; };

/** 一级卡片的 key —— 也是弹窗的开关值（同时只开一个）。 */
type DevtoolsCardKey = "tools-health" | "skill-packs" | "moekoe" | "phone" | "laya" | "feishu-cli" | "crossdesk" | "freefall" | "douyin-cli" | "modeling" | "frontend-design" | "filee" | "apkstart" | "artcraft" | "openmaic" | "husk" | "openfilm" | "orencut" | "domains" | "plugins" | `tools-${RuntimeGroup["key"]}`;

type CardSpec = { key: DevtoolsCardKey; icon: ReactNode; title: string; desc: string; stat: string; group?: RuntimeGroup };

/* ⛔⛔ 11-18 用户令：「以后往里面加东西，都要配套联动已有或者新建专家」。
   这张表就是**卡片 → 负责专家**的单一真相源（五大类见文件头）。新增卡片时必须在下面补一行，
   ⛔ 不许只加安装按钮不给「找谁」。专家名与 expert-teams.json 里的主理人名一致。 */
const CARD_EXPERT: Record<string, string> = {
  "tools-base": "筑基",
  "tools-devchain": "筑基",
  "tools-system": "筑基",
  "tools-health": "筑基",
  "laya": "筑基",
  "tools-auto": "掌控",
  "phone": "掌控",
  "apkstart": "掌控",
  "husk": "掌控",
  "feishu-cli": "通译",
  crossdesk: "掌控",
  /* 12-17：语音屏幕代理属 B 类（桌面自动化），归「掌控」。 */
  freefall: "掌控",
  "douyin-cli": "文枢",
  /* 12-13：3D 建模归 D 类（创作与自媒体/造物线），但用的是已有专家团「鲁班」（不做第二份 3D 专家）。 */
  modeling: "鲁班",
  "frontend-design": "执矩",
  "filee": "通译",
  "skill-packs": "通译",
  "tools-ai": "通译",
  "tools-media": "剪承",
  /* 11-19 用户令：「外面这张知微卡重复了，删了，保留里面的」——知微（Cheat On 内容评分）不再单独成卡，
     它是「精选技能包」里的一行（id=cheat-on-content），专家归属跟着那一行走（catalog 的 experts 字段）。 */
  "openfilm": "剪承",
  "artcraft": "造物",
  "moekoe": "造物",
  "openmaic": "造物",
  "tools-ondemand": "洞见",
};

function CardBody({ card, onOpen }: { card: CardSpec; onOpen: () => void }) {
  return (
    <button type="button" className="devtools-card-open" onClick={onOpen} aria-label={`打开${card.title}`}>
      <span className="devtools-card-logo">{card.icon}</span>
      <span className="devtools-card-copy">
        <strong>{card.title}</strong>
        <small>{card.desc}</small>
        <span className="devtools-card-stat">{card.stat}</span>
      </span>
      <ChevronRight size={15} className="devtools-card-arrow" />
    </button>
  );
}

/** 开发工具设置：运行时安装/卸载、进度与能力探测入口。 */
export function DevtoolsSettingsSection(props: DevtoolsSettingsSectionProps) {
  const { setNotice, devRuntimes, runtimeInstalling, runtimeUninstalling, runtimePercent, runtimeStage, runtimeSpeed, runtimeProgress, installDevRuntime, uninstallDevRuntime, cancelDevRuntime, runtimeModal, setRuntimeModal } = props;
  const [openCard, setOpenCard] = useState<DevtoolsCardKey | null>(null);
  /* 分类卡「一键卸载」的确认（真删本地文件，不可恢复）：卡片上直接点 → 弹确认 → 才执行。 */
  const [confirmCardUninstall, setConfirmCardUninstall] = useState<{ card: string; title: string; list: RuntimeRow[] } | null>(null);
  const runtimes = (Array.isArray(devRuntimes) ? devRuntimes : []) as RuntimeRow[];

  /* ── 一键安装 / 一键卸载（串行、可取消）────────────────────────────────────
     ⛔ 必须挂在本页：放在弹窗里的话，用户关窗后组件卸载，循环还在跑却看不到进度、也点不到取消。
     串行而非并发：两个工具同时解压会互相踩 staging 目录。 */
  const [batch, setBatch] = useState<RuntimeBatch>({ kind: null, done: 0, total: 0, id: "", name: "", card: "" });
  const batchRunning = useRef(false);
  const batchCancel = useRef(false);
  const runBatch = async (kind: "install" | "uninstall", list: RuntimeRow[], cardKey: string) => {
    if (!list.length || batchRunning.current) return;
    batchRunning.current = true;
    batchCancel.current = false;
    const progress = (i: number) => setBatch({ kind, done: i, total: list.length, id: list[i]?.id ?? "", name: list[i]?.name ?? "", card: cardKey });
    progress(0);
    let ok = 0;
    let failed = 0;
    for (let i = 0; i < list.length; i += 1) {
      if (batchCancel.current) break;
      progress(i);
      try {
        /* ⛔ 11-01 用户实测「安装失败却在顶部报安装完成：成功 1/1」：
           install/uninstallDevRuntime 内部 catch 了错误、**不抛** ⇒ 这里必须按返回值计数。 */
        const succeeded = kind === "install" ? await installDevRuntime(list[i].id) : await uninstallDevRuntime(list[i].id);
        if (succeeded === false) failed += 1; else ok += 1;
      } catch { failed += 1; /* 单项失败不中断整批 */ }
    }
    batchRunning.current = false;
    setBatch({ kind: null, done: 0, total: 0, id: "", name: "", card: "" });
    const cancelled = batchCancel.current;
    batchCancel.current = false;
    const label = kind === "install" ? "安装" : "卸载";
    setNotice(cancelled
      ? `已取消：完成 ${ok} / ${list.length}${failed ? `，失败 ${failed}` : ""}`
      : `${label}完成：成功 ${ok} / ${list.length}${failed ? `，失败 ${failed}` : ""}`);
  };
  const cancelBatch = () => {
    batchCancel.current = true;
    // 只有安装/下载能取消（runtime:cancel 只认安装进程）；卸载只能等它删完。
    if (batch.kind === "install" && batch.id) void cancelDevRuntime(batch.id);
  };

  /* 精选技能包（10-30）：卡片上写错状态比不写更糟；关掉面板时再刷新。 */
  const [skillPackStat, setSkillPackStat] = useState<string>("读取中…");
  useEffect(() => {
    window.codex.listSkillPacks()
      .then((rows) => {
        const installed = rows.filter((row) => row.installed).length;
        setSkillPackStat(installed ? `已装 ${installed} / ${rows.length} 个包` : `未安装 · ${rows.length} 个可选`);
      })
      .catch(() => setSkillPackStat("读取中…"));
  }, [openCard]);

  /* 安装/卸载失败的「完整报错」弹窗（10-11）：多行报错原文完整展示（pre-wrap 可滚动），
     单行 toast 只承载摘要。⛔ 层级 950 > SettingsDialog 的 900；Esc 走全局 ESC 栈（只关最上层）。 */
  useEscapeLayer(Boolean(runtimeModal?.failed), () => setRuntimeModal(null));
  const failedPrompt: string = runtimeModal?.failed ? (runtimes.find((r) => r.id === runtimeModal.id)?.fallbackPrompt ?? "") : "";

  /* 工具分类卡片：分类名 + 一句定位 + 已就绪数；「一键安装」在卡片底部（只对可下载项生效）。 */
  const toolCards: CardSpec[] = RUNTIME_GROUPS.map((group) => {
    const items = runtimeGroupItems(group, runtimes);
    return { key: `tools-${group.key}` as DevtoolsCardKey, icon: group.icon, title: group.title, desc: group.desc, stat: runtimes.length ? readyLabel(items) : "正在读取状态…", group };
  });
  toolCards.push({ key: "tools-health", icon: <Activity size={15} />, title: "工具自检与清单", desc: "逐个验证已装工具能不能真跑；工具清单可整段复制给 Codex", stat: "点开逐个验证" });

  const moekoeRuntime = runtimes.find((row) => row.id === "moekoe");
  /* 3D 建模（12-13）：两款都可按需装，卡面只报「装了几款」，明细在弹窗里。 */
  const modelingReady = ["sculta", "blender"].filter((id) => runtimes.find((row) => row.id === id)?.installed).length;
  const modelingStat = runtimeInstalling === "sculta" || runtimeInstalling === "blender"
    ? "安装中…"
    : modelingReady === 2 ? "已装 2/2 · Codex 可直接调用"
      : modelingReady === 1 ? "已装 1/2 · 点开补装另一款"
        : "两款可选 · 按需下载";
  const allOtherCards: CardSpec[] = [
    { key: "skill-packs", icon: <PackageOpen size={15} />, title: "精选技能包", desc: "第三方技能：工程流程 / 图表设计 / 循证生活指南，装到本地技能目录", stat: skillPackStat },
    { key: "moekoe", icon: <Music2 size={15} />, title: "MoeKoe 音乐", desc: "外部酷狗客户端：Codex 通过 6521 API 搜歌/播放", stat: runtimeInstalling === "moekoe" ? "安装中…" : moekoeRuntime?.installed ? "已安装 · 可从 Codex 调用" : "未安装 · 点开安装" },
    { key: "phone", icon: <Smartphone size={15} />, title: "手机控制", desc: "让 Codex 直接操作手机：看屏幕、点按、打字、读日志", stat: "Android（adb）· iPhone 需 mac" },
    { key: "laya", icon: <Brain size={15} />, title: "Laya 智能判断", desc: "思考等级「自动」档的本地决策端（Python）", stat: "本地 · 可选安装" },
    { key: "feishu-cli", icon: <Bot size={15} />, title: "飞书 CLI", desc: "官方命令行（@larksuite/cli）：让 Codex 代你操作飞书", stat: "按需安装 · 需登录一次" },
    { key: "crossdesk", icon: <Boxes size={15} />, title: "CrossDesk 远程桌面 CLI", desc: "开源跨平台远控（kunkundi/crossdesk）：9 位设备 ID 连接远端，Codex 可调用", stat: "按需下载 · 不随包" },
    { key: "freefall", icon: <TerminalSquare size={15} />, title: "Freefall 语音屏幕代理", desc: "开源语音 + 屏幕代理（MIT）：说一句话让模型看屏幕、点按操作电脑；CLI + 标准 MCP", stat: "按需下载 · 不写系统" },
    { key: "douyin-cli", icon: <Music2 size={15} />, title: "抖音开放 CLI", desc: "抖音官方 CLI：扫码登录后查视频 / 账号 / 收藏、解析文案", stat: "按需下载 · 需扫码登录" },
    { key: "modeling", icon: <Box size={15} />, title: "3D 建模", desc: "Sculta（纯 Rust 参数化零件）· Blender（场景组装与渲染）：两款按需下载", stat: modelingStat },
    { key: "frontend-design", icon: <LayoutTemplate size={15} />, title: "前端与设计", desc: "组件库（Uiverse）· 前端画布（m3e-canvas）· AI 画布工作流", stat: "内置 · 可检查上游更新" },
    { key: "filee", icon: <Files size={15} />, title: "Filee 文件转换", desc: "244 种格式本地离线互转（图片/PDF/Office/电子书/音视频/归档），不需要 Office", stat: "按需安装 · 完全离线 · 可卸载" },
    { key: "apkstart", icon: <Gamepad2 size={15} />, title: "ApkStart 安卓运行器", desc: "本机运行 Android 应用：装 APK、独立窗口运行，Codex 可截图/读日志/adb 测试", stat: "按需安装 · 仅 Windows · 首启下运行时" },
    { key: "artcraft", icon: <Palette size={15} />, title: "Craft 全家桶", desc: "19 个创作 App（17 官方 + 2 社区）：图像 / 矢量 / 视频 / 动效 / 音频 / 文档 / 表格 / PDF / CAD", stat: runtimeInstalling === "artcraft" ? "安装中…" : "按需安装 · 启动器约 11 MB · 应用按需装" },
    { key: "openmaic", icon: <GraduationCap size={15} />, title: "OpenMAIC 互动课堂", desc: "多智能体互动课堂：一句话生成带 AI 老师/同学、幻灯片、测验与互动模拟的课程", stat: "按需安装 · 本机构建 · 约 5GB" },
    { key: "husk", icon: <Smartphone size={15} />, title: "Husk（iPhone 跑 Android）", desc: "在 iPhone 上跑 Android 应用/游戏：下载官方 IPA，侧载后导入 APK 全屏运行", stat: "按需下载 · iOS 15.5+ · 约 142 MB" },
    { key: "openfilm", icon: <Film size={15} />, title: "OpenFilm 视频剪辑", desc: "第三方开源（MIT）：让 Codex 直接剪片，Studio 里手改", stat: "按需下载 · 国内镜像加速 · 可卸载" },
    /* 11-28 用户令：「跟开发工具里面的飞书 cli 界面一样」⇒ 开发工具里必须有这张卡（用户实测看不到入口）。 */
    { key: "orencut", icon: <Sparkles size={15} />, title: "OrenCut 动效组件库", desc: "第三方开源（MIT）：33 个可编辑的静音动效组件，右栏「动效」页预览", stat: "按需下载 · 纯静态站 · 可卸载" },
    { key: "domains", icon: <Boxes size={15} />, title: "功能域", desc: "启用 / 停用功能板块（停用下次启动生效）", stat: "声明式插槽 · 可被插件替换" },
    { key: "plugins", icon: <Puzzle size={15} />, title: "声明式插件", desc: "只用 JSON 往插槽挂内容、调已有通道，无代码", stat: "放好即生效 · 无需重启" },
  ];
  /* 抖音官方安装器只有 Windows 版（install.ps1）⇒ mac 上不出这张卡，点了必然失败。
     ⛔ 后端 `installDouyinCli` 另有同名平台门控兜底（双保险，别只做 UI 隐藏）。
     ⛔ preload 暴露了 platform，但生成类型没带它（与 MoeKoeCard 同口径收窄，别加 `any`）。 */
  const hostPlatform = (window.codex as { platform?: string })?.platform;
  const otherCards = hostPlatform === "darwin" ? allOtherCards.filter((card) => card.key !== "douyin-cli") : allOtherCards;
  const activeGroup = openCard ? groupOfCardKey(openCard) : undefined;
  const activeToolCard = toolCards.find((card) => card.key === openCard);
  const activeOtherCard = otherCards.find((card) => card.key === openCard);

  /** 卡片底部动作：批处理中 → 进度 + 取消；有可下载项 → 一键安装；否则留空。 */
  const renderCardAction = (card: CardSpec) => {
    if (!card.group) return null;
    const items = runtimeGroupItems(card.group, runtimes);
    const batching = batch.kind !== null && batch.card === card.key;
    const busyRow = items.find((row) => runtimeInstalling === row.id || runtimeUninstalling === row.id) ?? null;
    if (batching || busyRow) {
      const activeId = batching ? batch.id : busyRow?.id ?? "";
      const uninstalling = batching ? batch.kind === "uninstall" : runtimeUninstalling === busyRow?.id;
      const percent = Math.round(Number(runtimePercent?.[activeId] ?? 0));
      return (
        <div className="devtools-card-progress">
          <span className="devtools-card-progress-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${percent}%` }} />
          </span>
          <span className="devtools-card-progress-text">
            {batching
              ? `${uninstalling ? "卸载" : "安装"} ${Math.min(batch.done + 1, batch.total)}/${batch.total} · ${batch.name}`
              : `${uninstalling ? "卸载" : "安装"}中 · ${busyRow?.name ?? ""}`} · {percent}%
          </span>
          {uninstalling ? null : <button type="button" className="secondary-setting devtools-card-cancel" onClick={cancelBatch}>取消</button>}
        </div>
      );
    }
    const installables = items.filter(isInstallable);
    const removables = items.filter(isRemovable);
    if (!installables.length && !removables.length) return null;
    return (
      <div className="devtools-card-actions">
        {removables.length ? (
          <button type="button" className="secondary-setting devtools-card-uninstall" disabled={batch.kind !== null}
            title={batch.kind !== null ? "另一组正在安装/卸载，等它跑完再操作" : `卸载这一组已装的 ${removables.length} 项`}
            onClick={() => setConfirmCardUninstall({ card: card.key, title: card.title, list: removables })}>
            <Trash2 size={13} />一键卸载（{removables.length}）
          </button>
        ) : null}
        {installables.length ? (
          <button type="button" className="primary-setting devtools-card-install" disabled={batch.kind !== null}
            title={batch.kind !== null ? "另一组正在安装/卸载，等它跑完再装这一组" : undefined}
            onClick={() => void runBatch("install", installables, card.key)}>
            一键安装（{installables.length}）
          </button>
        ) : null}
      </div>
    );
  };

  /* Orca 智能体已挪到「设置 → 专家/专家团」（10-31 用户令：它是调度对象，不是开发工具）。 */
  const expertAction = (card: CardSpec) => props.onOpenExperts && CARD_EXPERT[card.key] ? (
    <button type="button" className="devtools-card-expert" onClick={() => props.onOpenExperts?.(CARD_EXPERT[card.key], card.title)}>交给 {CARD_EXPERT[card.key]}</button>
  ) : null;

  return (
    <>
      <section className="settings-section stack">
        <p className="settings-card-hint">工具按用途分成 7 类：外面只看分类与就绪数，卡片上直接一键安装；点开卡片逐项手动下载 / 卸载，下载中可取消。</p>
        <div className="settings-subhead">工具链与运行时<span className="settings-subhead-hint">点分类看明细 · 卡片底部一键安装</span></div>
        <div className="devtools-cards" data-count={toolCards.length}>
          {toolCards.map((card) => (
            <div className="devtools-card" key={card.key} data-card={card.key}>
              <CardBody card={card} onOpen={() => setOpenCard(card.key)} />
              {renderCardAction(card)}
              {expertAction(card)}
            </div>
          ))}
        </div>
        <div className="settings-subhead">拓展与集成<span className="settings-subhead-hint">点卡片打开详情</span></div>
        <div className="devtools-cards" data-count={otherCards.length}>
          {otherCards.map((card) => (
            <div className="devtools-card" key={card.key} data-card={card.key}>
              <CardBody card={card} onOpen={() => setOpenCard(card.key)} />
              {expertAction(card)}
            </div>
          ))}
        </div>
        {/* 10-08 迁移：语音模型 / 音色克隆模型的选择项已搬到「设置 → 语音通话」——
            用户要求语音相关的东西集中在一处（音色 / 模型 / 播报 / 语速同页）。
            ⛔ 这里只留一句指路，不要再留第二份渲染（同一份状态两处渲染 = 双真相源）。 */}
        <p className="settings-card-hint">
          声明：影视源（LibreTV/TVBox）**仅用于第三方接口调用/检索与打开**，不内置、不下载、不缓存、不代理影视内容；本应用未收取费用、未对源站或内容进行二次创作，影视版权归源站及权利人，可用性由源站决定。
          <button
            type="button"
            className="secondary-setting"
            style={{ marginLeft: 8 }}
            onClick={() => { void window.codex.getUserData().then((dir) => window.codex.shellReveal(dir)).catch(() => undefined); }}
          >
            打开数据目录（media-sources.json）
          </button>
        </p>
        <p className="settings-card-hint">语音模型（识别 + 合成）与音色克隆模型已移到<strong>设置 → 语音通话</strong>，和音色、语速同页管理。</p>
        {/* 11-22 用户令：下载 / 安装失败可以交给 Codex（各处网络差异大，镜像不一定通）。 */}
        <p className="settings-card-hint" data-devtools-help-hint>
          这里的下载 / 安装失败都不用自己排查：镜像通不通取决于你的网络。直接在对话里说「帮我装一下 <strong>XXX</strong>」，
          Codex 会用命令行在本机装好；macOS 与 Windows 都适用。
        </p>
      </section>

      {/* ── 二级：弹窗（内容一律在这里，⛔ 不内嵌到上面的一级页）────────────────── */}
      {activeGroup && activeToolCard && (
        <SettingsDialog title={activeGroup.title} icon={activeGroup.icon} hint={`${activeGroup.hint} · 逐项手动下载 / 卸载`} size="lg" onClose={() => setOpenCard(null)}>
          <RuntimeToolsPanel
            group={activeGroup}
            devRuntimes={runtimes}
            runtimeInstalling={runtimeInstalling} runtimeUninstalling={runtimeUninstalling}
            runtimePercent={runtimePercent} runtimeStage={runtimeStage} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress}
            installDevRuntime={installDevRuntime} uninstallDevRuntime={uninstallDevRuntime} cancelDevRuntime={cancelDevRuntime}
            setNotice={setNotice} setRuntimeModal={setRuntimeModal} batch={batch} runBatch={runBatch}
          />
        </SettingsDialog>
      )}
      {openCard === "tools-health" && activeToolCard && (
        <SettingsDialog title={activeToolCard.title} icon={<Activity size={15} />} hint="真跑版本命令 · 清单可复制给 Codex" size="lg" onClose={() => setOpenCard(null)}>
          <ToolsHealthPanel devRuntimes={runtimes} setNotice={setNotice} />
        </SettingsDialog>
      )}
      {openCard === "husk" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Smartphone size={15} />} hint="电脑准备 IPA · iPhone 上侧载 · iOS 15.5+" size="md" onClose={() => setOpenCard(null)}>
          {/* Husk（11-14，Leviidev/Husk，GPL-2.0）：安装走 runtime:install 的 GitHub release 直下型（只下 IPA）。 */}
          <HuskCard setNotice={setNotice} installDevRuntime={installDevRuntime} runtimeInstalling={runtimeInstalling} uninstallDevRuntime={uninstallDevRuntime} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} setRuntimeModal={setRuntimeModal} />
        </SettingsDialog>
      )}
      {openCard === "orencut" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Sparkles size={15} />} hint="第三方开源项目 · 按需下载 · 不随包分发" size="md" onClose={() => setOpenCard(null)}>
          <OrenCutCard setNotice={setNotice} />
        </SettingsDialog>
      )}
      {openCard === "openfilm" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Film size={15} />} hint="第三方开源项目 · 按需下载 · 不随包分发" size="md" onClose={() => setOpenCard(null)}>
          <OpenfilmCard />
        </SettingsDialog>
      )}
      {openCard === "phone" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Smartphone size={15} />} hint="装机 · 关遥测 · 注册技能 · 权限引导" onClose={() => setOpenCard(null)}>
          {/* 手机控制（09-27）：上游 phone-harness 是 Python CLI 不是 MCP 服务，
              所以不做连接器模板，做成工具卡：装机 + 关遥测 + 注册技能 + 权限引导。 */}
          <PhoneHarnessCard setNotice={setNotice} installDevRuntime={installDevRuntime} cancelDevRuntime={cancelDevRuntime} runtimeInstalling={runtimeInstalling} runtimePercent={runtimePercent} runtimeStage={runtimeStage} />
        </SettingsDialog>
      )}
      {openCard === "skill-packs" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<PackageOpen size={15} />} hint="技能包 · 国内镜像下载 · 装完自动重启引擎" size="md" onClose={() => setOpenCard(null)}>
          <SkillPacksPanel setNotice={setNotice} />
        </SettingsDialog>
      )}
      {openCard === "moekoe" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Music2 size={15} />} hint="外部客户端 · 国内镜像安装 · 6521 API" size="lg" onClose={() => setOpenCard(null)}>
          <MoeKoeCard
            runtime={moekoeRuntime}
            installing={runtimeInstalling === "moekoe"}
            percent={runtimePercent?.["moekoe"]}
            stage={runtimeStage?.["moekoe"]}
            progress={runtimeProgress?.["moekoe"]}
            onInstall={() => installDevRuntime("moekoe")}
            onCancel={() => cancelDevRuntime("moekoe")}
            setNotice={setNotice}
          />
        </SettingsDialog>
      )}
      {openCard === "laya" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Brain size={15} />} hint="思考等级「自动」档的本地决策端" onClose={() => setOpenCard(null)}>
          {/* Laya 智能判断（10-01）：思考等级「自动」档的本地决策端（Python laya-serve）。 */}
          <LayaCard setNotice={setNotice} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} />
        </SettingsDialog>
      )}
      {openCard === "feishu-cli" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Bot size={15} />} hint="安装 → 配置应用 → 登录（官方 device flow）" size="md" onClose={() => setOpenCard(null)}>
          <FeishuCliCard setNotice={setNotice} installDevRuntime={installDevRuntime} runtimeInstalling={runtimeInstalling} uninstallDevRuntime={uninstallDevRuntime} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} />
        </SettingsDialog>
      )}
      {openCard === "crossdesk" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Boxes size={15} />} hint="安装 → 用 9 位设备 ID 连接（CLI / MCP）" size="md" onClose={() => setOpenCard(null)}>
          {/* MCP 行由卡片内部渲染（与安装 / 更新同一条 .feishu-cli-list）——
              ⛔ 别在外面裸放一个 runtime-row：它是 grid，缺 icon 会把文案压成 22px 一列（12-08 实测）。 */}
          <CliToolCard id="crossdesk" title="CrossDesk" size="约 40 MB"
            mcp={{
              installed: Boolean(runtimes.find((row) => row.id === "crossdesk-mcp")?.installed),
              installing: runtimeInstalling === "crossdesk-mcp" && runtimeUninstalling !== "crossdesk-mcp",
              uninstalling: runtimeUninstalling === "crossdesk-mcp",
              blocked: Boolean(runtimeInstalling) && runtimeInstalling !== "crossdesk-mcp",
              onInstall: () => installDevRuntime?.("crossdesk-mcp"),
              onUninstall: () => void uninstallDevRuntime?.("crossdesk-mcp"),
            }}
            installDevRuntime={installDevRuntime} uninstallDevRuntime={uninstallDevRuntime} cancelDevRuntime={cancelDevRuntime} runtimeInstalling={runtimeInstalling} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} setNotice={setNotice} />
        </SettingsDialog>
      )}
      {openCard === "freefall" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<TerminalSquare size={15} />} hint="GitHub 源码 + venv 按需安装 · CLI + MCP · 不写系统" size="md" onClose={() => setOpenCard(null)}>
          {/* freefall（12-17）：复用通用安装卡行渲染；装完由 custom-model-apply 注册 MCP。 */}
          <ModelingToolCard id="freefall" title="Freefall" size="约 80 MB"
            installDevRuntime={installDevRuntime} uninstallDevRuntime={uninstallDevRuntime} cancelDevRuntime={cancelDevRuntime}
            runtimeInstalling={runtimeInstalling} runtimeUninstalling={runtimeUninstalling}
            runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress}
            setNotice={setNotice} />
        </SettingsDialog>
      )}
      {openCard === "douyin-cli" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Music2 size={15} />} hint="安装 → 扫码登录（官方 install.ps1 + SHA256 校验）" size="md" onClose={() => setOpenCard(null)}>
          <CliToolCard id="douyin-cli" title="抖音开放 CLI" size="约 20 MB" login
            installDevRuntime={installDevRuntime} uninstallDevRuntime={uninstallDevRuntime} cancelDevRuntime={cancelDevRuntime} runtimeInstalling={runtimeInstalling} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} setNotice={setNotice} />
        </SettingsDialog>
      )}
      {openCard === "modeling" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Box size={15} />} hint="Sculta / Blender · 按需下载 · 模型工具装完即用" size="md" onClose={() => setOpenCard(null)}>
          {/* 3D 建模（12-13）：先给选型对照，再给两张安装卡（都在同一个二级弹窗里，与飞书 CLI 同版式）。 */}
          <ModelingSuiteCard
            installDevRuntime={installDevRuntime} uninstallDevRuntime={uninstallDevRuntime} cancelDevRuntime={cancelDevRuntime}
            runtimeInstalling={runtimeInstalling} runtimeUninstalling={runtimeUninstalling}
            runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress}
            setNotice={setNotice} />
        </SettingsDialog>
      )}
      {openCard === "frontend-design" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<LayoutTemplate size={15} />} hint="内置能力 · 组件库 / 前端画布 / AI 画布工作流（可检查上游更新）" size="md" onClose={() => setOpenCard(null)}>
          {/* 前端与设计（11-20）：三块内置资源的 GitHub 上游检查 + 随应用更新说明。 */}
          <FrontendDesignCard />
        </SettingsDialog>
      )}
      {openCard === "filee" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Files size={15} />} hint="244 种格式 · 本地离线转换 · 装好就能说人话" size="md" onClose={() => setOpenCard(null)}>
          {/* Filee 文件转换（10-30，KnifeLemon/Filee，MIT）：安装走 runtime:install 的 GitHub 直下型分支。 */}
          <FileeCard setNotice={setNotice} installDevRuntime={installDevRuntime} runtimeInstalling={runtimeInstalling} uninstallDevRuntime={uninstallDevRuntime} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} setRuntimeModal={setRuntimeModal} />
        </SettingsDialog>
      )}
      {openCard === "apkstart" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Gamepad2 size={15} />} hint="本机安卓运行器 · 装 APK 即可测试" size="md" onClose={() => setOpenCard(null)}>
          {/* ApkStart 安卓运行器（11-14，RoutineMiku/apkstart，MIT）：安装走 runtime:install 的 GitHub 直下型分支。 */}
          <ApkStartCard setNotice={setNotice} installDevRuntime={installDevRuntime} runtimeInstalling={runtimeInstalling} uninstallDevRuntime={uninstallDevRuntime} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} setRuntimeModal={setRuntimeModal} />
        </SettingsDialog>
      )}
      {openCard === "artcraft" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Palette size={15} />} hint="ArtCraft Launcher · 19 个创作 App · 每个 App 独立工具" size="lg" onClose={() => setOpenCard(null)}>
          {/* Craft 全家桶（11-16，storytold/craft-launcher，MIT/Apache-2.0）：
              层级 2 = 启动器与网关行 + App 网格；层级 3 = 点某个 App 再开一层弹窗。 */}
          <ArtCraftSuite setNotice={setNotice} installDevRuntime={installDevRuntime} runtimeInstalling={runtimeInstalling} uninstallDevRuntime={uninstallDevRuntime} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} setRuntimeModal={setRuntimeModal} />
        </SettingsDialog>
      )}
      {openCard === "openmaic" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<GraduationCap size={15} />} hint="本机互动课堂 · 服务只监听本机" size="md" onClose={() => setOpenCard(null)}>
          {/* OpenMAIC 互动课堂（11-14，THU-MAIC/OpenMAIC，MIT）：安装走 runtime:install 的源码构建分支。 */}
          <OpenMaicCard setNotice={setNotice} installDevRuntime={installDevRuntime} runtimeInstalling={runtimeInstalling} uninstallDevRuntime={uninstallDevRuntime} runtimeUninstalling={runtimeUninstalling} runtimeStage={runtimeStage} runtimePercent={runtimePercent} runtimeSpeed={runtimeSpeed} runtimeProgress={runtimeProgress} cancelDevRuntime={cancelDevRuntime} setRuntimeModal={setRuntimeModal} />
        </SettingsDialog>
      )}
      {openCard === "domains" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Boxes size={15} />} hint="停用是「下次启动生效」，不是立刻卸载" size="lg" onClose={() => setOpenCard(null)}>
          {/* ⛔ 插槽 id 与注册方式**都没变**（DomainsPanel 自己 registerSlot）——只是消费点从
              注册表移到了这里。守卫【268-c】：同一 id 全局只许被消费一次，所以一级页不放它。 */}
          <Slot id="settings.devtools.bottom" props={{ onNotice: setNotice }} loader={() => import("./DomainsPanel")} />
        </SettingsDialog>
      )}
      {openCard === "plugins" && activeOtherCard && (
        <SettingsDialog title={activeOtherCard.title} icon={<Puzzle size={15} />} hint="声明式：只描述挂什么、调哪条通道" size="lg" onClose={() => setOpenCard(null)}>
          {/* ⛔ 同上：`settings.devtools.declared-plugins` 是 KNOWN_SLOTS 白名单项，id 不动。 */}
          <Slot id="settings.devtools.declared-plugins" loader={() => import("./DeclaredPluginsPanel")} />
        </SettingsDialog>
      )}

      {/* 分类卡「一键卸载」确认（真删本地文件，不可恢复） */}
      {confirmCardUninstall && (
        <SettingsDialog title={`一键卸载 · ${confirmCardUninstall.title}`} icon={<Trash2 size={15} />} size="sm" onClose={() => setConfirmCardUninstall(null)}>
          <div className="settings-section stack">
            <p className="settings-card-hint">
              将删除这 {confirmCardUninstall.list.length} 个工具的本地文件（不可恢复），然后刷新引擎与工具状态：
              <br />
              {confirmCardUninstall.list.map((row) => row.name).join("、")}
            </p>
            <div className="devtools-batch">
              <button type="button" className="danger-setting runtime-uninstall"
                onClick={() => { const job = confirmCardUninstall; setConfirmCardUninstall(null); void runBatch("uninstall", job.list, job.card); }}>
                <Trash2 size={13} />确认卸载
              </button>
              <button type="button" className="secondary-setting" onClick={() => setConfirmCardUninstall(null)}>取消</button>
            </div>
          </div>
        </SettingsDialog>
      )}

      {/* ── 安装/卸载失败 · 完整报错弹窗（10-11）──────────────────────────────────
          报错原文完整展示（多行 pre-wrap，可滚动可复制）—— 修掉旧版「多行报错在单行 toast 里被剪切」。
          ⛔ 层级：z-index 950 > SettingsDialog 的 900（弹窗顺序，用户令）；portal 到 body。 */}
      {runtimeModal?.failed && createPortal(
        <div className="devtools-error-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setRuntimeModal(null); }}>
          <div className="devtools-error-modal" role="alertdialog" aria-modal="true" aria-label={`${runtimeModal.name}${runtimeModal.mode === "uninstall" ? "卸载" : "安装"}失败`}>
            <div className="devtools-error-head">
              <AlertTriangle size={17} />
              <span className="devtools-error-title">
                <strong>{runtimeModal.name} {runtimeModal.mode === "uninstall" ? "卸载" : "安装"}失败</strong>
                <small>{runtimeModal.mode === "uninstall" ? "本地文件没有被改动，可以重试或先留着" : "报错原文在下面，完整可复制；网络不好就让 Codex 帮你装"}</small>
              </span>
              <button type="button" className="devtools-error-close" aria-label="关闭" autoFocus onClick={() => setRuntimeModal(null)}><X size={15} /></button>
            </div>
            <div className="devtools-error-body">
              <p>{runtimeModal.mode === "uninstall"
                ? "错误详情如下（完整原文，可滚动、可复制）。"
                : "错误详情如下（完整原文，可滚动、可复制）。网络差时不用反复重试：点下面的「复制提示词」发给任意会话里的 Codex，让它直接在这台机器上装。"}</p>
              <pre className="devtools-error-text">{runtimeModal.error}</pre>
            </div>
            <div className="devtools-error-actions">
              <button type="button" className="secondary-setting" onClick={() => { void copyTextToClipboard(runtimeModal.error); setNotice("错误信息已复制"); }}><Copy size={13} />复制错误信息</button>
              {runtimeModal.mode === "install" && failedPrompt ? (
                <button type="button" className="primary-setting" onClick={() => { void copyTextToClipboard(failedPrompt); setNotice(`已复制「${runtimeModal.name}」的安装提示词 —— 到任意会话里发给 Codex 即可`); }}><Copy size={13} />复制提示词，交给 Codex 装</button>
              ) : null}
              <button type="button" className="secondary-setting" onClick={() => setRuntimeModal(null)}>关闭</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
