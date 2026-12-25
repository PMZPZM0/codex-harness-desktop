---
id: 2026-12-25-change-专家子智能体专家团成员可选执行引擎-cli-智能体默认-codex-引擎团成员各选各的
date: 2026-12-25
kind: change
area: cli
title: 专家/子智能体/专家团成员可选执行引擎 CLI 智能体（默认 Codex 引擎，团成员各选各的）
tags: [cli, expert, subagent, team]
commits: []
files: [electron/role-cli.ts, electron/features/delegation.ts, electron/team-invoke.ts, electron/team-runs.ts, electron/subagent-config.ts, electron/expert-teams/01-team-types.ts, electron/expert-teams/03-team-id-normalize.ts, electron/cli-sessions.ts, src/features/experts-teams/RoleEngineSelect.tsx, src/features/experts-teams/ExpertsTeams/01-modals.tsx, src/features/app-state/parts/part07/02-seg/02-team-sessions-skills.tsx]
importance: normal
---

# 专家/子智能体/专家团成员可选执行引擎 CLI 智能体（默认 Codex 引擎，团成员各选各的）

## 背景

用户令：「给我们专家智能体和专家团还子智能体，分别加上 cli智能体选项功能，默认是选 codex 引擎，可以 到切换其他 cli智能，专家团每个成员都可以切换不同 cli 智能体，摸清楚 专家，子智能体，专家团逻辑，再动手，一次做好」

## 结论（先摸清的三条执行链）

1. **专家 = 只含 lead 的 ExpertTeamConfig**（`ExpertTeamMember`）；**专家团 = lead + members**；派活统一走 `delegation.runDelegatedTask`（kind=expert/team/member/subagent）。
2. **团成员被主理人调度**走 `team-invoke.invokeTeamMemberCore`（team_member_invoke 工具 / 兜底 / IPC 同一实现），运行记录在 `teamRunStore`。
3. **直达会话**（专家中心/团卡片点成员/主理人）走渲染层 `startMemberDirectSession` →（要么引擎线程，要么按需 `startTeamSession`）。

### 数据模型
- `SubAgentConfig` / `SubAgentEntry` 加 `cliAgentId?: string`（`saveSubAgentConfig` 落盘并在未传时保留原值）。
- `ExpertTeamMember` 加 `cliAgentId?: string`（`normalizeTeamConfig` 的 lead 与 members 都保留；`vite-env.d.ts` 类型同步）。

### 执行
- 新增 `electron/role-cli.ts`：`resolveRoleCli(id)`（空=Codex 引擎；找不到/停用/未安装返回可读错误，⛔ 不静默回落引擎）+ `runRoleCliTurn(cli, {prompt,cwd,onDelta,timeoutMs})`（复用 `cliDirectShellEnv` + `runTalkCliDirect`；成功判据 **exitCode===0 且正文非空**）。
- `runDelegatedTask`：解析出角色后若 `roleCliId` 非空 ⇒ 用角色提示词 + 任务拼 prompt 直跑 CLI 返回 `{ok,name,output}`（不建引擎会话、不要求主会话配模型）。多成员团队的 lead 强制 Codex 引擎；单专家（无成员）lead 与各成员按自己的 `cliAgentId`。
- `invokeTeamMemberCore`：成员有 `cliAgentId` ⇒ `invokeMemberViaCli`：同一套结果形状（threadId 空、memberThreadId 空，不建假线程）+ `teamRunStore.beginRun/emitDelta/finishRun`（**popup 流式可见**）+ 群消息落群（handoffTo/via 同口径）+ 成员互 @ 一跳接力；新增 `teamRunStore.emitDelta`。
- 直达会话：`cli-sessions.ts` 记录新增 `rolePrompt/roleLabel`，`createRoleCliSession` 建带角色提示词的空 CLI 会话（新 IPC `cliagents:session-create-role`，registry count 23→24，总通道 754）；`runCliSessionTurn` 每轮把 `【角色设定】` 拼在 prompt 前。渲染层 `startMemberDirectSession` 见 `member.cliAgentId` ⇒ 建角色 CLI 会话 → `setActiveTaskAgent(该 CLI)` + `bindThreadAgent` → `openThread(sessionId)`；`startTeamSession` 对单专家（无成员）走同一路径。

### UI
- 新增 `RoleEngineSelect`（默认项「Codex 引擎（默认）」+ 调目录里的 CLI 智能体，未安装标注）。
- `SubAgentEditorModal` 加一行「执行引擎（CLI 智能体）」；`ExpertTeamEditorModal` 主理人区一行（多成员团队置灰并说明「固定 Codex 引擎」）+ 每个成员块一行（各选不同 CLI）。

## 依据（实测，隔离 profile + 真 Electron）

- 造假 CLI（bin=faketest，输出 OK-FAKE-CLI）：子智能体保存 `cliAgentId` 后 `invokeAgent({kind:"subagent"})` ⇒ `{ok:true, output:"OK-FAKE-CLI"}`。
- 专家团保存：`lead.cliAgentId` 与 `members[0].cliAgentId` 落盘并在 list 回读保留。
- 团队调度：预置 lead 映射后 `invokeTeamMember` ⇒ `{output:"OK-FAKE-CLI", threadId:"", runId:...}`，`team-runs/lead-x.json` 记 `status:"done", output:"OK-FAKE-CLI"`。
- 直连：`createRoleCliSession` → 记录带 `rolePrompt/roleLabel`，发消息后助手回复 OK-FAKE-CLI 落档。
- UI：子智能体编辑器出现「执行引擎（CLI 智能体）／Codex 引擎（默认）」；新建专家团时主理人行可选，添加成员后主理人行置灰改文案，成员行可选。
- 判据：`npm run build` 通过；守卫 12ah 259/259；`npm run check` 0 ✗。

## 影响面

- 配置面多 `cliAgentId` 字段（缺省/空 = 原 Codex 引擎行为，存量档案零迁移）；CLI 通道总数 754。
- 选了 CLI 的角色派活/成员调度不建引擎会话、不记 delegateRegistry（结果直接返回 / 团队 run 记录照常、弹窗流式）；直连会话会切到对应 CLI 智能体的会话列表。
- 多成员团队的 lead 不支持 CLI（需团队工具编排成员）——UI 明确置灰说明。

## 回滚

移除 `cliAgentId` 字段消费与 `role-cli.ts` / `createRoleCliSession` / `RoleEngineSelect` / CLI 分支即可恢复纯引擎行为（存量字段被忽略不影响引擎路径）。
