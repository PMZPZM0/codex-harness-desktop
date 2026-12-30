---
id: 2026-12-30-note-复查反馈codex干活墨迹用户对比dsh慢数倍的原因
date: 2026-12-30
kind: note
area: perf
title: 复查反馈Codex干活墨迹用户对比DSH慢数倍的原因
tags: [perf, deepseek, speed, context, apply-patch, retry]
commits: []
files: [electron/features/custom-model-probe.ts, electron/responses-bridge.ts, src/lib/effort.ts]
importance: normal
---

# 复查反馈Codex干活墨迹用户对比DSH慢数倍的原因

用户反馈「Codex 干活很墨迹：导个文档一小时没结果；相同提示词 DSH 7 分钟、这里 40 多分钟（都用 deepseek token）」的深度复查结论（只查未改代码）。

## 证据（本机引擎日志 / rollout / 桥日志 / 隔离探针）
1. **模型目录回退（fallback metadata）→ 工具面缺 apply_patch**：
   - 12-29 引擎日志多条 `Unknown model deepseek-v4.1-flash ... fallback model metadata`；对应 feedback_tags：`model_context_window_effective=258400`、`auto_compact_scope_limit=244800`。
   - 用随包 codex 0.180.0 + 本地桩上游做对照实验（临时 CODEX_HOME）：模型不在 catalog 时请求 `tools` 只有 8 个（exec_command / write_stdin / message_user / view_image / list_agent_models / multi_agent_v1 / goals / web_search），**没有 apply_patch**；模型在 catalog 时 9 个（含 apply_patch）。今天 `codex debug models` 能正确读出 deepseek（context_window 1,048,576、apply_patch_tool_type=freeform）⇒ 说明目录生效与否随启动时序/版本漂移，曾长期回退。
   - 本机历史所有 rollout 工具调用统计：exec_command 953 次、write_stdin 71、**apply_patch 0 次** ⇒ 改文件/导文档全靠 shell 拼，Windows 下更慢更易失败（PowerShell 找不到、curl 引号失败等重试）。
2. **上下文与请求体量越滚越大**：
   - 12-29 会话（仅 9 个回合的闲聊/天气问答）单请求 input_tokens 序列：12,023 → 89,105 → 12,784 → 89,906 → 90,080 → 93,391 → 97,619 → 101,733 → 115,589 → 119,448 → … → 129,508；累计输入约百万 token 级。单回合内 10 次 exec_command 请求逐步 12.8k→101.7k。
   - 默认静态前缀：base instructions ~21KB、developer_instructions 7~11KB、AGENTS/个人化 4~18KB、宿主 dynamic_tools 28 个 27KB、引擎内置工具 ~18KB（`codex debug prompt-input` 实测 45KB 消息）。新会话首请求 12k~24k tokens（多份 rollout 实测 12,023 / 14,689 / 20,560 / 24,062）。
   - 当前 catalog 生效时 context_window=1,048,576、auto_compact_token_limit=629,146（设置比例 0.6）⇒ 要涨到 ~63 万 token 才压缩；fallback 时 258,400 / 244,800（94.7%）。两者都远高于常规 128k~200k 客户端的压缩点。
3. **默认档位偏高且两处不一致**：
   - 渲染层默认 DEFAULT_EFFORT=high；主进程 buildModelCatalog 的 default_reasoning_level 规则是 `efforts.includes("medium") ? "medium" : efforts.at(-1)`；deepseek 的 efforts=[low,high,max] 无 medium ⇒ catalog 默认成了 **max**（且 channel-bot turn/start 写死 effort:"ultra"）。未显式传 effort 的入口会跑到最高档。
4. **上游请求 token 异常膨胀（网关侧）**：
   - 引擎实际请求体经隔离探针实测仅 ~43KB（tools ~18KB + input ~24KB）；本机 provider 走 /responses 透传（桥不改写请求体）。但上游网关对该线程第一条报 12,023 input，第二条起固定 ~89,105（+77k），且后续 cached 值随之前缀稳定增长 ⇒ 像是中转网关自己注入了大段隐藏提示词（或计费口径虚高），不是我们引擎发出去的。
5. **静默等待/重试可放大到几十分钟**：
   - bridge：连接超时 180s、流空闲 300s（bridge.log 有 `上游 300s 无任何数据（响应流空闲超时）` 记录）；auto 模式未缓存 handled=responses 判定，每次请求都走 probeResponses（等首字节才回响应头；>64KB 请求 idleMs 抬到 180s，若上游回 200 非 SSE 或超时才回落 chat 重放 = 同一请求可能打两遍）。
   - 引擎默认 request_max_retries=4 / stream_max_retries=5；应用层 429 另重试 3 次（15/30/60s 退避）。一次上游卡顿/断流可静默耗 5 分钟再重试多次。
   - `codex debug models` 还显示 deepseek 自定义模型 default_reasoning_level=max。

## 建议（待用户确认后改）
- P0：给 deepseek 类模型设合理 contextWindow（如 128k/256k）或把 autoCompactRatio 降到 0.3~0.4；并把 buildModelCatalog 的 default_reasoning_level 改为优先 high（与 pickDefaultEffort 对齐），channel-bot effort 改 high。
- P0：排查/避免模型目录回退（确保切换模型/供应商后立刻重建 catalog 并让引擎重新读取；回退时告警）。
- P1：bridge 对 handled 的 responses 判定写回 resolved 缓存；auto 探活用更短超时/仅首请求探测；在 UI 显示当前步耗时并可中断。
- P1：核对中转网关账单：1 行 prompt 却报 89k input tokens，建议换直连官方 key 对比。
- P2：对超长历史会话提供「上下文用量/每步 token」可视；长任务前提示新开会话。
