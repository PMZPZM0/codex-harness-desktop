---
id: 2027-01-01-change-cli-弹层输出改为直接显示-token-数394-token不再折算百分比成-0
date: 2027-01-01
kind: change
area: agents
title: CLI 弹层「输出」改为直接显示 token 数（394 Token），不再折算百分比成 0%
tags: [cli, context-window, status, ui]
commits: []
files: [src/features/status/Status.tsx, tests/cli-usage.test.mjs]
importance: normal
---

# CLI 弹层「输出」改为直接显示 token 数（394 Token），不再折算百分比成 0%

## 结论

弹层「输出 0%」不是输出为 0，而是把输出 token 折算成了占窗口百分比：last 输出 394 / 1,000,000 = 0.039% → 保留一位小数四舍五入成 0.0% → 显示 0%（10 万级窗口尚可，1M 窗口下几乎恒为 0，用户反馈「为啥是百分比，没看懂」）。

## 改动

- `src/features/status/Status.tsx`：CLI 会话弹层的「输出」格改为直接显示 token 数（如 `394 Token`），不再折算百分比；`rows` 支持 `text` 覆盖默认 `value%`（其它格仍为百分比：已用 / 本轮累计 / 剩余）。
- `tests/cli-usage.test.mjs`：补输出格文本形态与渲染断言。

## 验证

- 单测 17/17；`npm run build` 通过；`npm run check` exit=0。
- 真机 ElectronHarness 隔离 profile 3/3（用户 22:05 截图真实数字：已用 2.2% / 输出 394 Token / 本轮累计 8.4% / 剩余 97.8% / 本轮缓存命中率 89.2% / 会话累计命中率 67.2% / 缓存输入 18,893 / 21,174）。
