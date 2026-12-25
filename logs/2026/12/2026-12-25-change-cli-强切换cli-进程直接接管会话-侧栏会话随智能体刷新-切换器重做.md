---
id: 2026-12-25-change-cli-强切换cli-进程直接接管会话-侧栏会话随智能体刷新-切换器重做
date: 2026-12-25
kind: change
area: tools
title: CLI 强切换：CLI 进程直接接管会话 + 侧栏会话随智能体刷新 + 切换器重做
tags: [cli, agents, orca, ui]
commits: []
files: [electron/cli-sessions.ts, electron/cli-direct-env.ts, electron/features/cli-agents-ipc.ts, src/lib/cli-session-store.mjs, src/features/cli-session/CliSessionStage.tsx, src/features/agent-switcher/TaskAgentSwitcher.tsx, src/features/app-state/parts/part08/02-seg/send.tsx]
importance: normal
---

# CLI 强切换：CLI 进程直接接管会话 + 侧栏会话随智能体刷新 + 切换器重做

# CLI 强切换（CLI 进程直接接管会话）+ 侧栏会话随智能体刷新 + 切换器重做

需求：用户问「现在这里的切换逻辑是什么」后提出「选了 CLI 就直接让 CLI 进程接管整个会话（不走主智能体转派）的强切换，下面会话也跟着刷新变化，参考 Orca，切换那里做得好看点（原卡片+下拉太丑）」。

改动：
1. 主进程 `electron/cli-sessions.ts`：CLI 直连会话落盘 `<userData>/cli-sessions/<id>.json`（会话 id 前缀 `cli-session:`）；`runCliSessionTurn` 直接起本机 CLI 非交互单轮进程（复用 `runTalkCliDirect`，stdout 流式广播 `cli-session-live`），历史消息压平进 prompt（最近 16 条 / ≤12000 字）；支持停止（真杀子进程）、重命名、删除、列表。
2. 共用环境 `electron/cli-direct-env.ts`：抽自 `group-talk/04-cli.ts` 的协议族环境注入（`cliModelEnv` + `cliProtocolOf` + `CODEX_HOME`/official 分支），群聊 CLI 成员与会话直连共用。
3. IPC：`cliagents:session-list/read/send/stop/rename/delete` 六条通道（manifest 748；cliagents count 12→18；gen:ipc 重生成 preload/vite-env/skill；vite-env 棘轮 1174→1186）。
4. 渲染层：`src/lib/cli-session-store.mjs`（会话列表/消息状态/流式事件订阅，稳定快照）；`send.tsx` 检测「当前会话是 CLI 直连会话」或「新任务且选中 CLI」→ 新会话 id、直接走 `sendCliSessionMessage`，不起引擎回合、不转派；`open-thread.tsx` CLI 会话不走引擎 resume；`deleteThreadCore` / `renameThread` / `archiveThread` / `interrupt` 分支；`features/cli-session/CliSessionStage.tsx` 专用对话区（用户/CLI 气泡、流式、停止）；侧栏 `listThreads` 按当前智能体过滤（默认=引擎会话；CLI=其直连会话）并合并 CLI 会话；空列表引导文案。
5. 切换器重做：一行触发行（图标块 + 名称 + 副标题 + 箭头）+ portal 富信息菜单（内置/本机 CLI 分组、状态、勾选、未安装置灰），272px 最小宽、单行省略、不自动滚动导致标题被裁。

审查中自修：① 未安装/不可用错误路径漏存用户消息 → 先落用户消息再校验；② 新会话 cwd 误用 welcomeScratchDir（可能未创建）→ 只认已存在 workspace；③ CLI 会话归档菜单 → 明确提示不支持归档（不发无效引擎请求）。

判据：`tests/cli-session-store.test.mjs` 4/4；`npm run build` 通过；`npm run check` exit 0（0 ✗）；`check-preflight` 通过；Electron 单实例 CDP 实测切换器菜单 DOM（272×360、scrollTop 0、分组标题完整、无异常）。
已知取舍：CLI 单轮非交互无原生多轮上下文；重启不自动恢复上次 CLI 会话（需从侧栏点开）；不做归档。
