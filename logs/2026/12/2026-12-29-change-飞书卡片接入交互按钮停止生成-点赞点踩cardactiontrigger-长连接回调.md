---
id: 2026-12-29-change-飞书卡片接入交互按钮停止生成-点赞点踩cardactiontrigger-长连接回调
date: 2026-12-29
kind: change
area: channel
title: 飞书卡片接入交互按钮：停止生成 + 点赞/点踩（card.action.trigger 长连接回调）
tags: [feishu, channel, ui]
commits: []
files: [src/lib/feishu-stream-card.mjs, src/lib/feishu-stream-card.d.mts, electron/bot-stream.ts, electron/feishu-gateway.ts, electron/features/im-gateways.ts, tests/feishu-stream-card.test.mjs, scripts/guards/12aw-channel-parity.mjs]
importance: normal
---

# 飞书卡片接入交互按钮：停止生成 + 点赞/点踩（card.action.trigger 长连接回调）

飞书回复卡片接入交互按钮（12-29，用户「继续，接一下」= 接上一轮遗留的「👍 点赞 / 👎 点踩」与「停止生成」卡片回调）。

## 改动

- `src/lib/feishu-stream-card.mjs`：卡片 JSON 2.0 末尾新增按钮行 `actions_row`（`column_set`，tag=button 放 `behaviors:[{type:"callback",value:{action,threadId}}]`，SDK 只支持对象回传）：
  - 流式中：`⏹ 停止生成`（`feishu_stop`）+ `👍 有帮助` / `👎 没帮助`（`feishu_feedback`, kind=up/down）；未带 threadId 时不给停止键；
  - `feishuCardStatusText` 新增 `stopped` 选项（⏹ **已停止生成** · 用时 N 秒），`feishuCardAnswerText` 空正文在 stopped 时给「（已手动停止生成，这一轮没有产出正文）」；新增 `FEISHU_CARD_ELEMENT_ACTIONS` / `FEISHU_CARD_ACTION_STOP` / `FEISHU_CARD_ACTION_FEEDBACK` / `feishuCardActionsRow()`。
- `electron/bot-stream.ts`：`BotStreamSession.markStopRequested()`；用户停止后 `turn/interrupted|aborted` 走「（已手动停止生成，以上是已产出的部分内容。）」而非「没有正常跑完」；`BotStreamParts.stopped` 随 replaceParts / finalizeParts 传给 sink；`doReplace` 的去重 key 纳入 phase。
- `electron/feishu-gateway.ts`：EventDispatcher 注册 `card.action.trigger`（长连接回调，3 秒内返回 toast），抽出可测方法 `handleCardActionEvent`；`createStreamingCard(chatId, title?, threadId?)` 把 threadId 写进按钮 value；新增 `updateCardElement`（CardKit `cardElement.update`）；`cardElementIds` 补 actions。
- `electron/features/im-gateways.ts`：`feishuStreamSink(chatId, threadId)`；`handleFeishuCardAction`：停止 → 找 `engineActiveTurnIds` 中该 thread 的 turnId → `markStopRequested()` → `turn/interrupt`（带 turnId；报 `but found X` 按 X 重试一次）；反馈 → 追加 `userData/feishu-feedback.jsonl` + channelLog；收尾 `swapActionsAfterFinish` 用 `updateCardElement` 把按钮行换成仅反馈；`stopped` 透传状态条与正文。
- 测试 +2（卡片按钮行/收尾去停止键/回调 value 结构、已停止文案）；12aw 守卫新增 ⑮ 5 条（共 49）、更新 ⑭ 状态条断言；07 守卫【38】通过。

## 判据

- 构建产物实测：`createStreamingCard` 发出的卡片 JSON 含 `actions_row` 3 列，停止按钮 value `{"action":"feishu_stop","threadId":"thr_9"}`；`updateCardElement` 调 `cardElement.update`（sequence 递增）。
- 网关 `handleCardActionEvent` 运行时：解析 operator/action.value/context，对象与字符串化 JSON 都能取到 action/threadId/kind，返回 `{toast}`。
- `npm run build` 通过；`npm test` 523/523；`npm run check` EXIT=0（0 ✗）；12aw 49/49。

## 使用前提（部署注意）

飞书侧需在应用「开发者后台 → 事件与回调 → 回调配置」把订阅方式设为「使用长连接接收回调」并添加回调 `card.action.trigger`（建议新版），再发布应用版本；否则点按钮会报 200340（原文已写明）。卡片回调有效期 30 天、可更新期 14 天（官方限制）；飞书已生成的老卡片没有按钮行，新回复才有。
