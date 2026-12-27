---
id: 2026-12-27-change-新增hermes-agent内置cli预置-hermes-chat-q单轮模板与官方文档入口
date: 2026-12-27
kind: change
area: cli
title: 新增Hermes Agent内置CLI预置-hermes-chat-q单轮模板与官方文档入口
tags: [cli, hermes, preset]
commits: []
files: [electron/cli-agents.ts, src/lib/cli-command.mjs, scripts/guards/12ah-cli-agents/part-01.mjs, scripts/guards/12ah-cli-agents/part-02.mjs, scripts/guards/12ah-cli-agents.mjs, tests/cli-login.test.mjs]
importance: normal
---

# 新增Hermes Agent内置CLI预置-hermes-chat-q单轮模板与官方文档入口

# Hermes Agent 内置 CLI 预置

## 背景
用户指认的「那个智能体 CLI」是 NousResearch/hermes-agent（Hermes Agent），不是仓库里 10-29 的占位卡「Harness CLI」。

## 官方事实（核实来源：github.com/nousresearch/hermes-agent + hermesagent.com/docs）
- 可执行名 `hermes`；Python 3.14，MIT。
- 安装：POSIX `curl -fsSL https://hermesagent.com/install.sh | bash`；Windows `iex (irm https://hermesagent.com/install.ps1)`；另有桌面安装包。
- 非交互单轮：`hermes chat -q "<任务>"`（`--query-file -` 走 stdin）；`hermes -z` 亦可。
- 配置：`hermes setup --portal`（Nous Portal OAuth）/ `hermes model` / `~/.hermes/config.yaml`。
- 环境变量：OPENAI_API_KEY + OPENAI_BASE_URL（自定义 OpenAI 兼容端点）、ANTHROPIC_API_KEY、OPENROUTER_API_KEY 等。

## 改动
- `electron/cli-agents.ts`：新增内置预设 `builtin-hermes-agent`（name=Hermes Agent，bin=hermes，category=agent，docs=hermesagent.com 安装文档）；installCmd 留空（官方仅脚本/桌面包，一键安装只认 npm/pip，照 Trae CLI 口径给文档链接）；登录表加 `hermes setup --portal`。
- `src/lib/cli-command.mjs`：CLI_PROMPT_COMMANDS 增 `hermes: 'hermes chat -q "{prompt}"'`。
- 守卫 12ah part-01 增 1 条 Hermes 断言（EXPECTED_CHECKS 308→309）；part-02 对账表加 hermes；`tests/cli-login.test.mjs` 补登录命令与模板行。

## 验证
- `npm run build`、`npm run check`、全量单测 464/464、12ah 309/309 全部通过。
