---
id: 2026-11-30-change-阶段条收尾idle-不节流-done-用-eventthreadid-兜底
date: 2026-11-30
kind: change
area: remote
title: 阶段条收尾：idle 不节流 + done 用 eventThreadId 兜底
tags: [phasebar, terminal-phase, threadid-fallback]
commits: []
files: [electron/remote.ts, electron/features/boot.ts, scripts/guards/12bb-remote-events.mjs]
importance: high
---

# 阶段条收尾：idle 不节流 + done 用 eventThreadId 兜底

# 结论

手机端「答完顶部仍显示正在生成回复」的两个服务端收尾漏洞已修，页面侧（0.1.19 / r6）本就有 `setRunning(false) → applyPhase(null)`。

## 根因

1. `remote.ts` 的 `broadcastThreadEvent` 用 `kind:steps:endedAt` 做阶段节流。`idle` 的签名在两轮步数相同时完全一样（例如都跑 5 步），第二次的 idle 被当成重复吞掉。老页面只能靠这条 idle 收条，于是永久挂着「正在生成回复」。
2. `boot.ts` 处理 `turn/completed` 时用 `p?.threadId` 直接发 `done`，部分供应商事件不带 threadId；手机页按 `threadId !== currentThreadId` 过滤，done 被丢掉 ⇒ 阶段条不收。同分支其它事件也未兜底。

## 修法

- 结束态（idle / error）**不走变化节流**，每次都广播。
- `done` 与同批 think 统一改用 `const doneThreadId = String(p?.threadId ?? eventThreadId(p) ?? "")`，空值直接不发（旧实现发空 threadId 等于白发）。
- 守卫 12bb 新增 3 条：结束态不节流 / done 有 eventThreadId 兜底 / 页面 setRunning(false) 必须 applyPhase(null)。

## 边界

- 仅服务端收尾逻辑；页面与 APK 无需重打。桌面端需重启（新构建）才生效。
- 若事件轮询缓冲 dropped 导致 done 整段丢失，仍可能残留阶段条；本轮未做超时看门狗（长命令静默是合法状态，不宜按时间强收）。
