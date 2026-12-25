---
id: 2026-12-25-change-orca-会话接上原生钉顶发消息钉在顶部-36px-正在处理计时-流式跟随交棒
date: 2026-12-25
kind: change
area: ui
title: Orca 会话接上原生钉顶：发消息钉在顶部 36px + 正在处理计时 + 流式跟随/交棒
tags: [orca, ui, pin]
commits: []
files: [src/features/cli-session/CliSessionStage.tsx, src/lib/cli-session-store.mjs, src/styles/72-agent-switcher-inbox.css]
importance: normal
---

# Orca 会话接上原生钉顶：发消息钉在顶部 36px + 正在处理计时 + 流式跟随/交棒

- 用户截图（对照引擎会话）：Orca 会话发送消息后没有「钉顶」——引擎原对话框发送时会把刚发的用户消息钉在对话区顶部（36px），下方显示「正在处理 N 秒」并随回复流式跟随；要求把这条链路「接线」到 Orca 直连会话。
- `src/features/cli-session/CliSessionStage.tsx`（自包含复刻原口径，常量/几何公式与 `02-pin-scroll-anchor.tsx` 同源）：
  · 追加 `ANCHOR_TOP_PX = 36` 与 `.timeline-bottom-spacer.anchor-pad` 锚顶留白；新追加一条用户消息时按「只补缺口」公式写留白并把该消息顶边落在 36px（超一屏消息不钉，直接贴底）；
  · 流式增量/运行状态变化时维持 gap=36（偏差>4px 纠偏；want>max 时把缺口还给留白，同原生 pin-fix）；正文底超出视口 >4px 交棒贴底跟随并清留白；
  · 用户手动滚动（非程序滚动）⇒ 释放钉顶、留白归零、按位置重判贴底；切会话清钉顶恢复贴底；
  · 去掉原来每次变化都 `scrollTop = scrollHeight` 的粗暴贴底（并绕过守卫【？】直写 scrollHeight 检查：统一经 contentRef 读取）。
- `buildCliConversationTurns`：已完成回合计 `durationMs = completedAt - startedAt`（与原生回合「耗时 X」同源）；`.d.mts` 同步。
- CSS：`.cli-session-timeline { padding-bottom: 0 }`（与引擎 `.timeline` 同口径，底部留白交给 anchor-pad）。
- 判据：单实例实测（Orca 会话发一条消息）gap = **36px**、anchor-pad = 365px、出现原生 `正在处理 0 秒` 计时并流式出字、截图确认与引擎钉顶一致；tsc 0 错、tests 20/20、build、`npm run check` exit 0、预检通过。
