---
id: 2026-12-24-change-欢迎页项目地址菜单列全历史项目可选不再只显示当前-workspace-一项
date: 2026-12-24
kind: change
area: ui
title: 欢迎页项目地址菜单列全历史项目可选（不再只显示当前 workspace 一项）
tags: [ui, composer, workspace]
commits: []
files: [src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx, src/styles/17-visual-cards.css, tests/welcome-cwd-projects.test.mjs]
importance: normal
---

# 欢迎页项目地址菜单列全历史项目可选（不再只显示当前 workspace 一项）

现象：用户在「新任务」欢迎页截图反馈「历史项目好几个，这里自动选了一个改不了」——项目地址菜单只有一个「历史项目地址」项，只显示当前全局 workspace 路径，点它只是沿用，无法选其它历史项目。

根因：菜单写死只有 `{workspace && (...)}` 一项（09-14 改版遗留），历史项目列表未接进菜单；`projectGroups`（侧栏项目列表同源）本来就在 app 里。

修：`02-composer-form.tsx`（欢迎页项目 chip 菜单）：
- destructure `projectGroups / setWorkspace / workspaceRef`；
- `historyProjects` = 当前 workspace + projectGroups 按最近活动排序去重；
- 菜单渲染「历史项目地址」标签 + 每个项目一行（图标 + 项目名（读 `project-name-overrides-v1` 覆盖名 → basename）+ 完整 cwd 小字，当前项 active，aria-checked），下方分隔线 + 原「新项目地址」「不使用项目地址」；
- `pickHistoryProject(cwd)`：关菜单、清 scratch、`setWorkspace` + `workspaceRef` + localStorage 三处同步（与侧栏「在项目新建任务」同口径）、toast「已切换项目地址」；
- 样式 `17-visual-cards.css`：菜单 `max-height: min(420px, 60vh)` 滚动、`welcome-cwd-menu-label`、`welcome-cwd-menu-sep`，全走主题 tokens（守卫【160】）。
- 新增 `tests/welcome-cwd-projects.test.mjs` 2 条（接线 + 样式/无写死色值）。

判据：测试 2/2；build / check exit 0；产物含新菜单。
