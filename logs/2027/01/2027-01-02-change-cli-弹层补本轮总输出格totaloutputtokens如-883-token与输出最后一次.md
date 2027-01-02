---
id: 2027-01-02-change-cli-弹层补本轮总输出格totaloutputtokens如-883-token与输出最后一次
date: 2027-01-02
kind: change
area: agents
title: CLI 弹层补「本轮总输出」格（total.outputTokens，如 883 Token），与「输出」（最后一次调用）分开
tags: [cli, context-window, status, ui]
commits: []
files: [src/features/status/Status.tsx, tests/cli-usage.test.mjs]
importance: normal
---

# CLI 弹层补「本轮总输出」格（total.outputTokens，如 883 Token），与「输出」（最后一次调用）分开

## 结论

用户要求补一格「本轮总输出 883 Token」：弹层原「输出」只显示最后一次模型调用的 outputTokens（394），多工具循环时一轮总输出要高得多（total.outputTokens = 883）。

## 改动

- `src/features/status/Status.tsx`：CLI 会话弹层在「本轮累计」之后新增「本轮总输出」格 —— 取 `totalUsage.outputTokens`，直接显示 token 数（如 `883 Token`）；仅 `!estimated` 且总输出与最后一次输出不同时显示（避免重复一格）；位置与「本轮累计」同排，网格变成 4 行 2 列（已用|输出 / 本轮累计|本轮总输出 / 剩余|本轮缓存命中率 / 会话累计命中率|缓存输入）。
- `tests/cli-usage.test.mjs`：补「本轮总输出」字段取值与文案断言。

## 验证

- 单测 17/17；`npm run build` 通过；`npm run check` exit=0。
- 真机 ElectronHarness 隔离 profile 4/4（用户 22:05 数字：已用 2.2% · 输出 394 Token · 本轮累计 8.4% · 本轮总输出 883 Token · 剩余 97.8% · 本轮缓存命中率 89.2% · 会话累计命中率 67.2% · 缓存输入 18,893 / 21,174），截图版式正常（4 行 2 列）。
