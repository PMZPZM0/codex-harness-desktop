---
id: 2027-01-01-change-cli-智能体会话的上下文容量徽标接线解析各-cli-输出里的-token-用量-会话存档-渲染
date: 2027-01-01
kind: change
area: agents
title: CLI 智能体会话的上下文容量徽标接线：解析各 CLI 输出里的 token 用量 → 会话存档 → 渲染层上下文环
tags: [cli-session, context-window, token-usage, cli-usage]
commits: []
files: [src/lib/cli-usage.mjs, electron/features/group-talk/04-cli.ts, electron/cli-sessions.ts, electron/ipc-channels.manifest.json, src/lib/cli-session-store.mjs, src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx, src/features/app-state/parts/part08/01-seg/open-thread.tsx, src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx, tests/cli-usage.test.mjs, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# CLI 智能体会话的上下文容量徽标接线：解析各 CLI 输出里的 token 用量 → 会话存档 → 渲染层上下文环

## 根因

用户截图：CLI 引擎型智能体（「小小」· Claude Code）会话右下「上下文容量」一直空：环无百分比、弹层「0.0万/105万（—%）」「已用 0%」。

徽标读的是 `bag.tokenUsage`（按会话快照 `tokenUsageByThreadRef`），引擎会话靠 `thread/tokenUsage/updated` 事件驱动；CLI 直连会话（`cli-session:` 前缀）不走引擎事件流，主进程也没有从 CLI 输出里解析 usage ⇒ 该会话的 `tokenUsage` 恒 null。

## 落地

- 纯函数 `src/lib/cli-usage.mjs`（+ `.d.mts`）：`cliUsageOfEvent(parsed)` → `{ modelContextWindow?, last? }`；`mergeCliUsage(current, piece)`；`last` 与引擎 `tokenUsage.last` 同口径（`{ inputTokens, cachedInputTokens, outputTokens, totalTokens }` = 当前上下文规模，不是累计）。
  - Claude Code stream-json：`assistant.message.usage`（Anthropic 口径：总输入 = input_tokens + cache_read + cache_creation；最后一次覆盖）；`result.modelUsage[model].contextWindow` 取窗口；`result.usage` 是回合累计，不当 last（Claude 特征 result 不再落入通用拾取）。
  - Codex CLI `--json`：`turn.completed.usage`（input_tokens 已含 cached_input_tokens）。
  - Hermes Agent：`result.tokens`（`{ input, output, total, cache_read, cache_write }`，本机实测确认）。
  - 最终 JSON 信封（QwenPaw / OpenClaw 等）：顶层 `usage` / `stats` / `tokens`（通用 OpenAI / Anthropic 字段名）。
  - 认不出 / 全零返回 null（不编数字、不写 0 覆盖）。
- 主进程：
  - `electron/features/group-talk/04-cli.ts` `runTalkCliDirect`：闭包 `usageSnap` + `feedUsage`；`emitJsonLine` 每条事件喂一次；`finish` 时未认到则整段 stdout `tryJson` 再喂一次；返回值加 `usage?`。
  - `electron/cli-sessions.ts`：`CliSessionRecord.tokenUsage?: CliUsageSnapshot`；`runCliSessionTurn` 本轮 `res.usage` 有效时随助手消息同一笔 `appendSessionMessages` patch 写进存档，并随 `cli-session-live` `finished` 广播 + 返回值带 `tokenUsage`；没认到保持原值。
  - `electron/ipc-channels.manifest.json` 的 `readCliSession` / `sendCliSessionMessage` 的 `returns` 补 `tokenUsage?` → `npm run gen:ipc`（`vite-env.d.ts` / `preload.ts` 生成物更新）。
- 渲染层：
  - `src/lib/cli-session-store.mjs`：state 加 `tokenUsage: null`（`normalizeCliTokenUsage` 容错）；`finished` / `ensureCliSessionLoaded` 读存档 / `sendCliSessionMessage` 返回三处更新。
  - `part03/04-project-groups-cwd-names.tsx`（CLI sync）：`state.tokenUsage` 变化时走引擎同一份按会话快照接口 `persistTokenUsageSnapshot(id, usage)` + 当前会话 `setTokenUsage(usage)`（引用比较）。
  - `part08/01-seg/open-thread.tsx` CLI 分支：打开会话时先把 `cliState.tokenUsage` 写进按会话快照表（刷新/重启从 localStorage 快照恢复）。
  - `02-composer-form.tsx`：CLI 会话不传 `onCompact`（`thread/compact/start` 走引擎 thread，CLI 会话没有；压缩按钮对 CLI 无意义，隐藏）。
  - `ContextUsageBadge` / `ContextRing` 不改（`last.totalTokens` 分子、`modelContextWindow ?? fallbackWindow` 分母、缓存命中率 = cached/input）。
- 文档：`docs/AGENT-CONFIG-LINKAGE.md` §7.10。

## 验证

- `npm run build` 通过；`tests/cli-usage.test.mjs` 6/6（Claude assistant/result、Codex turn.completed、Hermes result.tokens、通用信封、merge 容错、接线断言）；`npm run check` exit=0。
- ElectronHarness 隔离 profile 真机 8/8：seed 一条带 `tokenUsage: { modelContextWindow: 200000, last: { inputTokens: 12300, cachedInputTokens: 8000, outputTokens: 350, totalTokens: 12650 } }` 的 CLI 会话 → 切 CLI 引擎型智能体 → 点开会话：环 `aria-valuenow=6`、title「上下文 6% · 12,650 / 200,000 Token」；弹层「1.3万/20万（6.3% · 累计 65% 缓存）」「已用 6.3%」「本轮缓存命中率 65%」「缓存输入 8,000 / 12,300」、无压缩按钮；reload 后仍 6%；切到无 usage 的老 CLI 会话不残留（「上下文窗口 1,050,000 Token · 用量未同步」）。
- 真实 CLI：Hermes `result.tokens` 形状本机实测；QwenPaw 真机跑通一轮（返回「好」）但本机输出未带可识别 usage ⇒ `tokenUsage` 保持 null（不写 0）；Claude Code 二进制在本机开发沙箱被拒（拒绝访问）⇒ 真实 Claude 输出未能复跑，事件形状按公开 stream-json 格式 + 单测样本覆盖。

## 边界

- 纯文本输出 / 无 usage 的 CLI 会话保持「用量未同步」空态（与引擎会话无用量时一致）。
- Claude Code 版本若 `result.modelUsage` 不带 `contextWindow`，分母回落 `fallbackWindow`（主界面当前模型窗口，可能偏大）。
- CLI 的 `last` 是「本轮发出去的上下文输入」（CLI 单轮无状态、每轮重建 prompt），不是累计计费量。
