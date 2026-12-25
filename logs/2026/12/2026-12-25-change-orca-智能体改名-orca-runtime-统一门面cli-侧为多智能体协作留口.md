---
id: 2026-12-25-change-orca-智能体改名-orca-runtime-统一门面cli-侧为多智能体协作留口
date: 2026-12-25
kind: change
area: tools
title: Orca 智能体改名 + Orca Runtime 统一门面（CLI 侧，为多智能体协作留口）
tags: [cli, orca, runtime]
commits: []
files: [electron/orca-runtime.ts, electron/features/cli-agents-ipc.ts, electron/ipc-channels.manifest.json]
importance: normal
---

# Orca 智能体改名 + Orca Runtime 统一门面（CLI 侧，为多智能体协作留口）

- 用户令：CLI 智能体统一改叫「Orca 智能体」，并收成同一套 Orca Runtime（对齐 Orca 开源项目的 Runtime 模型），便于后续往多智能体协作发展；范围只限 CLI 智能体一侧，内置引擎会话不动。
- 文案：`CLI 智能体` → `Orca 智能体`（src / electron / scripts 守卫 / tests 共 68 个文件 + ipc-channels.manifest.json，再 `npm run gen:ipc` 同步 preload 与 vite-env.d.ts）。
- 新增 `electron/orca-runtime.ts`：Orca Runtime 统一门面 —— 目录面 `listOrcaAgents/listUsableOrcaAgents`（OrcaAgentDescriptor 带 runtime:"orca" + transport），会话面 `orcaRuntime.sessionList/read/send/stop/rename/delete` 经可注册的传输层（`registerOrcaTransport`，现默认 `cli-direct` = cli-sessions.ts）分派；`cliagents:session-*` 六条通道改为只依赖此门面。
- 边界：不动内置引擎会话（thread/start、codex-server.ts），不改 `cli-session:` 前缀与 userData/cli-sessions 存档格式，旧会话可读。
- 判据：tsc 双端 0 错、8/8 测试通过、build 成功、`npm run check` exit 0（0 ✗）、预检通过。
