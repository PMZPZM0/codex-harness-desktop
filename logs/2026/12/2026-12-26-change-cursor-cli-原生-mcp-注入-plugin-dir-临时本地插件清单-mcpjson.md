---
id: 2026-12-26-change-cursor-cli-原生-mcp-注入-plugin-dir-临时本地插件清单-mcpjson
date: 2026-12-26
kind: change
area: cli
title: Cursor CLI 原生 MCP 注入：--plugin-dir 临时本地插件（清单 + .mcp.json），--approve-mcps
tags: [cli, agent-engine, mcp, native-config, cursor]
commits: []
files: [src/lib/cli-native-mcp.mjs, src/lib/cli-native-mcp.d.mts, electron/cli-native-mcp.ts, tests/cli-native-mcp.test.mjs, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs]
importance: normal
---

# Cursor CLI 原生 MCP 注入：--plugin-dir 临时本地插件（清单 + .mcp.json），--approve-mcps

## 结论

Cursor CLI（`cursor-agent` / `agent`）已接上原生 MCP 注入，走**每次运行生成临时本地插件目录 + `--plugin-dir "<dir>" --approve-mcps`**，与其它 CLI 共用同一套 `/mcp?token=&caller=&cwd=` 身份通道。

## 调研与验证（真实 cursor-agent 2026.12.23-045d656 实测）

1. **没有单次 MCP 开关**：`agent --help` 只有 `--approve-mcps` / `--trust` / `--plugin-dir` / `--workspace` 等，无 `--mcp-config`。
2. **mcp.json 路径写死**：产物里 MCP 配置路径是 `homedir()/.cursor/mcp.json` 与 `<projectRoot>/.cursor/mcp.json`（`1672/3962/4098/6340.index.js` 多处一致）。
   - 实测 `CURSOR_CONFIG_DIR=<dir>` 跑 `cursor-agent mcp list` → 仍报 `No MCP servers configured` ⇒ `CURSOR_CONFIG_DIR` 只重定向 `cli-config.json`，**不重定向 mcp.json**（源码里 `UEn()` 只被 cli-config 用）。
   - 实测 `CURSOR_WORKER_MCP_CONFIG_JSON` 对普通 CLI 无效（仅 worker prewarm）。
   - 实测隔离 `USERPROFILE` + 自建 `<home>/.cursor/mcp.json` → `mcp list` 列出 `harness: Error: Connection failed`（说明 `{ mcpServers: { harness: { url } } }` 形状有效，且用户级 mcp.json 只认 homedir）。
   - 写全局 `~/.cursor/mcp.json` 会污染用户配置且多会话身份互踩；写项目 `.cursor/mcp.json` 会污染仓库 ⇒ 都不用。
3. **选定通道：`--plugin-dir` 本地插件**（Cursor 插件可携带 MCP 服务器）：
   - 代码核实：`--plugin-dir` 目录进入插件注册表（source `cli-args`，本地已登录 profile `enableUserLocalPlugins: true`）；`discoverMcpServers` 读取插件根 `.mcp.json` / `mcp.json`（`mcpServers` 形状）与清单内联 `mcpServers`；`getPluginMcpServers` 经 managedDefinitionSource 进会话 MCP 定义；插件 MCP 不需项目审批，另加 `--approve-mcps` 自动批准全部。
   - 插件清单 schema（`index.js` 里 zod）：必填 `name`（kebab-case `^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$`），`version`/`description` 可选；MCP 放同目录 `.mcp.json`。
   - 真实 cursor-agent 实测：`--plugin-dir <不存在的路径>` 报 `path does not exist`（对照）；指向**本功能生成的插件目录** + `--approve-mcps` → 通过路径校验并进入下一步（本机未登录 Cursor，停在 `Authentication required`，无法无凭据跑完整模型轮验证工具调用）。

## 实现

- `src/lib/cli-native-mcp.mjs` / `.d.mts`：`nativeMcpKindOf("cursor-agent") → "cursor"`；`nativeMcpSnippet("cursor", url, dir)` → `--plugin-dir "<dir>" --approve-mcps`；`nativeMcpConfigContent("cursor", url)` → `.mcp.json` 内容 `{ mcpServers: { harness: { url } } }`；新增 `cursorPluginManifestContent()` → `{ name:"harness-host-tools", version:"1.0.0", description }`。
- `electron/cli-native-mcp.ts`：`prepareCursorPlugin(url, hash)` 在 `<userData>/cli-mcp/cursor-<hash>/` 写 `.cursor-plugin/plugin.json` 与 `.mcp.json`；`prepareCliNativeMcp` 走 cursor 分支；`CURSOR_DIR_RE` 纳入 `pruneOld`；不碰用户 `~/.cursor`、不写项目目录。
- `tests/cli-native-mcp.test.mjs`：cursor-agent 判定 + 片段/模板/`.mcp.json`/清单 kebab-case 用例（7/7）。
- `scripts/guards/12ah-cli-agents.mjs`：新增 Cursor 断言（291/291）；`scripts/guards/09-structural.mjs` 棘轮 12ah 1109→1113。

## 验证

- 隔离 profile + 假 `cursor-agent` 真 Electron：argv `-p <prompt> --plugin-dir "<userData>/cli-mcp/cursor-1v9814j" --approve-mcps`，插件目录只有 `.cursor-plugin/` 与 `.mcp.json`，清单合法，`.mcp.json` 的 `url` 带 `caller=cli-session%3Acur1&cwd=…`。
- 真实 cursor-agent 2026.12.23：生成的插件目录通过 `--plugin-dir` 校验（缺失路径对照报错）；`mcp list` 验证 `mcpServers.harness.url` 形状被解析器接受。
- `npm run build` 通过；`npm run check` 通过（0 ✗）。
