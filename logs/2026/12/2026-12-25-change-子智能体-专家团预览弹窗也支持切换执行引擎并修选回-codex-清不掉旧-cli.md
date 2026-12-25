---
id: 2026-12-25-change-子智能体-专家团预览弹窗也支持切换执行引擎并修选回-codex-清不掉旧-cli
date: 2026-12-25
kind: change
area: agents
title: 子智能体 / 专家团预览弹窗也支持切换执行引擎（并修选回 Codex 清不掉旧 CLI）
tags: [expert-center, agent-engine, cli, ui, preview]
commits: []
files: [src/features/settings-agents/AgentsSettingsSection.tsx, src/features/settings-teams/TeamsSettingsSection.tsx, src/features/experts-teams/ExpertsTeams/01-modals.tsx, src/styles/13-subagents-page.css, scripts/guards/12ah-cli-agents.mjs, scripts/guards/09-structural.mjs]
importance: normal
---

# 子智能体 / 专家团预览弹窗也支持切换执行引擎（并修选回 Codex 清不掉旧 CLI）

## 背景

12-26 用户令：「其他专家中心的预览弹窗也一起补上」—— 上一轮只给专家中心「单个专家」预览弹窗加了执行引擎
（CLI 智能体）切换；同属「智能体团队 / 专家中心」这一页族的另两处预览弹窗（子智能体预览、专家团预览）还没有。
顺带在实测中发现：子智能体把执行引擎从 CLI 智能体切回「Codex 引擎（默认）」时旧值清不掉。

## 结论

- **子智能体预览弹窗**（`src/features/settings-agents/AgentsSettingsSection.tsx`）：运行配置下新增 `RoleEngineSelect`
  （与编辑弹窗同一组件，经 `../experts-teams` barrel 引入），当前值 = `preview.cliAgentId`；切换即
  `window.codex.saveSubAgent({ ...preview, cliAgentId })` 落盘 + `refreshSubAgents()`，弹窗留驻并刷新下拉与结果提示。
- **专家团预览弹窗**（`src/features/settings-teams/TeamsSettingsSection.tsx`）：团队区块下新增
  「执行引擎（每个角色可各自选择 CLI 智能体）」：主理人 + 全部成员各一行 `RoleEngineSelect`（标签 = `expertRoleLabel`）；
  切换写回对应 lead / member 的 `cliAgentId`（`window.codex.saveExpertTeam(nextTeam)` + `refreshExpertTeams()`）；
  每行独立 busy、底部提示行；多成员团队主理人沿用同一禁用规则 + 固定 Codex 引擎文案；成员与单专家主理人可选。
- **修复「切回 Codex 清不掉旧 CLI」**：`electron/subagent-config.ts` 按 `input.cliAgentId !== undefined` 判
  「未传保留原值」⇒ 传 `undefined` 会保留旧值。预览与 `SubAgentEditorModal`（`01-modals.tsx`）选回 Codex 时改为
  传空串 `""`（主进程 `String("").trim() || undefined` 清空）；专家团用整对象保存 + 归一空值即清，不受影响。
- **样式**：`src/styles/13-subagents-page.css` 追加 `.team-preview-engines` 行样式（每个角色一个带边框的引擎行）。
- **守卫**：`12ah` 新增两条断言（子智能体 / 专家团预览弹窗都走 RoleEngineSelect / cliAgentId 写回、团主理人禁用规则），
  283/283；净行 1044→1053 已记入 `09-structural` 棘轮。无新增 `any`（12af 通过）。

## 依据

- 隔离 profile 真 Electron 实测（预置 `sub-agents.json`：测试子智能体 cliAgentId=builtin-qwenpaw；内置软件开发专家团 5 人）：
  - 子智能体预览：显示「执行引擎（CLI 智能体）· QwenPaw」；选回「Codex 引擎（默认）」后 `listSubAgents()` 中
    `cliAgentId` 为空、下拉显示 Codex、提示「已切回 Codex 引擎（默认）」（修复前实测 `cliAgentId` 仍为
    builtin-qwenpaw —— 传 undefined 被当「未传保留原值」，这就是改成空串的依据）。
  - 专家团预览：5 行（交付总监 `disabled=true` + 「多成员团队的主理人负责编排成员，固定 Codex 引擎」；
    产品经理 / 架构师 / 开发工程师 / 测试工程师 `disabled=false`）；把开发工程师（键客）切 QwenPaw 后
    `listExpertTeams()` 该成员 `cliAgentId === "builtin-qwenpaw"`、该行显示 QwenPaw 并出现切换提示；
    再选回 Codex 后 `cliAgentId` 清空、行与提示同步。
- `npm run build` 通过；`12ah` 283/283、`12af` 11/11、`12ad` 173/173、`11u` 30/30、`12w-hooks-order` 通过；
  `npm run check`：`预检通过（5 条既有告警）`、`EXIT=0`、0 个 ✗。
