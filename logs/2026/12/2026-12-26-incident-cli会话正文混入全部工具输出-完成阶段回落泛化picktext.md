---
id: 2026-12-26-incident-cli会话正文混入全部工具输出-完成阶段回落泛化picktext
date: 2026-12-26
kind: incident
area: cli
title: CLI会话正文混入全部工具输出-完成阶段回落泛化pickText
tags: [cli, stream-json, claude, bugfix]
commits: []
files: [electron/features/group-talk/04-cli.ts, tests/cli-answer-stream.test.mjs, scripts/guards/12ah-cli-agents/part-03.mjs, scripts/guards/12be-team-chat-ux.mjs]
importance: normal
---

# CLI会话正文混入全部工具输出-完成阶段回落泛化pickText

# CLI 直连会话最终正文混入全部工具输出（修复）

## 现象
用户截图：Claude Code CLI 会话里，一条助手消息正文 118,306 字、挂 97 个工具卡，开头是
`Exit code 127 / Real PowerShell executable was not found …` + 整屏目录列表、AGENTS.md 内容，真正的体检报告被挤到最后。

## 根因
`electron/features/group-talk/04-cli.ts` 的 `runTalkCliDirect` 有两套正文来源：
- 流式阶段 `emitJsonLine` 已用 `structuredAnswerOf` 只认正文事件（正确）；
- `finish()` 落盘时却重新用 `unwrapCliStdout(outBase.trim())`，而它对 NDJSON 逐行调用泛化 `pickText`
  ⇒ `user` 事件里的 `tool_result`（message.content[].text）全部被拼进最终答复。

## 修复
- 新增 `sawStructured` 标记：`structuredAnswerOf` 返回非 null 即置位。
- 新增 `resolveCliAnswerText()`：`streamMode === "json" && sawStructured` 时正文只取流式阶段汇总的 `streamedText`；
  非结构化流（QwenPaw 最终 JSON 信封 / 纯文本）仍走 `unwrapCliStdout`。
- `finish()` 先把 `jsonLineBuf` 残留末行（无换行结尾）解析掉，避免丢 `result` / `agent_message`。
- 不同正文段拼接补空行分隔，避免两段粘成一行。
- 守卫：12ah 结构化断言补 `resolveCliAnswerText` / `sawStructured`；12be 断言改到新来源（净行不增）。

## 验证
- 新增 `tests/cli-answer-stream.test.mjs` 3 条（真子进程 + 编译产物）：Claude stream-json 工具输出不进正文、
  Codex --json 命令输出不进正文且末行无换行可解析、QwenPaw 信封不回归。
- 全量单测 463/463；12ah 304/304；12be 431/431；`npm run check` 全绿；`npm run build` 通过。
