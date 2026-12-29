---
id: 2026-12-29-change-项目协同个人项目可视化看板git时间线ai维护与审查标记
date: 2026-12-29
kind: change
area: project-hub
title: 项目协同个人项目可视化看板Git时间线AI维护与审查标记
tags: [project-hub, board, timeline, git]
commits: []
files: [src/lib/project-timeline.mjs, electron/project-hub-timeline.ts, src/features/settings-project-hub/MyBoardPanel.tsx, src/features/settings-project-hub/tabs.ts, src/features/settings-project-hub/ProjectHubSettingsSection.tsx, src/lib/project-hub.d.mts, electron/project-hub-core.ts, electron/project-hub-agent-schemas.ts, tests/project-timeline.test.mjs, scripts/guards/12cl-project-hub.mjs]
importance: normal
---

# 项目协同个人项目可视化看板Git时间线AI维护与审查标记

## 12-30 项目协同新增「个人看板」（个人项目可视化看板）

- 页签：`settings-project-hub/tabs.ts` 新增 `myboard`「个人看板」；`MyBoardPanel.tsx` 按当前项目调 `projecthub:timeline`；在个人看板页切换项目时不再回总览，而是就地按新项目重新拉取（其余页签保持旧行为）。
- 纯规则层 `src/lib/project-timeline.mjs`（+ `.d.mts`）：`parseGitLog`（`@@C@@` 头 + 文件行）、`classifyCommitCategory`、`reviewReasonsForCommit`（修复/回滚、敏感路径 auth/security/.env/migration/锁文件/CI、文件 ≥6、WIP/TODO/HOTFIX、显式要求审查）、`buildProjectTimeline`（Git 提交 + 开发记录 + AI 事件 + 待审提交合并；按天/开发者汇总；AI 摘要优先 + 自动兜底；审查标记可覆写 needs_review/reviewed/ignored；`TIMELINE_EMPTY_GIT_HINT = "暂无 Git 提交记录"`）。
- 主进程 `electron/project-hub-timeline.ts`：`resolveGitForProject`（`repo` 为本地路径或 `workspace` 有 `.git`）；`readGitCommits`（自带 git，`git log --name-only` 最近 200 条，空仓/无 HEAD 不算错）；`projectHubReadTimeline`（经快照取项目与数据，未关联/读不到 → 只出开发时间线 + 提示）；写操作 `projectHubTimelineUpsertEvent` / `projectHubTimelineSetSummary` / `projectHubTimelineMarkReview`（观察员只读、令牌需 `record.write`）；`runProjectTimelineTool` 文本摘要输出。
- 存储：`ProjectHubStore` / 快照新增 `timelineEvents` / `timelineSummaries` / `reviewMarks`（core 归一化 + 快照按可见项目裁剪；删除项目级联清理 ops.ts）。类型在 `src/lib/project-hub.d.mts`。
- IPC：`projecthub:timeline`（项目协同域 31→32；manifest 814 通道 / 131 域；registry/composition/gen:ipc 同步；vite-env 行数棘轮 1258→1259）。
- 智能体工具：`project_timeline`（`view` / `add_event` / `set_summary` / `mark_review`）加入 `project-hub-agent-schemas.ts`、`project-hub-agent.ts`、dispatch-rpc 名单；`project-conventions.ts` / `project-hub-context.ts` / `project-hub-workspace.ts` 指令写明 AI 持续维护时间轴（归类/每日摘要/审查标记）；gen-capability-skill 的 projecthub 描述同步。
- 页面：顶部项目/仓库状态（已关联 Git / 未关联）、统计芯片、无仓库/无提交提示（含「暂无 Git 提交记录」）、需审查区块（highlight）、按天（AI 摘要/自动汇总 + 每日块）→ 开发者（AI/自动摘要、需审查计数）→ 条目（kind/分类/标题/短 hash/审查标记/文件摘要/详情/时间）；「刷新」按钮；项目设置「主体来源」字段提示本地仓库路径也支持。
- 样式：`74-project-hub.css` 追加 `.phub-board*` / `.phub-review-*`。
- 文档：`docs/PROJECT-HUB.md` 新增个人看板章节；README 能力行、FEATURE-INVENTORY 行更新。
- 守卫：`12cl-project-hub.mjs` 通道加 timeline、count 31→32、工具名单含 project_timeline，并新增 1 条个人看板断言（38→39，通过）。
- 单测：`tests/project-timeline.test.mjs` 6 条（分类/解析/启发式/统一时间线含标记覆写/无仓库/空仓与不可读）；全量 543/543。
- 验证：`npm run check` 通过（含 12cl 39/39、12cm 39/39、12aw 等）。
