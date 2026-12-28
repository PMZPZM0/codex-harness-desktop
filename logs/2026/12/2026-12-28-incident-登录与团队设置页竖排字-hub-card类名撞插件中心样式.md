---
id: 2026-12-28-incident-登录与团队设置页竖排字-hub-card类名撞插件中心样式
date: 2026-12-28
kind: incident
area: ui
title: 登录与团队设置页竖排字-hub-card类名撞插件中心样式
tags: [ui, hub-auth, css]
commits: []
files: []
importance: normal
---

# 登录与团队设置页竖排字-hub-card类名撞插件中心样式

# 「登录与团队」设置页排版挤成竖排字——类名 hub-card 撞插件中心样式

## 现象（12-28 用户截图）
设置 → 登录与团队：模式说明两卡正常，但下方标题「登录与团队模式」「个人模式」「启用团队模式」全部被挤成
宽度只有十几个像素的竖排字，下拉框与绿色按钮也一样，整页不可用。

## 根因
新设置页自起的类名 `.hub-card` / `.hub-card-head` / `.hub-card-title` 与既有**插件中心**样式冲突：
`src/styles/45-settings-experience.css` 里 `.settings-exp-shell .hub-card { display:grid;
grid-template-columns: 34px minmax(0,1fr); grid-template-areas: "icon title" "icon desc" "icon version"; }`
（还有 05-composer-input.css 的 `.hub-card`）。设置外壳 `.settings-exp-shell` 一包，本页的 div 全被套成
两列网格、第一列只有 34px ⇒ 所有文字竖排、卡片一列排到底。

## 改动
- `src/features/settings-hub-auth/HubAuthSettingsSection.tsx` 与 `src/styles/48-app-lock.css` 设置页段：
  全部类名 `hub-*`（除登录门禁的 `hub-auth-*`）改为 `hubsec-*` 前缀
  （hubsec-settings / hubsec-card / hubsec-card-head / hubsec-card-title / hubsec-mode-* / hubsec-user-* 等）。
- `scripts/guards/12cj-hub-auth.mjs` 新增 1 条断言（17 条）：设置页不得再用 `hub-card`、
  须用 `hubsec-card` 且 48-app-lock.css 有定义、同时确认 45-settings-experience 的 `.settings-exp-shell .hub-card` 仍在。

## 验证
`npm run build` 通过（产物 CSS/JS 均含 hubsec-card）；12cj 17/17；`npm run check` 全绿。
