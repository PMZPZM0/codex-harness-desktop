---
id: 2026-12-25-change-专家中心预览弹窗也能切换执行引擎cli-智能体默认-codex-引擎
date: 2026-12-25
kind: change
area: agents
title: 专家中心预览弹窗也能切换执行引擎（CLI 智能体，默认 Codex 引擎）
tags: [expert-center, agent-engine, cli, ui]
commits: []
files: [src/features/settings-expert-center/ExpertCenterSection.tsx, src/styles/13-subagents-page.css, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs]
importance: normal
---

# 专家中心预览弹窗也能切换执行引擎（CLI 智能体，默认 Codex 引擎）

## 背景

12-26 用户截图反馈：专家中心点开专家（工作证预览弹窗）没有「切换 CLI」选项，只有专家团编辑弹窗里有 ——
希望专家中心的专家也能直接选择执行引擎（CLI 智能体，默认 Codex 引擎）。

## 结论

- **预览弹窗新增执行引擎区**：`src/features/settings-expert-center/ExpertCenterSection.tsx` 在「所属团队」下加
  `RoleEngineSelect`（与子智能体 / 专家团编辑器同一个组件，经 `../experts-teams` barrel 引入，⛔ 不深链内部文件，
  守卫【130】钉住）。选项来自 `listDispatchCatalog` 的 CLI 智能体（未安装标出），空值 = Codex 引擎（默认）。
- **写回同一份配置**：选择变化即把所属团的主理人 / 对应成员 `cliAgentId` 改掉（其余字段原样保留），走
  `window.codex.saveExpertTeam(nextTeam)` 落盘 + `refreshExpertTeams()` 刷新；弹窗留在当前专家并即时显示所选引擎，
  下方给出结果提示（已切换为某 CLI 智能体 / 已切回 Codex 引擎 / 切换失败原因）。数据模型与派活链路零改动
  （`delegation.ts` / `team-invoke.ts` 早已读 `cliAgentId`）。
- **规则一致**：多成员团队的主理人沿用专家团编辑器同一条禁用规则（`members.length > 0` ⇒ 固定 Codex 引擎，
  禁用文案「多成员团队的主理人负责编排成员，固定 Codex 引擎」）；成员与单专家（无成员）主理人可选。
- **样式**：`src/styles/13-subagents-page.css` 追加 `.agent-preview-section .role-engine-row` 边框/换行适配与
  `.expert-engine-notice` 提示行。无新增 `any`（12af 渲染层 any 棘轮通过）。

## 依据

- 隔离 profile 真 Electron 实测：专家中心 →「键客」（研发交付成员）预览显示「执行引擎（CLI 智能体）」下拉，
  默认「Codex 引擎（默认）」、可选 QwenPaw / Qoder CLI 等；选 QwenPaw 后 `listExpertTeams` 里该成员
  `cliAgentId === "builtin-qwenpaw"`，下拉显示 QwenPaw 并出现「已切换为该 CLI 智能体…」提示；
  「承枢」（5 人团主理人）同一行 `disabled=true`，说明为「多成员团队的主理人负责编排成员，固定 Codex 引擎」。
- `npm run build` 通过；`12ah` 281/281（新增一条断言：预览弹窗也走 RoleEngineSelect + 写回 cliAgentId + 主理人禁用规则）；
  `12af` 11/11；`11f` 203/203；`npm run check` 见收尾记录（首次失败为 09 结构守卫【130】深链 imports，改走 barrel 后通过）。
