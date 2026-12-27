---
id: 2026-12-27-change-hermes-agent官方安装命令接入一键安装-白名单执行非交互增强path补安装落点
date: 2026-12-27
kind: change
area: cli
title: Hermes Agent官方安装命令接入一键安装-白名单执行非交互+增强PATH补安装落点
tags: [cli, hermes, install]
commits: []
files: [electron/cli-agents.ts, electron/cli-install.ts, electron/toolchain.ts, src/lib/cli-install.mjs, src/lib/cli-install.d.mts, scripts/guards/12ah-cli-agents/part-01.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# Hermes Agent官方安装命令接入一键安装-白名单执行非交互+增强PATH补安装落点

# Hermes Agent 官方安装命令接入（一键安装）

## 背景
中文安装文档给的是脚本形态命令：
- Linux / macOS / WSL2：`curl -fsSL https://hermesagent.com/install.sh | bash`
- Windows（原生 PowerShell）：`iex (irm https://hermesagent.com/install.ps1)`
此前预置留空 installCmd（只给文档链接），用户指出「文档有安装指令」；现正式接入为可一键安装。

## 改动
- `electron/cli-agents.ts`：Hermes Agent 预置补 installCmd（Windows irm）/ installCmdMac（POSIX curl），docs 换中文安装文档链接。
- `src/lib/cli-install.mjs` + `.d.mts`：新增 `officialInstallerOf(cmd)` 官方脚本白名单（整串正则，仅 hermesagent.com 两种固定形态；其它 curl/PS 脚本仍由 parseInstallCommand 拒绝）。
- `electron/cli-install.ts`：`installCliAgent` 无 npm/pip 时查白名单 → `officialScriptInstall` 执行：Windows 用 powershell `-NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm .../install.ps1))) -NonInteractive"`；POSIX 用 `/bin/bash -c "curl ... | bash -s -- --non-interactive"`；脚本安装超时放宽至 30 分钟。
- `electron/toolchain.ts`：增强 PATH 补 Hermes 安装落点（Windows `%LOCALAPPDATA%\hermes\bin`、mac/Linux `~/.local/bin`），装完当场可检测/派活。
- 守卫 12ah part-01：Hermes 断言改为官方脚本命令 + 新增 officialInstallerOf 白名单断言（EXPECTED_CHECKS 309→310）。

## 验证
- `npm run build`、`npm run check`、全量单测 464/464、12ah 310/310 全通过。
