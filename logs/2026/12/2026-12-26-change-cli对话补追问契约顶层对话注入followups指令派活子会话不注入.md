---
id: 2026-12-26-change-cli对话补追问契约顶层对话注入followups指令派活子会话不注入
date: 2026-12-26
kind: change
area: cli
title: CLI对话补追问契约顶层对话注入followups指令派活子会话不注入
tags: [followup, cli]
commits: []
files: [electron/cli-sessions.ts, tests/followup-suggestions.test.mjs, scripts/guards/12ah-cli-agents/part-03.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# CLI对话补追问契约顶层对话注入followups指令派活子会话不注入

## 根因

- 追问建议依赖模型按契约输出 ```followups 围栏，渲染层 `ItemView` 再解析成胶囊；Codex 引擎是每轮经会话作用域 `developer_instructions` 注入 `followupSuggestionsInstruction()`。
- CLI 直连会话（`electron/cli-sessions.ts` 的 `runCliSessionTurn`）只拼了角色提示词 + 共享库上下文 + 历史对话，**从未下发追问契约** ⇒ CLI 不会产出围栏，界面自然没有追问建议。
- 点击发送链路（`FollowupSuggestions → sendToAssistant → sendPrefilled → send → sendCliTask`）本身已通，无需改渲染层。

## 改动

- `electron/cli-sessions.ts`：顶层 CLI 对话（`!record.parentSessionId`）把 `followupSuggestionsInstruction()` 拼进本轮 prompt（位于共享库上下文之后、对话历史之前）；派活子会话不注入（其结果会被包成回执写回父会话，围栏会污染回执）。
- 测试/守卫：`tests/followup-suggestions.test.mjs` 增 CLI 注入与子会话排除断言；`12ah` 增 1 条断言（EXPECTED_CHECKS 294→295）。

## 判据

- `node --test tests/followup-suggestions.test.mjs` 8/8；`12ah` 295/295；`npm run build` 通过（`dist-electron/cli-sessions.js` 含 `followupSuggestionsInstruction` 与 `followupBlock` 拼接）；`npm run check` 预检通过。
