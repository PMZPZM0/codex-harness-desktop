---
id: 2027-01-01-incident-cli-智能体-powershell-一律-127pwsh-headless-桥缺-codex-
date: 2027-01-01
kind: incident
area: cli
title: CLI 智能体 PowerShell 一律 127（pwsh-headless 桥缺 CODEX_REAL_PWSH）+ Claude WebFetch 域名预检必失败（skipWebFetchPreflight）
tags: [cli, powershell, claude, webfetch, cli-env]
commits: []
files: [electron/toolchain.ts, electron/cli-agents.ts, src/lib/claude-local-proxy.mjs, electron/cli-agent-provider-sync.ts, tests/cli-pwsh-env.test.mjs, tests/claude-local-proxy.test.mjs, docs/TOOLCHAIN.md]
importance: normal
---

# CLI 智能体 PowerShell 一律 127（pwsh-headless 桥缺 CODEX_REAL_PWSH）+ Claude WebFetch 域名预检必失败（skipWebFetchPreflight）

## 现象（用户截图 + 转录实证）

- 18:04 / 18:18 用户截图：CLI 智能体「小小」（Claude Code）调内置 `PowerShell` 工具一律失败：
  `Exit code 127 / Real PowerShell executable was not found: D:\Codex Harness Desktop\resources\tools\pwsh\pwsh.exe`。
- 本机 `~/.claude/projects/.../*.jsonl` 转录实证：
  - `PowerShell` 工具 6 次全部 `is_error=true`（同上）；
  - `WebSearch` 11 次 `is_error=false` 但结果只有 header（`Web search results for query: "…"` + REMINDER，**无任何结果**）；
  - `WebFetch` 7 次全部 `is_error=true`：`Unable to verify if domain <x> is safe to fetch. This may be due to network restrictions or enterprise security policies blocking claude.ai.`

## 根因

1. **PowerShell 127**：`augmentedPath()` 把 `resources/tools/pwsh-headless/` 放进 PATH（为引擎无窗口）；PATH 上的 `pwsh` 命中 `pwsh-headless/pwsh.exe`（C# 转发桥）。桥读 `CODEX_REAL_PWSH`，没有就回退相对 `..\pwsh\pwsh.exe`（resources/tools/pwsh 不在仓库；真 PowerShell 按需装在 `<userData>/tools/pwsh/pwsh.exe`）。`toolchainEnv()` 给引擎设了 `CODEX_REAL_PWSH`，但 **CLI 子进程环境 `cliProcessEnv()` 没设** → 所有走 `pwsh` 的 CLI 工具（Claude Code 的 PowerShell 工具）必 127；`applyProcessPath()` 也只写了 PATH，没写 `process.env.CODEX_REAL_PWSH`。
2. **WebFetch 报错**：Claude Code 的 WebFetch 抓页前先请求 `https://api.anthropic.com/api/web/domain_info?domain=…` 做域名安全预检（字符串在 claude.exe 内确认）；本机网络到不了 api.anthropic.com（经本地代理还会被转发到 OpenAI 上游 404）⇒ 全部报 `Unable to verify if domain …`。Claude Code 官方 settings 键 **`skipWebFetchPreflight: true`** 可跳过该预检（claude.exe 字符串表确认存在）。
3. **WebSearch 空结果**：Claude Code 的 WebSearch 是 Anthropic 服务端工具（`web_search_20250305`）；经本地代理（`claude-local-proxy` → `anthropicToChatRequest`）转给 OpenAI 兼容网关时，它被当成无参数普通 function 转发，上游不会执行服务端搜索 ⇒ 返回空结果。属该通道的硬限制（本轮未改）。

## 改动

- `electron/toolchain.ts`：
  - `applyProcessPath()` 把 `bundledPwsh()` 写进 `process.env.CODEX_REAL_PWSH`（所有继承进程环境的子进程：CLI / 终端 / hook / MCP）。
  - `augmentedPath()` 顶部预取 `realPwsh = bundledPwsh()`；`pwsh-headless` 目录改为 `existsSync && realPwsh` 才入 PATH（没装真 pwsh 时不放桥，让调用方回落系统 `powershell.exe`）。
- `electron/cli-agents.ts`：`cliProcessEnv()` 注入 `CODEX_REAL_PWSH = bundledPwsh()`（未设时）→ 直连会话 / 群聊 / 派活 / 登录等**所有 CLI 子进程**覆盖（含 Claude Code、Hermes、QwenPaw、Qoder 等）。
- `src/lib/claude-local-proxy.mjs`：`applyClaudeProxySettings()` 顶层写 `skipWebFetchPreflight: true`（本地代理模式写 `~/.claude/settings.json` 时）。
- `electron/cli-agent-provider-sync.ts`：`syncClaudeProvider()`（非代理直连模式写同一 settings）同样写 `skipWebFetchPreflight: true`。
- `docs/TOOLCHAIN.md` 补「pwsh-headless 桥与 CODEX_REAL_PWSH」约定。
- 测试：`tests/claude-local-proxy.test.mjs` 加 `next.skipWebFetchPreflight === true` 断言；新增 `tests/cli-pwsh-env.test.mjs`（三处注入/条件/两条 settings 写入路径的源码断言）。

## 验证

- 机制级实测（PowerShell 工具直接跑 `resources/tools/pwsh-headless/pwsh.exe`）：
  - 不带 `CODEX_REAL_PWSH` → 输出 `Real PowerShell executable was not found: D:\Codex Harness Desktop\resources\tools\pwsh\pwsh.exe`，exit 127（**与用户报错逐字一致**）；
  - 带 `CODEX_REAL_PWSH=<userData>\tools\pwsh\pwsh.exe` → `Write-Output hello-from-real-pwsh` 成功，exit 0。
- 单测 `claude-local-proxy` + `cli-pwsh-env` 6/6；`npm run build` 通过（产物 `dist-electron/toolchain.js` 5 处 / `cli-agents.js` 3 处 CODEX_REAL_PWSH、`cli-agent-provider-sync.js` 含 skipWebFetchPreflight）；`npm run check` 见本轮收尾。

## 其它 CLI 智能体检查结论

- **PowerShell / 宿主环境**：`cliProcessEnv()` 是所有 CLI 的统一基础环境（`features/group-talk/04-cli.ts`、`cli-direct-env.ts`、`boss-groups/cli-env.ts`、`cli-login.ts` 都走它；`cliDirectShellEnv` 的增量合并在其上）⇒ 此次注入覆盖全部 CLI；Hermes 用 `HERMES_GIT_BASH_PATH`（已注入 git-bash）、QwenPaw 用 Python、Qoder 自带 shell，它们不依赖 pwsh，不受之前 127 影响，也不会被本次改动影响。
- **联网**：只有 Claude Code 的内置 WebSearch/WebFetch 依赖 Anthropic 服务端；其它 CLI 是否有联网搜索取决于各自 CLI。本仓不统一提供搜索工具（可作后续项：宿主 `web_search` 网关工具给所有 CLI 共用）。
- WebSearch 空结果仍在（Anthropic server tool 在本地代理下无法执行）；WebFetch 修好后，模型抓网页 / 抓搜索结果页的路径可用。
