---
id: 2026-12-27-change-hermes终端工具windows找不到gitbash-注入hermes-git-bash-pa
date: 2026-12-27
kind: change
area: cli
title: Hermes终端工具Windows找不到GitBash-注入HERMES_GIT_BASH_PATH
tags: [hermes, windows, bash, cli]
commits: []
files: []
importance: normal
---

# Hermes终端工具Windows找不到GitBash-注入HERMES_GIT_BASH_PATH

# Hermes 终端工具 Windows 找不到 Git Bash（注入 HERMES_GIT_BASH_PATH）

## 现象
实测 `hermes chat -q "用终端工具执行命令 echo HELLO_HARNESS" --format stream-json`：
`tool_use terminal` → `tool_result is_error=true`，输出
`Command execution failed: RuntimeError: No shell found. Hermes needs bash (Git for Windows on Windows). Run hermes pm install or reinstall the bundle.`。
即 Hermes 在 Windows 上所有终端 / execute_code 工具都跑不起来。

## 根因（Hermes 源码 hermes-agent/pm/shell.py → windows_bash_candidates）
Hermes 解析 bash 的顺序：
1. 环境变量 `HERMES_GIT_BASH_PATH`（显式覆盖，最高优先）；
2. `%ProgramFiles%\Git`、`%ProgramFiles(x86)%\Git`、`%LOCALAPPDATA%\Programs\Git`、`%LOCALAPPDATA%\hermes\git`；
3. `shutil.which("bash")`（排除 System32 的 WSL stub 与 WindowsApps 别名）。
本机没装 Git for Windows，只有宿主随带的便携 Git：`~/.workbuddy/binaries/PortableGit/versions/1.3.0/bin/bash.exe`
（`versions/current` 是一个写着版本号的文本文件，不是目录）⇒ Hermes 全都命中不了，报 No shell found。

## 改动
- 新增 `src/lib/cli-git-bash.mjs`（+ `.d.mts`）：纯函数 `windowsBashCandidates(env, { extraRoots })`
  按 Hermes 同款优先级给出 bash.exe 候选：`HERMES_GIT_BASH_PATH` → ProgramFiles(x86) / LOCALAPPDATA 标准位
  → `extraRoots`（应用工具目录 `<tools>\git`、便携 PortableGit 各版本）→ PATH（排除 system32 / windowsapps）；去重。
- `electron/toolchain.ts` 新增 `hermesGitBashPath()`：组装 extraRoots（`toolRootsRead()` 的 git、读
  `PortableGit/versions/current` 版本号 + 扫 versions 目录），逐个 `existsSync` 并真跑 `bash -c "exit 0"`
  校验能启动；模块级缓存；非 Windows 返回空串。
- `electron/cli-agents.ts` `cliProcessEnv()`：未显式设置时注入 `HERMES_GIT_BASH_PATH` —— 直连会话 / 群聊 /
  派活 / 测试 / BOSS 群都走这个基础环境（其它 CLI 不读它）。不改用户系统 PATH、不改 Hermes 自己的配置。
- 测试 `tests/cli-git-bash.test.mjs`（候选顺序 / 排 stub / 去重 / 空环境不炸）；
  `scripts/guards/12ah-cli-agents/part-03.mjs` 新增断言，`EXPECTED_CHECKS` 312→313。

## 验证
- 编译产物 `cliProcessEnv()` 在本机返回 `HERMES_GIT_BASH_PATH=C:/Users/Administrator/.workbuddy/binaries/PortableGit/versions/1.3.0/bin/bash.exe`；
- 该 bash `-c "exit 0"` 与 `-lc "command -v git"` 均成功（返回 `/mingw64/bin/git`）；
- 全量单测 470/470、12ah 313/313、`npm run check` 全绿。
- 注：本机 agent 沙箱禁用 `schtasks.exe`，Hermes 单轮会自动拉起 gateway（走 schtasks）⇒ 无法在沙箱里再做一次带工具的
  全链路实跑；App 内不受此限，重启应用后发「用终端执行 echo」即可验证。
