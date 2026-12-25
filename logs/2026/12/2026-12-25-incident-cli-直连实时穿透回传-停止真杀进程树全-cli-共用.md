---
id: 2026-12-25-incident-cli-直连实时穿透回传-停止真杀进程树全-cli-共用
date: 2026-12-25
kind: incident
area: tools
title: CLI 直连实时穿透回传 + 停止真杀进程树（全 CLI 共用）
tags: [cli, streaming, stop, qwenpaw]
commits: []
files: [electron/features/group-talk/04-cli.ts, resources/tools/harness-qwenpaw.py, electron/cli-sessions.ts, src/lib/cli-session-store.mjs, src/features/cli-session/CliSessionStage.tsx]
importance: normal
---

# CLI 直连实时穿透回传 + 停止真杀进程树（全 CLI 共用）

# CLI 直连会话：实时穿透回传 + 停止真杀进程树（所有 CLI 共用同一条链路）

用户反馈：① QwenPaw 问天气 40 多秒没有任何回复（只有"正在处理 N 秒"），建议实时穿透回传；②「停都停不了」；③「其他CLI都是一样，都要同一套这个」。

根因：
1. `runTalkCliDirect` 见首字符 `{`/`[` 就整段缓冲到结束（QwenPaw 只打印最终 JSON，全程无上屏）；stderr 只收不发。
2. 停止只 `child.kill()`：Windows 上只杀 `cmd /c` 根壳，python/qwenpaw 及其子进程（Bash sleep 等）成孤儿继续跑、占着 stdout ⇒ close 永不触发、会话永远"运行中"。

改动（共用层 `electron/features/group-talk/04-cli.ts`，CLI 直连会话 + 群聊 CLI 成员同时受益）：
- 实时穿透：纯文本逐块上屏；NDJSON/事件流按行解析增量字段（delta 直发 / 累计文本发后缀）；stderr 中 `@@HARNESS_DELTA@@` / `@@HARNESS_STATUS@@` 标记行解析为 onDelta/onProgress；QwenPaw governance 工具日志转"正在使用工具 X"进度。
- QwenPaw 包装器 `resources/tools/harness-qwenpaw.py`：patch `Agent.reply` 消费内部 `_reply` 事件流，把 TextBlockDeltaEvent / ToolCallStartEvent 写 stderr 标记（stdout 仍只输出最终 JSON；任何失败回落原实现）。
- 停止：`killChildTree`（Windows `taskkill /pid /T /F` 且**不再先 child.kill 根壳**，避免进程树散架；POSIX 独立进程组 kill(-pid)），超时同样杀树并带 1.5s 兜底 finish。
- 回复正文只取 stdout；stderr 仅在非日志眉（INFO/路径/时间戳格式）时兜底，避免停掉时把启动日志当回复上屏；停掉后落"（已停止）"。
- 渲染层：store 新增 progressText（progress 事件），CliSessionStage 在无正文时显示 `正在使用工具 …` 小字进度；进度与流式仍走原生 TurnView。
- 守卫 12be 更新 CLI 直跑判据；测试 tests/cli-session-store.test.mjs 8/8。

判据：真机实测 QwenPaw 收到 73 条 delta 事件实时到达；发送 `sleep 120` 任务后 stopCliSession 返回 killed:1、2 秒内 UI settled（pause=false、progress 清空、最后消息"（已停止）"）、进程表无 qwenpaw/sleep 残留；`npm run check` EXIT=0、0 ✗、预检通过。
