/**
 * builtin-skills 的「freefall」部分（12-17，用户立项：语音 + 屏幕代理接入）。
 *
 * 事实来源（12-17 核实）：
 * - 上游 walidboulanouar/freefall（MIT），Python CLI `freefall` + 标准 MCP `freefall mcp`（stdio）。
 * - 主战场 macOS 14+ Apple Silicon（ScreenCaptureKit/Accessibility）；Windows 是实验 CLI，Linux 预览。
 * - 模型无关：OpenAI / Anthropic / Gemini / OpenRouter / 本地模型都行（thin HTTP client，无 vendor SDK）。
 * - 模式：dry-run（只规划）/ background（后台操作、鼠标不动）/ drive（真实鼠标键盘，需显式开启）/
 *   guide（只讲解指向）/ live（实时语音 + 屏幕）。安全闸门对危险操作要确认。
 * - 本应用经 freefall_cli（单次命令）+ MCP（多轮会话）调用；装在 tools/freefall/venv（可卸载）。
 */
export const FREEFALL_SKILL = `---
name: freefall
description: 语音 + 屏幕代理（freefall，MIT）的操作手册。当用户要「说一句话让模型看屏幕操作电脑 / 语音控制桌面 / 录屏回放 / 跑 computer-use benchmark / 配置 M 系列 Mac 的屏幕代理」时使用。含 CLI 命令、模式选择、MCP 会话、权限与失败修复。
---
# Freefall（语音 + 屏幕代理）

## 一、先判断：能不能用

- ✅ macOS 14+ **Apple Silicon**：主要支持平台（ScreenCaptureKit + Accessibility + 麦克风）。
- ⚠️ Windows / Linux：上游标为**实验 / 预览**，只有 Python CLI；功能可能不全，先 \`freefall doctor\` 自检。
- ⛔ 没有装 → 到「设置 → 开发工具 → Freefall 语音屏幕代理」点安装（源码 + venv，不写系统）。
- **怎么唤起**：它不是桌面软件（没有窗口/桌面图标），是给 Codex 用的 CLI + MCP。装完重启引擎后，用户直接在对话里说「用 freefall …」，由你调用 \`freefall_cli\`（单次命令）或 freefall 的 MCP 工具（\`mcp_tools\` / \`mcp_call\`，多轮会话）；⛔ 不要让用户去找启动图标。
- ⛔ 这是**会操作你电脑**的工具：默认 dry-run；drive / voice / live 需用户明确同意并授予屏幕与辅助功能权限。

## 二、CLI（宿主工具 \`freefall_cli\`，参数数组直传）

| 目的 | 参数 |
|---|---|
| 自检环境（缺什么、怎么补） | \`["doctor"]\`（深入：\`["doctor","--ping"]\`）|
| 列可用模型 | \`["models"]\`（缓存写失败用 \`--refresh\` 重试）|
| 只规划不执行（默认安全） | \`["run","--dry-run","--text","搜索并打开官网"]\` |
| 后台执行（鼠标不动） | \`["run","--text","...","--provider","openrouter:anthropic/claude-haiku-5.5"]\` |
| 语音指令 | \`["run","--voice"]\` 或 \`["run","--voice-file","hello.wav"]\` |
| 实时语音 + 屏幕 | \`["run","--live","--text","..."]\` |
| 起 MCP / brain 服务 | \`["mcp"]\` / \`["serve"]\` |
| 回放 / 基准 | \`["replay"]\` / \`["bench"]\`（实时：\`["bench","live"]\`）|

## 三、MCP（多轮会话优先）

装好后引擎会注册 \`[mcp_servers.freefall]\`（command = venv 里的 freefall CLI，args = ["mcp"]）。
多轮 / 有状态的屏幕会话走 MCP 工具（session / run / models），单次命令才用 \`freefall_cli\`。
⛔ 尊重安全闸门：危险操作会要求确认，不要把确认步骤跳过或替用户答应。

## 四、失败修复

- \`doctor\` 报缺权限 → macOS 到「系统设置 → 隐私与安全性」开屏幕录制 / 辅助功能 / 输入监控 / 麦克风。
- 模型 401 / provider 错 → 先 \`models\` 看 provider id 格式（如 \`openrouter:anthropic/...\`），再带 \`--provider\` 重试。
- 语音模型缺失 → \`freefall speech-model install parakeet:v3\`（可选，约 121 MB）。
- 本应用装的是源码 venv；要换版本去「开发工具 → Freefall 卡」重装（升级 = 重跑安装）。
`;
