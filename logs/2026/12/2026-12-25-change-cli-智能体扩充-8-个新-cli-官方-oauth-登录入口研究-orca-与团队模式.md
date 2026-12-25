---
id: 2026-12-25-change-cli-智能体扩充-8-个新-cli-官方-oauth-登录入口研究-orca-与团队模式
date: 2026-12-25
kind: change
area: tools
title: CLI 智能体扩充 8 个新 CLI + 官方 OAuth 登录入口（研究 Orca 与团队模式）
tags: [cli, agents, orca, oauth]
commits: []
files: [electron/cli-agents.ts, electron/cli-login.ts, src/lib/cli-login.mjs, src/lib/cli-login.d.mts, src/lib/cli-command.mjs, electron/features/cli-agents-ipc.ts, src/features/cli-agents/CliAgentsPanel.tsx, electron/ipc-channels.manifest.json, electron/ipc-registry.ts, electron/preload.ts, src/vite-env.d.ts, tests/cli-login.test.mjs, scripts/guards/12ah-cli-agents.mjs]
importance: normal
---

# CLI 智能体扩充 8 个新 CLI + 官方 OAuth 登录入口（研究 Orca 与团队模式）

需求：用户令「看看 github 上的 orca 项目逻辑，看看我们的团队模式，我们的 cli 更新一下（后续又出了一些 cli），cli 都加上他们官方的 oauth 登录，看看 orca 的 cli 多智能体怎么实现」。

调研结论（Orca = stablyai/orca，MIT，~21 万星，TypeScript）：
- 定位 Agent Development Environment(ADE)：`OrcaRuntimeService`（src/main/runtime/orca-runtime.ts）是唯一拥有 projects/workspaces/terminals/agents 的 runtime，桌面端、无头 `orcad`、CLI、手机都是它的 RPC 客户端；跨平台 Electron + mobile companion + remote/SSH。
- CLI 智能体接入：`src/shared/agent-launch/catalog` 目录登记 45+ 智能体检测命令（claude/codex/copilot/cursor-agent/opencode/cline/amp/cn/kiro-cli/droid/grok/qwen/kimi/...），每个映射到 PTY 终端里运行任意 CLI（argv/stdin 注入、trust preflight、已读提示信号等），并配 hooks/状态/用量/账号管理。
- 官方登录：`caller-owned-sign-in-flows` + `host-account-sign-in-types` 把 Claude/Codex 的官方 OAuth（浏览器/设备码）做成 host 流程（start/wait/submitCode/cancel），CLI/手机客户端可远程把 URL/设备码给用户并在另一端贴回；另支持 OpenCode / Antigravity / Devin 等账号目录。
- CLI 多智能体（orchestration）：`skills/orchestration` 指南 + `src/cli/orchestration/*`（workers/tasks/dispatch/gates/runs/recovery/identity/messages）。模型用 `ORCA orchestration worker-start --environment local --spec ... --worktree current|new-child|new-top-level --agent <id>` 拉起 worker；每个任务有 Run/Task/Dispatch ID，worker prompt 带 preamble 义务（ask / worker_done）；协调者 `send` 发消息（status/question/handoff，可 --interrupt）、`reply` 回答、`task-list/worker-list/worker-read` 查看；工作隔离靠 git worktree（每任务独立 worktree）；完成后 worker 自动关、被唤醒的协调者汇报；并发建议 ~4 个。核心理念 = 异构 CLI 代理 + 每任务独立 worktree + 长轮询/事件唤醒，而不是单会话内子代理。

实现（本仓）：
1. CLI 预置扩充 14 → 22（`electron/cli-agents.ts`）：新增 OpenCode(npm opencode-ai)、GitHub Copilot CLI(npm @github/copilot)、Cursor CLI(官方脚本，installCmd 留空)、Cline(npm cline)、Amp(npm @sourcegraph/amp)、Continue CLI(npm @continuedev/cli, bin cn)、Kiro CLI(官方脚本，留空)、Droid CLI(官方脚本，留空)。
2. 官方登录表 `CLI_LOGIN_ENTRIES`（按 bin）：19 个 CLI 有登录入口（独立子命令：claude auth login / codex login / copilot login / cursor-agent login / opencode auth login / cline auth / amp login / cn login / kiro-cli login；交互式首次启动登录：gemini/qwen/iflow/kimi/codebuddy/comatecli/qoder/traecli/droid；openclaw onboard）。Aider/Harness CLI/QwenPaw 无核实登录入口 → 不显示假按钮，界面写明按官方用 API Key/配置。每个 CLI 另有 loginHint 说明登录方式。CliAgentDef 增加 loginCmd/loginHint（写入 cli-agents.json 用户态差异字段列表）。
3. 非交互模板（`src/lib/cli-command.mjs`）：补 opencode run / copilot -p -s / cursor-agent -p / amp -x / droid exec；cline/cn/kiro-cli 未核实 → 不写。
4. 官方登录执行端：`src/lib/cli-login.mjs`(+d.mts) 纯函数生成终端启动规格（win: cmd /c start ... cmd /k；darwin: osascript Terminal do script 带 PATH 前缀；linux: x-terminal-emulator -e sh -lc）；`electron/cli-login.ts` launchCliLogin：读条目/登录命令、检测已安装、打开可见终端执行官方登录命令（OAuth 浏览器/设备码由 CLI 自己完成，不自行重写 OAuth），返回可读回执。
5. IPC：新通道 cliagents:login（manifest count 734→735、ipc-registry cliagents 11→12），跑 `npm run gen:ipc` 重生成 preload/vite-env/14-skill-harness-api；面板预览弹窗加「官方登录」按钮（已安装且有 loginCmd 时）+ 官方登录说明/命令展示；CliAgentEntry 类型补 loginCmd/loginHint（压缩 vite-env 行满足【265】）。守卫 12ah count 11→12。

判据：tests/cli-login.test.mjs 4/4；guard 12ah 250/250；npm run build / npm run check exit 0；编译产物 22 预置、19 带登录入口、面板含官方登录。
