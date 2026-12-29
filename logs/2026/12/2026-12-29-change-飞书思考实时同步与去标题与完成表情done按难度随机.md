---
id: 2026-12-29-change-飞书思考实时同步与去标题与完成表情done按难度随机
date: 2026-12-29
kind: change
area: channels
title: 飞书思考实时同步与去标题与完成表情DONE按难度随机
tags: [feishu, card, reaction]
commits: []
files: [electron/bot-stream.ts, electron/features/im-gateways.ts, electron/feishu-gateway.ts, src/lib/feishu-stream-card.mjs, scripts/guards/12aw-channel-parity.mjs]
importance: normal
---

# 飞书思考实时同步与去标题与完成表情DONE按难度随机

feishu：思考实时同步 + 去掉卡片 Codex Harness 标题 + 完成表情 DONE（按难度随机）

用户诉求（12-29 晚）：
1. 思考输出实时同步给飞书，不要「一下就跑完了」；补充指令：过程大折叠仍默认折叠。
2. 消息上方不要显示「Codex Harness」。
3. 回复完成后消息下的表情换成 DONE，并按任务难度随机飞书表情。

实现：
- 实时思考（折叠保持默认）：`BotStreamSession` 构造即 `scheduleFlush()`（turn/started 立刻建卡显示正在思考）；
  补齐 `item/reasoning/summaryPartAdded` 与 `delta ?? text ?? part.text`；`item/started` reasoning 立刻切回 thinking 阶段刷状态；
  多段思考摘要之间加空行；飞书卡片节流 700→350ms；运行中的命令步骤附输出尾行。
- 折叠收起时也看得到实时思考：`feishuCardStatusText(phase, { running, stopped, elapsedMs, process })` 在 thinking 阶段
  把最新一行思考摘要（末 80 字）以引用块附在状态行下；im-gateways 传入 `parts.process`。
- 去标题：`buildFeishuStreamingCard` 默认 title=""，不传 title 不生成 `header`；`createStreamingCard` 不再回退
  `this.botName || "Codex Harness"`。（飞书会话里发送者名称属于飞书应用配置，不在本仓控制范围。）
- 完成表情：`FEISHU_DONE_REACTIONS`（easy: [DONE]；normal: DONE×2+THUMBSUP/SMILE/OK；
  hard: DONE×2+MUSCLE/APPLAUSE/HEART/FIREWORKS/PARTY）、`feishuCardDifficulty`（工具步数/思考长度/答复长度/耗时）、
  `pickFeishuDoneReaction(parts, random)`；sink `reactDone` 收尾与纯文本降级都按 parts 计算表情，失败仅记日志。
- 守卫/测试：12aw ⑭⑮⑰ 更新 + 新增 ⑱（共 63 项）；tests/feishu-stream-card 10 项；全量测试 527/527；check 通过。

产物：dist-electron/bot-stream.js、features/im-gateways.js、feishu-gateway.js 已重建（20:17）；需完全退出重启桌面端生效。
