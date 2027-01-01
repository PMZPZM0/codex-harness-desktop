---
id: 2027-01-01-change-智能体管理页订阅-cli-agents-changed新装-cli-智能体自动出现在已安装列表
date: 2027-01-01
kind: change
area: agents
title: 智能体管理页订阅 cli-agents-changed：新装 CLI 智能体自动出现在已安装列表
tags: [cli-agents, agent-presets, ui]
commits: []
files: [src/features/settings-agent-presets/AgentPresetsSettingsSection.tsx, tests/agent-files-and-teams.test.mjs]
importance: normal
---

# 智能体管理页订阅 cli-agents-changed：新装 CLI 智能体自动出现在已安装列表

## 问题

用户问「智能体管理里面，如果后续安装了新的 CLI 智能体，这同步在智能体管理展示吗」。
实查：`AgentPresetsSettingsSection.tsx` 的 `loadCliRows()` 只在挂载时与点「刷新」时执行，**没有订阅主进程的 `cli-agents-changed`**
（安装完成 / 保存 / 停用 / 卸载都会广播）⇒ 本页开着时新装的 CLI 不会自动出现（重进页面或点刷新才有）。

## 改动

- `AgentPresetsSettingsSection.tsx`：新增 `useEffect` 订阅 `window.codex.onHarnessEvent` 的 `cli-agents-changed` → 重新 `loadCliRows()`
  （与 `TaskAgentSwitcher` / `CliAgentsPanel` 同一写法；`cliRows` 变化会带动 `knownIds` / `agentNames` / 机器人归属一起刷新）。
- `tests/agent-files-and-teams.test.mjs`：补 `onHarnessEvent` + `cli-agents-changed` 断言；同步两条被 A 项改过的旧断言
  （`userProfilePrompt(personalizationSnap, { maxChars: 420 })`、`readAgentFilesInjection(cliFileId, { maxChars: 600 })`）。

## 验证

`npm run build` 通过；`agent-files-and-teams` / `cli-skill-mirror` / `cli-native-mcp` 合计全部通过；`npm run check` 预检通过（exit=0）。
