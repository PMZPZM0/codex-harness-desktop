---
id: 2026-12-25-decision-统一内部沟通默认智能体之间与-cli-智能体共用收件箱agent-message-工具-同步状态
date: 2026-12-25
kind: decision
area: cli
title: 统一内部沟通：默认智能体之间与 CLI 智能体共用收件箱（agent_message 工具 + 同步状态 + 定时任务入箱）
tags: [comm, inbox, cli, hub, partner, scheduler]
commits: []
files: [src/lib/comm-core.mjs, src/lib/inbox-core.mjs, electron/agent-comm.ts, electron/comm-partner-bridge.ts, electron/features/inbox-ipc.ts, electron/features/dispatch-core.ts, electron/features/dispatch-rpc.ts, electron/cli-sessions.ts, electron/boss-groups/runner.ts, electron/features/harness-team-ipc.ts, electron/features/group-talk/02-tools.ts, electron/scheduler.ts, src/features/inbox/InboxLauncher.tsx, src/styles/72-agent-switcher-inbox.css]
importance: normal
---

# 统一内部沟通：默认智能体之间与 CLI 智能体共用收件箱

## 背景

用户要求「完善中枢会话与工作伙伴对 CLI 智能体的同步适配，确保默认智能体之间、默认智能体与 CLI 智能体之间具备统一的内部沟通机制和通用沟通工具；内部沟通工具产生的消息可在收件箱中展示，定时任务也需可在收件箱中展示；明确同步状态、展示字段和交互规则」。改造前各通道割裂：默认智能体用 `agent_invoke` / `group_say`，中枢群派活用 `postToBoss` / 群事件，CLI 智能体用 `$HARNESS_INBOX_DIR/outbox` 与 Runtime 派活（`orca-runtime.ts`），定时任务只落会话与微信投递；收件箱只有 `from/to/subject/body/kind/threadId/worktree/wake*`，看不到来源通道与同步状态。

## 结论

**一套信封、一个收件箱、一套同步状态**（纯函数真相源 `src/lib/comm-core.mjs`）：

- **来源通道 `channel`**：`tool`（智能体工具）/ `outbox`（CLI 文件投递）/ `hub`（指挥中枢）/ `partner`（工作伙伴）/ `cli`（CLI 内部沟通 / 派活回执）/ `scheduler`（定时任务）/ `manual`（手动）。
- **收发方类型 `fromKind` / `toKind`**：`user` / `agent`（默认智能体）/ `cli` / `hub` / `partner` / `scheduler` / `system`。
- **关联线索**：`groupId` / `taskId` / `runId` / `scheduledTaskId`（另保留 `threadId` / `worktree`）。
- **同步状态**（`commSyncOf()` 从 `wake / wokenAt / wakeMethod / wakeError` 推导，不另存一份）：
  - `inbox` 仅入箱（`wake=false`）
  - `pending` 待投递（`wake=true` 尚无结果）
  - `delivered` 已送达（`wokenAt` 有值；`wakeMethod` 说明方式：steer/start/queue/orca/orca-dispatch/partner/hub）
  - `failed` 投递失败（`wakeError` 有值）
- **通用沟通工具 `agent_message`**（`electron/agent-comm.ts` 执行；登记在 `dispatchMcpTools`，所有引擎会话经 `harness_tools` 网关可用）：`to` / `subject` / `body` / `kind` / `wake`，收件人写法统一由 `parseCommTarget` 解析：
  - 已有引擎会话 id 或名称 → 入箱并按 `wake` 唤醒（steer → start → 队列）；
  - `中枢` → 找指挥中枢的 `bossThreadId`，入箱并唤醒；
  - `partner:<工作伙伴群名>` → 落进工作伙伴群日志（`senderKind=system` 系统播报，正文前缀来源），写进群即送达，不唤醒模型（防互刷）；
  - `cli:<CLI 智能体名>` → 派新 CLI 子会话执行（`dispatchCliSessionTask` 带 `replyToThreadId`），完成后回执进收件箱并唤醒调用方；
  - `cli-session:<id>` → 投给已有 CLI 会话（`wake` 时直接跑 CLI 回合）；
  - `用户` / `wake=false` / 未匹配 → 仅入箱。
- **CLI 智能体同口径**：outbox 文件投递默认 `channel=outbox`、`fromKind=cli`，`to` 支持 `中枢` / `partner:群名` / `cli:智能体名` / 会话 id；`electron/cli-agents.ts` 角色提示已写明统一字段与收件人写法。
- **内部沟通事件入箱（只入箱 `wake=false`）**：中枢群派活/交活/失败（`channel=hub`，带 `groupId`/`taskId`/`threadId=bossThreadId`）；工作伙伴群 CLI 成员派活/回话与群内 `@成员`（`channel=partner`）；CLI 派活回执（`channel=cli`）；`agent_invoke` 发起与交回（`channel=tool`）。
- **定时任务入箱**：`recordSchedulerRun()` 在每次运行收尾写入（`channel=scheduler`，`kind=result` 成功 / `notice` 失败或中断，带 `scheduledTaskId` 与执行会话 `threadId`；只入箱不唤醒）。
- **交互规则**：收件箱展示来源通道徽标、`from（类型）→ to（类型）`、同步状态 chip、关联线索 chip（会话 / 群 / 任务 / 定时任务 / 工作树）、失败原因；默认按时间倒序；可按通道筛选（只列实际出现过的通道）；`threadId`/`worktree` 存在时提供「唤醒会话 / 再次唤醒」；「标为已读 / 全部已读 / 清空已读 / 删除」不变。

## 依据

- `src/lib/comm-core.mjs`：`COMM_CHANNELS`、`COMM_CHANNEL_LABELS`、`COMM_PEER_KIND_LABELS`、`parseCommTarget`、`commSyncOf`。
- `electron/agent-comm.ts`：`runAgentMessageTool`、`recordComm`、`recordSchedulerRun`。
- `electron/features/inbox-ipc.ts`：`routeInboxMessage` 新增 `resolveHubRecipient` / 工作伙伴桥 / `parseCommTarget`。
- `electron/comm-partner-bridge.ts` + `electron/features/harness-team-ipc.ts`：工作伙伴群查找与系统播报落群。
- `electron/boss-groups/runner.ts`：`recordHubInbox` 三处（派活 / 交活 / 失败）。
- `electron/scheduler.ts`：`run()` 收尾调用 `recordSchedulerRun`。
- `src/features/inbox/InboxLauncher.tsx`：通道筛选、同步状态、类型后缀、关联线索。
- 测试：`tests/comm-core.test.mjs`、`tests/inbox-core.test.mjs`；守卫：`scripts/guards/12ah-cli-agents.mjs` 统一沟通断言。

## 影响面

主进程：agent-comm / inbox / inbox-ipc / dispatch-core / dispatch-rpc / cli-sessions / cli-agents / boss-groups / harness-team-ipc / group-talk / scheduler；渲染层：InboxLauncher + CSS。老收件箱消息与新字段向后兼容（缺字段按空处理、归「手动」筛选组）。无新增 IPC 通道。

## 回滚

去掉 `agent_message` 分支与工具 schema、还原 inbox-ipc 的 hub/partner 路由与收件箱界面字段即可；已落盘的附加字段只是多出来的 JSON 属性，旧版本读取时忽略。
