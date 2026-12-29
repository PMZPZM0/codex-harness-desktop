---
id: 2026-12-29-milestone-网页会话-mvp对话页-sse-流式-可插拔引擎演示codex-app-server
date: 2026-12-29
kind: milestone
area: web
title: 网页会话 MVP：对话页 + SSE 流式 + 可插拔引擎（演示/Codex app-server）
tags: [web, chat, codex]
commits: []
files: [web/server/chat.ts, web/server/entry.ts, web/client/ChatPanel.tsx, web/client/App.tsx, web/client/shell.css, web/Dockerfile, web/docker-compose.yml, web/README.md]
importance: normal
---

# 网页会话 MVP：对话页 + SSE 流式 + 可插拔引擎（演示/Codex app-server）

## 第二批：网页会话 MVP（对话页 + 可插拔引擎）

背景：用户认为首期只交付项目协同管理台「光一个壳」，确认直接开干第二批网页会话 MVP；模型凭据选择「先搭界面后填凭据」。

实现：
1. **服务端 `web/server/chat.ts`**：会话按用户落盘 `<hubDir>/web-chat/<userId>.json`（0600 原子写）；接口 `GET /api/web/chat/info`、`GET/POST /api/web/chat/sessions`、`GET/PATCH/DELETE /api/web/chat/sessions/<id>`、`POST .../messages`（SSE：delta/thinking/step/error/done，含 `x-accel-buffering:no`，客户端断开即 abort）、`POST .../stop`；`entry.ts` 挂载。
   - 引擎可插拔：`WEB_CHAT_ENGINE=mock`（默认演示引擎：模拟步骤/思考/流式文本，明确标注演示模式）或 `codex`（`CodexEngine`：子进程 `codex app-server --listen stdio://`，initialize→thread/start→turn/start，归一 `item/agentMessage/delta`、`item/reasoning/*Delta`、`item/started`/`completed`、`turn/completed|failed|interrupted|aborted`，中断走 `turn/interrupt`；引擎发起的审批请求一律回错误拒绝避免挂死；每会话工作目录 `<hubDir>/web-chat/workspaces/<userId>/<sessionId>`，沙箱默认 workspace-write/审批 never，可用 `WEB_CODEX_SANDBOX`/`WEB_CODEX_APPROVAL` 调整）。
2. **前端 `web/client/ChatPanel.tsx`** + `App.tsx` 导航：登录后默认「对话」页（对话 / 项目协同 / 账号与团队）；侧栏会话列表（新建/重命名/删除）、空态引导与 4 条建议、消息流（运行过程折叠=步骤+思考、正文流式、光标、已停止/错误/完成状态）、输入框（Enter 发送/Shift+Enter 换行/IME 组合保护）、停止按钮；轻量 Markdown（围栏代码块 + 粗体/行内代码）。
3. **镜像/配置**：`web/Dockerfile` 新增 `ARG INSTALL_CODEX=0`（=1 时镜像内 `npm i -g @openai/codex`）、`CODEX_HOME=/data/codex-home`（卷持久化）；compose 新增 `WEB_CHAT_ENGINE/WEB_CHAT_MODEL/WEB_CODEX_BIN/WEB_CODEX_SANDBOX/WEB_CODEX_APPROVAL/OPENAI_API_KEY` 与 build arg；README 新增「网页会话」节与差异表更新。

验证：本地服务端冒烟 13 项全过（info=演示引擎、建会话、SSE steps=2/deltas 323 字/done 带完整消息、标题自动生成、PATCH 改名、stop、列表摘要、DELETE）；停止中途生成 9ms 返回 status=stopped；无头 Edge 实测输入并发送（textarea input 事件 → 点击发送）→ 流式 → 完成，截图 3 张，无控制台异常；已上传并重建线上容器（`BUILD_EXIT=0`，health 200、chat/info 未登录 401、线上 JS 为新产物）。

已知边界：网页版不含桌面 dynamicTools/技能/记忆注入、无审批卡、无文件上传/文件树；真实 Codex 引擎需用户在 `web/.env` 填 `INSTALL_CODEX=1` + `WEB_CHAT_ENGINE=codex` + Key 后 `--build` 重启（本机无凭据未实测 codex 实跑）。
