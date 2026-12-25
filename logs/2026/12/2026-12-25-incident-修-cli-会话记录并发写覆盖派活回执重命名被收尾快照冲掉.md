---
id: 2026-12-25-incident-修-cli-会话记录并发写覆盖派活回执重命名被收尾快照冲掉
date: 2026-12-25
kind: incident
area: tools
title: 修 CLI 会话记录并发写覆盖（派活回执/重命名被收尾快照冲掉）
tags: [orca, concurrency, bugfix]
commits: []
files: [electron/session-record-merge.ts, electron/cli-sessions.ts, tests/session-record-merge.test.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# 修 CLI 会话记录并发写覆盖（派活回执/重命名被收尾快照冲掉）

- 来源：12-25 代码审查（dongming-code-review）high 项 —— `electron/cli-sessions.ts` 收尾写盘用开局内存快照整份覆盖，会冲掉本轮运行期间并发写入的派活回执 / 重命名（lost update）。
- 修法：
  · 新增纯函数模块 `electron/session-record-merge.ts`（`mergeSessionMessages`：把本轮新增消息按 id 去重追加到「最新磁盘记录」，叠加调用方显式 patch，不覆盖 latest 的其它字段、不改入参）。
  · `electron/cli-sessions.ts`：加每会话读-改-写串行锁 `withSessionLock` + `mutateSessionRecord` / `appendSessionMessages`（重读最新 → 合并 → 写回；记录已被删除时返回 null 不复活）；**开局已有记录的发送、收尾、异常失败、派活回执写回、重命名**全部改走它；新记录首写与早期两条失败路径（智能体不可用/未安装）仍直接写。
- 回归断言：
  · `tests/session-record-merge.test.mjs` 3/3（并发回执保留 + 顺序 用户→回执→本轮回复 + 并发改名保留 + patch 生效 + 不改进参；按 id 去重且空 id 丢弃；脏数据不崩）。
  · 守卫 `12ah-cli-agents.mjs` 新增「会话记录并发写保护」：要求存在 session-record-merge / withSessionLock / appendSessionMessages，且 `await writeRecord(record)` 仅 4 处（早期两条失败 + 新记录首写 + 丢弃分支）。
- 判据：tsc 双端 0 错；测试 23/23；`npm run build`、`npm run check` exit 0（0 ✗）；12ah 守卫该断言通过。
