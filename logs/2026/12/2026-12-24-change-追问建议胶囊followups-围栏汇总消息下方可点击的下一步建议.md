---
id: 2026-12-24-change-追问建议胶囊followups-围栏汇总消息下方可点击的下一步建议
date: 2026-12-24
kind: change
area: ui
title: 追问建议胶囊（followups 围栏）：汇总消息下方可点击的下一步建议
tags: [ui, followup, chips]
commits: []
files: [src/lib/followup-suggestions.ts, src/features/followup/FollowupSuggestions.tsx, src/features/followup/index.ts, src/features/openui/index.ts, src/features/session-queue/ItemView.tsx, src/styles/71-followup-suggestions.css, src/styles.css, electron/developer-instructions.ts, tests/followup-suggestions.test.mjs]
importance: normal
---

# 追问建议胶囊（followups 围栏）：汇总消息下方可点击的下一步建议

背景：用户对照 WorkBuddy 截图（汇总消息下方一排圆角推荐追问胶囊，点击直接发下一条）问叫什么、能否加上。

结论：叫「追问建议 / 推荐追问胶囊（follow-up suggestion chips）」。本应用用轻量围栏契约实现，不另起模型调用：
- 解析层 `src/lib/followup-suggestions.ts`：识别独占一行的 ```followups（兼容 follow-ups / suggestions）围栏，内容为 JSON 字符串数组（非法 JSON 回退按行解析，去列表符号/引号），去重、每条截 80 字、最多 4 条；正文剔除围栏，未闭合围栏（流式）一并隐藏且不产出建议。
- 渲染层 `src/features/followup/FollowupSuggestions.tsx`（经 barrel 导出）：汇总消息下方竖排圆角胶囊 + ↗，回合结束（!turnActive）才展示；点击经 OpenUI 宿主动作桥 sendToAssistant → app.sendPrefilled 直接发为下一条用户消息，发送后整排禁用。样式 `src/styles/71-followup-suggestions.css`（主题变量，浅底描边）。
- 指令：`electron/developer-instructions.ts` 新增 FOLLOWUP_SUGGESTIONS_CONTRACT（精简常驻 + 完整版两处都注入），约束：收尾确有 2~3 个自然下一步才输出、每条 ≤20 字、最多 3 条、不复述、正文不解释围栏。
- 域间依赖走 barrel：`src/features/followup/index.ts`、`src/features/openui/index.ts`（修【130】深链违规）。

判据：tests/followup-suggestions.test.mjs 6/6；npm run build / npm run check exit 0；产物 CSS 含 followup-chip、dist-electron 指令 lean/full 均含 followups。
