---
id: 2026-12-30-note-用户集中反馈慢本机-rollout-量化与根因排序步数放大上下文不压缩档位偏高
date: 2026-12-30
kind: note
area: perf
title: 用户集中反馈慢：本机 rollout 量化与根因排序（步数放大/上下文不压缩/档位偏高）
tags: [perf, deepseek, speed, context, release]
commits: []
files: [electron/features/custom-model-probe.ts, electron/channel-bot.ts, electron/scheduler.ts, electron/responses-bridge.ts]
importance: normal
---

# 用户集中反馈慢：本机 rollout 量化与根因排序（步数放大/上下文不压缩/档位偏高）

# 用户集中反馈慢：根因复查与量化（12-30 晚）

## 结论

慢不是单一原因，而是「步数被放大 × 上下文不压缩 × 推理档位偏高」三层叠加；DSH 7 分钟 vs 本应用 40+ 分钟，同用 deepseek token 的差距主要来自**本应用把简单任务拆成 100+ 次 PowerShell 工具往返，且 1M 上下文 + 0.6 压缩比让全程背着 10万~20万 token 不压缩**。

## 当晚本机 rollout 量化（12-30 16:56:00–17:37:34，5 个回合）

- 模型 `deepseek-v4.1-flash`，`effort=high`；**129 次 LLM 调用 / 151 次工具调用**（exec_command 140、write_stdin 4、harness_tools 6、agent_ask 1、apply_patch 0）。
- 工具总耗时 472s（约 8 分钟）：中位 964ms（每次 pwsh-headless 启动即 ~1s），23 次 >3s，最慢 39.6s；仅 `Get-ChildItem`/`Format-Table`/`Invoke-RestMethod`/`Start-Process -Wait` 等 PowerShell 逐条执行。
- 模型侧约 2018s / 129 次 ≈ **15.6s/次**；整段 41.5 分钟里约 33 分钟是串行等模型。
- 输入 token 序列：20,466 → 197,114（单会话最大）；累计输入 14,177,138、缓存命中 13,962,496（98.5%）；输出 69,999、其中 reasoning 41,916（60%）。
- 分回合：14 次/181s（maxIn 34,672）→ 39 次/697s 被中断（98,426）→ 62 次/768s（180,252）→ 8 次/108s 被中断（189,371）→ 6 次/114s（197,114）。用户截图里「11m 7s」「1h+ 中断」即这一模式放大后的结果。
- 会话首行 `session_meta`：28 个 dynamic_tools ≈ 28.5KB；首请求即 20,466 input tokens（静态前缀 + 工具面约 45KB；另有引擎内置工具 ~18KB）。

## 根因排序

1. **工具往返步数放大（主因）**：Windows 下所有动作都走 `pwsh-headless` 一条命令一次 LLM 往返；无 `apply_patch` 使用（本地 151 次调用 0 次 apply_patch），输出又是冗长的 PowerShell 文本（截断 10KB/条）⇒ 找文件/读文件/导出这类任务被拆成几十上百步。截图「导个策略」先「找源文件和 .ex5」反复执行命令，1h+ 仍停在找文件名。
2. **上下文只涨不压（次主因）**：`model-catalog.json` 里 deepseek `context_window=1,048,576`、`auto_compact_token_limit=629,146`（`autoCompactRatio=0.6`）⇒ 到 63 万 token 才压缩，常规一两小时任务永远不触发；每一步重发 10万~20万 token，单步时延随上下文上升。首请求 20k tokens 也远高于轻量客户端。
3. **默认推理档位偏高（放大器）**：`electron/features/custom-model-probe.ts` 的 `default_reasoning_level` 在 efforts 无 medium 时取 `efforts.at(-1)`，deepseek efforts=[low, high, max] ⇒ **max**；`channel-bot.ts:235` 与 `scheduler.ts:485` 写死 `"ultra"`。渲染层默认 high（本次 rollout 实测 effort=high），但渠道/定时/未显式传 effort 的入口落最高档，输出里 reasoning 占 60%。
4. **桥与上游重试/中转放大（按通道）**：`responses-bridge.ts` 连接超时 180s、流空闲 300s；auto 模式 `probeResponses` 未缓存 handled=responses，可能探活后回落 chat 重放同一请求；引擎 4/5 次重试 + 应用 429 退避 15/30/60s。历史日志 125 处 429/超时/断流；此前隔离探针还发现某中转对第 2 条起固定报 ~89,105 input（引擎实际仅 ~43KB），换直连官方 key 可对照。
5. **模型目录回退风险**：12-29 日志多次 `Unknown model deepseek-v4.1-flash → fallback model metadata`（窗口 258,400、缺 apply_patch）；12-30 本机 catalog 已正常（apply_patch_tool_type=freeform）且日志 0 条回退，但切换模型/供应商/启动时序仍可能回退，回退后工具面缩水、全靠 shell 写文件。

## 建议（待确认后改）

- P0：`default_reasoning_level` 改为优先 `high`（有 high 不用末尾 max）；channel-bot / scheduler 默认 `"high"`。
- P0：给 deepseek 类自定义模型加**有效上下文/压缩上限**：`auto_compact_token_limit = min(contextWindow × ratio, 160k~200k 档)`，或默认 ratio 0.6→0.3；并在设置页/模型配置暴露「上下文窗口」上限。
- P0：修步数放大：exec_command 输出截断收紧到 3~4KB + 提示模型用一组脚本/apply_patch 替代逐条 PowerShell；把 28 个 dynamic_tools 中低频项收进 harness_tools 网关（每次少 10~20k token）。
- P1：bridge 缓存 auto 判定；探活短超时；429/断流时界面显示「等待重试」与当前步耗时；长会话提示新开会话/一键压缩。
- 立即缓解（用户可做）：档位调 low/high，不选 max；长任务新开会话；给绝对路径避免模型搜盘；核对中转 token 计费（换直连官方 key 对比）。
