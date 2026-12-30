---
id: 2026-12-30-change-收件箱唤醒-cli-智能体补项目目录与运行收尾状态
date: 2026-12-30
kind: change
area: ui
title: 收件箱唤醒 CLI 智能体：补项目目录与运行/收尾状态
tags: [inbox, cli, wake, ui]
commits: []
files: [electron/features/inbox-ipc.ts, src/features/inbox/InboxLauncher.tsx, src/features/app-view/AppView/01-sidebar-shell.tsx, src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx, scripts/guards/12cl-project-hub.mjs]
importance: normal
---

# 收件箱唤醒 CLI 智能体：补项目目录与运行/收尾状态

## 根因

1. **收件箱唤醒 CLI 智能体派活时丢了项目目录**：`routeInboxMessage` 第 ③ 路（to 指向 CLI 智能体 + wake + 无已有会话）调用 `dispatchInboxToOrcaAgent(to, text)` 没传消息的 `cwd/worktree`，`dispatchCliSessionTask` 的 `seedCwd` 也无父会话兜底 ⇒ 子会话记录 `cwd` 为空 ⇒ 侧栏项目分组名为空、顶栏落到无关工作区。
2. **收件箱唤醒（非输入框发送）的 CLI 会话 `bag.sending` 状态无人收尾**：CLI 会话在 store 侧 `running` 已正确变化，但渲染层 `bag.sending/workStartedAt` 只在输入框发送的 promise 链路里置位/清零。收件箱唤醒跑完后 `markThreadStopped` 只改线程状态、没清 `sending` ⇒ `taskRunning` 恒真 ⇒ 底部状态条永远挂「生成回复中 · 正在措辞…」；反向地，唤醒开始跑时 `bag.sending` 仍为 false ⇒ 输入框不锁、没有停止键。

## 修复

- `electron/features/inbox-ipc.ts`：`dispatchInboxToOrcaAgent(to, text, cwd?)` 接收项目目录并透传 `dispatchCliSessionTask({ cwd })`；第 ③ 路调用传 `message.cwd || message.worktree`。
- `src/features/inbox/InboxLauncher.tsx` + `01-sidebar-shell.tsx`：收件箱发送表单新增可选 `cwd`（侧栏传当前 `workspace`），手动发消息给 CLI 智能体派活时一并带上，新建子会话落在当前项目。
- `src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx`：CLI 会话状态同步 effect 里，`state.running` 为真时补 `setSending(true)`（仅当前未置位）与 `setWorkStartedAt`；为假时统一 `setSending(false)` + `setWorkStartedAt(null)`，覆盖收件箱唤醒等不经输入框的启动/收尾路径。
- `scripts/guards/12cl-project-hub.mjs`：补 4 条断言（cwd 透传、InboxLauncher cwd 入参、running 置位/收尾）；同时把旧的 `InboxLauncher onNotice=... onOpenSettings=` 精确串改为允许中间新增 props 的正则。

## 验证

- `npm run build` 通过。
- 单测 544/544；`npm run check` 全绿（【93】Bag 1388 项一致、【94】0 死导入、【96】通过）。
- 12cl 守卫 41/41。
