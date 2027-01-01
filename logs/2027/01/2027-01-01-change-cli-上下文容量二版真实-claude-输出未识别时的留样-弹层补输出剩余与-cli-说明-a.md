---
id: 2027-01-01-change-cli-上下文容量二版真实-claude-输出未识别时的留样-弹层补输出剩余与-cli-说明-a
date: 2027-01-01
kind: change
area: agents
title: CLI 上下文容量二版：真实 Claude 输出未识别时的留样 + 弹层补输出/剩余与 CLI 说明 + assistant 顶层 usage 兜底
tags: [cli-session, token-usage, diagnostics, cli-usage]
commits: []
files: [electron/features/group-talk/04-cli.ts, src/lib/cli-usage.mjs, src/features/status/Status.tsx, src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx, tests/cli-usage.test.mjs, docs/AGENT-CONFIG-LINKAGE.md]
importance: normal
---

# CLI 上下文容量二版：真实 Claude 输出未识别时的留样 + 弹层补输出/剩余与 CLI 说明 + assistant 顶层 usage 兜底

## 现象

用户 15:08 截图：CLI 智能体（小小 / Claude Code）会话「哈喽」的上下文容量弹层仍显示「0.0万/105万（—%）· 已用 0%」，且弹层变简洁（压缩按钮没了）。

## 排查（证据）

- `boot-timing.json` 末条 `2027-01-01T07:03:45Z`（= 15:03:45 本地）> `dist` 构建时间 15:00:20 ⇒ 用户跑的是新主进程 + 新渲染层（编译产物 `dist-electron/cli-sessions.js` / `04-cli.js` 已含 tokenUsage/feedUsage 代码）。
- `cli-sessions/a3b55175-….json`（15:05:06 mtime，8 条消息，assistant 带 tools/durationMs）**无 `tokenUsage` 键** ⇒ 新主进程下真实 Claude Code 2.1.358 输出未被现有 `assistant.message.usage` 分支认到。
- 本机 `~/.claude/projects/D----/31790a06….jsonl`（同一轮）确认：Claude Code 2.1.358 的 API 响应 `message.usage` 是 Anthropic 标准形状（input_tokens 23042/23401、cache_* 0、output_tokens 29/932），但这是转录格式，不等于 `--print --output-format stream-json` 的 stdout 事件形状。
- 本机开发沙箱拒绝执行 `claude.exe`（bash/PowerShell/Node 均 EPERM 或「拒绝访问」）⇒ 无法在会话内直接拿真实 stdout 复跑。

## 本轮改动

- `src/lib/cli-usage.mjs`：`assistant` 分支认 `message.usage` 或顶层 `usage`，认不到不再提前 `return null`（继续走通用拾取）。
- `electron/features/group-talk/04-cli.ts`：`runTalkCliDirect` 结束时若仍未认到 usage 且有 stdout ⇒ 原始 stdout（截断 200KB）落到 `<userData>/cli-usage-miss-<cliId>.log`（每 CLI 一个文件、覆盖写、失败静默）。用于用户再跑一轮后对着真实事件行修解析器。
- 弹层（`Status.tsx` + `composer-form.tsx`）：`ContextUsageBadge` 加 `cliSession?: boolean`；CLI 会话有 `last` 时补「输出」「剩余」两格 + 按钮区补说明「本会话由本机 CLI 智能体直接执行：数字取自 CLI 本轮返回的 token 统计；上下文压缩由 CLI 自己完成（不提供引擎压缩按钮）」。
- 测试：`tests/cli-usage.test.mjs` 补 assistant 顶层 usage 用例与留样/弹层断言（6/6）。

## 验证

`npm run build` 通过；`tests/cli-usage.test.mjs` 6/6；`npm run check` exit=0（0 红）。

## 未决

真实 Claude Code stream-json 的 usage 所在字段待 `cli-usage-miss-builtin-claude-code.log` 落盘后确认（用户重启应用、在「小小」会话再发一条消息即会生成；若该轮成功出数字则留样不生成）。
