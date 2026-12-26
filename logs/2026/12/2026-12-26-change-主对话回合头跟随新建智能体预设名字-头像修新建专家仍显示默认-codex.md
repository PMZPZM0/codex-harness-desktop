---
id: 2026-12-26-change-主对话回合头跟随新建智能体预设名字-头像修新建专家仍显示默认-codex
date: 2026-12-26
kind: change
area: agents
title: 主对话回合头跟随新建智能体预设（名字 + 头像），修新建专家仍显示默认 Codex
tags: [agent-presets, avatar, timeline, ui, agent-switcher]
commits: []
files: [src/lib/task-agent-store.mjs, src/lib/task-agent-store.d.mts, src/features/app-view/AppView/02-main-stage/01-timeline.tsx, scripts/guards/12ah-cli-agents.mjs, scripts/guards/12ah-cli-agents/part-03.mjs, scripts/guards/12be-team-chat-ux.mjs]
importance: normal
---

# 主对话回合头跟随新建智能体预设（名字 + 头像），修新建专家仍显示默认 Codex

# 主对话回合头跟随「新建智能体」预设（名字 + 头像），修「新建专家后对话框仍显示 Codex」

## 问题（12-26 用户截图反馈）

在切换器里新建并选中「知微」（专家型智能体预设）后发消息，回复确实以知微人设输出，但主对话时间线回合头仍是默认的「Codex」名字 + Codex 头像。

## 根因

主对话时间线 `01-timeline.tsx` 传入 `TurnView` 的 `assistantName / assistantAvatar` 只认两种来源：
CLI 直连会话（`isCliSessionId` → `cliThreadEntry`）与群聊伙伴台账（`partnerRow`）。
「新建智能体」预设走 Codex 引擎时是普通引擎会话（thread 绑定的 `kind:"agent"` 存在 `thread-agent-map-v1`，时间线从来没读），
走 CLI 引擎时 `cliThreadEntry.customAgentId` 有归属预设 id，但时间线只用了 `cliAgentName / cliAgentId`（引擎名/引擎头像）。
⇒ 两者都落到缺省回落值（全局 Codex 身份）。

## 改动

1. `src/lib/task-agent-store.mjs`（+ `.d.mts`）
   - 新增 `getTaskAgentVersion()`（选择/绑定变化版本号，给 `useSyncExternalStore` 当稳定快照；`emit()` 里自增）；
   - `bindThreadAgent` 成功写入后调用 `emit()` —— 新会话一绑定，时间线立刻重读，不用刷新。
2. `src/features/app-view/AppView/02-main-stage/01-timeline.tsx`
   - 订阅 `subscribeAgentPresets`（取预设列表 `items` + 专家中心 `experts`）与 `subscribeTaskAgent`（版本号 + 当前选择）；
   - 归属解析：引擎会话读 `getThreadAgent(thread.id)`（`kind==="agent"`）；新会话尚未落 thread 时用当前选择（与 `taskAgentNoticeForThread` 同口径，覆盖乐观气泡阶段）；CLI 会话读 `cliThreadEntry.customAgentId`；
   - 按预设 id 查 `agent-presets-store` 的完整预设（含专家来源与 avatarSeed）；预设被删/未加载时用会话绑定快照兜底（不回落全局 Codex）；
   - 回合头与乐观头：名字 `presetName || cliAgentName || partnerRow?.name`，头像 `partnerAvatar ?? presetAvatar ?? cliAgentAvatar`；预设头像用 `AgentPresetAvatar`（专家型实时跟随专家中心 seed/金圈，其余按 `avatarSeed`）。
   - 渲染期解析、不存快照 ⇒ 预设改名 / 专家换头像即时跟随。
3. 守卫：`12ah` part-03 新增 1 条断言（292/292，`EXPECTED_CHECKS` 291→292）；改旧 12-26 头像断言字符串适用新优先级；
   `12be-team-chat-ux` 的主时间线身份断言放宽为可选 `presetName / presetAvatar` 前缀（净行不变 2124，仍在棘轮名录）。

## 验证

- 隔离 profile + 真 Electron：
  - 预置专家型预设 `agent:zhiwei`（name 知微、expertSource `software-dev-team:engineer`）+ 归属它的会话 + thread 绑定；
  - 打开会话：`.turn-head-name` = 「知微」，`.turn-head-avatar` = `agent-avatar-expert`（专家头像，不再是 Codex）；
  - 经 `saveAgentPreset` 改名后无需刷新，回合头即时变为「知微·改名」。
- `npm run build` 通过；`node --test tests/task-agent-switcher.test.mjs` 7/7；`12ah` 292/292；`12be` 431/431；
  `npm run check`：`预检通过（5 条告警）`、`EXIT=0`。
