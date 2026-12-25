---
id: 2026-12-25-change-orca-多智能体派活子会话-独立-worktree-回执写回父会话会话共享
date: 2026-12-25
kind: change
area: tools
title: Orca 多智能体派活：子会话 + 独立 worktree + 回执写回父会话（会话共享）
tags: [orca, dispatch, multi-agent]
commits: []
files: [electron/orca-dispatch.ts, electron/cli-sessions.ts, electron/orca-runtime.ts, src/features/cli-session/CliSessionStage.tsx, tests/orca-dispatch.test.mjs]
importance: normal
---

# Orca 多智能体派活：子会话 + 独立 worktree + 回执写回父会话（会话共享）

- 用户令（「可以继续」）：把 Orca Runtime 往多智能体协作推进 —— 本轮做「Orca 智能体之间互发任务 + 会话共享（派活血缘）」，仍只动 CLI/Orca 侧，内置引擎会话不动。
- 新增 `electron/orca-dispatch.ts`（纯函数，可单测）：`dispatchableAgents`（派活目标过滤：排除自己/停用/重复）、`buildChildSessionId`（沿用 `cli-session:` 前缀）、`buildDispatchReceipt`（回执正文：智能体名 + 子会话名 + 子会话 id + 结果/失败标记，正文截 4000 字）。
- `electron/cli-sessions.ts`：
  · 记录与摘要加 `parentSessionId`（派活血缘，普通会话为空）；`runCliSessionTurn` 接受 `parentSessionId` 仅首次建记录时写入；
  · 新增 `dispatchCliSessionTask({ fromSessionId, targetAgentId, text, cwd })`：给目标 Orca 智能体新建**子会话**并在后台执行（独立 worktree/分支，种子取父会话 `projectRoot` ⇒ 不共用父会话工作树，不与父会话踩脚），立即返回 `childSessionId`；子会话流式事件照常广播（侧栏可见、点开可看流式过程 = 会话共享）；子会话结束后把最终回复作为「回执」写入父会话记录并以 `cli-session-live finished` 推给父会话界面。
- `orca-runtime.ts` 门面加 `dispatchTask`；新增 IPC `cliagents:session-dispatch`（registry 21→22、manifest、gen:ipc、vite-env 棘轮 1192→1194、守卫 12ah count 22）。
- 渲染层 `CliSessionStage`：会话顶部条改为常驻（无 worktree 时提示在项目目录内执行）+「派给其他智能体」按钮 → 内联派活面板（目标 Orca 智能体用 AppSelect 选择、排除本会话智能体且只列已安装的；任务文本框 + 派发/取消，Ctrl+Enter 派发）；派发成功 toast 提示子会话与回执去向。store 加 `dispatchCliSessionTask`。
- 判据：`tests/orca-dispatch.test.mjs` 3/3（目标过滤 / 子会话 id / 回执格式与截断），连同 worktree 2 + store 8 共 13/13；tsc 双端 0 错；build 成功；`npm run check` exit 0（0 ✗）；预检通过；单实例实测派活面板渲染（目标下拉显示 Qoder CLI，已排除当前 QwenPaw 会话所属智能体），无残留进程。
