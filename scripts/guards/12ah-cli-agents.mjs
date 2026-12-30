// CLI 智能体板块（10-29 用户令）的判据：**真跑**编译产物，不是字符串比对。
//
// 用户原话：「在开发工具界面新增一个「CLI 智能体」模块，用于统一管理和接入各类 CLI 工具…
//   按类型对已接入的 CLI 进行分类管理，并提供搜索功能…同时将该 CLI 接入到「@」调用体系中，
//   使其与子智能体、专家、专家团保持一致，可通过 @ 直接调用」。
//
// 这个板块最容易出的三种错，逐条钉住：
//   a) **编造安装命令**：installCmd 必须是核实过的官方来源，核实不到就留空 —— 用户复制一条装不上的
//      命令，比不给命令更糟（本仓纪律：「文案声称的能力」是最危险的假象）；
//   b) **派活旁路**：CLI 必须走 `agent_invoke(kind="cli")` → runDelegatedTask（同一套闸门 / 登记 /
//      工作区 / 归属），⛔ 不许另开一条直连引擎的通道（09-14 `subagents:invoke` 的教训）；
//   c) **声明了能力却没接线**：目录 / 闸门 / 工具描述 / @ 分组 / 工具 schema 五处，少一处就是
//      "面板上看得见、模型调不到"或反过来。

/* 12-26 按【265】巨型文件棘轮拆分：原单文件 1252 行（净 1113）按语句边界切到 12ah-cli-agents/ 的 3 段
 * （part-01 466 / part-02 339 / part-03 289 净行；共享上下文在 _shared.mjs），已从 09-structural 的
 * GIANT_CAP 名录移除。断言逐条不变（仍 291 条 —— 下面的 EXPECTED_CHECKS 自检，拆段漏断言直接报红）。
 * 12-26 +1：新建智能体主对话回合头同步（名字 = 预设名、头像 = AgentPresetAvatar）→ 292 条；12-26 +2：工作伙伴智能体组合 + 专家团成员单独连机器人 → 294 条；
 * 12-26 +1：CLI 对话追问建议接线（顶层对话注入 followups 契约）→ 295 条；12-26 +5：Claude Code 本地代理（开关/路由/协议桥入口/全执行入口/同步弹窗）→ 300 条；12-26 +2：CLI 会话停止反馈 + 保留运行记录 → 302 条；12-26 +2：CLI 提示词预算（cmd 8191 上限）+ 输出 GBK 纠错 → 304 条；12-26 +2：CLI 右栏联动（图像四件套进 CLI MCP / openPanelTab 自动展开）→ 306 条；12-26 +2：CLI 工具面同步（建模/剪辑/幻灯片/前端/文件表格）+ 建模代码视频上手优化 → 308 条；12-27 +1：Hermes Agent 预置（官方脚本安装命令 + hermes chat -q 模板 / 登录表）→ 309 条；12-27 +1：官方脚本安装白名单（officialInstallerOf + 执行端非交互）→ 310 条；12-27 +1：Hermes config.yaml 跟随主会话模型（修默认模型撞白名单 400）→ 311 条；12-27 +1：Hermes stream-json 输出 + 12-27 +1：Hermes 终端 Git Bash → 313 条；12-28 +1：模型配置「使用本地代理」开关 → 314 条；12-28 +1：模型配置「使用网络代理」开关 + 使用说明 → 315 条；12-28 +1：工作伙伴每个智能体单独连接飞书 → 316 条；12-28 +1：工作伙伴智能体/专家/团成员切换执行引擎（默认 Codex，可切 CLI；创建与已创建群都有入口）→ 317 条；12-29 +1：CLI 智能体可调度工作伙伴群成员 / 专家团成员（运行期身份 scope + MCP 追加调度工具）→ 318 条；12-29 +1：切换智能体会话跟着切（默认排除绑定预设的引擎会话 + 预设按 id 判同，修知微→默认不切会话复发）→ 319 条；12-31 +1：CLI 智能体同步工具效率（共享上下文注入效率纪律 + files_search/files_read 用法，与引擎同一份 tool-efficiency-hint）→ 320 条。 */
import { cleanup, state } from "./12ah-cli-agents/_shared.mjs";
import { run as part01 } from "./12ah-cli-agents/part-01.mjs";
import { run as part02 } from "./12ah-cli-agents/part-02.mjs";
import { run as part03 } from "./12ah-cli-agents/part-03.mjs";

const EXPECTED_CHECKS = 320;

await part01();
await part02();
await part03();

cleanup();
if (state.checks !== EXPECTED_CHECKS) {
  console.log(`  ✗ 【cliagents】断言条数 ${state.checks} ≠ ${EXPECTED_CHECKS}（拆段漏断言）`);
  state.fails++;
}
console.log(`\n【cliagents】${state.checks - state.fails}/${state.checks} 通过`);
process.exit(state.fails ? 1 : 0);
