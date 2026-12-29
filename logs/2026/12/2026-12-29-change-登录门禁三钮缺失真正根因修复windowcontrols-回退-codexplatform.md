---
id: 2026-12-29-change-登录门禁三钮缺失真正根因修复windowcontrols-回退-codexplatform
date: 2026-12-29
kind: change
area: auth
title: 登录门禁三钮缺失真正根因修复：WindowControls 回退 codex.platform
tags: [hub-auth, ui, window]
commits: []
files: [src/components/WindowControls.tsx, scripts/guards/11x-newbie-guide.mjs]
importance: normal
---

# 登录门禁三钮缺失真正根因修复：WindowControls 回退 codex.platform

## 背景
用户反馈「还是没有啊」：上一轮把 `.window-controls` 层级抬到 10001 后，登录门禁右上角仍看不到三钮。

## 根因（真正原因）
- `WindowControls` 只在 `os === "win32"` 时渲染；`os` 来自 `<html data-os>`，而该属性由 App 内部 `02-update-ui-settings.tsx` 的 effect 写入。
- 团队模式登录门禁（HubAuthGate）下 `<App />` 未挂载 ⇒ 没人写 `data-os` ⇒ `os` 永远为空 ⇒ 组件直接 `return null`，层级再高也看不见。

## 修复
- `src/components/WindowControls.tsx`：初始 state 与 effect 增加平台桥回退 —— `data-os` 缺失时读取 preload 暴露的 `window.codex.platform`（`process.platform`），保留原有「挂 MutationObserver 前重读 data-os」竞态修复不变。
- `scripts/guards/11x-newbie-guide.mjs`：窗口钮守卫补 `bridgeOs` 回退断言。
- 上一轮的 `.hub-auth-gate` 拖拽/层级（三钮 z 10001、关窗确认卡 z 10002）与 `window-factory` loginGate 始终确认逻辑保留。

## 验证
- `npm run build` 通过；`npm test` 519/519；11x 守卫通过；12cj 23/23；`npm run check` 待补。
