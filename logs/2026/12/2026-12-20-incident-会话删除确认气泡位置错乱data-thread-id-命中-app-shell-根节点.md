---
id: 2026-12-20-incident-会话删除确认气泡位置错乱data-thread-id-命中-app-shell-根节点
date: 2026-12-20
kind: incident
area: ui
title: 会话删除确认气泡位置错乱：data-thread-id 命中 app-shell 根节点
tags: [ui, sidebar, dialog]
commits: []
files: [src/features/app-state/parts/part02/02-goal-browser-notice/01-goal-review-file-browser/02-thread-attention-rows.tsx, scripts/guards/11p-file-summary.mjs]
importance: normal
---

# 会话删除确认气泡位置错乱：data-thread-id 命中 app-shell 根节点

会话「删除会话」确认气泡位置错乱（12-20 截图修复）

- 现象：侧栏当前会话（高亮行）的「⋯ → 删除」确认气泡飘到窗口左缘、垂直居中（不贴该行），箭头指向空白处。
- 根因：`02-thread-attention-rows.tsx` 的改名/删除菜单项用 `document.querySelector('[data-thread-id="<id>"]')` 取「会话行实时矩形」当锚点；但 AppView 根节点 `.app-shell` 也带 `data-thread-id={当前会话id}` 且位于 DOM 更前，所以**当前会话**的查询命中整个窗口根，锚点变成全屏矩形 → AnchoredDialogCard 判非侧栏、左侧兜底、top 按窗口中心算。非当前会话因根节点 id 不同不受影响。
- 修法：两处查询限定 `.thread-row[data-thread-id="…"]`（正是会话行）；同处的 `threadMenuTriggerRect` 兜底不动。
- 守卫同步：11p-file-summary 的锚点断言改为要求 `.thread-row[data-thread-id=…]`，并加负向断言禁止裸 `[data-thread-id=` 查询（防回归）。
- 判据：11p-file-summary 127/127；npm run build exit 0；tsc -p tsconfig.app.json exit 0；npm run check exit 0（0 ✗）。
