---
id: 2026-12-26-change-qwen-code-kimi-qwenpaw-原生-mcp-注入-mcp-标准-32601-回落
date: 2026-12-26
kind: change
area: cli
title: Qwen Code / Kimi / QwenPaw 原生 MCP 注入 + /mcp 标准 -32601 回落
tags: [cli, agent-engine, mcp, native-config, qwen, kimi, qwenpaw]
commits: []
files: [electron/features/dispatch-rpc.ts, src/lib/cli-native-mcp.mjs, src/lib/cli-native-mcp.d.mts, electron/cli-native-mcp.ts, electron/cli-bridge-env.ts, electron/features/group-talk/04-cli.ts, resources/tools/harness-qwenpaw.py, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs, tests/cli-native-mcp.test.mjs]
importance: normal
---

# Qwen Code / Kimi / QwenPaw 原生 MCP 注入 + /mcp 标准 -32601 回落

## 背景

用户令：把 QwenPaw、Qwen Code、Kimi 的原生 MCP 注入方式也查清并接上（上一轮只接了 claude / codex / gemini，其余回落 harness-tool 垫片）。

## 调研结论（对照官方文档 / 随包源码）

- **Qwen Code（`qwen`）**：单次运行支持 `--mcp-config <file>`（官方 MCP 文档：`qwen --mcp-config ./mcp-for-task.json`；配置形状同 settings.json 的 `mcpServers`，远程用 `httpUrl` + `headers`/`trust`）。⇒ 与 gemini 同款 JSON，命令追加 `--mcp-config "…"`。
- **Kimi Code（`kimi`）**：MCP 声明只在 `$KIMI_CODE_HOME/mcp.json`（或 `~/.kimi-code/mcp.json`；字段是 `mcpServers.<name>.url`，⛔ 不是 httpUrl），无单次 `--mcp-config` 开关。`KIMI_CODE_HOME` 可覆盖数据目录；`-p` 模式固定 auto 权限（无需另配权限规则）。⇒ 每次运行生成独立 home：复制 `~/.kimi-code` 顶层配置文件（不带走 sessions/logs 目录）+ 合并 mcp.json（保留用户已有 server，替换 harness 为本次身份地址），用 `KIMI_CODE_HOME` 指过去。
- **QwenPaw**：命令行无 MCP 开关；原生路径 = 工作区 `drivers/mcp/*.yaml` 的 DriverCard（`protocol: mcp`、`endpoint.transport: streamable_http`、`url`；`DriverPolicy` 默认 **deny**，必须 `default_effect: allow`）。headless 包装器 `harness-qwenpaw.py` 自建 Workspace 时服务表为空（driver_manager 未启动）⇒ 包装器读 `HARNESS_QWENPAW_MCP_URL`，直接驱动 DriverManager `_build_and_init_handler` 建好连接中的 MCP handler 并挂进内存 `_handlers`（⛔ 不落盘、不建临时目录 —— 12bh 守卫要求包装器不写文件），挂到 workspace 服务表供 builder `_collect_driver_tools_and_prompts` 取工具。
- **兼容修复（实测踩到）**：QwenPaw 的 MCP 客户端先探 `server/discover`（现代协议）；我们的 `/mcp` 对未知方法原来回 `-32000`，被它判成 discover 协议错误不回落。改成标准 JSON-RPC `-32601 method not found` 后，它按旧协议回落 `initialize` 正常连接（日志 `falling back to legacy: method not found`）。对引擎/其它客户端无影响。

## 改动

1. `electron/features/dispatch-rpc.ts`：`/mcp` 未知方法改回标准 `-32601`（净行不变 1088）。
2. `src/lib/cli-native-mcp.mjs(+d.mts)`：`nativeMcpKindOf` 增 `qwen`/`kimi`；`nativeMcpSnippet` 增 qwen `--mcp-config "<file>"`；`nativeMcpConfigContent` 增 qwen（同 gemini：httpUrl+timeout+trust）；新增 `mergeKimiMcpConfig`（保留用户已有 server，harness 用 `url` 字段，JSON 坏了退化成只剩 harness）。
3. `electron/cli-native-mcp.ts`：qwen 走每次运行 `qwen-<hash>.json` + `--mcp-config`；kimi 走 `prepareKimiHome`（`<userData>/cli-mcp/kimi-<hash>/`，复制 `~/.kimi-code` 顶层文件 + 写合并后的 mcp.json，env `KIMI_CODE_HOME`）；prune 覆盖 qwen json 与 kimi 目录。
4. `electron/cli-bridge-env.ts`：`cliBridgeEnv` 在已知 caller+cwd 时附带 `HARNESS_QWENPAW_MCP_URL`（委派 shell env 也覆盖到）。
5. `electron/features/group-talk/04-cli.ts`：`runTalkCliDirect` 组装 env 时按本次 caller/cwd 设 `HARNESS_QWENPAW_MCP_URL`。
6. `resources/tools/harness-qwenpaw.py`：`_attach_workspace` 改 async，新增 `_attach_host_mcp`（DriverManager `_build_and_init_handler` + 内存 `_handlers` + policy allow + 挂服务表；失败吞掉不影响 CLI；不落盘不建临时目录，12bh 24/24 通过）。
7. 单测 `tests/cli-native-mcp.test.mjs` 补 qwen / kimi 用例（5/5）；12ah 断言 + 09 棘轮（12ah 1104）。

## 验证

- 纯函数单测 5/5（含 mergeKimiMcpConfig 保留 other、坏 JSON 降级）。
- 隔离 profile + 假 `qwen.cmd` / `kimi.cmd` 真 Electron 实测：
  - qwen argv 含 `--prompt … --approval-mode auto-edit --mcp-config "<…>/cli-mcp/qwen-1p2wfml.json"`，文件内容 `{"mcpServers":{"harness":{"httpUrl":"…/mcp?token=…&caller=cli-session%3Anat-qwen&cwd=…","timeout":20000,"trust":true}}}`；
  - kimi 收到 `KIMI_CODE_HOME=<…>/cli-mcp/kimi-1ou7l12`，目录内只有 `config.toml`（从用户 home 复制）+ `mcp.json`（`other` 保留 + `harness.url` 为本次身份地址），未带 sessions 目录；env 同时带 `HARNESS_QWENPAW_MCP_URL`；
- QwenPaw 包装器对**真实 /mcp**：`HARNESS_QWENPAW_MCP_URL` → `_attach_workspace` 连接成功（日志 `falling back to legacy` + `MCP client connected`），`build_driver_agent_tools` 拿到 52 个工具（`harness__scheduler_list` 等）。
- `npm run build` 通过；`npm run check` 见日志（EXIT=0，12ah 289/289）。

## 仍未做（未核实到可靠注入方式的 CLI）

- OpenCode（配置在项目 opencode.json / 全局目录，无已核实的单次开关）、Cursor / Copilot / Amp / Droid / Trae 等 ⇒ 继续走 `harness-tool` 垫片回落。
