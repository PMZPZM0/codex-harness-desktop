---
id: 2026-12-30-change-files-search-带大小与修改时间并跳过依赖目录效率纪律同步到-cli-智能体
date: 2026-12-30
kind: change
area: perf
title: files_search 带大小与修改时间并跳过依赖目录；效率纪律同步到 CLI 智能体
tags: [perf, files, cli, tools]
commits: []
files: [src/lib/files-tool-core.mjs, src/lib/tool-efficiency-hint.mjs, electron/developer-instructions.ts, electron/cli-shared-context.ts, electron/cli-agents.ts, electron/features/dispatch-core.ts]
importance: normal
---

# files_search 带大小与修改时间并跳过依赖目录；效率纪律同步到 CLI 智能体

# 继续提速：files_search 带大小/修改时间并跳过依赖目录；效率纪律同步给 CLI 智能体

## 背景
12-31 00:27 终验把导出策略从 129 次 LLM 调用压到 5 次/28 秒后，还有两处「无意义耗时」：
1. 实测 01:11 rollout 里模型为判断「哪个是最优/最新版本」还单独跑了一条 `Get-ChildItem -Recurse | Select Name,Length,LastWriteTime`（0.69s + 约 5 秒模型往返）；files_search 只给路径，没有大小与时间。
2. 上一轮的效率纪律与 files_search/files_read 只进了 Codex 引擎（developer_instructions + dynamic tools）；**CLI 智能体通道（Claude/Codex CLI/Hermes 等经 harness-tool 垫片）没有收到**，它们仍会递归扫盘/列目录。

## 改动
1. `src/lib/files-tool-core.mjs`（引擎与 CLI 共用同一执行端）
   - 按文件名搜索：每条结果附 `大小 ｜ 修改时间`（`198 B / 1.2 KB`、本地 `MM-DD HH:mm`），按修改时间**最新在前**排序；头部注明「按修改时间最新在前」。判断最新/最优直接看结果，不必再列目录。
   - 默认跳过依赖/缓存目录（`node_modules` / `.git` / `__pycache__` / `.venv`），搜索根本身就在其中时不跳过；支持 `-g '!**/xxx/**'`。
   - 内容搜索保持 `路径:行号: 文本` 紧凑格式（不 stat）。
   - `files_read` 头部加文件大小（`17 B；显示第 1–30 行…`）。
2. `src/lib/tool-efficiency-hint.mjs`（新，单一真相源，含 `.d.mts`）
   - `efficiencyHint("engine")` / `efficiencyHint("cli")` 两版同一套纪律（禁递归扫盘、合并命令/并行调用、只看片段、导出最短路径、耗时命令分离进程），引擎与 CLI 不许各写一份。
   - `electron/developer-instructions.ts` lean 段改引 `efficiencyHint("engine")`；新增「挑最新/最优看结果大小与时间或 README，不要为此再列目录」。
3. CLI 智能体同步
   - `electron/cli-shared-context.ts`：`CLI_HOST_TOOL_HINT` 补 `harness-tool files_search/files_read` 用法（含 JSON 示例与「结果带大小与修改时间、跳过依赖目录」）；共享上下文固定段追加 `efficiencyHint("cli")`。
   - `electron/cli-agents.ts` promptHint 同步指向 `harness-tool files_search/files_read`。
   - 通路核对：CLI `/rpc` 与原生 MCP `tools/list` 都走 `dispatchMcpTools()`（已含 files_search/files_read），/rpc 把 caller/cwd 登记进 `threadCwd`，CLI 调 files_* 默认目录 = 该 CLI 会话目录。
4. schema 与守卫
   - `dispatch-core.ts` files_search/files_read 描述更新（结果带大小与时间、跳过目录；files_read 头部带大小）；09 棘轮 dispatch-core 1077→1078。
   - `12ah-cli-agents/part-03.mjs` 新增 1 条断言（CLI 共享上下文引 efficiencyHint("cli") + files 用法 + 引擎引 efficiencyHint("engine") + 单一真相源含禁令），基线 319→320。
   - `tests/files-tool.test.mjs`：旧「开发者指令含禁令」断言改为校验共享模块；新增「引擎/CLI 同一文案」接线断言与「大小时间/最新在前/node_modules 跳过/指定在内不跳过/files_read 大小」行为断言。

## 验证
- `npm run build` 通过（dist-electron 两个入口已 require tool-efficiency-hint.mjs；打包 files 清单含 `src/lib/*.mjs`）。
- 单测 552/552；`npm run check` 全绿；12ah 320/320；11i 40/40；09 棘轮、93/94/96 判据正常。
