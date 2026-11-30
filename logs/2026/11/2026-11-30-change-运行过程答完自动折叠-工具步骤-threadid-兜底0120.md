---
id: 2026-11-30-change-运行过程答完自动折叠-工具步骤-threadid-兜底0120
date: 2026-11-30
kind: change
area: remote
title: 运行过程：答完自动折叠 + 工具步骤 threadId 兜底（0.1.20）
tags: [run-steps, auto-collapse, threadid-fallback]
commits: []
files: [electron/remote/web-page.ts, electron/features/boot.ts, scripts/guards/12bb-remote-events.mjs]
importance: high
---

# 运行过程：答完自动折叠 + 工具步骤 threadId 兜底（0.1.20）

# 结论

手机页两处运行过程问题已修（0.1.20）：

## 1. 答完不自动折叠

`foldRunSteps` 在 r4 重写后只更新标题、不再收拢，`done` 走完运行块仍全展开。现在：
- `foldRunSteps(box, suffix, collapse)` 增加 collapse 参数，回合结束与历史回放都自动折叠（`is-collapsed` + `aria-expanded=false`），点标题可再展开。
- 新增 `runContentCount(box)`：标题按钮在 DOM 里也是一步子节点，旧判断 `children.length >= 2` 会把「单段思考」当成多步留住。改为按内容节点计数，只有一条时整块删除。

## 2. 工具步骤看不到

`boot.ts` 转发 `kind:"step"` 用的是 `p.threadId`；工具类 item 偶发不带 threadId，手机页按会话过滤后整行丢掉。统一改用 `String(p?.threadId ?? eventThreadId(p) ?? "")` 兜底（命令完成分支同步处理），空值不发。

## 判据

- 守卫 12bb 新增 3 条：结束态不节流、done 用 eventThreadId、答完自动折叠 + 标题不算步数。
- `npm run check` 0 失败；`verify:runtime` PASS；`assembleHarnessRelease` 产出 versionCode 21 / 0.1.20。
- 未上真机；桌面端需重启，手机需装 0.1.20（静态壳内置页面）。
