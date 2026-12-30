---
id: 2026-12-30-change-更新-readme-截图为新版界面主界面-智能体切换器
date: 2026-12-30
kind: change
area: docs
title: 更新 README 截图为新版界面（主界面 + 智能体切换器）
tags: [readme, screenshots]
commits: []
files: [README.md, docs/screenshots/main-light.png, docs/screenshots/agent-switcher.png, scripts/capture-readme-shots.mjs]
importance: normal
---

# 更新 README 截图为新版界面（主界面 + 智能体切换器）

用户提供两张最新界面截图（浅色普通会话 + 智能体切换器展开），更新 GitHub 仓库 README 截图。
- `docs/screenshots/main-light.png` 换为新版主界面（侧栏顶部智能体切换器/新建任务/项目看板/收件箱/功能入口、欢迎页三键切换）
- 新增 `docs/screenshots/agent-switcher.png`（智能体切换器下拉：内置 Codex / 我的智能体 / 本机 CLI 智能体）
- 删除已过时且不再引用的 `main-dark.png`、`add-menu.png`；README 界面预览改为两张新图并更新描述
- `scripts/capture-readme-shots.mjs` 同步：只截 main-light，不再生成已删除的 main-dark
