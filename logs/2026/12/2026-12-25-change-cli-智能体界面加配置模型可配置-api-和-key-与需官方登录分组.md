---
id: 2026-12-25-change-cli-智能体界面加配置模型可配置-api-和-key-与需官方登录分组
date: 2026-12-25
kind: change
area: cli
title: CLI 智能体界面加配置模型：可配置 API 和 Key 与需官方登录分组
tags: [cli, model, config, orca]
commits: []
files: [src/features/cli-agents/CliAgentsPanel.tsx, src/features/settings-cli-sync/CliSyncDialog.tsx, src/features/settings-cli-agents/CliAgentsSettingsSection.tsx, src/features/settings-cli-sync/index.ts, src/styles/62-cli-sync.css, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# CLI 智能体界面加配置模型：可配置 API 和 Key 与需官方登录分组

## 背景

用户要求：「在 cli 智能体界面加上配置模型功能，那些可以配置 api 和 key，那些需要官方登录」。

## 结论

- CLI 智能体面板（Orca 智能体设置页）工具栏新增「配置模型」按钮；预览弹窗新增「模型配置」分区：
  - 按主进程 `inspectCliSyncTargets` 的单一真相源分类显示：绿色「可配置 API 和 Key · 跟随主会话供应商」/ 橙色「需官方登录 · 用它的官方账号」/ 未安装显示「安装后自动识别」；
  - 显示该 CLI 的跟随方式与状态，并有「配置模型」按钮（带 focusId 打开弹窗并高亮该行）。
- `CliSyncDialog` 重排为两组：
  - 「可配置 API 和 Key（跟随主会话供应商）」：claude/keyed（写含 Key 配置，需二次确认）、config（写不含 Key 配置）、env（派活时自动注入 API/Key）；
  - 「需官方登录（用各 CLI 自己的账号）」：每行给「官方登录」入口（宿主传入有核实过 loginCmd 的 id）与「官方文档」链接。
- 主会话未配置供应商/模型时，弹窗顶部提示原因并给「去配置 API / Key」按钮；底部也有「打开『账号与模型』」入口（`onOpenModelSettings` 经 `CliAgentsSettingsSection` ← 设置页 `setSettingsPage("model")` 透传）。
- 复用现有 IPC（`cliagents:sync-inspect` / `cliagents:sync-apply` / `cliagents:login`），无新增通道、无主进程改动。
- 守卫 12ah 新增断言：入口、两组渲染、预览分类与「账号与模型」导航链路（256/256）。

## 依据

- 实测（隔离 profile + CDP 截图）：工具栏显示「配置模型」；弹窗按组列出 QwenPaw（自动注入 API / Key）、Qoder CLI（需官方登录，含官方登录/官方文档按钮）；未配置供应商时出现红色提示 + 去配置按钮；QwenPaw 预览显示绿色「可配置 API 和 Key」、Qoder 预览显示橙色「需官方登录」；从预览点「配置模型」正确高亮对应行（`.cli-sync-row.is-focus`）。
- 判据：`npm run build` 通过；守卫 12ah 256/256；`npm run check` 0 ✗。

## 影响面

- CLI 智能体设置页多一个工具栏按钮与预览分区；模型配置页原「同步给 Orca 智能体」弹窗同步获得分组展示与新标签（行为与 IPC 不变）。

## 回滚

移除 `CliAgentsPanel` 里的配置模型按钮 / 预览分区 / `CliSyncDialog` 挂载与 `onOpenModelSettings` 透传，回退 `CliSyncDialog` 分组渲染即可。
