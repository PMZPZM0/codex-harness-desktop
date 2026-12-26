---
id: 2026-12-26-change-opencode-copilot-qoder-codebuddy-amp-原生-mcp-注入cu
date: 2026-12-26
kind: change
area: cli
title: OpenCode / Copilot / Qoder / CodeBuddy / Amp 原生 MCP 注入（Cursor 无单次开关保持垫片回落）
tags: [cli, agent-engine, mcp, native-config, opencode, copilot, qoder, codebuddy, amp]
commits: []
files: [src/lib/cli-native-mcp.mjs, src/lib/cli-native-mcp.d.mts, electron/cli-native-mcp.ts, electron/cli-shared-context.ts, tests/cli-native-mcp.test.mjs, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs]
importance: normal
---

# OpenCode / Copilot / Qoder / CodeBuddy / Amp 原生 MCP 注入（Cursor 无单次开关保持垫片回落）

## 结论

继续核查剩余 CLI 的原生 MCP 注入方式，本轮把 **OpenCode / GitHub Copilot CLI / Qoder CLI / CodeBuddy CLI / Amp CLI** 五家接进 `cli-native-mcp`（同一套 `/mcp?token=&caller=&cwd=` 身份通道）。

**Cursor CLI（cursor-agent / agent）本轮未接**：实测 `agent --help`（2026.12.10 版）只有 `--approve-mcps`，没有单次 `--mcp-config` 开关；MCP 只从 `~/.cursor/mcp.json` 与项目 `.cursor/mcp.json` 读取（写全局会污染且多会话身份互踩、写项目会污染仓库）；`CURSOR_CONFIG_DIR` 文档只覆盖 `cli-config.json`，是否同样读该目录的 mcp.json 未核实；另有社区反馈 headless `-p` 模式 MCP 调用不稳定。⇒ 继续走 `harness-tool` 垫片回落。Droid / Cline / Kiro / Trae / Comate / iFlow / openclaw / aider 同样没有核实到的单次注入通道，保持垫片回落。

## 各家调研与实现（均已核实）

1. **OpenCode**（官方配置文档 + 第三方案例核对）
   - 自定义配置层：`OPENCODE_CONFIG=<文件>`（与全局/项目配置合并，不是替换）；不需要命令行片段。
   - v2 配置形状：`{ "mcp": { "servers": { "harness": { "type": "remote", "url": "...", "oauth": false } } } }`（v2 不再把服务器名直接放在 `mcp` 下；`oauth:false` 防止对它发起 OAuth 探测）。
   - 实现：`prepareCliNativeMcp` 生成 `opencode-<hash>.json`，仅经 `env.OPENCODE_CONFIG` 指过去。
2. **GitHub Copilot CLI**（官方命令参考 + 添加 MCP 文档）
   - `--additional-mcp-config "@<文件>"`：仅本次会话合并（同名覆盖、用户自己的 server 保留）；文件形状 `{ "mcpServers": { "harness": { "type": "http", "url": "...", "tools": ["*"] } } }`。
   - 附带 `--allow-tool=harness`（官方文档：`--allow-tool='MyMCP'` 放行该 MCP 服务器全部工具；不授权则非交互模式 MCP 工具不会被调用）。
3. **Qoder CLI**（本机已装 qodercli 1.2.5：`--help` + 捆绑产物解析核实）
   - `--mcp-config <file|inline JSON>`，产物里 `resolveMcpConfigEntry` 读的是 `A.mcpServers` ⇒ Claude Code 同形 `{ "mcpServers": { "harness": { "type": "http", "url": "..." } } }`。
   - ⛔ 不传 `--strict-mcp-config`（会丢掉用户自己的 MCP 配置）。
4. **CodeBuddy CLI**（腾讯云 CLI 命令参考 + MCP 文档）
   - `--mcp-config <file|JSON 字符串>`；配置形状 `{ "mcpServers": { "harness": { "type": "http", "url": "..." } } }`（官方文档明确 type 可选、有 url 即 http，显式写 `http` 更稳）。
5. **Amp CLI**（npm `@sourcegraph/amp` 现装 `--help` + 行为实测）
   - `--mcp-config <value>`：「JSON configuration or file path for MCP servers to merge with existing settings」，优先级最高、无需工作区审批。
   - ⛔ 形状特殊：顶层**直接是服务器名 → 配置** `{ "harness": { "url": "..." } }`；实测带 `amp.mcpServers` / `mcpServers` 外壳会报 `Invalid MCP server configuration: … Invalid input`，裸 `{ "harness": { "url": … } }` 能被 `amp --mcp-config <file> mcp list` 正常列出。

## 改动文件

- `src/lib/cli-native-mcp.mjs` / `.d.mts`：`nativeMcpKindOf` 新增 opencode/copilot/qoder(qodercli)/codebuddy/amp；`nativeMcpSnippet` 新增 copilot 与四家 `--mcp-config`；`nativeMcpConfigContent` 新增五种形状。
- `electron/cli-native-mcp.ts`：生成文件正则扩到新 kind；`opencode` 走 `OPENCODE_CONFIG` 环境变量，其余走片段。
- `electron/cli-shared-context.ts`：`CLI_HOST_TOOL_HINT` 补一句「若本轮已接入原生 MCP，还会直接看到 harness 服务器的 MCP 工具，两种入口任选」。
- `tests/cli-native-mcp.test.mjs`：新增五家片段/形状用例（含 cursor-agent 判定为空）。
- `scripts/guards/12ah-cli-agents.mjs`：新增一条断言；`scripts/guards/09-structural.mjs` 棘轮 12ah 1104→1109。

## 验证

- 单测 `tests/cli-native-mcp.test.mjs` 6/6。
- 隔离 profile + 假 CLI 真 Electron：amp argv `-x <prompt> --mcp-config <file>`（cfg 顶层 `harness.url`）、copilot argv 含 `--additional-mcp-config "@<file>" --allow-tool=harness`（cfg 含 `tools:["*"]`）、qoder/codebuddy argv 含 `--mcp-config <file>`（cfg `mcpServers.harness.type=http`）、opencode 环境变量 `OPENCODE_CONFIG` 指向文件（cfg `mcp.servers.harness.type=remote, oauth:false`）；五个 URL 都带各自 `caller=cli-session%3A…&cwd=…`。
- `npm run build` 通过；`npm run check` 通过（0 ✗）。
