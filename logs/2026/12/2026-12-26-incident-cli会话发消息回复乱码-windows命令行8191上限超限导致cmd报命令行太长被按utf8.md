---
id: 2026-12-26-incident-cli会话发消息回复乱码-windows命令行8191上限超限导致cmd报命令行太长被按utf8
date: 2026-12-26
kind: incident
area: cli
title: CLI会话发消息回复乱码-Windows命令行8191上限超限导致cmd报命令行太长被按UTF8误解码
tags: [cli, encoding, windows, cmd, prompt]
commits: []
files: [src/lib/cli-session-prompt.mjs, src/lib/cli-command.mjs, electron/cli-sessions.ts, electron/features/group-talk/04-cli.ts]
importance: normal
---

# CLI会话发消息回复乱码-Windows命令行8191上限超限导致cmd报命令行太长被按UTF8误解码

用户截图：Claude Code CLI 会话发消息后回复一整串 `����`。

根因（已实证，不是猜）：
- 存档里该条 assistant 消息 11 字符、10 个 U+FFFD（EF BF BD ×6 + CC AB + EF BF BD ×4），durationMs=29（进程 29ms 秒退、没有任何模型调用，bridge.log 同期无请求）。
- 把「命令行太长。」按 GBK 编码再按 UTF-8 解码，得到完全相同的 11 字符/hex 形态 ⇒ 是 Windows `cmd.exe` 报的「命令行太长。」被我们的子进程读取按 UTF-8 解码成了乱码。
- 触发：CLI 直连会话把整段 prompt 塞进 `claude -p "…"` 命令行参数；上一次回复 5728 字后，会话历史 ~6.1k + 共享库上下文（技能/指令/插件目录 + 宿主工具库提示，约 4~5k）+ 追问约定 > Windows cmd 命令行上限 8191 字符 ⇒ cmd 直接拒绝执行。

修复：
1. 新增纯函数 `src/lib/cli-session-prompt.mjs`（+d.mts）：`buildCliSessionPrompt` 按平台预算组装提示词（Windows 6800 / 其它 24000）：
   当前用户消息必留 → 角色设定（截断保护）→ 共享库上下文（≤ 可用余额 55%、Windows 上限 3200）→ 追问约定（限量）→ 最近历史（最近优先；单条超预算截断保留而不是整段丢弃）；`cli-sessions.ts` 用它替换原 `buildPrompt`（原 12000 历史 + 无上限共享上下文）。
2. `cli-command.mjs` 新增 `fitCliPromptForCommandLine(template, prompt, maxChars=7800)` 兜底：按模板骨架估算总长，其它入口（群聊 / 派活 / 测试）提示词超长时截断并留标记；`04-cli.ts` 在 Windows 上调用。
3. `04-cli.ts` 输出解码加固：stdout/stderr 改用 `StringDecoder("utf8")`（防多字节字符被块边界劈坏）；保留原始字节，出现大量 U+FFFD 时自动回退 `TextDecoder("gbk")` 取可读版本（cmd 中文报错不再显示乱码）；FAILURE_HINTS 补「命令行太长」可读提示。
4. 测试：新增 `tests/cli-session-prompt.test.mjs`（3 条：事故复现 6132+5000+追问约定组装后命令 <8191；优先级/共享上下文限量/无历史不输出空段；兜底截断）；守卫 12ah +2 条（304/304）、12be 1 条断言随 outBase 更新；全量单测 460/460、npm run check 全绿。

说明：已有会话里那条乱码纪录是把错误消息当正文存进去的历史数据，无法还原成模型回复；重启应用后新发消息会自动裁剪上下文正常执行。
