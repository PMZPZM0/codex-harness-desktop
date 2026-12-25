---
id: 2026-12-25-incident-修切换器瞬态失败重置用户选中的-orca-智能体审查-medium-第-3-条
date: 2026-12-25
kind: incident
area: ui
title: 修切换器瞬态失败重置用户选中的 Orca 智能体（审查 medium 第 3 条）
tags: [orca, agent-switcher, bugfix]
commits: []
files: [src/lib/task-agent-store.mjs, src/features/agent-switcher/TaskAgentSwitcher.tsx, tests/task-agent-switcher.test.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# 修切换器瞬态失败重置用户选中的 Orca 智能体（审查 medium 第 3 条）

- 来源：12-25 代码审查 medium 第 3 条 —— 切换器目录拉取瞬态失败会把用户选中的 Orca 智能体重置为默认并持久化。
- 根因：`TaskAgentSwitcher.loadCatalog` 的 catch 里 `setClis([])` + finally `setLoaded(true)`；随后回落 effect 用空列表调 `fallbackAgent(active, [])` 判成「不可用」⇒ `setActiveTaskAgent(DEFAULT)` 写 localStorage 并弹「未安装或被停用」。
- 修法：
  · `src/lib/task-agent-store.mjs` 新增纯函数 `fallbackDecisionAfterCatalog({ loadOk, active, availableCli })`（`.d.mts` 同步）：loadOk=false（目录没成功加载）一律 `{fallback:false, reason:"catalog-unavailable"}`，只有成功加载且确实缺失/未安装才回落。
  · `TaskAgentSwitcher`：`loadCatalog` 成功才 `setClis(list)` + `setLoaded(true)`；catch 保留上次目录、不置 loaded（下次 `cli-agents-changed` 或刷新自动重试）；回落 effect 改用 `fallbackDecisionAfterCatalog`，且用 `loaded` 作为 loadOk。
- 回归断言：
  · `tests/task-agent-switcher.test.mjs` 新增「回落决策」用例 6 组场景（失败不清空、成功且缺失才回落、已安装保留、default 不回落）；同时把该文件里过期的接线断言（旧版 AppSelect / 当前智能体 / 当前会话保持不变，原本就红）更新为现实现（fallbackDecisionAfterCatalog / onHarnessEvent / setLoaded(true)），并加负向断言：loadCatalog 的 catch 块内不得出现 `setClis([])` 或 `setLoaded(true)`。共 6/6。
  · 守卫 12ah 新增一条同样语义的静态断言。
- 判据：tsc 双端 0 错；测试 31/31；`npm run build`、`npm run check` exit 0（0 ✗）；12ah 新断言通过。
