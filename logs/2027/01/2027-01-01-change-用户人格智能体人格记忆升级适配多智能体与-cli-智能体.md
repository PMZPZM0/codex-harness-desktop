---
id: 2027-01-01-change-用户人格智能体人格记忆升级适配多智能体与-cli-智能体
date: 2027-01-01
kind: change
area: agents
title: 用户人格/智能体人格/记忆升级：适配多智能体与 CLI 智能体
tags: [persona, user-personas, soul-market, agent-presets, cli, memory, memory-index, agent-memory]
commits: []
files: [src/lib/user-personas.mjs, src/lib/agent-presets.mjs, src/lib/memory-index.mjs, electron/agent-presets.ts, electron/skillhub-souls.ts, electron/cli-sessions.ts, electron/cli-shared-context.ts, electron/features/soul-market-ipc.ts, electron/memory-layers.ts, src/features/soul-market/SoulMarketSection.tsx, src/features/settings-memory/AgentMemoryPanel.tsx, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# 用户人格/智能体人格/记忆升级：适配多智能体与 CLI 智能体

## 背景

用户反馈两处旧板块长期只服务 Codex 单引擎：① 人格市场（用户人格 / 智能体人格）只能写入全局 personalization → AGENTS.md，已创建智能体（Codex / 专家 / CLI 引擎）与 CLI 直连会话拿不到；② 记忆未升级到「智能体 + CLI 智能体」文件联动。

## 改动

- **用户人格**：`src/lib/user-personas.mjs` 新增 `userProfilePrompt(personalization)`（称呼 / 助手名 / 职业 / 场景 / 自述 / 兴趣 / 习惯 / 风格 / 语气 / 自定义指令，≤900 字）。CLI 通路 `cli-sessions.ts` 每轮读个性化并把 `userProfilePrompt` + `personalNormsPrompt` 传入 `buildCliSharedContext`（新段放最前，保 Windows 3.2k 共享预算）；Codex 引擎继续走 AGENTS.md。
- **智能体人格**：`agent-presets.mjs` 预设新增 `soulSlug` / `persona`（上限 8000），`agentPresetSoulBlock` 拼进 `agentPresetEngineInstruction` 与 `agentPresetPersonaPrompt`；`agent-presets.ts` 保存保留人格并新增 `updateAgentPresetSoul`；`skillhub-souls.ts` 的 `apply / reset / current` 支持 `agentId` 作用域（全局 or 某智能体）；`soul-market:apply/current` IPC 加可选 `agentId`（manifest + gen:ipc）；`SoulMarketSection` 顶部新增「应用对象」切换条（全局 Codex / 各智能体，含 CLI / 专家标签）。
- **注入面**：桌面 Codex 智能体会话 `send.tsx` 实时从预设目录补全 persona 再调 `taskAgentInstruction`；`task-agent-store.mjs` 绑定保留 persona；飞书 / 群聊走既有 `agentPreset*(preset)` 自动带上；CLI 会话每轮从预设实时取 `agentPresetPersonaPrompt` 覆盖 rolePrompt。
- **记忆**：`cli-shared-context.ts` 新增 `userProfile / agentMemory / recall` 三段；`cli-sessions.ts` 注入 `readAgentFilesInjection`（智能体个人文件 + MEMORY 自动沉淀）与 `memoryLayers.searchMemoryIndex`（按本轮文本），回合结束 `appendAgentMemoryDigest` 写回 `agents/<id>/files/MEMORY.md`；桌面智能体新会话首条消息带 `agentFilesInjection`；`memory-index.mjs` 新增 `user` 层（`splitUserEntries`、userChars），`memory-layers.ts` 重建索引纳入 USER.md、查询时按 userChars 新鲜度重建，`memory:recall` / `delegate-memory` kinds 加 `user`；记忆设置页新增「智能体记忆」卡片 + `AgentMemoryPanel`（按智能体列文件 / MEMORY 字节 / 自动沉淀条数，打开文件工作台）。
- **巡检与文案**：`HelpDialog`（设置总览）、新手教程 `newbie-guide/sections.tsx`（个性化 / 人格市场）同步为多智能体 + CLI 说明；`UserPersonaPanel` 副标题更新；`docs/AGENT-CONFIG-LINKAGE.md` 增第 7 章（改动 + 板块巡检表）。
- **测试**：`tests/agent-files-and-teams.test.mjs` 新增多智能体 + CLI 适配用例（userProfilePrompt / 预设人格 / 各注入点 / 记忆面板接线）；`tests/memory-index.test.mjs` 新增 USER.md 进索引用例并同步 kinds 断言；`tests/task-agent-switcher.test.mjs` 同步 send 注入断言。

## 验证

- `npm run build` 通过。
- 单测：`agent-files-and-teams` 9/9、`memory-index` 10/10、`agent-presets` / `agent-bots` / `cli-session-prompt` / `task-agent-switcher` 合计全部通过。
- `npm run check` 全链通过（曾报 `11x-newbie-guide` 一条红：人格市场步骤缺「下一个新会话」关键词，文案已改回并 70/70）。

## 后续

- 桌面 Codex 智能体回合结束「回写」MEMORY.md（现在只有飞书 / 群聊 / CLI 写回；桌面侧有项目日志捕获）。
- 飞书入站若未来有非 AGENTS.md 会话，再补 `userProfilePrompt`。
