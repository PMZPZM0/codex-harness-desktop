---
id: 2026-12-31-note-复杂任务验收7-缺陷修复-83-秒-10-次-llm-结果全对模型走-powershell-批处
date: 2026-12-31
kind: note
area: perf
title: 复杂任务验收：7 缺陷修复 83 秒 10 次 LLM 结果全对（模型走 PowerShell 批处理未用 files_*）
tags: [perf, acceptance, files]
commits: []
files: [src/lib/tool-efficiency-hint.mjs]
importance: normal
---

# 复杂任务验收：7 缺陷修复 83 秒 10 次 LLM 结果全对（模型走 PowerShell 批处理未用 files_*）

# 复杂任务验收（7 缺陷修复 + 排名导出）：83 秒 / 10 次 LLM / 结果全对；模型选择 PowerShell 批处理而非 files_*

## 场景
`D:\多开\策略筛选器` 零依赖 Node 项目，初始 `npm test` 7 条全败（BOM/分号/引号 CSV、回撤惩罚 >20 阶梯、<30 准入、并列排序、隐藏的 `--top` 解析 NaN），口径分新旧两版（认 notes 最新）、有 archive 干扰；任务要求修到测试全过 → 排前三 → 写 `D:\多开\策略筛选结果.md` + 桌面 `best-strategy.txt`。提供提示词，新建会话（cwd `D:\多开`）执行。

## 结果（rollout 2026-12-31T09-21-56，deepseek-v4.1-flash / effort=high）
- **回合耗时 83 秒**（01:21:56.7Z→01:23:19.6Z）；**LLM 10 次**；**工具 8 次全部 exec_command**（0.71/0.79/0.69/0.76/0.74/1.47/1.40/1.49s，共 8.05s）
- token：输入 21,049→38,144，累计 302,018（缓存 262,656=87%）；输出 7,197 / reasoning 2,485
- 正确性全达标：`npm test` **13/13**（原 7 条 + 模型自增 `tests/edge.test.mjs` 6 条边界测试）；结果表 `GoldTrendEA v7 1239.5 / NightMomentum 896.7 / AsiaRangeEA 150.2` 与标准答案一致；桌面 `best-strategy.txt` = `GoldTrendEA v7`；`archive/` 未动；未误用旧口径
- 自发现隐藏 bug：跑 CLI 见空表后修 `parseArgs` 的 `--top` 解析；第 8 步复跑 test + CLI 确认

## 观察（下一轮可优化点）
- 模型 8 步全用 exec_command：`Get-ChildItem -Depth 2` 列目录 + `foreach Get-Content` 一次读 6 个/3 个文件（其中一次 3352 tokens 输出来自 README+两版口径+archive 等）；**没有用宿主 files_search / files_read**（尽管工具表与指令里有）。
- 原因推断：任务无需"搜索"（目录已知），批处理 shell 读多文件对它更直觉；harness_tools 网关多一层嵌套 JSON 也抬高了选用成本。
- 潜在收益：若把这 5 步读/列换成 files_search+files_read（0.06s vs 0.7s）约省 4 秒（83→~79s，约 5%）；主耗时仍是 10 次模型推理（~75s）。若想强制可将其升为独立 dynamic tool 或在指令里禁用 foreach 批量读——待评估，不属本轮改动。
