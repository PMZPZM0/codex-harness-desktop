---
id: 2026-12-25-decision-orca-会话顶栏专属工具派给其他智能体按钮-worktree-胶囊撤掉时间线上方整条-work
date: 2026-12-25
kind: decision
area: cli
title: Orca 会话顶栏专属工具：派给其他智能体按钮 + worktree 胶囊（撤掉时间线上方整条 worktree 展示）
tags: [orca, topbar, cli-session, worktree]
commits: []
files: [src/features/cli-session/CliTopbarTools.tsx, src/features/app-state/parts/part09/02-seg.tsx, src/features/app-view/AppView/02-main-stage.tsx, src/styles/72-agent-switcher-inbox.css]
importance: normal
---

# Orca 会话顶栏专属工具：派给其他智能体按钮 + worktree 胶囊（撤掉时间线上方整条 worktree 展示）

## 背景

用户截图反馈：CLI 智能体会话里，时间线上方那条 worktree 展示条（「本会话在项目目录内执行（非 git 项目或尚未发送消息）」+「派给其他智能体」）占一大块空白、不好看；要求在对话框顶栏加一个专属的「派给其他智能体」按键，下面这块展示不要了。

## 结论

- 删除 `CliSessionBar`（时间线上方的整条 worktree 条）及其在 `02-main-stage.tsx` 的渲染。
- 新增 `CliTopbarTools`（`src/features/cli-session/CliTopbarTools.tsx`），挂在顶栏操作簇 `part09/02-seg.tsx`（仅 `isCliSessionId(bag.thread.id)` 时渲染，key=会话 id）：
  - 「派给其他智能体」按钮常驻，弹层选目标 Orca 智能体（排除自己、仅列已安装）+ 写任务 + Ctrl+Enter 派发；
  - worktree 胶囊仅在真有独立 worktree 时出现（分支名 + 改动数徽标），弹层内保留查看改动 / 合并回主干 / 丢弃与 diff 列表。
- 弹层 portal 到 body + fixed + z-index 10100（`.topbar` 自带 z-index 层叠上下文，留在顶栏里会被吞），Esc / 缩放 / 点外部关闭。
- 清理被替换掉的旧 CSS（`.cli-worktree-bar` / `.cli-worktree-row` / `.cli-worktree-actions` / `.cli-session-wrap` / `.cli-session-timeline` 等死规则），新增 `.cli-tb-*` 样式。
- 守卫 12ah 改锚定：`02-main-stage.tsx` 不再出现 `CliSessionBar`，要求 `part09/02-seg.tsx` 出现 `CliTopbarTools` + `isCliSessionId(bag.thread.id)`。

## 依据

- 用户原话：「这个美化一下啊，在cli智能体这个对话框上面加一个专属派遣其他智能体按键，下面这个展示就不要了」。
- 实测（隔离 profile + CDP 截图）：时间线上方条消失；顶栏出现「派给其他智能体」胶囊，点击弹层右对齐按钮、目标下拉/输入框/派发按钮正常；带独立 worktree 时出现 `harness/tbvis02` 胶囊，弹层含查看改动/合并回主干/丢弃。
- 判据：`npm run build` 通过；`node scripts/guards/12ah-cli-agents.mjs` 255/255；`npm run check` 0 个 ✗（【93】Bag 1397 项一致）。

## 影响面

- 仅 Orca / CLI 直连会话的顶部工具入口位置变化；会话记录、派活 IPC、worktree 逻辑未改。
- 时间线上方不再有常驻占位条；无 worktree 时顶栏只多一个按钮。

## 回滚

还原以上文件并删除 `CliTopbarTools.tsx`、恢复 `CliSessionBar.tsx` 与 `part09` 的旧锚定即可。
