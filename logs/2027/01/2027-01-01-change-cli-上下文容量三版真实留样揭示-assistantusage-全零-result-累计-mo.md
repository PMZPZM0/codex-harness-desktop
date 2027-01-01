---
id: 2027-01-01-change-cli-上下文容量三版真实留样揭示-assistantusage-全零-result-累计-mo
date: 2027-01-01
kind: change
area: agents
title: CLI 上下文容量三版：真实留样揭示 assistant.usage 全零 → result 累计 + modelUsage.contextWindow 估算兜底（estimated）
tags: [cli-session, token-usage, diagnostics, cli-usage]
commits: []
files: [src/lib/cli-usage.mjs, src/lib/cli-usage.d.mts, electron/features/group-talk/04-cli.ts, src/lib/cli-session-store.mjs, src/features/status/Status.tsx, tests/cli-usage.test.mjs, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# CLI 上下文容量三版：真实留样揭示 assistant.usage 全零 → result 累计 + modelUsage.contextWindow 估算兜底（estimated）

## 真实数据（用户机器 18:04 留样 `userData/cli-usage-miss-builtin-claude-code.log`）

26 行事件：`system:init` ×1、`assistant` ×13、`user` ×10、`result:success` ×1（mode=json、structured=true、exit=0）。关键形状：

- `assistant` 事件：`message.usage = {"input_tokens":0,"output_tokens":0}` —— 该环境走 gpt-6.3-astra 网关，Claude Code 流式 assistant 不填实际 usage（本机 `~/.claude` 转录里同一轮单次上下文约 20.0k→21.5k，但 stdout 流里没有）。
- `result` 事件：
  - `usage = { input_tokens: 82878, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 844 }`（= 4 次模型调用的回合累计）
  - `modelUsage["gpt-6.3-astra"] = { inputTokens: 82878, outputTokens: 844, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, contextWindow: 1000000, maxOutputTokens: 32000, … }`
  - `num_turns: 11`、`total_cost_usd: 0.348392`、`model_usage_since_last_result` 同形状。

**为什么之前是空**：assistant.usage 全零 → `bucketFrom` 返回 null；result 的 `modelUsage.contextWindow`（1,000,000）被 `mergeCliUsage` 的「无 last 就返回 null」丢掉 → 最终 `usageSnap` 为 null → 不写 `record.tokenUsage`、并落留样。缓存命中率 0% 是真实值（网关报 `cache_read_input_tokens: 0`），不是没算。

## 改动

- `src/lib/cli-usage.mjs`（+ `.d.mts`）：
  - `result` 事件：`usage`（Claude 回合累计）只进 `total`，⛔ 不冒充单次 last；`stats`（Gemini/Qwen）仍作 last；`tokens`（Hermes）仍作 last；`modelUsage[*].contextWindow` 取窗口。
  - `mergeCliUsage`：保留 `{ modelContextWindow?, last?, total? }` 任一（不再要求有 last）；返回 `CliUsageAccumulator`。
  - 新增 `finalizeCliUsage(acc)`：有单次 `last` 用 last；只有 `total` ⇒ `last = total` 且 `estimated: true`、带 `total`；只有窗口无用量 ⇒ null（不造 0）。
- `electron/features/group-talk/04-cli.ts`：`usageSnap: CliUsageAccumulator`；返回 `finalizeCliUsage(usageSnap)`。
- `src/lib/cli-session-store.mjs`：`normalizeCliTokenUsage` 保留 `estimated` 与 `total`。
- `src/features/status/Status.tsx`：`estimated` 时明细格「已用」→「本轮累计」；说明补「该 CLI 未回传单次请求的上下文规模，此处按本轮累计输入量估算（含多轮工具调用的累计，可能高于当前上下文）」。
- 其它 CLI 行为不变（Codex turn.completed / Hermes result.tokens / 通用信封仍走原口径）。

## 验证

`tests/cli-usage.test.mjs` 7/7（新增真实留样形状用例：assistant 全零 → null、result → `{ modelContextWindow: 1000000, total: 83722 }`、finalize → `estimated: true`、只有窗口不造 0）；`npm run build` 通过；真机 ElectronHarness 4/4（seed `estimated` 快照：环 `aria-valuenow=8`、title「上下文 8% · 83,722 / 1,000,000 Token」、弹层「8.4万/100万（8.4% · 累计 0% 缓存）」「本轮累计 8.4% / 输出 0.1% / 剩余 91.6%」「缓存输入 0 / 82,878」+估算说明）；`npm run check` exit=0。

## 边界

- 旧会话（此前跑过、无 usage 存档）在再发一条消息之前仍是空态（不追溯）。
- 若供应商上报 cache 字段（非 0），命中率与「缓存输入」会显示真实值；当前网关恒 0。
- 有真实单次 usage 的供应商（Anthropic 直连等）仍显示精确「已用」（不带 estimated 文案）。
