---
id: 2026-12-25-change-cli-智能体测试功能发-hi-看能否回复-预览操作按键排版修复
date: 2026-12-25
kind: change
area: cli
title: CLI 智能体测试功能（发 hi 看能否回复）+ 预览操作按键排版修复
tags: [cli, test, ui]
commits: []
files: [electron/cli-test.ts, electron/features/cli-agents-ipc.ts, electron/ipc-channels.manifest.json, electron/ipc-registry.ts, src/features/cli-agents/CliAgentsPanel.tsx, src/styles/57-cli-agents.css, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs]
importance: normal
---

# CLI 智能体测试功能（发 hi 看能否回复）+ 预览操作按键排版修复

## 背景

用户要求：「每个 cli 智能体界面加一个测试功能，就是发一个 hi，看看能不能回复这种功能」；随后截图反馈预览弹窗那一排操作按键被压成竖排单字（检查更新/卸载/检测/测试/复制命令/编辑/移除），要求注意美观度。

## 结论

### 1. 测试功能（可以，已实现）
- 主进程 `electron/cli-test.ts` 导出 `testCliAgent({ id, prompt? })`：用与派活**同一套环境与命令模板**（`cliDirectShellEnv` + `runTalkCliDirect`）发一条 `hi`（可传 prompt），默认超时 90 秒（超时杀进程树）；不写会话记录/不写 rollout。
- 成功判据：**exitCode === 0 且正文非空**（`runTalkCliDirect` 现会额外返回 `exitCode`；⛔ 不能直接用它的 ok —— 进程非 0 退出但有 stderr 文案时它的 ok 为 true，会把崩溃输出误判通过，实测 `node -p hi` 报 ReferenceError 却 exit 1）。
- 新增 IPC 通道 `cliagents:test`（manifest + registry count 22→23 + handler + `npm run gen:ipc` 生成 preload/vite-env；通道总数 752→753，`extensibility-catalog.mjs` 同步）。守卫 12ah / 09-structural 计数更新。
- UI：CLI 卡片预览操作排新增「测试」按钮（未安装禁用并提示先安装；测试中显示 spinner「测试中…」）；预览新增「测试结果」分区：绿色「能回复 · X 秒」/ 橙色「测试失败 · X 秒」+ 回复正文（失败为可读原因，截断 1200 字展示，`.cli-agent-test-reply` 可滚动）。

### 2. 操作按键排版修复
- 根因：`.agent-preview-actions` 不换行 + flex 子项默认可收缩且文本未禁换行 ⇒ 按钮被压成竖排单字。
- 修法（`57-cli-agents.css`）：整排 `flex-wrap: wrap; row-gap: 8px`，按钮 `flex: 0 0 auto; white-space: nowrap`；放不下整齐折到第二行（右对齐）。

## 依据

- 实测（隔离 profile + 真实 Electron + CDP）：预览 7 个按钮全部 34px 高、`whiteSpace: nowrap`、单行显示，两行排布（rowH 76）；`自测 CLI`（bin=node）点「测试」：`node -p "hi"` exit 1 ⇒ 显示「测试失败 · 0.1 秒」+ ReferenceError 原文；同 CLI 以 prompt `1+1` 调 `testCliAgent` ⇒ `{ ok: true, ms: 106, text: "2" }`（成功路径通）。
- 判据：`npm run build` 通过；守卫 12ah 258/258；`npm run check` 0 ✗。

## 影响面

- `runTalkCliDirect` 返回值新增 `exitCode`（向后兼容，旧调用方不受影响）。
- CLI 智能体卡片预览多一个「测试」按钮与结果区；通道总数 +1（753）。

## 回滚

移除 `cliagents:test` 三件套与 UI 按钮/结果区、还原 manifest count 与守卫计数；CSS 两条 flex-wrap/nowrap 可单独保留（纯排版修复）。
