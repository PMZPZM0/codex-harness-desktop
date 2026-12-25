---
id: 2026-12-25-change-cli-会话回合头头像同步为当前-cli-智能体不再回落-codex-头像
date: 2026-12-25
kind: change
area: cli
title: CLI 会话回合头头像同步为当前 CLI 智能体（不再回落 Codex 头像）
tags: [ui, avatar, cli, timeline]
commits: []
files: [src/features/app-view/AppView/02-main-stage/01-timeline.tsx, scripts/guards/12ah-cli-agents.mjs, scripts/guards/12be-team-chat-ux.mjs]
importance: normal
---

# CLI 会话回合头头像同步为当前 CLI 智能体（不再回落 Codex 头像）

## 背景

12-26 用户截图指出：侧栏切换器显示 QwenPaw CLI 的头像（CLI 智能体卡通头像），
但同一 CLI 会话里回合头却是 Codex 的头像（名字已改成 QwenPaw，头像仍是 Codex 的）——
「头像同步」要求两处一致。

## 结论

`01-timeline.tsx` 新增 `cliThreadEntry` / `cliAgentAvatar`：
- 对 CLI 会话（`isCliSessionId`）从 `cliThreadsForName` 取 `cliAgentId`，
  `<AgentAvatar kind="subagent" seed={cliAgentId || cliAgentName || "cli"} size={22} />`；
- 真实回合：`assistantAvatar={partnerAvatar ?? cliAgentAvatar ?? undefined}`；
- 乐观回合头：`{partnerAvatar ?? cliAgentAvatar ?? <CodexAvatar size={22} />}`，名字 `{partnerRow?.name || cliAgentName || codexIdentity.name}`。

seed 用 `cliAgentId` —— 与侧栏切换器（catalog `cli.id`）和 CLI 智能体设置面板
（`preview.id`）同源同 seed，三处同一张脸。

## 依据

- 用户截图：左侧切换器箭头 vs 右侧回合头 QwenPaw 箭头，两处头像不一致。
- 真实 Electron（隔离 profile）实测：切换器 `.agent-switcher-mark` 与回合头 `.turn-head-avatar`
  computed 背景同为 `agent-subagent-b.webp`（position `100% 50%`），尺寸 26 / 22。
- 守卫 12ah 新增头像同步断言；12be 原断言（`assistantAvatar={partnerAvatar ?? undefined}`）同步放宽为含 `cliAgentAvatar`。

## 影响面

仅渲染层 `01-timeline.tsx`：CLI 会话回合头（真实 + 乐观）头像。引擎会话 / 群聊伙伴会话
（`partnerAvatar` 优先）不受影响。

## 回滚

`git revert` 该提交即可；回滚后 CLI 会话回合头回落到 Codex 头像。
