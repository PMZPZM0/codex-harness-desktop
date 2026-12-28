---
id: 2026-12-28-change-cli-智能体可调度工作伙伴群成员与专家团成员
date: 2026-12-28
kind: change
area: cli-agents
title: CLI 智能体可调度工作伙伴群成员与专家团成员
tags: [cli, harness-team, expert-team, mcp]
commits: []
files: [electron/cli-scope-registry.ts, electron/cli-scope-tools.ts, electron/features/group-talk/02-tools.ts, electron/features/group-talk/04-cli.ts, electron/features/dispatch-cli-bridge.ts, electron/features/harness-team-ipc.ts, electron/team-invoke.ts, electron/features/delegation.ts, electron/cli-sessions.ts]
importance: normal
---

# CLI 智能体可调度工作伙伴群成员与专家团成员

## 结论

CLI 引擎（工作伙伴群成员 / 专家团主理人）现在可以通过宿主 MCP 工具真的调度群成员与专家团成员；此前只有 Codex 引擎会话的工具面里有 group_say / team_member_invoke 等，CLI 直跑只有能力网关。

## 改动

- 新增 `electron/cli-scope-registry.ts`：CLI 运行期身份登记（caller → 工作伙伴群成员 / 专家团主理人），结束即注销，身份只来自宿主登记（不解析模型自报参数）。
- 新增 `electron/cli-scope-tools.ts`：按 caller 生成调度工具面并执行：
  - 群成员：`group_say` / `group_read` / `group_members`（复用 `runGroupTalkTool`，与引擎会话同文案、同 hooks）；
  - 专家团主理人：`team_member_invoke` / `team_phase_invoke` / `team_plan` / `team_status`（同步等成员交回；虚拟主理人线程 `cli-team-lead:<teamId>` 登记进 teamRunStore 通过执行端主理人硬闸）。
- `electron/features/group-talk/02-tools.ts`：抽出 `runGroupTalkTool` 供引擎事件与 CLI 路径共用；`handleGroupTalkToolCall` 改为薄包装。
- `dispatch-cli-bridge.ts` / `dispatch-rpc.ts`：`/mcp` tools/list 按 caller 追加调度工具；tools/call、`/rpc`、`@catalog` 都先走调度工具执行端（动态 import 避免主进程循环依赖）。
- `runTalkCliDirect` 新增 `dispatchScope`，运行期登记、finally 注销；全链路传入：群聊 CLI 分支（+群名册与工具提示、最终回复与 group_say 同文判重）、`team-invoke` 成员 CLI（群绑定时带 group scope）、`delegation` 主理人 CLI（teamLead scope + 工具提示）、`cli-sessions` 角色 CLI 会话（会话记录新增 teamId / teamRole / teamMemberId）。
- 界面提示与注释同步更新：主理人选 CLI 后不再是「不自动调度」，改为「可调用调度工具派成员」。
- 守卫：`12ah` 新增 1 条断言（318 条）；`12be` 一处旧变量名匹配随之更新；`09-structural` 棘轮 harness-team-ipc 2572→2594。
- 单测：新增 `tests/cli-scope-registry.test.mjs`（3 条）。

## 验证

- `npm run build` 通过
- `npm run check` 通过（EXIT=0）
- `npm test`：495/495
- 12ah：318/318；12be：431/431
