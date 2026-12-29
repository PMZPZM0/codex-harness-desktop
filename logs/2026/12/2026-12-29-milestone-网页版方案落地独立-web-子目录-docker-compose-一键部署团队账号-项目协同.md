---
id: 2026-12-29-milestone-网页版方案落地独立-web-子目录-docker-compose-一键部署团队账号-项目协同
date: 2026-12-29
kind: milestone
area: web
title: 网页版方案落地：独立 web/ 子目录 + Docker Compose 一键部署（团队账号 + 项目协同）
tags: [web, docker, project-hub, ui]
commits: []
files: [web/README.md, web/server/entry.ts, web/server/project-routes.ts, web/client/App.tsx, web/client/AccountsPanel.tsx, web/client/shim.ts, web/Dockerfile, web/docker-compose.yml, .github/workflows/web-docker.yml]
importance: normal
---

# 网页版方案落地：独立 web/ 子目录 + Docker Compose 一键部署（团队账号 + 项目协同）

## 12-29 网页版方案落地（独立 web/ 子目录，不动桌面端）

方案讨论结论：桌面端保持 Electron 不变；同仓新增 `web/` 独立部署形态（Vite 前端 + Node 服务端单文件包），Docker Compose 一键上线。首期范围 = 团队账号登录/管理 + 项目协同全功能（29 操作）。

实现：
1. **服务端**（`web/server/entry.ts`，Vite SSR → `web/server-dist/server.mjs`，仅 249KB，无 Electron / 无第三方运行依赖）：
   - 复用 `electron/hub/http-api.ts` 的 `handleHubRequest`（/api/hub/*：setup/login/logout/me/users/audit）；
   - `web/server/project-routes.ts` 实现 `/api/project-hub/*` 全部 29 个 op（与 desktop `electron/features/projecthub-ipc.ts` 一一对应，含会话 Cookie/项目 API 令牌双鉴权、总开关 403、角色/厂家快照裁剪）；**set-enabled 在开关关闭时放行**（否则永远打不开）；
   - `electron/hub/runtime-state` → `runtime-state-shim.ts`（按 hub 配置返回 team 状态）；`electron` → `electron-shim.ts`（app.getPath / safeStorage 明文回退 / net 空壳）；`project-hub-notify` → `notify-stub.ts`（不写桌面收件箱）；
   - 启动自检：config 缺失或非 team 自动写 team（`WEB_KEEP_MODE=1` 可禁）；`/api/web/*`：health / meta（含权限目录）/ account-control。
2. **前端**（`web/client`）：登录门禁（首次初始化管理员 / 登录）→ 顶栏「项目协同 / 账号与团队」；项目协同直接复用桌面组件 `ProjectHubSettingsSection`（`shim.ts` 把 `window.codex.projectHub*` 接到 `/api/project-hub/*`）；`AccountsPanel` 实现成员增删改/角色/启停/重置密码/权限与功能策略/审计；导入 `src/styles.css` 并在 shell.css 解除 body overflow:hidden；`@xterm/xterm/css/xterm.css` alias 到空文件，去掉 xterm 依赖。
3. **部署**：`web/Dockerfile`（多阶段，运行镜像仅 node:22-alpine + dist + server-dist + hub-recover 脚本 + hub-auth.mjs，USER node，/data 卷，HEALTHCHECK）；`web/docker-compose.yml`（8790、web-data 卷）；根 `.dockerignore`；`.github/workflows/web-docker.yml` 构建推送 `ghcr.io/<owner>/codex-harness-web`；`web/README.md` 部署/环境变量/反代/差异说明；根 `.gitignore` 加 `web/server-dist/`。
4. **限制（有意首期不做）**：无智能体会话/终端/浏览器/语音；不写桌面收件箱；PM 自动同步仅手动（无定时器）；PM 令牌明文回退；附件仅服务器工作区路径。

验证：干净临时目录模拟 Docker build（npm ci + build，21 包）通过；运行阶段模拟（仅 dist/server-dist/脚本）health/status/静态页/hub-recover list 通过；端到端冒烟 27 项全过（初始化管理员/登录/总开关/示例/公司/项目/成员/子系统/提交送审/令牌/用户策略/审计/退出/SPA）；无头 Edge 截图 4 张（登录 / 项目协同总览 6 页签 6 KPI / 提交审核 6 卡 / 账号与团队 2 人）无控制台异常；桌面 `npm test` 512、`npm run check` EXIT=0（0 ✗）。

后续（未执行）：Docker 镜像需在装 Docker 的机器/CI 上实跑；GHCR 需推送后验证工作流；第二阶段接网页会话与智能体。
