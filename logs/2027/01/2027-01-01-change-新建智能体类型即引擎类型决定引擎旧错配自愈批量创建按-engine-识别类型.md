---
id: 2027-01-01-change-新建智能体类型即引擎类型决定引擎旧错配自愈批量创建按-engine-识别类型
date: 2027-01-01
kind: change
area: agents
title: 新建智能体「类型即引擎」：类型决定引擎、旧错配自愈、批量创建按 engine 识别类型
tags: [agent-presets, type-engine, dialog]
commits: []
files: [src/lib/agent-presets.mjs, src/features/agent-presets/AgentPresetDialog.tsx, src/styles/57-cli-agents.css, electron/agent-presets.ts, electron/features/dispatch-core.ts, electron/features/dispatch-rpc.ts, tests/agent-presets.test.mjs, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# 新建智能体「类型即引擎」：类型决定引擎、旧错配自愈、批量创建按 engine 识别类型

## 根因

用户截图：新建智能体弹窗类型选「Codex 引擎智能体」，引擎下拉却显示「Claude Code」，创建后卡片显示「Codex 引擎智能体 · Claude Code」。

1. `AgentPresetDialog.tsx` 的 `pickType` 从「CLI 引擎智能体」切回「Codex 引擎智能体」时保留 `cur`（已选的 CLI 引擎）⇒ 类型是 codex、引擎是 CLI；
2. Codex 类型的引擎下拉仍列出全部 CLI 引擎（`engineOptions = [codex, ...cli]`），可直接选出错配组合；
3. `normalizeAgentPreset` 原样保留 `type=codex + engine=<cliId>`，卡片 / 切换器按 `item.engine` 显示与执行，形成错配。

## 口径（01-01 用户令：「选 codex 引擎就是 codex 引擎，其他就是 cli 引擎，创建出来后，也是识别到是什么」）

- 类型决定引擎：`codex` 型固定 `codex` 引擎；`cli` 型必须选一个本机 CLI 引擎；`expert` 型默认 Codex、可改选 CLI。
- `type` 缺省时按 `engine` 推断：给了 CLI 引擎 id ⇒ `cli`，否则 `codex`。

## 改动

- `src/lib/agent-presets.mjs` / `.d.mts`：新增 `agentPresetTypeOf(rawType, engine)`；`normalizeAgentPreset` 用它推类型，`type==="codex"` 时 `engine` 强制 `"codex"`（旧错配数据读出自愈，下次保存写回）；`validateAgentPreset` 的 CLI 引擎存在性校验只对 `cli` / `expert` 生效。
- `src/features/agent-presets/AgentPresetDialog.tsx`：新增 `defaultEngineFor(type, current, cliAgents, cliIds)`，初始状态与 `pickType` 都用它归位；`type==="codex"` 渲染只读引擎位 `.cli-agent-form-locked`（「由类型决定 · Codex 引擎」），不再渲染引擎下拉；保存提交 `engine: type === "codex" ? "codex" : engine`；下拉仅在 `cli`（只列 CLI 引擎）/ `expert`（Codex 引擎（默认）+ CLI）出现；弹窗头部 `engineLabel` 同口径。
- `src/styles/57-cli-agents.css`：新增 `.cli-agent-form-field` 与 `.cli-agent-form-locked`（与输入框同高 28px、语义 token）。
- `electron/agent-presets.ts`：`upsertPresetInList` 同名同类型匹配改用 `agentPresetTypeOf(input?.type, input?.engine)`（`type` 缺省 + CLI 引擎 ⇒ 按 `cli` 匹配/新建）。
- `electron/features/dispatch-core.ts`：`agent_preset_save` 描述改为「引擎就是类型……codex 型传 CLI 引擎 id 不生效；type 不填会自动识别为 cli」。
- `electron/features/dispatch-rpc.ts`：回执写明中文类型 + 引擎 id（`CLI 引擎智能体 · 引擎 <id>` / `Codex 引擎智能体`）。
- `tests/agent-presets.test.mjs`：更新校验断言 + 新增「类型即引擎」用例（10/10）。
- `docs/AGENT-CONFIG-LINKAGE.md`：新增 §7.9。

## 验证

- `npm run build` 通过（`dist/assets` 与 `dist-electron` 均含本轮改动）。
- `tests/agent-presets.test.mjs` 10/10 通过；`npm run check` exit=0。
- ElectronHarness 隔离 profile 真机 12/12：初始只读「Codex 引擎」无下拉 → 切 CLI 类型出现下拉（仅 CLI 引擎，无「Codex 引擎（默认）」）→ 切专家类型下拉含「Codex 引擎（默认）」+ CLI → 切回 Codex 类型引擎归位只读「Codex 引擎」（不残留 Claude Code）→ 保存落盘 `type=codex, engine=codex`、卡片标签「Codex 引擎智能体 / Codex 引擎」→ 手工写入旧错配数据（`type=codex, engine=builtin-claude-code`）重载后卡片自愈为「Codex 引擎智能体 / Codex 引擎」。
