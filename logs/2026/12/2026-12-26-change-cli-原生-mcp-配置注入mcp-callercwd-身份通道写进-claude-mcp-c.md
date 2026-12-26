---
id: 2026-12-26-change-cli-原生-mcp-配置注入mcp-callercwd-身份通道写进-claude-mcp-c
date: 2026-12-26
kind: change
area: cli
title: CLI 原生 MCP 配置注入：/mcp caller/cwd 身份通道写进 claude --mcp-config / codex -c mcp_servers / gemini 系统设置
tags: [cli, agent-engine, mcp, native-config, bridge]
commits: []
files: [electron/cli-bridge-env.ts, electron/cli-native-mcp.ts, src/lib/cli-native-mcp.mjs, src/lib/cli-native-mcp.d.mts, electron/features/group-talk/04-cli.ts, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs, tests/cli-native-mcp.test.mjs]
importance: normal
---

# CLI 原生 MCP 配置注入：/mcp caller/cwd 身份通道写进 claude --mcp-config / codex -c mcp_servers / gemini 系统设置

## 背景

上一轮给 CLI 接了宿主能力网关（`/rpc` + `harness-tool` 垫片），但原生 MCP 配置还没接 —— 外部 CLI 无法直接用原生 MCP 协议看到宿主工具，只能经 shell 走垫片。用户令：把 `/mcp` 的调用身份通道（`?token=&caller=&cwd=`）补进各 CLI 的原生 MCP 配置。

## 做法

1. **端点地址**：`electron/cli-bridge-env.ts` 抽出 `readBridgeBase()`，新增 `cliBridgeMcpUrl({callerId,cwd})` → `http://127.0.0.1:<port>/mcp?token=…&caller=<scopeId>&cwd=<cwd>`（URLSearchParams 编码；无令牌返回空串）。
2. **纯函数层** `src/lib/cli-native-mcp.mjs`（+ d.mts）：`nativeMcpKindOf`（只认文档核实过的 claude / codex / gemini，其余回落垫片）、`nativeMcpSnippet`、`applyNativeMcpToTemplate`、`nativeMcpConfigContent`、`nativeMcpConfigHash`（djb2，同 caller+cwd 复用）。官方文档核实：Claude Code `--mcp-config` + `--allowedTools "mcp__harness__*"`（MCP 工具需显式授权，acceptEdits 不自动批准 MCP）；Codex `-c mcp_servers.harness.url="…"`（须插在 `codex exec` 后，写在 prompt 后会被当提示词）；Gemini `settings.json` `mcpServers.<n>.httpUrl` + `GEMINI_CLI_SYSTEM_SETTINGS_PATH`（系统设置层优先级最高，不改用户 `~/.gemini/settings.json`）。
3. **主进程注入层** `electron/cli-native-mcp.ts`：`prepareCliNativeMcp(bin, {callerId,cwd})` → 按 kind 生成每次运行独立的配置文件 `<userData>/cli-mcp/{claude|gemini}-<hash>.json`（含令牌与身份参数；顺手清理 3 天前旧文件），返回 `{kind, snippet, env}`；`applyCliNativeMcp` 套到命令模板。
4. **接线** `electron/features/group-talk/04-cli.ts`：`runTalkCliDirect` 在 `fillCliPromptTemplate` 前调用（claude/codex 加命令片段，gemini 加 `GEMINI_CLI_SYSTEM_SETTINGS_PATH` 环境），会话直连 / 群聊 CLI 成员 / 角色 CLI / 测试 / 委派全部自动生效。
5. 未做原生配置的 CLI（QwenPaw / Qwen Code / Kimi / OpenCode / Cursor 等）没有核实过注入方式 ⇒ 仍走 `harness-tool` 垫片回落。

## 验证

- 新增 `tests/cli-native-mcp.test.mjs` 4/4：类型判定、codex 片段必须位于 `exec` 后与 prompt 前、claude 追加且带 allowedTools、配置文件 JSON 形状、短哈希稳定/互斥。
- 隔离 profile + 假 `claude.cmd` / `codex.cmd` / `gemini.cmd` 真 Electron 实测：
  - claude：argv = `-p … --permission-mode acceptEdits --mcp-config "<…>/cli-mcp/claude-0vitvqi.json" --allowedTools "mcp__harness__*"`，配置内容 `mcpServers.harness = {type:"http", url:"http://127.0.0.1:47120/mcp?token=…&caller=cli-session%3Anat-claude&cwd=D%3A%2FCodex+Harness+Desktop"}`；
  - codex：argv = `exec -c mcp_servers.harness.url=http://…/mcp?token=…&caller=cli-session%3Anat-codex… --approve-for-me "<prompt>"`（`-c` 在 prompt 前）；
  - gemini：`GEMINI_CLI_SYSTEM_SETTINGS_PATH=<…>/cli-mcp/gemini-12mhaq9.json`，内容 `{"mcpServers":{"harness":{"httpUrl":"…&caller=cli-session%3Anat-gemini…","timeout":20000,"trust":true}}}`；
  - 用 claude 生成的 URL **直连 /mcp**（不带引擎事件）：initialize → serverInfo `harness-dispatch`，tools/list 52 个工具含 scheduler_list，tools/call `scheduler_list` 返回「当前没有任何定时任务。」—— 证明 `/mcp?caller=&cwd=` 身份通道真正可用（此前无 caller 会等引擎旁证 10 秒后失败）。
- `npm run build` 通过；`npm run check`：预检通过（5 条告警）、EXIT=0（12ah 288/288、09 棘轮 12ah 1097 / dispatch-rpc 1088）。
