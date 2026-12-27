---
id: 2026-12-27-incident-hermes回复tui转录与followups围栏被ndjson误判-切stream-json
date: 2026-12-27
kind: incident
area: cli
title: Hermes回复TUI转录与followups围栏被NDJSON误判-切stream-json
tags: [cli, hermes, stream-json, bugfix]
commits: []
files: []
importance: normal
---

# Hermes回复TUI转录与followups围栏被NDJSON误判-切stream-json

# Hermes 回复是 TUI 转录 + followups 围栏被 NDJSON 误判成数组首项

## 现象
用户截图（CLI 直连会话对 Hermes 发「你好」）：
1. 正文流式上屏的是 `Query: 【Codex Harness 共享库…】…`（整段提示词回显 + 暗色思考 + 边框 + 页脚）；
2. 最终落盘的助手消息只剩「列出当前目录内容」。

## 根因
- `hermes chat -q` 默认文本输出是**TUI 转录**：`Query: <整段提示词>` 回显、ANSI 着色思考、边框 `╭ Hermes`、
  `Resume this session with:` / `Session:` / `Duration:` / `Messages:` 页脚。应用把它原样当正文流式上屏。
- 真实模型答复（Hermes state.db 实测）是正常中文介绍 + 末尾 `followups` 围栏：
  `[\"列出当前目录内容\", \"看看共享技能有哪些\", \"帮我做代码审查\"]`。
  `unwrapCliStdout` 逐行 `tryJson`：命中这行合法 JSON 数组 ⇒ 把整段纯文本当 NDJSON 事件流，
  `pickText` 取数组首项 ⇒ 整条答复被替换成「列出当前目录内容」。

## 改动
- `src/lib/cli-command.mjs` `applyStructuredCliOutput`：hermes 模板（`hermes chat …`）自动补
  `--format stream-json`（`hermes chat --help` 官方参数：JSONL 事件流、隐含 --quiet、禁 TUI），幂等。
  实测事件：`system/init` → `text`（**增量块**逐 token）→ `tool_use`（`tool_call_id`）→ `tool_result`
  （`tool_call_id` + `is_error`）→ `result`（最终汇总在 `text` 字段）。
- `src/lib/cli-tool-parse.mjs`：`structuredAnswerOf` 认 Hermes `type:text` 增量块与 `result.text`；
  顶层 `tool_use`/`tool_result` 返回空串（已知事件、无正文，⛔ 防止回落 pickText 把工具 output 混进答复）；
  `toolSignalsFromJson` 兼容 `tool_call_id` 与 `is_error:true`；新增 `isAnswerDeltaEvent` 导出。
- `electron/features/group-talk/04-cli.ts`：结构化流里增量块直接追加（⛔ 不走累计全文/补空行逻辑）；
  `unwrapCliStdout` 的 NDJSON 判定改为**每一行非空文本都是 JSON** 才算事件流（修 followups 围栏误判）。
- 测试：`tests/cli-tool-parse.test.mjs`、`tests/cli-command-tier.test.mjs`、
  `tests/cli-answer-stream.test.mjs`（Hermes stream-json 夹具 + followups 围栏纯文本回归）；
  `scripts/guards/12ah-cli-agents/part-03.mjs` 新增 stream-json 断言，`EXPECTED_CHECKS` 311→312。

## 验证
真实 `hermes chat -q "你好" --format stream-json` 经编译产物 `runTalkCliDirect` 端到端：返回
`你好！有什么我可以帮你的吗？`，流式 delta 与最终正文一致、无 Query 回显。
全量单测 468/468，12ah 312/312，`npm run check` 全绿。
