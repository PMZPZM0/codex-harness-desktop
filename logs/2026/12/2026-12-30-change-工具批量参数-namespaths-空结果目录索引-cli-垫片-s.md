---
id: 2026-12-30-change-工具批量参数-namespaths-空结果目录索引-cli-垫片-s
date: 2026-12-30
kind: change
area: perf
title: 工具批量参数 names/paths + 空结果目录索引 + CLI 垫片 -S
tags: [perf, files, cli, tools]
commits: []
files: [src/lib/files-tool-core.mjs, src/lib/tool-efficiency-hint.mjs, electron/features/dispatch-core.ts, src/features/app-state/parts/part08/01-seg.tsx, resources/tools/cli-shims/harness-tool.cmd, resources/tools/cli-shims/harness-tool]
importance: normal
---

# 工具批量参数 names/paths + 空结果目录索引 + CLI 垫片 -S

# 再压一轮工具往返：批量参数（names / paths）+ 空结果目录索引 + CLI 垫片 -S

## 依据（12-31 01:11 终验 rollout 里的真实浪费）
- 对 `*.mq5` 与 `*.ex5` 分两次 `files_search`（同样的根、同样的目录）⇒ 多一轮模型往返。
- 为核对 README + 源码专门跑一条 PowerShell 一次读两个文件（`Get-Content README; Get-Content mq5`）⇒ 多一轮往返。
- 搜索无结果时反复换目录/再列目录（前几轮验收里 4 次 files_search 换路径）⇒ 多几轮。
- CLI 垫片走 `cmd → python.exe` 每次冷启动 212ms（`python -S` 跳过 site 初始化后 127ms；直调 149→93ms）。

## 改动
1. `src/lib/files-tool-core.mjs`
   - `files_search`：`name` 支持逗号分隔多个 glob（`"*.ex5,*.mq5"`）或数组 + `names` 别名（`toGlobList`，去重）；多个 `-g` 为「或」语义，一次查多类文件。
   - 无结果时附「该目录第一层」前 15 项（一次 readdir），让模型立刻换对目录或收尾，不再反复瞎搜/列目录。
   - `files_read`：新增批量读 —— `paths`（或 `files`/`path` 数组）一次读多文件：最多 8 个、多文件默认每文件 60 行、总字符预算 24000；单文件与全部别名行为不变；单个失败在段落里标 `[读取失败]`，全部失败才整体失败。
   - 抽出内部 `readSingleFile`（带 maxChars 预算）。
2. `src/lib/tool-efficiency-hint.mjs`（单一真相源）
   - 引擎/CLI 两版都补「一次查多类用 name/names 多值、一次读多文件用 paths 数组 —— 一条调用顶多条」。
3. 描述与网关
   - `dispatch-core.ts`：files_search 加 `names` 属性与批量说明；files_read 加 `paths` 属性、`required` 从 `["path"]` 改为 `[]`（二选一，运行时校验）；09 棘轮 dispatch-core 1078→1082。
   - `01-seg.tsx` 的 `harness_tools` 描述同步（批量 + 结果带大小/修改时间）。
4. CLI 垫片
   - `resources/tools/cli-shims/harness-tool.cmd` 与 `harness-tool`（sh）：`python -S` 跳过 site 初始化（bridge 只用标准库），实测 cmd 冷启动 212→127ms。
5. 测试 `tests/files-tool.test.mjs`
   - 新增批量用例（names 数组 / 逗号 name、paths 两文件、部分失败与全部失败、空结果第一层、垫片 `-S` 接线），总计 554 条全过。

## 验证
- `npm run build` 通过；单测 **554/554**；`npm run check` 全绿；12ah **320/320**；11i **40/40**。

## 备注
- 实测说明：CLI 垫片正常调用（host 在线）≈ 0.13–0.2s；此前测到的 2.2s 是 127.0.0.1:1 端口拒绝连接的 Windows 重试时间，不是正常路径。
- 未改推理档位、1M 上下文窗口、协议桥/中转逻辑。
