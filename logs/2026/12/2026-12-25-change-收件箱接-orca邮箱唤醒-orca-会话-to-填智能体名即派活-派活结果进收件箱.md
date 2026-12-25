---
id: 2026-12-25-change-收件箱接-orca邮箱唤醒-orca-会话-to-填智能体名即派活-派活结果进收件箱
date: 2026-12-25
kind: change
area: tools
title: 收件箱接 Orca：邮箱唤醒 Orca 会话 / to 填智能体名即派活 / 派活结果进收件箱
tags: [inbox, orca, mailbox]
commits: []
files: [src/lib/inbox-core.mjs, electron/features/inbox-ipc.ts, electron/cli-sessions.ts, src/features/inbox/InboxLauncher.tsx, tests/inbox-core.test.mjs]
importance: normal
---

# 收件箱接 Orca：邮箱唤醒 Orca 会话 / to 填智能体名即派活 / 派活结果进收件箱

- 用户令（「继续，邮箱要利用起来」）：把收件箱/邮箱（inbox + outbox 文件投递）真正接到 Orca 侧，让 CLI 智能体之间与外部代理都能用邮箱收发任务/结果。
- `src/lib/inbox-core.mjs`（+ `.d.mts`）新增两个纯函数：`matchSessionByWorktree`（按 worktree/cwd 匹配 `cli-session:` 会话，优先 worktree）、`matchOrcaAgentByTo`（`to` 支持智能体 id / 名称（忽略大小写）/ `orca:` / `@` 前缀）。
- `electron/features/inbox-ipc.ts`：抽 `routeInboxMessage`（自动投递与手动「唤醒」共用同一套路由）——
  ① `threadId` 是 `cli-session:` ⇒ 唤醒走 `runCliSessionTurn`（Orca 直连回合，流式照常广播，method="orca"）；
  ② 无 `threadId` 且有 `worktree` ⇒ 先查引擎会话，再按 worktree/cwd 匹配 Orca 会话；
  ③ 无会话但 `to` 匹配到 Orca 智能体且 `wake:true` ⇒ `dispatchCliSessionTask` 给它新建子会话执行（邮箱派活，method="orca-dispatch"，threadId 回写为子会话 id）。
- `electron/cli-sessions.ts`：导出 `isCliSessionRunning`（唤醒前判忙）；`dispatchCliSessionTask` 完成时除回执写回父会话外，再发一条 `kind:"result"` 收件箱消息（from 父智能体 → to 目标智能体，带父会话 threadId），邮箱里能看到「谁完成了谁的子任务」。
- 渲染层 `InboxLauncher`：撰写区新增「收件人（Orca 智能体名）」输入框（填了就允许在无会话时勾选唤醒 = 派活）；提示文案与唤醒结果文案补齐 orca / orca-dispatch 两种方式。
- 测试：`tests/inbox-core.test.mjs` 增 1 条（worktree 匹配 Orca 会话 + `to` 匹配智能体），并把接线断言里的收件箱环境变量检查改到 `electron/cli-direct-env.ts`（12-25 环境注入已抽到该模块，原断言盯着 04-cli.ts 已过期）；7/7 通过。
