---
id: 2026-12-26-change-cli-共享宿主工具库本地能力桥rpc-caller-透传-catalog-harness-to
date: 2026-12-26
kind: change
area: cli
title: CLI 共享宿主工具库：本地能力桥（/rpc caller 透传 + @catalog）+ harness-tool 垫片
tags: [cli, agent-engine, host-tools, bridge, shared-libs]
commits: []
files: [electron/cli-bridge-env.ts, electron/cli-direct-env.ts, electron/cli-shared-context.ts, electron/cli-agents.ts, electron/features/dispatch-cli-bridge.ts, electron/features/dispatch-rpc.ts, electron/features/delegation.ts, electron/features/group-talk/04-cli.ts, resources/tools/harness-tool-bridge.py, resources/tools/cli-shims/harness-tool, resources/tools/cli-shims/harness-tool.cmd, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs, tests/cli-bridge-tool.test.mjs]
importance: normal
---

# CLI 共享宿主工具库：本地能力桥（/rpc caller 透传 + @catalog）+ harness-tool 垫片

## 背景

用户令：CLI 的「技能 / 插件 / 工具库」都要与 Codex 引擎共享一套（上一轮已共享回合状态机 + 技能/指令/插件目录上下文）。本轮补上**工具库**：之前 CLI 只能用它自己的工具，宿主能力网关（`dispatchRpcCall`：生图 / 图像查看 / 记忆 / 定时任务 / 知识库 / 画布 / 视频 …）对 CLI 不可达。

## 做法（复用已有本地能力网关，不新造第二套工具面）

1. **桥接环境**：新增 `electron/cli-bridge-env.ts`（`cliBridgeEnv`）。只读 `<userData>/dispatch-token.txt` + `dispatch-port.txt`，组装 `HARNESS_BRIDGE_URL=http://127.0.0.1:<port>/rpc?token=…`；`cliDirectShellEnv` 把桥接环境并入 CLI 子进程 env（official 登录分支同样带上）；`runTalkCliDirect` 按本次 `scopeId`/`cwd` 补 `HARNESS_BRIDGE_CALLER` / `HARNESS_BRIDGE_CWD`；`delegation` 里被委派会话的 CLI shell env 也补同一份。
2. **端点扩能**（把 /rpc 载荷处理抽到 `electron/features/dispatch-cli-bridge.ts`，顺带守住 `dispatch-rpc.ts` 的 >1000 行棘轮 1089→1088）：
   - `/rpc`：令牌接受 URL query 或 body；`caller`/`cwd` 显式透传给 `dispatchRpcCall`（不再等引擎事件旁证，否则 CLI 调用恒报「安全校验失败」）；`caller && cwd` 时登记 `threadCwd`（工作区感知能力可用）；
   - `name === "@catalog"` → 返回 `dispatchGatewayCatalogText()`（与 `harness_tools({name:"list"})` 同一份能力目录）；
   - `/mcp` 的 `tools/call`：支持 `?caller=&cwd=` 声明身份（`dispatchCliMcpContext`），缺省仍走引擎旁证（旧行为不变）。
3. **harness-tool 垫片**（`resources/tools/harness-tool-bridge.py` + `cli-shims/harness-tool(.cmd)`，cli-shims 已在增强 PATH 上）：
   - `harness-tool list` 打印宿主能力目录；`harness-tool <名> '<JSON>'` 调用（参数缺省读 stdin）；成功输出到 stdout、失败打 stderr 并返回 1；
   - ⛔ 用 `ProxyHandler({})` 绕开系统代理（本地回环走代理会直接挂到超时）；Win 垫片强制 UTF-8。
4. **共享上下文提示**：`cli-shared-context.ts` 增固定段 `CLI_HOST_TOOL_HINT`（每轮 CLI 提示词里说明 harness-tool 用法，先 list 再调、别编工具名）；`buildCliRolePrompt` 增同口径一行。

## 验证

- 新增 `tests/cli-bridge-tool.test.mjs`：真 Python 垫片 → 本地 HTTP 桩，覆盖 list（@catalog）/ 调用参数 / stdin / 失败退出码 / 非法 JSON / 无桥接提示（1/1 通过）。
- 隔离 profile + 假 CLI 真 Electron 实测：CLI 进程内 `harness-tool list` 拿到 26,200 字符宿主目录（`list_ok=true, has_catalog=true`），`harness-tool scheduler_list '{}'` 返回「当前没有任何定时任务。」（`sched_ok=true`），env 里 `HARNESS_BRIDGE_CALLER=cli-session:bridge4`、`HARNESS_BRIDGE_CWD` 为会话目录、`HARNESS_BRIDGE_URL` 已注入。
- `npm run build` 通过；`npm run check` 见日志（12ah 287/287、09 棘轮 12ah 1089 / dispatch-rpc 1088）。
