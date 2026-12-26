---
id: 2026-12-26-change-cli会话停止接线codex对话框同款反馈与保留运行记录
date: 2026-12-26
kind: change
area: cli
title: CLI会话停止接线Codex对话框同款反馈与保留运行记录
tags: [cli, stop, cli-session]
commits: []
files: [electron/cli-sessions.ts, electron/features/group-talk/04-cli.ts, src/lib/cli-session-store.mjs, src/features/app-state/parts/part08/03-seg.tsx, src/features/app-view/AppView/02-main-stage/01-timeline.tsx, src/features/session-turn/SessionTurn/03-turn-view.tsx]
importance: normal
---

# CLI会话停止接线Codex对话框同款反馈与保留运行记录

用户令：CLI 对话（截图 Claude Code 直连会话）点停止没有反馈、运行记录也没保留 —— 按 Codex 主对话框同一套停止语义接线。

根因：
1. 渲染层 interrupt() 的 CLI 分支只调 stopCliSessionRun（杀本地子进程）并清运行态 —— 没写 interruptedTurns/stoppedElapsed（TurnView 的「用户已停止」停止块与过程组默认展开不触发），也没有任何 toast 反馈，stop 回执被吞。
2. 主进程收尾把停止固定成一条「（已停止）」正文（无输出时）；store 的 finished 处理器又没有读 stopped 字段，空正文直接不落消息 ⇒ 停止后回合只剩空壳、重载也看不到停止记录；工具/思考虽在 extras 里但依赖非空消息才保留。
3. 停止与进程 spawn 之间有竞态：进程还没起来时 stopCliSession 只 kill 到 0，会话仍会偷偷跑完整轮。

修复：
- 前端（part08/03-seg.tsx + cli-session-store）：CLI 停止分支用 cliTurnIdForSession 立即写 interruptedTurns/stoppedElapsed（与 Codex 主对话同一停止块 + keepProcessOpen 展开过程组），stopCliSessionRun 返回 ok/killed/error 回执，成功/失败都 showToast 明确反馈。
- 主进程（cli-sessions + group-talk/04-cli）：CliSessionMessage 增 stopped?: boolean；runTalkCliDirect 增协作式 shouldStop（spawn 前与监听挂好后各检查一次，进程没起也能按已停止收尾）；runCliSessionTurn 不再伪造「（已停止）」正文，真实输出（含被停前已流出的部分正文）原样保留，工具/思考/耗时仍落 extras，停止落 stopped:true 且不按失败处理（ok=true），finished 广播带 stopped。
- 渲染层 store：finished 处理传 stopped；appendAssistantOnce 允许「无正文但有 stopped/工具/思考/耗时」的消息并合并去重；ensureCliSessionLoaded 保留 stopped 并把老存档的「（已停止）」正文兼容成停止块；buildCliConversationTurns 对 stopped 消息还原 turn.status="interrupted"、interruptedAt、stoppedElapsed（重载/换机后仍显示用户已停止并保留运行记录）。
- 主时间线 / Turn 类型：interruptedAt/stoppedElapsed 支持从 turn 自身回落（不再只靠内存 interruptedTurns 映射）；TurnView「未开始回复就停止」文案里的 Codex 改成当前 assistantName（CLI 会话显示 Claude Code 等）。
- 单测：cli-session-store 新增 3 条停止用例（停止无正文/带工具思考、部分正文与老存档兼容、回执与读档 stopped），16/16；守卫 12ah 新增 2 条（302/302）；全量 457/457、npm run check 全绿。
