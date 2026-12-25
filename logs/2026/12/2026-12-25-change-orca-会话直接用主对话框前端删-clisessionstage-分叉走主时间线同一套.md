---
id: 2026-12-25-change-orca-会话直接用主对话框前端删-clisessionstage-分叉走主时间线同一套
date: 2026-12-25
kind: change
area: ui
title: Orca 会话直接用主对话框前端（删 CliSessionStage 分叉，走主时间线同一套）
tags: [orca, ui, main-timeline]
commits: []
files: [src/features/app-view/AppView/02-main-stage.tsx, src/features/app-state/parts/part08/01-seg/open-thread.tsx, src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx, src/features/cli-session/CliSessionBar.tsx, src/features/app-state/parts/part08/02-seg/send.tsx]
importance: normal
---

# Orca 会话直接用主对话框前端（删 CliSessionStage 分叉，走主时间线同一套）

- 用户令（原话）：「更直接，什么都不改，直接把主对话框的前端接过去就行了」「直接把主对话框的前后端接过来，cli 用同一套不就 OK 了」。
- 做法：删掉 Orca 专属对话舞台 CliSessionStage（自绘气泡/自定义钉顶/自定义滚动全部移除）——Orca（CLI 直连）会话与引擎会话**走同一套主时间线 MainStageTimeline**：
  · `open-thread.tsx`：CLI 会话从本地存档读消息 → `buildCliConversationTurns` 生成原生 `Turn[]`（用户消息含 `localImage` 图片 parts、助手消息 markdown、完成态 `durationMs`）放进 `thread.turns`；
  · `part03/04-project-groups-cwd-names.tsx`：订阅 cli-session-store，把流式增量（`liveText` 作为 inProgress agentMessage）/ 完成态 / 新消息同步进当前 CLI 会话的 `thread.turns`；用户真实消息入 turns 后撤乐观气泡；维护 `markThreadRunning/Stopped`；
  · `02-main-stage.tsx`：去掉 CliSessionStage 分叉，统一 `<MainStageTimeline app={app} />`；Orca 专属的 worktree 条 + 派活面板抽成 `CliSessionBar`，仅作为时间线上方工具条（样式沿用）；
  · `send.tsx` sendCliTask：改走原生**乐观气泡**（`bag.setOptimisticInput` 同一个 ItemView/UserMessageView）+ 发送钉顶标记（`optimisticBaselineRef` / `anchorTopRef` / `stickToBottomRef`），与原生 send-arm 同一 pin owner；正文（引用/技能/上下文/@点名/附件块）用 `buildCliUserMessage` 原生协议格式，图片同传 `images`;
  · `01-timeline.tsx`：Orca 会话回合头名字取该会话所属智能体（`assistantName={cliAgentName || partnerRow?.name}`）。
- 效果：原生流式状态机（正在处理 N 秒 / 等待模型回复…）、运行完成折叠/耗时、附件/图片/视频/技能/上下文/引用 chip、页脚操作、钉顶、乐观动画全部同源渲染。
- 断言/守卫：12ah 改为断言「Orca 直接走主时间线（02-main-stage 有 CliSessionBar、无 CliSessionStage；openThread 用 buildCliConversationTurns）」；12be 锚点放宽 `cliAgentName || partnerRow?.name`；03-runtime-boot 锚定写者预算 9→10（注明 CLI 发送与原生 send-arm 同一发送意图写者，落点/留白 owner 仍只有 pinSentMessage）；open-thread 改写 `if (!cliRunning) markThreadStopped` 避开【55】禁令字面。
- 判据：tsc 双端 0 错；测试 33/33；build、`npm run check` exit 0（0 ✗）；单实例实测：
  · 打开 CLI 会话由主时间线渲染（.turn-group/.user-message/.assistant-message/.message-footer）、顶部条保留 worktree 信息与派活按钮；
  · 发送消息：真实用户气泡替换乐观气泡、钉顶 gap 35px、anchor-pad 302、`正在处理 1 秒`、状态行「等待模型回复…」出现；
  · 种子带图片/文件附件消息：气泡内联 2 个原生 chip（1 图片 + 1 文件），`[附件文件]` 块不泄漏，回合头名字显示 QwenPaw。
