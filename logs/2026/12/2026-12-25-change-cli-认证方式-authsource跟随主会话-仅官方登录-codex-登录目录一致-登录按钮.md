---
id: 2026-12-25-change-cli-认证方式-authsource跟随主会话-仅官方登录-codex-登录目录一致-登录按钮
date: 2026-12-25
kind: change
area: tools
title: CLI 认证方式 authSource（跟随主会话 / 仅官方登录）+ Codex 登录目录一致 + 登录按钮未安装置灰
tags: [cli, agents, oauth]
commits: []
files: [electron/cli-agents.ts, electron/cli-login.ts, src/lib/cli-command.mjs, src/lib/cli-login.mjs, electron/features/delegation.ts, electron/boss-groups/cli-env.ts, electron/features/group-talk/04-cli.ts, electron/cli-agent-provider-sync.ts, electron/features/cli-agents-ipc.ts, electron/ipc-channels.manifest.json, src/features/cli-agents/CliAgentsPanel.tsx, src/vite-env.d.ts, tests/cli-login.test.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# CLI 认证方式 authSource（跟随主会话 / 仅官方登录）+ Codex 登录目录一致 + 登录按钮未安装置灰

## 背景

用户问「CLI 都登录对应官方账号是不是就能直接用」；排查发现两处会让登录白做，且面板「官方登录」按钮在未安装时直接不渲染（用户以为点不了）。

## 改动

1. **认证方式 authSource（inherit / official）**
   - `src/lib/cli-command.mjs`：`CLI_AUTH_SOURCES` + `cliAuthSourceOf`（缺省 inherit）。
   - `electron/cli-agents.ts`：CliAgentDef / CliAgentInput / normalizeCliAgent / 存档 diff 白名单加入 `authSource`；`buildCliRolePrompt` 按认证方式切换话术。
   - 生效点：`delegation.ts`（@ 调度）、`boss-groups/cli-env.ts`（群聊/中枢成员）、`group-talk/04-cli.ts`（群成员直跑）—— official 时不注入 OPENAI_*/ANTHROPIC_*/GEMINI_*、不设 CODEX_HOME；`cli-agent-provider-sync.ts` 自动同步与单点同步均跳过 official 条目并如实标注。
2. **Codex 登录目录一致**
   - `cli-login.ts`：codex 且 inherit 且 cli-codex-home 已就绪 ⇒ 登录命令前置 `CODEX_HOME=<应用 home>`（`withLoginEnv`：Win `set "K=V" && cmd`、POSIX `K='V' cmd`），与派活同一 home；official 模式两边都用默认 `~/.codex`。
3. **面板**
   - 「官方登录」按钮：有 loginCmd 就渲染，未安装置灰 + 文案「官方登录（先安装）」+ 区块说明；不再因未安装直接消失。
   - 预览弹窗新增「认证方式」选择（跟随主会话供应商（默认） / 仅用 CLI 官方登录），保存落盘并即时刷新。
   - IPC：cliagents:save 入参声明加 `authSource`（manifest + gen:ipc 同步，735 通道）。
4. 守卫 12ah 的 `"permissionTier"]` 断言放宽为 `"permissionTier"(, "authSource")?]`。

## 判据

tests/cli-login.test.mjs 8/8；guard 12ah 250/250；tsc app / build / check 全部 exit 0；产物确认含「仅用 CLI 官方登录」「先安装（…）」文案与 authSource 字段。
