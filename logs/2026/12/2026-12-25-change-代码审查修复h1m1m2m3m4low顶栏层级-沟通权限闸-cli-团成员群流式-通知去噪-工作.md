---
id: 2026-12-25-change-代码审查修复h1m1m2m3m4low顶栏层级-沟通权限闸-cli-团成员群流式-通知去噪-工作
date: 2026-12-25
kind: change
area: cli
title: 代码审查修复（H1→M1→M2→M3/M4→Low）：顶栏层级 / 沟通权限闸 / CLI 团成员群流式 / 通知去噪 / 工作区 / 中枢寻址
tags: [review, fix, cli, comm, layering]
commits: []
files: [src/styles/72-agent-switcher-inbox.css, electron/agent-comm.ts, electron/comm-cwd.ts, electron/team-invoke.ts, electron/features/inbox-ipc.ts, electron/features/delegation.ts, electron/role-cli.ts, electron/cli-test.ts, src/features/inbox/InboxLauncher.tsx, src/lib/comm-core.mjs, electron/features/dispatch-core.ts, electron/features/dispatch-rpc.ts]
importance: normal
---

# 代码审查修复（H1→M1→M2→M3/M4→Low）

上一轮审查（1 High / 4 Medium / 3 Low）的一次性修复，逐条落点与判据如下。

## H1 顶栏「派给其他智能体」目标下拉被自己的遮罩压住

- 根因：`.cli-tb-backdrop/.cli-tb-pop` 层级 10090/10100，而 `AppSelect` 下拉是 body 级固定 1000/1001。
- 修法：降到 **980 / 990**（DESIGN 层级带新增「980~990 编辑器工具弹层」一行；高于 SettingsDialog 950、低于轻浮层 1000）。
- 实测（隔离 profile 真 Electron + CDP）：弹层 popZ=990、backdropZ=980；下拉 listZ=1001 / overlayZ=1000；
  `elementFromPoint` 命中 `.app-select-option-label`（在列表内）；点选项后触发文本从「验收CLI乙」变「Qoder CLI」。

## M1 `agent_message` 绕过会话权限闸

- `agent-comm.ts` 新增 `caller.canDispatch`（取 `restrictedThreadRole` 的 `caps.dispatch`；取不到角色 fail-closed），
  按分支拦截：`cli` / `cli-session` / `hub`（wake 时）/ `raw` 命中别名且唤醒 / `raw` 命中 CLI ⇒ 拒绝；
  `partner` 仅放行 normal/hub 或工作伙伴会话发自己所在的群；`用户` / `wake:false` 仅入箱不受限。
- 拒绝文案：「当前会话（<类型>）不允许对外派活或唤醒外部会话（…）」。

## M2 CLI 引擎团成员在群聊没有流式卡

- `team-invoke.ts` `invokeMemberViaCli`：合成 live id `cli:<teamId>:<memberId>`；
  `group-talk-live` started/delta/finished 全带 `threadId: liveId`（原来 `threadId: ""` 被渲染层 `gid && tid` 直接丢弃）；
  delta 在 `runRoleCliTurn` 的 `onDelta` 里同时广播（`teamRunStore.emitDelta` 保留给主界面弹窗）。
- `finished` 移到 `appendMemberOutputToGroup` 之后（卡片 300ms 延迟摘，先落消息不闪空）。

## M3 纯留痕消息失焦弹系统通知

- `inbox-ipc.ts` `notifyMessage`：`source === "ipc" && !message.wake` 直接返回。
  即 `recordComm` 写的中枢派活/交活、`agent_invoke` 留痕、群内 @、定时任务收尾不弹；wake=true 回执 / outbox 投递照旧。

## M4 角色 CLI 与中枢→CLI 子会话的工作目录

- 新增 `electron/comm-cwd.ts`（`resolveProjectCwd` + `isInternalWorkspace`）：
  显式 cwd → 调用方会话 cwd（`<userData>/boss-home` 不算）→ 中枢群 workspace → 工作伙伴群 workspace → ""。
- `agent-comm`（`agent_message`：`commCwd` 供 send 与 `dispatchCliSessionTask`）、
  `delegation` roleCli 分支、`team-invoke` CLI 成员均改用它；`role-cli.ts` 去掉 `os.homedir()` 兜底（改 process.cwd()）；
  `comm-partner-bridge.PartnerGroupRef` 补 `workspace`，`harness-team-ipc` 的 findGroup 带上群 workspace。
- 工具 schema：`agent_invoke` / `agent_message` 补可选 `cwd` 字段。

## Low

- **L1** `cli-test.ts`：`readUsableCliAgents`（拒绝停用项）；`cwd` 改为系统临时目录下 `mkdtemp` 空目录、finally 删除（不落 homedir）；头注释改为「exitCode===0 且真有正文」。
- **L2** `InboxLauncher.tsx`：新增 `wakeMethodText()`，补 `hub` / `partner` / `orca` / `orca-dispatch` 映射（唤醒按钮与手动发消息共用）。
- **L3** 中枢寻址：`comm-core.parseCommTarget` 支持 `中枢:<群名>` / `hub:<群名>`；`agent-comm.resolveHubGroup` 与 `inbox-ipc.resolveHubRecipient`
  改为「按群名 → 调用方所属 → 唯一中枢才取 live[0]」；多中枢找不到归属时明确报错要求写「中枢:<群名>」，不再盲投 live[0]。

## 守卫与判据

- `12ah` 新增 8 条回归断言（274/274 通过）；`12be` 431/431；`09-structural` 棘轮登记 12ah（958→1003，实测净行）并 +1 自身基线；
  `comm-core.test.mjs` 补「中枢:<群名>」解析用例（12/12）。
- 实测：H1 真 Electron 下拉可选；`npm run build` 通过；`npm run check` exit=0、0 个 ✗。
