---
id: 2027-01-01-change-宿主工具-agent-preset-save让智能体批量创建智能体codex-cli-引擎-身份
date: 2027-01-01
kind: change
area: agents
title: 宿主工具 agent_preset_save：让智能体批量创建智能体（Codex / CLI 引擎 + 身份 + 常用技能）
tags: [agent-presets, host-tool, batch, cli]
commits: []
files: [electron/agent-presets.ts, electron/features/dispatch-core.ts, electron/features/dispatch-rpc.ts, src/lib/agent-presets.mjs, src/features/app-state/parts/part08/01-seg.tsx, tests/agent-presets.test.mjs, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# 宿主工具 agent_preset_save：让智能体批量创建智能体（Codex / CLI 引擎 + 身份 + 常用技能）

## 背景

用户问「智能体可以批量创建吗，比如用户想让智能体帮忙批量创建智能体…引擎选默认也可以选 cli 智能体，还有智能体身份，技能那些」。
原状：只有 `subagent_save`（子智能体）/ `expert_save`（专家团）；「已创建的智能体」没有模型侧工具与批量接口；预设无技能字段。

## 改动

- 新宿主工具 `agent_preset_save`：`agents` 1~20 条，字段 name / description / type(codex|expert|cli) / engine(codex 或 CLI 引擎 id) / expertSource / persona / files（个人文件正文）/ skills（常用技能）；经 `harness_tools` 网关可达，渲染层网关描述已列名字（守卫 11i）。
- `electron/agent-presets.ts`：抽 `upsertPresetInList`（单条与批量共用校验/构造）；新增 `saveAgentPresetsBatch`（一次读写、逐条校验、同 name+type 默认 upsert、失败不中断）、`applyAgentPresetExtras`（files 覆盖 + skills 写 AGENTS.md 常用技能段，拒覆盖 CONTACTS.md）、`availableAgentSkillNames`（全局 skills + 插件技能）。
- `src/lib/agent-presets.mjs`：`AGENT_PRESET_BATCH_MAX`、`normalizeAgentSkillNames`、`upsertAgentSkillsSection`（追加/原位替换/清空删段，幂等）。
- 测试：`tests/agent-presets.test.mjs` 新增常用技能段与工具接线用例；棘轮 dispatch-core 1083→1119 / dispatch-rpc 1110→1133；`docs/AGENT-CONFIG-LINKAGE.md` 补 §7.8。

## 验证

- `npm run build` 通过；`agent-presets` 9/9；`npm run check` 预检通过（exit=0）。
- ElectronHarness 真机调用 `agent_preset_save`：codex 型（persona/files/skills）与 cli 型（engine=builtin-claude-code）创建成功；坏引擎条目逐条报因不拖累其余；同参数重发新建 0 更新 2；落盘 agent-presets.json + 6 文件 + SOUL/PROFILE 覆盖 + AGENTS.md 常用技能段。
