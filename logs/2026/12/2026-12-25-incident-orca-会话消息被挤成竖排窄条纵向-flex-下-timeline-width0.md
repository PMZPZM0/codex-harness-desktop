---
id: 2026-12-25-incident-orca-会话消息被挤成竖排窄条纵向-flex-下-timeline-width0
date: 2026-12-25
kind: incident
area: ui
title: Orca 会话消息被挤成竖排窄条（纵向 flex 下 .timeline width:0）
tags: [ui, bug, orca]
commits: []
files: [src/styles/72-agent-switcher-inbox.css]
importance: normal
---

# Orca 会话消息被挤成竖排窄条（纵向 flex 下 .timeline width:0）

- 用户截图（Orca 会话「哈喽」）：消息被挤成一列竖排窄条（一次只能排一个字）。判定为布局 bug。
- 根因：基础样式 `.timeline` 是 `width: 0; flex: 1 1 0`，它靠**父容器横向 flex** 把宽度撑开；12-25 做 worktree 条时把 `.cli-session-wrap` 改成了 `flex-direction: column`（顶部条 + 对话区），`width: 0` 在纵向 flex 里变成真的零宽，文字只能逐字换行。
- 修法：`72-agent-switcher-inbox.css` 加 `.cli-session-wrap > .cli-session-timeline { width: auto; align-self: stretch; flex: 1 1 0; min-height: 0; }`（横向占满、纵向仍撑高）。
- 判据：单实例实测 `.cli-session-timeline` 宽 1033px、消息列 816px（与引擎对话一致），截图确认恢复正常；`npm run build:vite` 通过。
