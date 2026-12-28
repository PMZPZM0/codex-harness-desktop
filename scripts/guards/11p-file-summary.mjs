/**
 * 「汇总消息底部 · 已更改 N 个文件」汇报卡判据（10-06 立；用户对照 Qoder 效果图点名：
 * 「汇总消息底部显示文件…这个生成文件直接打开预览就行，和右键打开文件地址和复制文件路径…修改文件下面效果，还有生成的图片」）。
 *
 * ⛔ 这块 UI 的失效方式全是**静默的**：行点了没反应（没接 onOpenFile / 被按钮点击吞掉）、
 * 右键菜单漏项、折叠阈值被删掉一口气铺满、图片行退化成文字块 —— tsc 与预检全绿。
 * 本守卫钉**代码形态 + 复用关系**；行为（真点、真右键、真复制）由验收项 `file-summary` 在真产物上跑。
 * 独立守卫（不进 check-preflight 的 checks 计数）。
 */
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly } from "./_ctx.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

let checks = 0;
let fails = 0;
const ok = (condition, message) => {
  checks++;
  console.log(`  ${condition ? "✓" : "✗"} 【file-summary】${message}`);
  if (!condition) fails++;
};

const status = read("src/features/status/Status.tsx");
const statusCode = codeOnly(status);
const shared = read("src/features/shared/InlineCards.tsx");
const turnView = codeOnly(read("src/features/session-turn/SessionTurn/03-turn-view.tsx"));
const css = read("src/styles/04-cards-tools.css");

/* ── 一、汇报卡本体：点行预览 / 右键菜单 / 折叠 ───────────────────────────── */

ok(status.includes("export function CompletedChanges({ turn, onOpenFile, isLastTurn, onReview }"), "汇报卡收 onOpenFile + isLastTurn + onReview（预览入口 / 最新回合自动审阅 / 群聊把审查接到浮动侧栏）");
/* ⛔ 11-09 用户令「已编辑卡片里面的审查…要接线右侧栏浮窗」：审阅数据写入同一份 store 之后，
   必须通知宿主（群里由群视图把浮动侧栏开到「审阅」页）。 */
ok(/setTurnReview\(\{[\s\S]{0,220}?onReview\?\.\(\)/.test(status), "审查入口先写 store 再通知宿主（群聊浮动侧栏据此打开审阅页）");
ok(/onClick=\{\(\) => openReview\(file\.path\)\}/.test(statusCode) && statusCode.includes("setTurnReview"),
  "行点击 → 右栏「审阅」（10-18 用户对照 Qoder：「已修改的文件加一个可以点击，然后右边展示」；⛔ 不再开居中小弹窗）");
ok(statusCode.includes("onOpen={() => openPath(menu.path, menu.name)}"),
  "右键菜单「打开」仍走 openPath（行点击改道后，文件预览入口保留在菜单里）");
ok(/onContextMenu=\{\(event\) => \{ event\.preventDefault\(\); setMenu\(/.test(statusCode), "行右键 → 弹文件卡菜单");
ok(statusCode.includes("openImageLightbox(path, name)") && statusCode.includes("onOpenFile?.(path)"),
  "openPath 分流：图片走灯箱、其余走文件预览（与消息内联卡片同口径，别各写一套）");
ok((statusCode.match(/event\.stopPropagation\(\)/g) ?? []).length >= 2,
  "行内按钮（审查 / 打开）各自 stopPropagation —— 否则点按钮连着行点击一起触发（预览 + 弹窗双开）");
ok(statusCode.includes("const COLLAPSE_LIMIT = 2;") && statusCode.includes("files.slice(0, COLLAPSE_LIMIT)"),
  "默认只露 2 行、其余自动收纳（用户 10-06 夜令：「已修改那个文件，最多一次展示 2 行，多了的自动放进收纳里面」——一口气铺满会把消息区顶飞；阈值常量要在）");
ok(/expanded \? "收起" : `再显示 \$\{files\.length - COLLAPSE_LIMIT\} 个文件`/.test(statusCode),
  "折叠钮文案：再显示 N 个文件 / 收起（用户点名的「再显示 12 个文件」式交互）");
ok(statusCode.includes('className="completed-file-thumb"') && statusCode.includes("imageUrl(file.path)"),
  "图片文件显示缩略图（用户点名「还有生成的图片」——不许退化成 PNG 文字块）");
ok(statusCode.includes('className="completed-file-new">新增'), "宿主追踪的新增文件打「新增」徽标（与「已删除」成对）");

/* ── 二、右键菜单：复用一份 + 两项点名 ───────────────────────────── */

ok(/import \{[^}]*\bFileCardMenu\b[^}]*\} from "\.\.\/shared\/InlineCards"/.test(statusCode),
  "菜单是**复用** shared 基座的那一份（第二份菜单实现 = 两处真相源，改一处漏一处）");
ok(shared.includes("export function FileCardMenu"), "shared 的 FileCardMenu 已导出（复用面）");
ok(shared.includes('label: "复制文件路径"') && shared.includes("copyTextToClipboard(menu.path)"),
  "菜单含「复制文件路径」且真的写剪贴板（挂空按钮 = 点了没反应）");
ok(shared.includes('label: "在文件夹中显示"') && shared.includes("shellReveal(menu.path)"),
  "菜单含「在文件夹中显示」= 用户说的「打开文件地址」（走 shell:reveal）");
ok(/items\.length \* itemH/.test(shared),
  "菜单高度按实际项数算（11-16 起菜单项动态增删：Craft App「用 X 打开」——高度写死会让视口翻转判断错位，菜单跑出屏幕）");

/* ── 三、接线与样式 ───────────────────────────────────────────── */

ok(turnView.includes("<CompletedChanges turn={turn} onOpenFile={handlers.onOpenFile} isLastTurn={isLastTurn} onReview={onOpenReview} />"),
  "turn-view 把 handlers.onOpenFile / isLastTurn / onReview 递进汇报卡（不递 = 行点击静默失效 / 最新回合不自动带出审阅 / 群里审查不接浮动侧栏）");
ok(/\.completed-file\.clickable:hover/.test(css) && /\.completed-file-thumb img/.test(css) && /\.completed-more:hover/.test(css),
  "样式齐：行 hover / 缩略图裁切 / 折叠钮 hover（少一个 = 看着像坏了）");

/* ── 四、数据链路：id 链 / 真投递通道 / 遍历顺序 ─────────────────────────────
   ⛔ 10-06 用户真实场景暴露的三处静默缺陷，全在「注入假事件」式验收的盲区里（卡会画、链路是死的）：
   ① 追踪器广播的是**线程 id**，汇总卡按 **turn.id** 取报告 ⇒ 永远对不上号、卡片空白；
   ② 渲染层监听 window "message" 通道 —— 全仓没有任何发送方（真通道是 onHarnessEvent 裸 payload）；
   ③ 工作区遍历是深度优先：大子目录（AppData…）先烧光 4000 文件预算，根级新文件永远进不了快照。
   本节的断言逐条钉住这三处的**修法本身**（id 从哪来、走哪条通道、按什么顺序走盘）。 */

const boot = codeOnly(read("electron/features/boot.ts"));
const watch = codeOnly(read("electron/turn-file-watch.ts"));
const changesMod = codeOnly(read("src/lib/turn-file-changes.mjs"));

ok(/snapshotTurnWorkspace\(threadIdOf,\s*id,\s*startCwd\)/.test(boot),
  "boot 把**回合 id**随快照传给追踪器（漏传/传 threadIdOf ⇒ 广播对不上 turn.id）");
ok(boot.includes("const id = turnIdOf(p);") && /if \(id\) engineActiveTurnIds\.set\(id, threadIdOf\);/.test(boot),
  "turn/started 分支里回合 id 仍是宽容三形态解析（id 记进活跃台账 + 快照共用同一个值）");
ok(watch.includes('snaps.set(id, { turnId: String(turnId ?? ""), cwd: dir, snap })'),
  "快照条目存住 turnId（线程 id 只当快照键/结算键，两个 id 职责分开；10-07 起 walk 结果经诊断变量再存 —— 判据锚 turnId 仍被存下）");
ok(/broadcastFn\(\{ type: "turn-file-changes", turnId: entry\.turnId, files: report \}\)/.test(watch) && !/turnId:\s*id\s*,/.test(watch),
  "广播 turnId = entry.turnId（⛔ 不许退回线程键 id —— 对不上号 = 卡永远空白）");
ok(changesMod.includes("window.codex.onHarnessEvent") && /type !== "turn-file-changes" && type !== "turn-file-changes-live"/.test(changesMod),
  "渲染层收件走真通道 onHarnessEvent（裸 payload；最终报告与运行中 live 两类都收）");
ok(!/addEventListener\("message"/.test(changesMod),
  "⛔ 不再监听 window \"message\"（死信道：全仓无发送方；改回来 = 卡静默空白）");
ok(statusCode.includes("getTurnFileChanges(turn.id)") && statusCode.includes("subscribeTurnFileChanges((changedTurnId"),
  "汇总卡按 turn.id 取报告并订阅刷新（取键与广播键同源）");
ok(watch.includes("const dirs: string[] = [];") && watch.includes("for (const d of dirs) visit(d, depth + 1);"),
  "工作区遍历文件优先：先收本层文件、再下潜子目录（DFS 会被大子目录烧光预算，根级新文件不见）");
// 收尾双保险（10-06 夜，新机器实测「运行中行有、收尾卡没有」）：部分引擎版本的结束事件
// 形态不同、拿不到 threadId ⇒ 按线程键找不到快照、静默漏结算。快照条目里存了 turnId →
// 按回合 id 反查补结算。正常路径命中后本兜底是 no-op（快照已删）。
ok(watch.includes("export function settleTurnByTurnId") && /if \(entry\.turnId === id\) \{ emitTurnFileChanges\(threadId\); return; \}/.test(watch),
  "收尾兜底：settleTurnByTurnId 按回合 id 反查快照结算（结束事件缺 threadId 的引擎形态也能出卡）");
ok(boot.includes("if (id) settleTurnByTurnId(id);"),
  "boot 收尾分支调用反查兜底（先线程键、再回合键——防漏结算）");

/* ── 五、浮层免疫（10-06 用户实测「弹窗那个叉掉被遮住了 / 关不掉」）─────────────────────────
   `.turn-group` 上有**恒等 transform**（matrix(1,0,0,1,0,0)）——恒等也照样创建 containing block，
   让 `position:fixed` 的「审查弹窗遮罩」退化成该回合的盒子（实测 481px），弹窗居中后被顶出屏幕、
   头部（含关闭键）被切掉。修法 = createPortal 到 body（右键菜单同理：fixed + 视口坐标会被整体偏移）。 */

ok(statusCode.includes("createPortal((") && statusCode.includes("), document.body)") && statusCode.includes('className="turn-diff-modal-mask"'),
  "审查弹窗 createPortal 到 body（留在回合内 = fixed 退化、关闭键被切）");
ok(statusCode.includes('event.key === "Escape"') && statusCode.includes("setReview(null)"),
  "审查弹窗 Esc 可关（关闭键被切时的兜底）");
ok(/\.turn-diff-modal \{[\s\S]{0,280}?display: flex;/.test(css) && /\.turn-diff-modal \{[\s\S]{0,280}?overflow: hidden;/.test(css) && /\.turn-diff-modal \.tool-code-block \{[\s\S]{0,120}?flex: 1 1 auto;/.test(css),
  "审查弹窗外框不滚、头部常驻、代码区占满剩余高度自己滚（长 diff 不再把关闭键滚出视野）");
const shared2 = codeOnly(read("src/features/shared/InlineCards.tsx"));
ok(shared2.includes('return createPortal((') && shared2.includes('), document.body);'),
  "文件卡右键菜单也 portal 到 body（position:fixed + 视口坐标，留在回合内会被整体偏移）");

/* ── 六、汇总卡行悬停的 diff 预览（10-06 夜 · 用户图一：「鼠标放到汇总的修改的文件名上」；
   ⛔ 用户令「预览窗口要自适应展示位置，别固定，固定容易截掉、展示不全」）───────────────── */

ok(statusCode.includes('className="completed-diff-preview"') && statusCode.includes("hoverOpenTimerRef.current"),
  "行悬停出 diff 预览（悬停意图定时器：扫过一行不弹、停住才弹）");
ok(/Math\.max\(M, Math\.min\(rect\.left, vw - width - M\)\)/.test(statusCode) && statusCode.includes("maxHeight={diffHover.codeMax}"),
  "⛔ 预览位置自适应：上下按空间选边 + 钳进视口 + 代码区高度按所选边收窄（不许固定坐标）");
ok(/hoverCloseTimerRef\.current = window\.setTimeout\(\(\) => setDiffHover\(null\), 500\)/.test(statusCode)
  && statusCode.includes("onMouseEnter={keepHoverOpen}") && statusCode.includes("onMouseMove={keepHoverOpen}"),
  "移向预览有 500ms 宽限，且面板 enter / move 持续取消关闭（用户 10-18：「鼠标放上去闪一下就没了」）");

/* ── 七、预览升级（10-06 夜二改 · 用户对照 Qoder：「他这种预览好看，鼠标放上去还能左右滚动和
   上下滚动，我们现在的 diff 预览好丑」）────────────────────────────────
   形态：双行号槽 + 彩色行 + 两轴滚动（overflow:auto + 行 white-space:pre 不折行）+
   面板内滚动**不关窗**（旧实现在捕获阶段一律关窗 ⇒「想滚先关窗」，用户实测复现）。 */
const diffPreview = read("src/features/status/DiffPreview.tsx");
const diffView = read("src/lib/diff-view.mjs");
ok(statusCode.includes('import { DiffPreviewBody } from "./DiffPreview"') && statusCode.includes("<DiffPreviewBody text={diffHover.diff} maxHeight={diffHover.codeMax} />"),
  "悬停预览正文换成 DiffPreviewBody（带行号槽的渲染器；不再裸 ToolCodeBlock 文本）");
ok(statusCode.includes("panel.contains(event.target)") && statusCode.includes("hoverPanelRef.current"),
  "⛔ 面板内部滚动不关闭预览（用户令：鼠标放上去要能左右/上下滚动；缺了 = 想滚先关窗）");
ok(statusCode.includes('className="completed-diff-expand"') && statusCode.includes("<Maximize2"),
  "预览头带「打开完整 diff」钮（对照 Qoder 预览头的展开键）");
ok(diffPreview.includes("parseDiffLines") && diffPreview.includes('className="diffp-no"') && diffPreview.includes("diffp-line"),
  "DiffPreviewBody：双行号槽 + 差分行渲染（数据来自纯函数 parseDiffLines，一行一 div）");
ok(/\.diffp \{[^}]*overflow: auto/.test(css) && /\.diffp-line \{[^}]*white-space: pre/.test(css),
  "预览两轴滚动（overflow:auto + 行不折行 ⇒ 长行天然出横向滚动条）");
ok(/\.diffp-line\.add \{[^}]*color-mix/.test(css) && /\.diffp-line\.del \{[^}]*color-mix/.test(css),
  "增删行彩色行底（色值走主题变量 color-mix，深色/浅色都跟主题走）");
ok(diffView.includes("export function parseDiffLines") && diffView.includes("inHunk"),
  "parseDiffLines 纯函数在（hunk 头解析行号；`---`/`+++` 只在进 hunk 前算文件头——避免吞内容行）");

/* ── 八、持久化（10-06 夜二改 · 用户实测「重启应用，那个下面已修改的文件那个板块不见了」）────
   落盘：收尾报告按线程写 <userData>/turn-file-changes/<threadId>.json；
   重播：codex-ipc 在 thread/resume 时按原事件形态重发（渲染层收件零改动）⇒ 重启后卡与冻结行都在。 */
const ipcCode = codeOnly(read("electron/features/codex-ipc.ts"));
ok(watch.includes("export function setTurnFileWatchStore") && watch.includes("export function storedReportsForThread") && watch.includes("const MAX_TURNS_PER_THREAD"),
  "追踪器落盘 API：目录注入 + 存量读取 + 防呆上限（每线程 40 回合 / 单文件 1.5MB）");
ok(watch.includes("store[String(entry.turnId)] = { at: Date.now(), files: report }") && watch.includes("pruneAndPersistTurn(id, store)"),
  "收尾时把最终报告写进 <threadId>.json（重启后卡片与编辑行的数据源）");
ok(boot.includes('setTurnFileWatchStore(path.join(app.getPath("userData"), "turn-file-changes"))')
  && boot.indexOf("setTurnFileWatchStore(") > boot.indexOf("export async function bootApp"),
  "boot 注入落盘目录，且**在 bootApp 内**求值（⛔ 模块顶层求值 app.getPath = 路径静默漂移，守卫【91】同款红线）");
ok(ipcCode.includes("storedReportsForThread(String(r.thread.id))") && ipcCode.includes('type: "turn-file-changes", turnId: stored.turnId'),
  "codex-ipc 在 thread/resume 时把存量报告按原事件形态重播（重启/切回会话后卡片与编辑行复活）");
ok(watch.includes("export function dropStoredReports") && boot.includes("dropStoredReports(goneId)") && ipcCode.includes("dropStoredReports(purgeTarget)"),
  "两处删除入口都清落盘报告（boot 的 thread/deleted 通知 + codex-ipc 的渲染层删除——与 delegateRegistry.forget 同点，别让 userData 越攒越多）");

/* ── 八-b、追踪链诊断落盘 + cwd 权威取值（10-07 mac「消息汇总下没有已编辑文件」排查）────────
   链路两侧全平台同构、无平台分支，断点只可能落在几个**静默跳过点**上；打包版 mac 应用
   stdout 不可见 ⇒ 关键事实必须落盘（userData/turn-files-diag.log），mac 复现一次即可定位。
   ⛔ 判据锚「诊断点真的接了落盘 + cwd 结果优先」，不是「有 debug 字样」。 */
{
  const diagMod = read("electron/debug/turn-files-debug.ts");
  ok(diagMod.includes('"turn-files-diag.log"') && diagMod.includes("MAX_BYTES") && diagMod.includes("appendFileSync"),
    "诊断落盘模块存在（userData/turn-files-diag.log，JSON 行 + 上限清空重写 —— 与 memory-capture-debug 同款纪律）");
  ok(watch.includes("export function setTurnFileWatchDiag") && watch.includes('point: "snapshot-skip"')
    && watch.includes('"cwd-not-exists"') && watch.includes('point: "snapshot-empty"')
    && watch.includes('point: "walk-root-error"') && watch.includes('point: "emit-no-snapshot"')
    && watch.includes('point: "emit"'),
    "追踪器诊断点齐全：快照跳过（空值/cwd 不在磁盘）/ 快照为空 / 根目录读取失败（mac 权限实锤点）/ 收尾无快照 / 收尾心跳");
  ok(boot.includes('import { debugTurnFiles } from "../debug/turn-files-debug"') && boot.includes("setTurnFileWatchDiag(debugTurnFiles)"),
    "boot 注入诊断落盘（与 setTurnFileWatchStore 同一时机 —— bootApp 内、setPath 之后）");
  ok(boot.includes('debugTurnFiles({ point: "started-no-cwd"') && boot.includes("回合开始未记快照"),
    "回合开始未记快照时同时落一行文件诊断（打包版 mac stdout 不可见，console.warn 不够）");
  ok(ipcCode.includes('threadCwd.set(String(r.thread.id), String(r.thread.cwd ?? p?.cwd ?? "")'),
    "thread/start 登记 cwd 以**引擎回执**为权威（结果优先 —— 请求参数空串会让快照被静默跳过、文件追踪失明）");
  ok(!ipcCode.includes("String(p?.cwd ?? r.thread.cwd"),
    "⛔ 不许退回「请求参数优先」的旧取值（空串会赢 ⇒ cwd 登记为空 ⇒ 该线程的文件追踪全程失明）");
}

/* ── 八-c、遍历预算的两级闸 + 截断抑制（10-07，清档后实测复现「真写的文件看不见 + 深处文件被误报已删除」）──
   根因：全局 4000 文件预算被巨型子树（release/win-unpacked 约 5 万文件）整段吃光 ⇒ 排在后面的
   目录进不了快照；且前后两次遍历的截断点随本轮文件数漂移 ⇒ 边界文件被误报「已删除」。 */
{
  const perDirHits = (watch.match(/takenInDir >= MAX_PER_DIR/g) || []).length;
  ok(watch.includes("const MAX_PER_DIR = 600") && perDirHits === 2,
    `单目录文件上限同时钉在 walk 与 walkLight（实得 ${perDirHits}/2 —— ⛔ 两处口径必须一致：截断点不同 = live 把边界文件误报「新增」）`);
  ok(watch.includes('"release"') && watch.includes('"win-unpacked"') && watch.includes('"dist-electron"'),
    "打包/构建产物目录进 IGNORE（release / win-unpacked / dist-electron 这类巨型树不许吃光遍历预算）");
  const suppressionHits = (watch.match(/if \(!truncated\) \{/g) || []).length;
  ok(suppressionHits === 2,
    `截断时抑制「已删除」判定（实得 ${suppressionHits}/2 —— walk 收尾 + walkLight 实时两处都钉：截断点漂移的边界文件会被误报，删除只能由"明确扫过却消失"证明）`);
  ok(watch.includes("{ snap: next, rootError, truncated } = walk(entry.cwd)") && watch.includes("files: report.length, changed: files.length, truncated"),
    "收尾心跳带截断标记（排查日志可区分「真的没改」与「被预算截断」—— mac 排查的关键字段）");
}

/* ── 十、正文紧凑文件行 + 右栏文件预览联动（11-21 按用户截图改版）──────────────
   用户：「这种汇总消息展示文件就挺好看…比本轮产物里面的文件卡片好多了」「点击后联动右侧栏」。
   ⇒ 正文末尾一排紧凑文件项；回合底部只留一条「已编辑 N 个文件」汇总条。 */
{
  const rightFile = read("src/lib/right-file.mjs");
  const bridge = read("src/features/app-view/AppView/RightFileBridge.tsx");
  const reviewPanel = read("src/features/app-view/AppView/03-review-panel.tsx");
  const workspacePreview = read("src/features/app-view/AppView/03-workspace-files.tsx");
  const appView = read("src/features/app-view/AppView.tsx");
  const shell = read("electron/features/shell-ipc.ts");
  const manifest = JSON.parse(read("electron/ipc-channels.manifest.json"));
  ok(rightFile.includes("openRightFile") && rightFile.includes("subscribeRightFile") && appView.includes("<RightFileBridge"),
    "文件卡 → 右栏走事件箱 + AppView 桥（⛔ 不给整条组件链加 props）");
  ok(bridge.includes('setRightTab("tree")') && bridge.includes("setRightOpen(true)") && bridge.includes("setPanelWidth(420)"),
    "点卡片：打开右栏 + 切到文件页 + 放宽到 420px（308px 放不下预览）");
  /* ⛔ 11-26：右栏改成浏览器式标签条后，标签由 `PANEL_TABS` 表驱动（title 从表里取，不再写死在
     按钮属性上）⇒ 判据跟着数据源走：表里必须有「文件」这一条且提示同源，页面仍要渲染预览。 */
  ok(/<WorkspaceFilePreview path=\{resolvedWorkspaceFile\}/.test(reviewPanel)
    && /key: "tree", name: "文件"/.test(reviewPanel)
    && /title: "文件：浏览工作区并预览"/.test(reviewPanel),
    "右栏「文件」页 = 工作区文件树 + 预览（标签在 PANEL_TABS 表里，名字/提示同源）");
  ok(/单击在\*\*右侧栏\*\*预览，双击才开居中编辑器/.test(reviewPanel) && reviewPanel.includes("onDoubleClick"),
    "树里单击在右栏预览、双击才开居中编辑器");
  /* 10-30：读的是**回落之后的** target（卡片给的可能是死链，按会话台账回落）⇒ 断言跟着实现走，
     仍然钉「预览必须走 fs:read 通道」这一语义。 */
  ok(/window\.codex\.readFile\((?:path|target)\)/.test(workspacePreview) && /FilePreviewCode/.test(workspacePreview) && /Markdown/.test(workspacePreview)
    && /workspace-file-preview-pdf/.test(workspacePreview) && /workspace-file-preview-image/.test(workspacePreview),
    "预览走 fs:read，覆盖 Markdown / 代码 / 图片 / PDF / 二进制占位");
  /* 11-11 用户：「侧边栏的这个图片也加上点击预览功能」+「鼠标放上去显示一个放大镜动态展示图标」。 */
  ok(/openImageLightbox\(state\.resolvedPath \|\| path, name\)/.test(workspacePreview)
    && /workspace-file-preview-image-wrap/.test(workspacePreview) && /<ZoomIn/.test(workspacePreview)
    && /\.workspace-file-preview-image-wrap:hover \.workspace-file-preview-zoom/.test(read("src/styles/14-model-onboarding.css"))
    && /\.workspace-file-preview-zoom \{[\s\S]{0,520}transition: opacity/.test(read("src/styles/14-model-onboarding.css")),
    "右栏图片：悬停显示放大镜、点击进大图灯箱");
  /* ⛔ 10-29 用户令推翻了这里原来的口径（「不用授权弹窗，不管哪里的文件都要能预览和编辑」）：
     shell:open 现在**故意**不判可信根 —— 断言翻转成「必须是直通」，防的是有人悄悄把闸加回去
     （那会让用户点「默认应用」又变成"打开失败"，而这正是本次要修的症状）。 */
  ok(Boolean(manifest.channels.find((c) => c.channel === "shell:open")) && /shell:open/.test(shell)
    && !/isInsideOrEqualTrustedRoots\(target\)/.test(shell),
    "「默认应用」走 shell:open，且**不再判可信根**（10-29 用户令：任意位置的文件都要能打开）");

  /* 11-21 用户对照 Qoder：「qodeR 就是在汇总消息里面展示的」——文件直接渲染在正文句子里，
     按类型给不同图标/颜色，点击开右栏；⛔ 正文下面不再另排一排芯片。 */
  const inlineCards = read("src/features/shared/InlineCards.tsx");
  const fileRefCard = read("src/components/FileRefCard.tsx");
  const markdown = read("src/features/markdown/Markdown.tsx");
  ok(/looksLikeFilePath/.test(markdown) && /className="inline-file-link"/.test(markdown)
    && /openRightFile\(path\)/.test(markdown) && /FileTypeIcon path=\{path\}/.test(markdown),
    "正文行内文件路径 = 可点文件链接（图标按类型着色，点击直接开右栏）");
  ok(!/style=\{\{ color: visual\.color \}\}/.test(markdown)
    && /\.inline-file-link \{[\s\S]{0,400}?font-weight:\s*600;[\s\S]{0,80}?color:\s*var\(--link\)/.test(read("src/styles/14-model-onboarding.css")),
    "文件名统一蓝色加粗（⛔ 只有图标按文件类型变色；用户 11-21 对照 Qoder）");
  ok(!/InlineFileCards/.test(inlineCards), "⛔ 旧的「正文下方一排芯片」已删除（避免同一批文件重复展示）");
  /* 11-21 用户（两张截图）：正文网页链接统一蓝色、GitHub 链接自动识别带 logo；
     输入框也要自动识别链接，文件芯片跟正文一样「图标 + 文件名」。 */
  {
    const urlChip = read("src/lib/composer-url-chip.ts");
    const composerEditor = read("src/features/composer/Composer.tsx");
    const composerForm = read("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx");
    const teamComposer = read("src/features/harness-team/10-team-composer.tsx");
    const viewDom = read("src/features/app-view/helpers/view-dom.ts");
    const msgCss = read("src/styles/03-messages-turns.css");
    const composerCss = read("src/styles/04-cards-tools.css");
    const teamCss = read("src/styles/61-team-mode.css");
    ok(/githubLinkLabel/.test(read("src/components/ExternalLink.tsx")) && /GitHubMark/.test(read("src/components/ExternalLink.tsx"))
      && /openExternal\(safeHref\)/.test(read("src/components/ExternalLink.tsx")) && /<ExternalLink href=\{href\}/.test(markdown),
      "正文 GitHub 链接自动识别 + GitHub 标志 + 默认浏览器打开");
    ok(/\.markdown a \{[\s\S]{0,220}color:\s*var\(--link\)[\s\S]{0,120}font-size:\s*13\.5px/.test(msgCss),
      "正文链接统一蓝色（13.5px、500 字重）");
    ok(/data-composer-url/.test(urlChip) && /openExternal\(url\)/.test(urlChip) && /isSingleHttpUrl/.test(urlChip),
      "URL 芯片：GitHub 紧凑名/logo，点击走默认浏览器，序列化回原 URL");
    ok(/isSingleHttpUrl\(event\.clipboardData\.getData\("text\/plain"\)\)/.test(composerEditor) && /insertComposerUrlChip/.test(composerEditor),
      "主输入框：粘贴单个 URL 就地变芯片（⛔ 不再保留原文）");
    ok(/isSingleHttpUrl\(plain\)/.test(teamComposer) && /insertComposerUrlChip/.test(teamComposer),
      "群聊输入框：粘贴单个 URL 同样就地变芯片");
    ok(/data-composer-url/.test(read("src/lib/team-composer-editor.ts"))
      && /remaining -= url\.length/.test(read("src/lib/team-composer-editor.ts")),
      "群编辑器把链接芯片序列化回原 URL，光标按 URL 长度计（@ 插入不偏位）");
    ok(!/ComposerLinkRow/.test(composerForm) && !/ComposerLinkRow/.test(teamComposer) && !/composer-link-row/.test(composerCss),
      "⛔ 旧的「输入框上方再排一行链接」已删除（避免芯片 + 原文重复展示）");
    ok(/data-attach-ext/.test(viewDom) && /\.composer-attach-chip-file \.composer-image-chip-name[\s\S]{0,100}color:\s*var\(--link\)/.test(composerCss)
      && /data-attach-ext="ts"/.test(composerCss) && /data-attach-ext="css"/.test(composerCss),
      "主输入框文件芯片：文件名蓝色加粗，图标按类型着色");
    ok(/data-group-attach/.test(read("src/lib/team-composer-editor.ts")) && /insertGroupAttachChip/.test(teamComposer)
      && !/opts\.files\.map/.test(teamComposer),
      "群输入框附件 = 内联 chip（与主对话一致；⛔ 不再在输入框上方单排一行）");
    const userMsg = read("src/features/shared/UserMessageView.tsx");
    ok(/<LinkifiedText text=\{seg\.text\}/.test(userMsg) && /openRightFile\(source\)/.test(userMsg),
      "已发出的用户消息：URL 自动变链接，文件附件点击开右栏（两处都接线）");
    ok(/<ExternalLink href=\{href\}/.test(read("src/features/harness-team/17-team-mention-text.tsx"))
      && /<FileTypeIcon path=\{source\} size=\{13\}/.test(userMsg),
      "群聊消息与主会话共用同一套外链组件与文件类型图标（⛔ 不各写一份）");
    const menuHost = read("src/features/shared/FileContextMenuHost.tsx");
    ok(/在右侧栏预览/.test(menuHost) && /用默认应用打开/.test(menuHost) && /复制文件名/.test(menuHost)
      && /在文件夹中显示/.test(menuHost) && /查看大图/.test(menuHost) && /另存为/.test(menuHost),
      "统一文件右键菜单：右栏预览 / 编辑器 / 默认应用 / 大图 / 复制路径·文件名 / 文件夹 / 编辑 / 另存为");
    ok(/openFileContextMenu/.test(markdown) && /openFileContextMenu/.test(userMsg)
      && /openFileContextMenu/.test(viewDom) && /openFileContextMenu/.test(teamComposer),
      "正文文件链接 / 消息附件 / 主输入框芯片 / 群输入框芯片都接同一个右键菜单");
    ok(/HTTP_URL_RE/.test(read("src/components/LinkifiedText.tsx"))
      && /sanitizeHttpUrl/.test(read("src/components/ExternalLink.tsx"))
      && /A-Za-z0-9/.test(read("src/lib/composer-links.mjs")),
      "URL 只识别合法字符（⛔ URL 后面紧跟的中文不许被吞进链接）");
  }
  /* 11-21 用户截图：「这种汇总消息展示文件就挺好看…比本轮产物里面的文件卡片好多了」。
     ⇒ 文件只在正文行内出现；底部只剩一条「已编辑 N 个文件」汇总条（默认收起）。 */
  {
    const statusSrc = read("src/features/status/Status.tsx");
    const mediaCss = read("src/styles/39-media-preview.css");
    const itemView = read("src/features/session-queue/ItemView.tsx");
    ok(statusSrc.indexOf("<TurnMediaCards") > 0 && statusSrc.indexOf("<TurnMediaCards") < statusSrc.indexOf('className="completed-changes"'),
      "媒体预览卡在「已编辑」汇总条上方（正文下面）");
    ok(/<details className="completed-changes">\s*\n\s*<summary>[\s\S]{0,200}已编辑 \{files\.length\} 个文件/.test(statusSrc)
      && !/className="turn-outputs"/.test(statusSrc),
      "回合底部只留一条「已编辑 N 个文件」汇总条（默认收起；⛔ 不再套第二层本轮产物折叠）");
    ok(!/InlineFileCards/.test(itemView) && !/InlineFileCards/.test(statusSrc) && /className="inline-file-link"/.test(markdown),
      "文件只在正文行内展示一次（底部汇总不再重复画文件引用）");
    ok(/\{files\.length > 0 && \(\s*\n\s*<details className="completed-changes">/.test(statusSrc)
      && !/outputFiles|extractFilePathsFromMarkdown\(assistantText\)/.test(statusSrc),
      "没有文件改动时不画空汇总条（逐个产物卡的 outputFiles 逻辑已删除）");
    ok(/\.completed-changes summary \{[\s\S]{0,160}min-height: 44px/.test(read("src/styles/04-cards-tools.css"))
      && /\.completed-changes \{[^}]*border-radius: 12px/.test(read("src/styles/04-cards-tools.css")),
      "汇总条按 Qoder 口径收紧（44px 高、12px 圆角）");
    ok(/\.turn-media-card\.is-image \{[\s\S]{0,160}width: 112px;/.test(mediaCss)
      && /\.turn-media-card\.is-image \{[\s\S]{0,200}height: 112px;/.test(mediaCss)
      && /\.turn-media-card\.is-image \.turn-media-meta \{[\s\S]{0,40}display: none;/.test(mediaCss),
      "图片预览是小正方形且不显示文件名（112×112，meta 隐藏）");
  }
  ok(fileRefCard.includes("openRightFile") && /target === "editor" && onOpenEditor/.test(fileRefCard) && /shellOpen/.test(fileRefCard),
    "文件引用卡默认右栏预览；编辑器 / 默认应用从下拉选择（⛔ 不再默认弹居中编辑器）");
  ok(fileRefCard.includes("MODE_KEY") && /localStorage\.getItem\(MODE_KEY\)/.test(fileRefCard) && /localStorage\.setItem\(MODE_KEY/.test(fileRefCard),
    "打开方式默认值跨卡片共用 localStorage（与回合产物卡同键 output-file-open-target）");
  /* 10-26 用户：「我记得之前有灯箱预览和编辑功能，现在没有，加上，三个点里面加一个这个选项」。 */
  ok(/灯箱预览/.test(fileRefCard) && /onOpenEditor\?\.\(path\)/.test(fileRefCard)
    && /openFileTextEditor\(path, name\)/.test(fileRefCard) && /editable/.test(fileRefCard),
    "文件卡「…」菜单提供灯箱预览 + 编辑（二进制/图片不给编辑，避免写坏文件）");
  const reviewPanelSrc = read("src/features/app-view/AppView/03-review-panel.tsx");
  const wsPreviewSrc = read("src/features/app-view/AppView/03-workspace-files.tsx");
  const wsCss = read("src/styles/14-model-onboarding.css");
  ok(/workspace-files-splitter/.test(reviewPanelSrc) && /startTreeResize/.test(reviewPanelSrc)
    && /is-preview-expanded/.test(reviewPanelSrc) && /ArrowUp/.test(reviewPanelSrc) && /altKey/.test(reviewPanelSrc),
    "右栏文件树/预览可上下拖动分栏；Alt+↑ 拉满、Alt+↓ 恢复");
  ok(/workspace-file-preview-expand/.test(wsPreviewSrc) && /onToggleExpanded/.test(wsPreviewSrc)
    && /\.workspace-files-splitter\s*\{[^}]*cursor:\s*row-resize/.test(wsCss)
    && /\.workspace-files\.is-preview-expanded \.workspace-files-tree\s*\{[^}]*display:\s*none/.test(wsCss),
    "预览头部有「展开/恢复」按钮；分栏条可拖、拉满时文件树直接 display:none（不留任何残影）");

  /* ── 10-27 用户两张截图（boss-groups.json 158KB / 5086 行 / 最长行 5925 字符）──
     ① 「文件内容展示不完整，没有左右滚动」：横向滚动条挂在代码块自己的最底部（滚到第 5000 行才见）。
     ② 「只要这两个随便哪个出来都巨卡，应用直接点不了」：整篇高亮 + 行号 + 超长行盒。
     ⛔ 这两条是同一份内容的两面：滚动条位置靠 CSS 契约，卡顿靠渲染路径契约，各钉一条。 */
  ok(wsCss.includes(".workspace-file-preview-body > .file-preview-code")
    && /overflow:\s*visible\s*!important/.test(wsCss),
    "右栏预览：代码块不再自己滚（改由预览容器当唯一滚动体 ⇒ 横向滚动条钉在可视区底沿，不用滚到文件末尾）");
  /* 10-27 二改（用户：「重文件走纯文本是为不卡应用，要不然很卡」+「底部左右滑动条我咋没看见」）：
     ①**反卡顿通道不许被动**：重文件仍走纯文本（无 token 着色 / 无行号）—— 只为修滚动条去恢复整篇高亮 = 本末倒置；
     ②那条纯文本分支的内层是带**内联 `overflow:auto`** 的 `<div>`（不是 `<pre>`）⇒ 旧规则
       `.file-preview-code pre` 盖不住它，横向滚动条又被推到整篇代码末尾。给它类名 + 显式盖掉。 */
  const mdPreview0 = read("src/features/markdown/Markdown.tsx");
  const previewCss = read("src/styles/09-settings-workspace-memory.css");
  ok(/className="file-preview-code-inner"/.test(mdPreview0) && /styles\.code/.test(mdPreview0),
    "纯文本代码块的内层 div 有类名 file-preview-code-inner（CSS 才盖得住它的内联 overflow）");
  ok(/\.workspace-file-preview-body > \.file-preview-code > \.file-preview-code-inner[\s\S]{0,240}?overflow:\s*visible\s*!important/.test(previewCss)
    && /\.file-preview > \.file-preview-code > \.file-preview-code-inner[\s\S]{0,240}?overflow:\s*visible\s*!important/.test(previewCss),
    "右栏 + 文档预览弹窗：纯文本代码块都不自己滚（横向滚动条钉在可视区底沿，灯箱同样）");
  ok(/\.file-preview-code::-webkit-scrollbar-thumb[\s\S]{0,200}?background:\s*color-mix/.test(previewCss)
    && /\.workspace-file-preview-body::-webkit-scrollbar-thumb/.test(previewCss),
    "两处代码预览的滚动条有**实色**滑块（全局 --panel-2 压在 --panel 上等于看不见 —— 用户就是没看见才来问）");
  ok(/PREVIEW_MAX_CHARS = 60_000/.test(wsPreviewSrc) && /PREVIEW_PLAIN_CHARS = 12_000/.test(wsPreviewSrc)
    && /plain=\{state\.content\.length > PREVIEW_PLAIN_CHARS\}/.test(wsPreviewSrc),
    "右栏只预览前 60K 字符，超 12K 不做语法高亮（右栏窄面板里整篇高亮 = 卡到点不动）");
  {
    const mdPreview = read("src/features/markdown/Markdown.tsx");
    ok(/const heavy = useMemo\(\(\) => content\.length > 20_000 \|\| content\.split\("\\n"\)\.some\(\(line\) => line\.length > 300\)/.test(mdPreview)
      && /if \(plain \|\| heavy \|\|/.test(mdPreview),
      "重文件（>20K 字符 或 有 >300 字长行）走**纯文本**渲染，不整篇高亮 + 行号（居中预览弹窗同样吃这条）");
  }

  /* 10-22 用户实测「汇总消息下面没有文件卡片」：创建后又删除的文件首尾快照一致 ⇒ 最终报告空。
     必须留最后一次非空 live 明细，结算时把最终快照里没有的路径补成 deleted。 */
  const turnWatch = read("electron/turn-file-watch.ts");
  ok(/liveLastFiles/.test(turnWatch) && /if \(report\.length\) liveLastFiles\.set/.test(turnWatch) && !/else liveLastFiles\.delete/.test(turnWatch),
    "运行中最近一次**非空** live 明细留到结算（⛔ 空报告不能清：创建后删除时最后一拍就是空，清掉=证据丢失）");
  ok(/if \(live && live\.turnId === entry\.turnId && live\.files\.length\)/.test(turnWatch)
    && /status: next\.has\(file\.path\) \? file\.status : "deleted"/.test(turnWatch),
    "结算时把 live 出现过、最终快照没有的路径补成 deleted（汇总卡仍显示本轮碰过的文件）");
  ok(/let report = files\.slice\(0, MAX_REPORT\)/.test(turnWatch) && /report = \[\.\.\.byPath\.values\(\)\]/.test(turnWatch)
    && /if \(report\.length && entry\.turnId\)/.test(turnWatch),
    "合并后的报告仍走落盘 + 广播（重启/切回会话仍能看到这张卡）");
}

/* ── 九、parseDiffLines 真值表（纯函数**真跑**——行号/文件头判据出错的失效方式是静默的：
   行号错位只是数字难看不会报错；`---` 判错会吞内容行，预览直接缺行）────────────────── */
{
  const { parseDiffLines } = await import("../../src/lib/diff-view.mjs");
  const rows = parseDiffLines("@@ -5,2 +5,3 @@\n ctx\n-old\n+new1\n+new2");
  ok(rows[0].kind === "hunk" && rows[1].kind === "ctx" && rows[1].oldNo === 5 && rows[1].newNo === 5
    && rows[2].kind === "del" && rows[2].oldNo === 6 && rows[2].newNo === null
    && rows[3].kind === "add" && rows[3].newNo === 6 && rows[4].kind === "add" && rows[4].newNo === 7,
    `行号真值：hunk 头起算、旧/新各自计数（实得 ${JSON.stringify(rows.map((r) => [r.kind, r.oldNo, r.newNo]))}）`);
  const inside = parseDiffLines("+++ b/x\n@@ -1 +1 @@\n---not-a-header");
  ok(inside[0].kind === "meta" && inside[2].kind === "del" && inside[2].text === "--not-a-header",
    "`--- `/`+++ ` 只在进 hunk 之前算文件头（进 hunk 后是内容行——判错会吞行）");
  const fileHead = parseDiffLines("--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n keep");
  ok(fileHead[0].kind === "meta" && fileHead[1].kind === "meta" && fileHead[3].oldNo === 1,
    "未进 hunk 的 `---`/`+++` 是文件头（meta 且不占行号）");
}

/* ══ 10-30 用户令：「这个提示能打开，就不要红色提醒，绿色就行了」 ══
   通知条的语气原来**只从文案里猜**（`noticeTone` 见到"不存在"就判 error）⇒ "已成功找回并打开"
   被画成红叉。修法是语气**显式传**。这里判三件事，缺一条就会退回红的：
     ① 回落实现真的把 success 交给 notify（**真跑**这段代码，不是读字符串）；
     ② showToast 把 tone 透传到 setNotice（⛔ 别落进 threadId 参数）；
     ③ 右栏跳转桥把 tone 交给 showToast（缺省也要给 success）。 */
{
  const savedWindow = globalThis.window;
  const tones = [];
  globalThis.window = {
    codex: {
      fileExists: async (p) => ({ exists: !/\.mjs$/.test(String(p)) || /真实/.test(String(p)) }),
      locateFile: async () => ({ path: "D:/真实/同名文件.mjs" }),
    },
  };
  try {
    const fb = await import(pathToFileURL(join(ROOT, "src", "lib", "path-fallback.mjs")).href);
    await fb.resolveExistingFile("D:/死的路径/同名文件.mjs", { notify: (message, tone) => tones.push({ message, tone }) });
  } finally {
    globalThis.window = savedWindow;
  }
  ok(tones.length === 1 && tones[0].tone === "success",
    "回落提示显式带 success 语气（真跑：找到同名文件时 notify 收到成功态）");
  ok(tones.length === 1 && /^已/.test(tones[0].message) && !/不存在/.test(tones[0].message),
    "回落文案以结果开头、不再含「不存在」（即便语气丢了也不会被 noticeTone 判成红）");

  const store = readFileSync(join(ROOT, "src", "features", "app-state", "parts", "part04", "01-seg.tsx"), "utf8");
  ok(/function showToast\(title: string, text\?: unknown, threadId\?: string, tone\?/.test(store)
    /* ⛔ 实参里含 `.slice(0, 220)` ⇒ 不能用 `[^)]*`（会在内层括号处断掉，实测假红一次） */
    && /setNotice\([\s\S]{0,160}?undefined, tone\)/.test(store),
    "showToast 支持 tone 并传到 setNotice 的第三个参数（⛔ 传第二个会变成 threadId）");

  const bridge = readFileSync(join(ROOT, "src", "features", "app-view", "AppView", "RightFileBridge.tsx"), "utf8");
  ok(/notify: \(message, tone\) => ref\.current\.showToast\([^)]*tone \?\? "success"\)/.test(bridge),
    "右栏跳转桥显式给 success（能打开就是成功，不再靠文案猜）");

  const css = readFileSync(join(ROOT, "src", "styles", "05-composer-input.css"), "utf8");
  ok(/\.notice--success/.test(css) && /\.notice--error/.test(css),
    "通知条 success / error 两套皮肤都在（绿 = 勾，红 = 叉）");
}

/* ── 11-09 用户令：汇总消息下加视频/图片预览卡，点击复用现有播放器/灯箱；主对话+群聊共用 ── */
{
  const status = readFileSync(join(ROOT, "src", "features", "status", "Status.tsx"), "utf8");
  const cards = readFileSync(join(ROOT, "src", "features", "status", "TurnMediaCards.tsx"), "utf8");
  const popout = readFileSync(join(ROOT, "src", "features", "harness-team", "21-team-popout-root.tsx"), "utf8");
  const teamCards = readFileSync(join(ROOT, "src", "features", "harness-team", "11-team-cards.tsx"), "utf8");
  const css = readFileSync(join(ROOT, "src", "styles", "04-cards-tools.css"), "utf8");
  ok(/<TurnMediaCards files=\{files\} \/>/.test(status),
    "汇总卡（CompletedChanges）渲染媒体预览卡 ⇒ 主对话与群聊共用同一份");
  ok(/isVideoPath/.test(cards) && /openMediaPreview\(\{ source: file\.path, kind: "video"/.test(cards)
    && /isImagePath/.test(cards) && /openImageLightbox\(file\.path, name\)/.test(cards)
    && /!f\.deletedFile/.test(cards),
    "视频卡点击走现有 openMediaPreview、图片卡走现有 openImageLightbox（不新造播放器/灯箱）；删除文件不出卡");
  ok(/<MediaPreviewBridge/.test(popout) && /<ImageLightbox/.test(popout) && /<ModelViewerBridge/.test(popout),
    "群聊独立窗挂载媒体播放器/大图灯箱/3D 预览（否则汇总媒体卡点了没反应）");
  {
    const mediaCss = readFileSync(join(ROOT, "src", "styles", "39-media-preview.css"), "utf8");
    const modelCss = readFileSync(join(ROOT, "src", "styles", "27-model-viewer.css"), "utf8");
    ok(/\.media-preview-backdrop \{[\s\S]{0,240}z-index: 980;/.test(mediaCss)
      && /\.media-preview-backdrop\.is-mini \{[\s\S]{0,80}z-index: 985;/.test(mediaCss)
      && /\.model-viewer-backdrop[^}]*z-index: 970/.test(modelCss),
      "视频/音频/3D 预览层级：980/985/970 > 群模态 400（⛔ 同层会被群聊压住看不见）");
  }
  ok(/CompletedChanges/.test(teamCards),
    "群聊汇总复用主对话 CompletedChanges（媒体卡随之生效）");
  /* 11-11 用户「这些改动要同步到工作伙伴的群里」↔「全局查重复」：
     群聊回合直接渲染主对话 TurnView（正文/文件卡/折叠/媒体同源），右侧栏也复用主对话面板。 */
  {
    const teamTurn = readFileSync(join(ROOT, "src", "features", "harness-team", "29-team-turn-view.tsx"), "utf8");
    const teamSide = readFileSync(join(ROOT, "src", "features", "harness-team", "28-team-side-panel.tsx"), "utf8");
    const mediaCard = readFileSync(join(ROOT, "src", "features", "media", "TurnMediaCard.tsx"), "utf8");
    ok(/<TurnView/.test(teamTurn) && /AppViewReviewPanel app=\{panelApp\}/.test(teamSide),
      "群聊回合 = 主对话 TurnView，右侧栏 = 主对话面板（折叠/文件卡/右栏图片灯箱同步生效）");
    ok(/className="turn-media-cards is-previews"/.test(cards) && /\.turn-media-cards\.is-previews \{/.test(readFileSync(join(ROOT, "src", "styles", "39-media-preview.css"), "utf8")),
      "预览卡容器与播放条容器分开（is-previews；正方形只作用于预览）");
    ok(/const covered = new Set\(/.test(mediaCard) && /item\.kind === "video" && covered\.has/.test(mediaCard),
      "文件来源的视频不再在「回合播放卡」里重复（音频不受影响）");
    ok(/openImageLightbox/.test(readFileSync(join(ROOT, "src", "features", "markdown", "Markdown.tsx"), "utf8"))
      && /\.lightbox \{[\s\S]{0,220}z-index: 990;/.test(readFileSync(join(ROOT, "src", "styles", "09-settings-workspace-memory.css"), "utf8")),
      "群聊图片灯箱接线：Markdown img → openImageLightbox，且灯箱 z=990 高于群模态 400");
  }
  ok(/\.turn-media-card/.test(css) && /\.turn-media-thumb/.test(css),
    "媒体预览卡样式在（缩略图 + 播放角标 + 名称）");
}

/* 11-11 用户令：「所有的小窗口就近弹、带归属箭头；菜单开着时时间不要和三个点叠住」。 */
{
  const appView = readFileSync(join(ROOT, "src", "features", "app-view", "AppView.tsx"), "utf8");
  /* 12-28：确认/输入弹层抽成共享宿主（独立窗也要挂）—— 锚点与气泡壳的断言改看 AppAskHost。 */
  const askHost = readFileSync(join(ROOT, "src", "features", "shared", "AppAskHost.tsx"), "utf8");
  const popoutRoot = readFileSync(join(ROOT, "src", "features", "harness-team", "21-team-popout-root.tsx"), "utf8");
  const bubble = readFileSync(join(ROOT, "src", "features", "shared", "AnchoredDialog.tsx"), "utf8");
  const rowsSrc = readFileSync(join(ROOT, "src", "features", "app-state", "parts", "part02", "02-goal-browser-notice", "01-goal-review-file-browser", "02-thread-attention-rows.tsx"), "utf8");
  const shellSrc = readFileSync(join(ROOT, "src", "features", "app-view", "AppView", "01-sidebar-shell.tsx"), "utf8");
  const cardsCss = readFileSync(join(ROOT, "src", "styles", "04-cards-tools.css"), "utf8");
  const threadsCss = readFileSync(join(ROOT, "src", "styles", "02-sidebar-threads.css"), "utf8");
  ok(/takeDialogAnchor\(\) \?\? activeDialogAnchor\(\)/.test(askHost) && /<AnchoredDialogCard anchor=\{/.test(askHost)
    && /<AppAskHost /.test(appView) && /<AppAskHost /.test(popoutRoot) && /<NoticeStack /.test(popoutRoot),
    "改名/删除/确认：有锚点走气泡，无锚点回落居中模态；宿主主界面与工作伙伴独立窗都挂（独立窗缺宿主=点了没反应）");
  ok(/side === "top"/.test(bubble) && /anchor\.bottom \+ gap/.test(bubble) && /const inSidebar = anchor\.right <= 360/.test(bubble)
    && /rightBase = sidebar \? Math\.max\(anchor\.right, sidebar\.right\)/.test(bubble),
    "气泡定位：侧栏锚点贴侧栏右缘（与会话行同行对齐），主内容区上方优先、不够翻下方/左右，并夹进视口");
  ok(/threadMenuTriggerRect = rect/.test(rowsSrc)
    && /document\.querySelector<HTMLElement>\(`\.thread-row\[data-thread-id="\$\{entry\.id\}"\]`\)/.test(rowsSrc)
    && !/document\.querySelector<HTMLElement>\(`\[data-thread-id=/.test(rowsSrc)
    && /setDialogAnchor\(rowLive \?\? threadMenuTriggerRect\)/.test(rowsSrc)
    && /projectDialogAnchor\(cwd\)/.test(shellSrc) && /data-project-cwd=\{cwd\}/.test(shellSrc),
    "会话/项目菜单的改名、删除：锚点 = **会话行元素**的实时矩形（⛔ 裸 data-thread-id 会命中 .app-shell 整个窗口根，"
    + "当前会话的删除气泡就飘到窗口左缘居中 —— 12-20 截图；11-22 定稿：行对齐才是「跟这一行对上」）");
  ok(/\.dialog-anchor-card\.side-top::before/.test(cardsCss) && /\.dialog-anchor-card\.side-bottom::before/.test(cardsCss) && /--arrow-x/.test(cardsCss),
    "气泡小三角 CSS 在（四个方向指回触发处）");
  ok(/\.thread-row\.menu-open > button:first-child > small[\s\S]{0,60}visibility: hidden/.test(threadsCss),
    "会话菜单打开时时间同样隐藏（不和三个点叠住）");
  ok(/\.thread-row-menu::before \{[\s\S]{0,420}border-right: 6px solid var\(--panel\)/.test(threadsCss),
    "会话菜单带归属箭头（左侧小三角指回「⋯」按钮）");
}

/* 11-21 用户实测「生图插件出的图，汇总下面没有缩略图」：宿主直接写盘不发 fileChange ⇒ 必须手动登记。 */
{
  const store = read("src/lib/turn-file-changes.mjs");
  const req = read("src/features/app-state/parts/part05/event-router/02-request.tsx");
  ok(/export function noteGeneratedFiles/.test(store) && /generatedByTurn/.test(store)
    && /reports\.set\(turnId, mergeGenerated\(turnId, files\)\)/.test(store),
    "宿主生成的文件单独登记，并与回合最终报告合并（⛔ 不许被后到的报告覆盖掉）");
  ok((req.match(/noteGeneratedFiles\(/g) ?? []).length >= 2, "生图 / 修图的产物都登记进回合文件追踪（汇总里出缩略图与产物卡）");
}

console.log(`\n【file-summary】${checks - fails}/${checks} 通过${fails ? ` —— ${fails} 条红` : ""}`);
process.exit(fails ? 1 : 0);
