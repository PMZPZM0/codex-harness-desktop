---
id: 2026-12-30-change-从根上减少慢反馈的往返步数新增文件快查工具-files-searchfiles-read-开发者
date: 2026-12-30
kind: change
area: perf
title: 从根上减少慢反馈的往返步数：新增文件快查工具 files_search/files_read + 开发者指令效率纠偏
tags: [perf, files, tools, prompt]
commits: []
files: [electron/files-tool.ts, src/lib/files-tool-core.mjs, electron/features/dispatch-core.ts, electron/features/dispatch-rpc.ts, electron/developer-instructions.ts, src/features/app-state/parts/part08/01-seg.tsx, tests/files-tool.test.mjs]
importance: normal
---

# 从根上减少慢反馈的往返步数：新增文件快查工具 files_search/files_read + 开发者指令效率纠偏

## 改动（不改推理档位、不改 1M 上下文窗口）

根因是「每次工具往返都要等模型一轮」被步数放大（本机 rollout：129 次 LLM 调用 / 151 次工具、0 apply_patch、输入 20k→197k），且 Windows 下查文件只能靠 PowerShell 逐条试探（递归扫盘可卡几十分钟）。本轮从**减少往返步数**入手：

1. **新增宿主文件快查工具（harness_tools 网关）**
   - `files_search`：按文件名 glob（name）或内容正则（content）查文件，执行端走随包 ripgrep（`resources/tools/rg/rg.exe`），毫秒级、`maxResults` 默认 40 上限 100、8s 超时、超量即杀进程并截断。
   - `files_read`：按行读文件片段（带行号，默认 120 行、上限 200 行、单次 14k 字符，拒绝二进制文件）；大文件先定位再读片段。
   - 实现：核心 `src/lib/files-tool-core.mjs`（纯 Node 可单测）+ 声明 `.d.mts`；主进程薄封装 `electron/files-tool.ts`（解析 rg 路径）；`dispatch-core.ts` 注册两个 schema；`dispatch-rpc.ts` 分流到 `runFilesTool`（cwd 取宿主注入的会话目录，参数 path 可覆盖）；`part08/01-seg.tsx` 的 `harness_tools` 描述同步列出（守卫 11i 说明两端一致）。
2. **开发者指令纠偏（全中文、短段）**：`electron/developer-instructions.ts` 精简常驻段新增「文件与执行效率」——找文件/搜内容优先 files_search/files_read，禁止 `Get-ChildItem -Recurse` / `dir /s` 扫盘；同类操作合并为一条命令或一个临时脚本、互不依赖的调用并行；读文件只取片段、改文件用 apply_patch；耗时命令分离进程 + 输出重定向，不要 30s 轮询。同时修掉 `CONTINUITY_INSTRUCTIONS` 里鼓励拆成多条短命令的旧句，改为「批量合并成一条命令/脚本（或用 files_search / files_read）」。
3. **棘轮登记**：09-structural `dispatch-core.ts` 1045→1077、`dispatch-rpc.ts` 1105→1110。

## 验证

- `npm run build` 通过；单测 549/549（新增 `tests/files-tool.test.mjs` 5 条：名字/内容检索、上限、参数校验、读片段/二进制拒绝、接线结构断言）。
- `npm run check` 全绿（11i 网关 40/40、09 棘轮更新后通过；【93】1388 项、【94】0 死导入、【96】通过）。
- 未改 `effort` 默认值（仍 high/max）与模型 catalog 的 1M context_window / 0.6 压缩比，按用户约束保留。

## 未做（后续可选）

- bridge 自动探活缓存 / 探活短超时（减少上游卡顿时的静默等待）；
- 模型目录回退告警与自愈（12-29 曾出现，12-30 本机未复现）；
- 中转账单 ~89k 固定 input 的核对（需换直连 key 对照）。
