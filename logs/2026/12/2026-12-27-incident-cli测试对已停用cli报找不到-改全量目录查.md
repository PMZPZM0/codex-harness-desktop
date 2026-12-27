---
id: 2026-12-27-incident-cli测试对已停用cli报找不到-改全量目录查
date: 2026-12-27
kind: incident
area: cli
title: CLI测试对已停用CLI报找不到-改全量目录查
tags: [cli, hermes, test, ux]
commits: []
files: []
importance: normal
---

# CLI测试对已停用CLI报找不到-改全量目录查

# CLI 智能体「测试」对已停用的 CLI 报「找不到这个可用的 CLI 智能体」

## 现象
用户截图：Hermes Agent 卡片显示「已安装 · v1.1.1」，弹窗标题却写「已停用」，点「测试」toast 报
`[Hermes Agent] 测试失败 —— 找不到这个可用的 CLI 智能体（可能已被删除或停用）`。卡片明明在眼前。

## 根因
1. 本机 `userData/cli-agents.json` 存了 `{"id":"builtin-hermes-agent","enabled":false}`（用户在本轮操作中把它关掉了），
   读出来 `enabled:false`。
2. `electron/cli-test.ts` 用 `readUsableCliAgents()` 查条目（只含启用项）⇒ 停用的 CLI 被当成「找不到」，
   文案还是「可能已被删除或停用」，与卡片状态互相矛盾。测试本身只是旁路发一条 hi，跟「能否被 @ 派活」无关。

## 改动
- `electron/cli-test.ts`：改用 `readCliAgents()`（全量目录，停用也能测）；真不存在才报
  「找不到这个 CLI 智能体（可能已被删除）—— 重新打开设置页刷新列表后再试」。
- `src/features/cli-agents/CliAgentsPanel.tsx`：测试结果区在 `!preview.enabled` 时补一行
  「该 CLI 当前处于「已停用」：测试只验证本机能不能回复；要在 @ 候选 / 派活里用，请在下方打开启用开关」；
  测试按钮 title 注明「停用状态也能测」。
- `scripts/guards/12ah-cli-agents/part-03.mjs` L1 断言同步（readCliAgents / 不含 readUsableCliAgents / 新文案）。
- 本机 `cli-agents.json` 移除 `enabled:false` 覆写（恢复默认启用），Hermes 立刻可用。

## 验证
`npm run build`、`npm run check` 全绿；`12ah` 311/311。
