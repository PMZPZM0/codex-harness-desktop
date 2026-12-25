---
id: 2026-12-25-incident-处理审查-low-两条收件箱唤醒校验-orca-会话钉顶判定抽纯函数历史首载不误钉
date: 2026-12-25
kind: incident
area: tools
title: 处理审查 low 两条：收件箱唤醒校验 Orca 会话；钉顶判定抽纯函数（历史首载不误钉）
tags: [orca, ui, bugfix]
commits: []
files: [electron/features/inbox-ipc.ts, src/lib/cli-session-store.mjs, src/features/cli-session/CliSessionStage.tsx, tests/cli-session-store.test.mjs, tests/inbox-core.test.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# 处理审查 low 两条：收件箱唤醒校验 Orca 会话；钉顶判定抽纯函数（历史首载不误钉）

- 来源：12-25 代码审查两条 low 建议，用户令一起处理。
- ① 收件箱唤醒 Orca 会话未校验目标：`wakeOrcaSession` 发出 `runCliSessionTurn` 后立即返回 `ok:true` —— `threadId` 指向不存在的 `cli-session:` 或所属智能体已停用/删除时，消息仍被标成「已唤醒」。
  修法：先 `readCliSession(sessionId)` 校验存档存在、`readUsableCliAgents()` 校验所属智能体仍可用，任一不满足返回 `{ok:false, error}`（收件箱记为未唤醒并保留原因），再判忙并启动。
- ② 钉顶判定边角：原判据 `prev.threadId === threadId && len === prev.len + 1 && last.role === "user"` 会把「打开只有一条用户消息的历史会话」（首挂载 prev len 0 → 1）误判为新发送而钉顶；同时**新会话首条发送**（组件首挂载时乐观消息已入 store）也会因 prevThreadId="" 被漏掉。
  修法：抽纯函数 `shouldPinCliAnchor({ prevThreadId, prevLen, threadId, len, lastRole, running })`（`cli-session-store.mjs` + `.d.mts`）：同会话追加一条用户消息 ⇒ 钉；或组件首挂载（prevThreadId 为空）且乐观态 `running=true`（= 刚新建会话的首条发送）⇒ 钉；打开历史会话（running=false）与切会话加载一律不钉。`CliSessionStage` 改用该函数，并把 `state.running` 加入消息钉顶 effect 依赖以覆盖新会话首条。
- 回归断言：
  · `tests/cli-session-store.test.mjs` 新增「钉顶判定」用例覆盖 8 种情形（追加钉 / 新会话首条钉 / 历史单条不钉 / 切会话不钉 / 助手消息不钉 / 运行态变化不重复钉 / 空参不钉）。
  · `tests/inbox-core.test.mjs` 接线断言新增 3 条（唤醒前 readCliSession 校验 + 两条错误文案）。
  · 守卫 12ah 新增一条同时覆盖两处修复。
- 判据：tsc 双端 0 错；测试 32/32；`npm run build`、`npm run check` exit 0（0 ✗）；12ah 新断言通过。
