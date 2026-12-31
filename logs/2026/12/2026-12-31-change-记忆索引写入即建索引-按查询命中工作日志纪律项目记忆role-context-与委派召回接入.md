---
id: 2026-12-31-change-记忆索引写入即建索引-按查询命中工作日志纪律项目记忆role-context-与委派召回接入
date: 2026-12-31
kind: change
area: memory
title: 记忆索引：写入即建索引 + 按查询命中（工作日志/纪律/项目记忆），role-context 与委派召回接入
tags: [memory, index, recall]
commits: []
files: [src/lib/memory-index.mjs, src/lib/memory-index.d.mts, electron/memory-layers.ts, electron/features/memory-ipc.ts, electron/delegate-memory.ts, electron/features/dispatch-core.ts, src/features/app-state/parts/part08/02-seg/send.tsx, tests/memory-index.test.mjs]
importance: normal
---

# 记忆索引：写入即建索引 + 按查询命中（工作日志/纪律/项目记忆），role-context 与委派召回接入

## 背景

用户令（12-31）：「记忆自动召回功能参考 QwenPaw 的记忆召回，存工作日志和记忆都要加索引，方便智能体快速搜」。

现状：工作日志（`logs/YYYY-MM-DD.md`）只按最近 N 天注入，更早日志没有任何检索手段；lessons 每次按 query 扫全文；`memory_recall` 查不到历史工作日志。QwenPaw 的记忆召回是「文件目录 + 关键词倒排索引」：写入时登记条目与词表，检索先查索引再读命中条目。

## 改动

1. **新增 `src/lib/memory-index.mjs`（+ `.d.mts`，纯函数零依赖）**
   - 切分：`splitLogEntries`（`## HH:MM` 分段）、`splitLessonEntries`（按行去头部/引用）、`splitBlockEntries`（长文按段落）；条目 `{id, kind, date, file, anchor, text}`，单条 ≤400 字。
   - `buildMemoryIndex({logs, lessons, project, background})` → `{version, builtAt, entries, keywords}`（关键词倒排 `token → [entryId]`，复用 `lessons-recall` 分词：中文 bigram + 英文整词；每条最多 120 个关键词）。
   - `searchMemoryIndex(index, query, {limit=6, maxChars=1000, kinds})` → 命中条目按「命中词数 × 类型权重 + 原文整串命中加分」排序（同分新日期在前），返回「## 相关记忆（按本轮问题命中记忆索引，供参考）」段；空 query/无命中返回空串。
   - `pickIndexEntries` 按 id 取来源。

2. **`electron/memory-layers.ts`（唯一 IO 实现）**
   - `rebuildMemoryIndex(workspace)`：读 logs/ + lessons/*.md + project/ + background/ → 写 `<ws>/.codex-harness/memory/index/memory-index.json`（tmp + rename 原子落盘）。
   - `searchMemoryIndex(ws, query)`：先读索引文件，缺失/损坏自动重建再查（老项目不需手动建）。
   - **写入即建索引**：`appendLog` / `writeProject` / `writeBackground` / `writeLessons` / `appendLesson` / `forgetLessons` / `tidyLessons` / `distill` / `distillRollup` 末尾统一 `reindexQuiet(workspace)`（失败不影响写入本身）。

3. **自动召回 / 智能体快速搜接线**
   - `memory:role-context`：在 fabric 段 + lessons 命中段之后追加 `recallIndexLines(ws, query)` 索引命中段（每轮 send 路径与 `memory_recall` 工具主路都走它）。
   - `delegate-memory`（子智能体 / 专家 / 团成员）：L3 召回段补 lessons 命中 + 索引命中，与主会话同口径。
   - `memory:layers:context` / preload：新增第 4 参 `query`（manifest `invokeArgs` → `gen:ipc` 重生成 preload/vite-env），渲染层 `readMemoryContext` 传本轮消息前 400 字，让 `context()` 的 atoms 召回（原设计）真正拿到 query。
   - ⛔ `memory:recall` 不再追加索引命中：同轮 send 同时调 role-context 与 memory:recall，两处都加会重复注入（lessons 命中仍保留原口径）。
   - `memory_recall` 工具描述（`dispatch-core.ts` / `01-seg.tsx`）补「检索范围含记忆索引：历史工作日志 / 纪律与坑 / 项目记忆与背景」。

4. **验证**
   - 新单测 `tests/memory-index.test.mjs`（6 组）：切分、倒排、中文/英文/中英混合命中、排序与 limit/maxChars/kinds、空结果、接线断言。
   - 编译产物端到端实测（临时 workspace 复制 D:\多开 记忆目录）：`appendLog` + `appendLesson` 后自动生成 `index/memory-index.json`（21 条目 / 487 关键词 / 28KB）；查「apkstart 命令框」命中 lessons + 日志；查「GoldTrendEA 桌面导出」命中历史日志；查「量子力学超导」返回空串。
   - `npm run build` 通过；单测 563/563；`npm run check` 全绿（09 棘轮 dispatch-core 1082→1083）。
   - 未改推理档位、1M 上下文窗口；索引文件在记忆目录下，不参与注入预算（四层 + logs = total 不变）。
