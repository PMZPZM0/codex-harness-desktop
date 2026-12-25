---
id: 2026-12-25-incident-配置模型弹窗层级portal-到-body-950-档压过-settingsdialog-预览弹
date: 2026-12-25
kind: incident
area: cli
title: 配置模型弹窗层级：portal 到 body + 950 档，压过 SettingsDialog 预览弹窗
tags: [z-index, layering, cli, modal]
commits: []
files: [src/features/settings-cli-sync/CliSyncDialog.tsx, src/styles/62-cli-sync.css, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# 配置模型弹窗层级：portal 到 body + 950 档，压过 SettingsDialog 预览弹窗

## 背景

用户截图：从 CLI 卡片预览弹窗点「配置模型」后，配置模型弹窗被压在了预览弹窗下面（预览弹窗亮着、配置模型弹窗在后面变暗），要求「注意窗口层级问题」。

## 结论

- 根因：`SettingsDialog` 是 `createPortal(..., document.body)` + `.settings-dialog-backdrop { z-index: 900 }`；而 `CliSyncDialog` 原来只有 `.modal-backdrop`（z-index 400）且渲染在设置页 DOM 子树里。
- 修复：`CliSyncDialog` 打开时也 `createPortal` 到 `document.body`，外层加 `cli-sync-layer` 类，`z-index: 950`（DESIGN.md 层级带：压过二级 SettingsDialog 900 与 elevated 950（同级后挂载更高），低于轻浮层 1000/1001 与 toast 9999+）。
- 守卫 12ah 新增断言：必须 `createPortal` + `document.body` + `cli-sync-layer`，且 CSS 中该层 `z-index: 950`。

## 依据

- 用户原话：「注意窗口层级问题」。
- 实测（隔离 profile + CDP）：同时存在 `设置` / `Qoder CLI`（z 900）/ `同步给 Orca 智能体` 三层时，配置模型弹窗 `z=950`、`bodyChild=true`，`document.elementFromPoint` 命中弹窗内部（`topInside=true`）；截图确认配置模型弹窗在最上层，预览弹窗被压暗。
- 判据：`npm run build` 通过；守卫 12ah 257/257；`npm run check` 0 ✗。

## 影响面

- 配置模型弹窗（模型配置页与 CLI 智能体页共用）现在总是位于最上层；设置页内其它 `.modal-backdrop` 弹窗不受影响。
- ESC 栈仍按最上层关闭（useEscapeLayer 顺序未变）。

## 回滚

移除 `createPortal` 与 `.cli-sync-layer`（回到 400 档、设置页子树内渲染）即可复现旧行为。
