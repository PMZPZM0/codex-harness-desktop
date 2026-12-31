---
id: 2026-12-31-change-memory-recall-补-lessons-检索-修中英混合分词体检长期记忆误报
date: 2026-12-31
kind: change
area: memory
title: memory_recall 补 lessons 检索 + 修中英混合分词（体检长期记忆误报）
tags: [memory, recall, bugfix]
commits: []
files: [src/lib/lessons-recall.mjs, electron/features/memory-ipc.ts, electron/memory/atoms-select.ts, tests/memory-lessons-recall.test.mjs]
importance: normal
---

# memory_recall 补 lessons 检索 + 修中英混合分词（体检长期记忆误报）

# 体检「长期记忆检索 异常」排查：不是数据丢失，是 lessons 层不在 memory_recall 检索范围（已补上）

## 现象（12-31 09:55 体检会话，cwd D:\多开，deepseek-v4.1-flash）
- 体检报告里「长期记忆检索 ❌ 异常 — 已有记录无法检索命中」。
- 该会话实测：`memory_recall {"query":"apkstart"}` / `{"query":"命令框"}` / `{"query":"apkstart你可以用了吗"}` 均返回「没有找到相关记忆」；同时它读到 `D:\多开\.codex-harness\memory\lessons\pitfalls.md` 里确有记录。

## 根因（两条）
1. **口径割裂**：项目「长期记忆」有两块——
   - lessons 层（`<ws>/.codex-harness/memory/lessons/pitfalls.md`，自动沉淀的坑/纪律，**每轮经 Harness 常驻记忆注入**）——确实有记录；
   - 正式记忆库：memory-fabric（project/session/team）+ 原子记忆（`<ws>/.codex-harness/memory/atoms/`）+ 旧碎片池（memory:recall）；
   `memory_recall`（渲染层工具 → `memory:role-context` → buildContext；兜底 `memory:recall`）**只查后者、不查 lessons** ⇒ `D:\多开` 的 project/archive 为空、无 fabric/atoms 条目 ⇒ 永远 0 命中。
2. **分词把英文词切碎**（修 lessons 检索时发现）：`atoms-select.tokenize` 对含中文的整块（如「你看看apkstart你可以用了吗」）只做 bigram，英文词 apkstart 被切成「看a/ka/ap…」之类 ⇒ 即使 lessons 进了检索，查 `apkstart` 也 0 命中。

## 修复
1. `src/lib/lessons-recall.mjs`（新，纯函数 + `.d.mts`）：
   - `tokenizeForRecall`：中文 2 字滑窗 + 英文/数字整词（≥3，去停用词），且**混合块里先拆出英文 run**；
   - `pickLessonsHits(raw, query, maxLines=6, maxChars=1200)`：按行命中（含 bigram）取前 6 行，返回「## 纪律与坑（项目 lessons，按查询命中；每轮也会常驻注入）」段；无命中/空 query 返回空串。
2. `electron/features/memory-ipc.ts`：`memory:role-context`（在 buildContext 之后）与 `memory:recall`（旧池）都追加 lessons 命中段（读 `<ws>/.codex-harness/memory/lessons/*.md` 走 `memoryLayers.readLessons`）；原 fabric 段不动、counts 不动。
3. `electron/memory/atoms-select.ts`：tokenize 同改（混合块拆英文 run）——与 lessons-recall 口径一致，fabric/atoms 检索对中英混排条目同样受益。
4. 新增单测 `tests/memory-lessons-recall.test.mjs`：中文/英文/混合命中、空 query/无命中、role-context 与 memory:recall 两处接线。

## 验证
- 用真实 `D:\多开\.codex-harness\memory\lessons\pitfalls.md`：`apkstart` → 命中「可以了，你看看apkstart你可以用了吗」；`命令框` → 命中「我电脑一直闪命令框」。
- `npm run build` 通过；单测 557/557（+3）；`npm run check` 全绿；11l 80/80。

## 备注
- 数据没丢、检索实现没坏；改的是「memory_recall 能搜到 lessons」+ 分词。需完全退出应用重开生效。
- 截图另一项「ApkStart 网关异常（未知工具 apkstart）」是另一回事：`harness_tools` 描述里列了 apkstart / husk / openmaic / laya_judge，但 dispatchMcpTools 主进程清单里没有这些注册（描述与清单漂移），与记忆无关，未在本轮处理。
