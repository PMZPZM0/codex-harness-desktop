---
id: 2026-12-26-change-claude-code本地代理开关本机anthropic入口转当前供应商并同步模型配置
date: 2026-12-26
kind: change
area: cli
title: Claude Code本地代理开关本机Anthropic入口转当前供应商并同步模型配置
tags: [cli, claude, proxy, bridge]
commits: []
files: [electron/responses-bridge.ts, electron/claude-proxy-route.ts, electron/cli-agent-provider-sync.ts, src/lib/claude-local-proxy.mjs, src/features/cli-agents/CliAgentsPanel.tsx]
importance: normal
---

# Claude Code本地代理开关本机Anthropic入口转当前供应商并同步模型配置

用户令：Claude CLI 比较特殊，可通过本地代理接入 API —— 在 CLI 智能体上单独加「开启本地代理，同步模型配置」。

实现（仅 claude + 跟随主会话供应商生效）：
1. 开关落盘：`ClaudeAgentDef.localProxy?: boolean`（只存显式 true；writer 差异键、IPC `cliagents:save`、preload/vite-env 生成物同步）。
2. 界面：CLI 智能体预览弹窗（仅 bin=claude）新增「本地代理」区块与 ToggleSwitch「开启本地代理，同步模型配置」；官方登录模式下提示代理不生效。配置模型弹窗对本地代理行标「本地代理（不含 Key）」且免二次确认；inspect 状态区分本地代理同步态。
3. 本机代理路由：`electron/claude-proxy-route.ts` 把当前主会话供应商登记到协议桥专用 target `claude-local`（真 Key 只留主进程 target.apiKey、模型为当前模型）；`claudeProxyRunEnv` 供各执行入口取 env。
4. 协议桥新增 Anthropic Messages 入口 `/p/<id>/v1/messages`（含 count_tokens 粗估）：上游 anthropic 协议直接透传（占位令牌换真 Key、模型对齐）；其余协议转为 `/v1/chat/completions`，响应 SSE 再翻回 Anthropic 事件流（文本/工具调用/思考跳过/usage/stop_reason），上游只回 JSON 时兜底包成 SSE。纯函数在 `src/lib/claude-local-proxy.mjs`（`ChatToAnthropicStream` / `anthropicToChatRequest` / `chatJsonToAnthropic` / env & settings 合并与清理）。
5. 执行入口全覆盖：cli-direct-env（直连会话/群聊/测试/角色引擎）、delegation（@派活）、boss-groups/cli-env 都优先走本地代理 env，不把真 Key 注进子进程。
6. 同步：`syncCliAgentProviderConfig` 在代理开启时自动重写 `~/.claude/settings.json`（本机地址+占位令牌+当前模型，不含明文 Key），供应商/模型切换或保存开关后立即跟随；关闭或切官方登录时只清理写过的代理 env 键；单点/全量/scope=claude 同步均走新路径。
7. 密钥解密抽到 `electron/provider-api-key.ts` 共用；守卫 12ah 新增 5 条断言（300/300），修正 2 条因新写入/读取点变化的计数断言。

验证：单测新增 `claude-local-proxy`（纯函数 5 条）+ `claude-local-proxy-bridge`（协议桥 Chat/Anthropic 透传/JSON 兜底 3 条）；全量单测 454/454、`npm run check` 全绿、`npm run build` 通过。
