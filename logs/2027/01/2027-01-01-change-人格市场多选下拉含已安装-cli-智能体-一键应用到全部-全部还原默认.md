---
id: 2027-01-01-change-人格市场多选下拉含已安装-cli-智能体-一键应用到全部-全部还原默认
date: 2027-01-01
kind: change
area: agents
title: 人格市场多选下拉：含已安装 CLI 智能体 + 一键应用到全部 + 全部还原默认
tags: [soul-market, persona, cli-agents, multi-select, ui]
commits: []
files: [src/features/soul-market/SoulMarketSection.tsx, src/styles/24-soul-market.css, src/lib/soul-targets.mjs, electron/skillhub-souls.ts, electron/cli-agents.ts, electron/cli-sessions.ts, electron/features/soul-market-ipc.ts, electron/ipc-channels.manifest.json, tests/agent-files-and-teams.test.mjs, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# 人格市场多选下拉：含已安装 CLI 智能体 + 一键应用到全部 + 全部还原默认

## 背景

用户令：① 人格市场的「应用对象」只有全局 + 已创建智能体预设，**没有已安装 CLI 智能体**，要同步展示；② 应用对象改成**下拉框**，且**支持多选**批量应用；③ 增加**一键应用到全部智能体**；④ 追加**全部还原默认人格**。

## 改动

- **已安装 CLI 智能体可承载人格**：`electron/cli-agents.ts` 的 `CliAgentDef` 加 `soulSlug` / `persona`；`normalizeCliAgent` 省略空值（避免 writeDoc 内置 diff 被恒写）；`writeDoc` 字段白名单加两键；新增 `updateCliAgentSoul(id, soul|null)`。`src/vite-env.d.ts` 的 `CliAgentEntry` 同步（棘轮 1277→1278）。
- **目标口径纯函数**：`src/lib/soul-targets.mjs`（`""`=全局、`agent:*`=预设、`cli:<id>`=已安装 CLI 智能体、`"*"`=全部；`soulTargetKindOf` / `cliIdOfSoulTarget` / `soulTargetLabel`）。
- **主进程**：`electron/skillhub-souls.ts` 三路分流（全局 / CLI / 预设共用 `writeSoulToTarget`）；新增 `expandSoulTargets`（`"*"` → 全局 + 全部预设 + 全部 CLI，由主进程展开）与 `applySkillHubSoulTargets`（内容只拉一次、逐目标写、部分失败返回 `applied[]`）。`soul-market:apply` 入参加 `agentIds?: string[]`（保留 `agentId` 兼容），返回带 `applied[]`；manifest + `gen:ipc` 同步。
- **CLI 会话生效**：`electron/cli-sessions.ts` —— 无预设的 CLI 直连会话把 `agentPresetSoulBlock(activeCli)` 每轮拼在角色提示词之后（改完下一轮生效）。
- **UI**：`src/features/soul-market/SoulMarketSection.tsx` + `src/styles/24-soul-market.css` —— 应用对象改多选下拉（portal + `placePopover`，`role=listbox aria-multiselectable`，分组：全局 / 已创建智能体 / 已安装 CLI 智能体，带已应用圆点；面板工具「全选（含全局）/ 全部智能体 / 清空」）；状态栏多选显示已选数与名单，按钮「恢复默认人格（所选）」+「全部还原默认」（`agentIds:["*"]`、slug=null）；预览弹窗底部「一键应用到全部智能体」（`["*"]`）+「应用到已选 N 个」。
- **测试/守卫**：`tests/agent-files-and-teams.test.mjs` 更新人格断言 + 新增 `soul-targets` 纯函数用例；`scripts/guards/12ah-cli-agents/part-02.mjs` 白名单断言同步（含 soulSlug/persona）；`09-structural.mjs` vite-env 棘轮 1278；`docs/AGENT-CONFIG-LINKAGE.md` 补 §7.6。

## 验证

- `npm run build` 通过；相关单测 51/51；`npm run check` 预检通过（exit=0）。
- ElectronHarness 真机截图确认：下拉列出「全局（Codex 主引擎）」+「已安装 CLI 智能体」4 个（Claude Code / Hermes Agent / QwenPaw / Qoder CLI）；点「全部智能体」摘要变「4 个智能体」；预览弹窗底部出现「一键应用到全部智能体」+「应用到已选 4 个」。
