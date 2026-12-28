---
id: 2026-12-28-change-专家团主理人可选-cli-智能体发起会话同步顶栏智能体选项
date: 2026-12-28
kind: change
area: cli-agents
title: 专家团主理人可选 CLI 智能体+发起会话同步顶栏智能体选项
tags: [expert-team, cli, agent-switcher]
commits: []
files: [src/features/experts-teams/ExpertsTeams/01-modals.tsx, src/features/settings-teams/TeamsSettingsSection.tsx, src/features/settings-expert-center/ExpertCenterSection.tsx, src/features/app-state/parts/part07/02-seg/02-team-sessions-skills.tsx, electron/expert-teams/03-team-id-normalize.ts, electron/features/delegation.ts]
importance: normal
---

# 专家团主理人可选 CLI 智能体+发起会话同步顶栏智能体选项

# 专家团主理人可选 CLI 智能体 + 发起会话同步顶栏智能体选项

## 背景
用户反馈两点：① 专家团编辑/预览里「执行引擎（主理人）」是锁死的（多成员团队强制 Codex 引擎），
没法像成员那样切 CLI 智能体；② 发起专家团会话后，顶栏「智能体选项」没有同步到该会话对应的智能体——
之前顶栏选了 QwenPaw CLI，发起的是 Codex 引擎团队会话，界面却仍显示 QwenPaw CLI，看起来像 CLI 会话。

## 结论
- 主理人与成员同一条规则：`lead.cliAgentId` 在编辑器、团队预览、专家中心预览都可选并落盘保留（`normalizeTeamConfig` 不再按成员数清空）。
  选 CLI 后，发起/直达会话走 CLI 主理人直连会话（角色提示词 = 主理人 systemPrompt），且 **不自动调度团成员**（CLI 没有 `team_member_invoke`）——UI hint 明确写「不自动调度团成员」。
  `delegation.ts` 对 CLI 主理人只给「角色提示 + 名册 + SOP」，不再塞团队工具指令。
- 发起团队/成员会话（Codex 引擎路径）在 `openThread` 之后调用 `setActiveTaskAgent(DEFAULT_TASK_AGENT)`，顶栏智能体选项自动切回「Codex（默认）」；
  CLI 引擎路径原本就 `setActiveTaskAgent({kind:"cli"})`，两者口径一致。

## 依据
- `src/features/experts-teams/ExpertsTeams/01-modals.tsx`、`src/features/settings-teams/TeamsSettingsSection.tsx`、
  `src/features/settings-expert-center/ExpertCenterSection.tsx`：移除 `disabled / leadLocked / roleEngineDisabled`。
- `electron/expert-teams/03-team-id-normalize.ts`：`cliAgentId` 始终保留。
- `src/features/app-state/parts/part07/02-seg/02-team-sessions-skills.tsx`：`startTeamSession` 检测 `lead.cliAgentId` 即转 `startMemberDirectSession`；
  Codex 引擎分支 openThread 后 `setActiveTaskAgent(DEFAULT_TASK_AGENT)`（成员直达引擎会话同样补上）。
- `tests/expert-team-normalize.test.mjs` 改为断言多成员团队主理人保留 CLI；
  `scripts/guards/12ah-cli-agents/part-03.mjs` 更新断言（主理人可选 + 不自动调度提示 + 团队会话同步顶栏），12ah 316/316。
- 验证：`npm run build` 通过；`npm run check` 通过；`npm test` 491/491。

## 影响面
- 主理人切 CLI 后：「发起会话」/点主理人 chip / @主理人 都由该 CLI 直接执行，不会自动调用团成员；需要成员编排仍应保持 Codex 引擎。
- 专家团发起会话（Codex 引擎）会自动把顶栏智能体切回「Codex（默认）」，侧栏列表跟着显示该团队会话。

## 回滚
- 恢复 12-26 的主理人禁用规则：回退上述三处 UI 禁用、`normalizeTeamConfig` 清空逻辑、`delegation.ts` 与 `startMemberDirectSession` 的 `leadLockedToCodex`；
  同步恢复测试与 12ah 断言。顶栏同步两处 `setActiveTaskAgent(DEFAULT_TASK_AGENT)` 可单独去掉而不影响主理人引擎规则。
