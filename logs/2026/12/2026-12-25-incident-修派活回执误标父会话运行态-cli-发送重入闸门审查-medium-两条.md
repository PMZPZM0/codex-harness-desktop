---
id: 2026-12-25-incident-修派活回执误标父会话运行态-cli-发送重入闸门审查-medium-两条
date: 2026-12-25
kind: incident
area: tools
title: 修派活回执误标父会话运行态 + CLI 发送重入闸门（审查 medium 两条）
tags: [orca, ui, bugfix]
commits: []
files: [electron/cli-sessions.ts, src/lib/cli-session-store.mjs, src/features/app-state/parts/part08/02-seg/send.tsx, tests/cli-session-store.test.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# 修派活回执误标父会话运行态 + CLI 发送重入闸门（审查 medium 两条）

- 来源：12-25 代码审查 medium 两条，用户令一起修。
- ① 派活回执误标运行中父会话：`dispatchCliSessionTask` 回执原来发 `cli-session-live {phase:"finished"}` 到父会话，store 的 finished 分支无条件 `running:false / liveText:""` ⇒ 父会话正跑着自己一轮时停止按钮消失、流式正文被清。
  修法：回执改用专属 `phase: "receipt"`；`cli-session-store.mjs` 新增 receipt 分支——只 `appendAssistantOnce` 回执文本 + 刷新列表，⛔ 不碰 running / liveText / progressText。父会话自己回合的 finished 语义不变。
- ② CLI 发送分支绕过重入闸门 + 被拒也清发送态：`send()` 的 CLI 拦截在 `sendInFlightRef` 闸门之前 return，`sendCliTask` 自身无忙校验；快速双击/按键重复第二次被 store 以「该会话正在运行」拒掉，`.then` 却无条件 `setSending(false)` + `markThreadStopped`。
  修法：`sendCliTask` 开头 `if (bag.sendInFlightRef.current) return;`，启动前置位、`.then/.catch` 复位；收尾用 `getCliSessionState(sessionId).running` 判断——仍在跑（被拒或别处启动）就保持发送态/停止按钮与计时，只有确实不在跑才清 sending + markThreadStopped。
- 回归断言：
  · `tests/cli-session-store.test.mjs` 新增 2 条（receipt 到达运行中父会话：running 仍 true、liveText 保留、回执只记一次、之后 finished 正常落定；receipt 到达空闲会话不加运行态）。
  · 守卫 12ah 新增一条：cli-sessions 发 `phase: "receipt"`、store 处理 receipt、send.tsx 有 `sendInFlightRef.current = true` 与 `getCliSessionState(sessionId).running`。
- 判据：tsc 双端 0 错；测试 25/25；`npm run build`、`npm run check` exit 0（0 ✗）；12ah 两条新断言通过。
