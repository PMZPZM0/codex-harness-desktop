# Codex Harness 网页版（项目协同 + 团队账号）

> 独立部署的第二形态：**不修改、不依赖桌面端应用**，在服务器上用 Docker 一条命令起服务，浏览器打开即可登录使用。
> 首期范围 = **团队账号登录/管理 + 项目协同全功能**（总览 / 提交审核 / 计划与交付 / 会议与决议 / 记忆治理 / 项目设置）。

## 它是什么

```
浏览器（React 前端：直接复用桌面端项目协同界面组件 src/features/settings-project-hub）
   │  同源 HTTP（Cookie 会话 + x-hub-requested-with）
   ▼
web 服务端（Node，无 Electron；单文件包 server-dist/server.mjs）
   ├─ /api/hub/*          复用 electron/hub/http-api.ts（初始化管理员 / 登录 / 用户管理 / 审计）
   ├─ /api/project-hub/*  复用 electron/project-hub-*.ts 的 29 个操作（同一套 RBAC / 状态机 / 快照裁剪）
   └─ 静态托管 web/dist（SPA）
   ▼
数据卷 /data/hub（团队账户 users.json / config.json / 项目主档 project-hub/store.json / 工作区 workspaces/）
```

- **同一套规则，不是复刻**：权限、提交审核状态机、记忆可见性、项目快照裁剪全部来自桌面端源码（`src/lib/project-hub.mjs` 等与 `electron/project-hub-*.ts`），随桌面端升级自动一致。
- **与桌面端互不影响**：桌面端构建入口、IPC 与界面一行未改；网页版只在 `web/` 目录下自带依赖与构建配置。
- **两种部署数据**：默认独立数据卷（全新部署，从初始化管理员开始）；也可把桌面端团队模式 `<hubRoot>` 目录挂载进来直接复用已有团队账户与项目主档（同一份 `store.json` 格式）。

## 快速开始（Docker Compose）

前置：服务器已安装 Docker 与 Docker Compose v2；把本仓库克隆/上传到服务器。

```bash
cd web
docker compose up -d --build
# 打开 http://<服务器IP>:8790
# 首次访问 → 初始化管理员账户 → 登录 → 打开「项目协同」右上角总开关即可使用
```

- 改用 GitHub Actions 构建好的镜像（GHCR，见 `.github/workflows/web-docker.yml`）：
  ```bash
  cd web
  WEB_IMAGE=ghcr.io/<github-owner>/codex-harness-web:latest docker compose pull web
  WEB_IMAGE=ghcr.io/<github-owner>/codex-harness-web:latest docker compose up -d
  ```
- 数据落在命名卷 `web-data`（容器内 `/data`）；备份：`docker run --rm -v web_web-data:/data -v "$PWD":/backup alpine tar czf /backup/web-data.tgz -C /data .`。
- 升级：拉新镜像/重新 `--build` 后 `docker compose up -d`，数据卷不动。

### 反向代理（HTTPS，推荐）

公网访问请放在 Nginx / Caddy 后面终止 TLS，转发到 `http://127.0.0.1:8790` 即可（服务端同源 Cookie，无需改路径前缀）。

```nginx
server {
  listen 443 ssl;
  server_name project.example.com;
  # ssl_certificate / ssl_certificate_key ...
  location / {
    proxy_pass http://127.0.0.1:8790;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8790` | 容器内/进程监听端口（compose 里固定 8790） |
| `WEB_BIND` | `0.0.0.0` | compose 宿主机绑定地址；放在 Caddy/Nginx 反代后面时设为 `127.0.0.1` |
| `WEB_PORT` | `8790` | compose 宿主机映射端口 |
| `HOST` | `0.0.0.0` | 监听地址（容器内保持 0.0.0.0，由端口映射/反代控制暴露面） |
| `CODEX_HARNESS_HUB_DIR` | `<appData>/Codex Harness Desktop/hub` | Hub 数据目录（账户、配置、项目主档、工作区）；容器内固定 `/data/hub` |
| `WEB_TEAM_MODE` | `isolated` | 首次初始化团队模式时写入的工作方式：`isolated`（用户名独立文件）或 `shared`（共享智能体） |
| `WEB_PUBLIC_DIR` | `../dist`（相对 server-dist） | 前端静态产物目录 |
| `WEB_KEEP_MODE` | 未设置 | 设为 `1` 时启动不自动把非团队模式 hub 配置改为团队（默认会自动修正） |

## 本地开发

需要 Node ≥ 22。

```bash
cd web
npm install
npm run build          # 前端 → web/dist；服务端 → web/server-dist/server.mjs
npm start              # 默认 http://0.0.0.0:8790

# 前端热更（另开终端）：
npm run build:server && PORT=8790 CODEX_HARNESS_HUB_DIR=./.dev-hub npm start
npm run dev            # Vite 开发服务 :5173，/api 代理到 127.0.0.1:8790
```

## 网页会话（第二批 MVP）

「对话」页（登录后默认页）：左侧会话列表 + 消息流（步骤/思考折叠、正文流式、停止）+ 输入框（Enter 发送、Shift+Enter 换行）。
接口：`/api/web/chat/info|sessions|sessions/<id>|sessions/<id>/messages`（SSE）`|sessions/<id>/stop`；数据按用户隔离存 `<hubDir>/web-chat/<userId>.json`。

- **默认演示引擎（mock）**：无需任何凭据，界面会显示「演示模式」横幅；流式输出、步骤、停止、历史会话全部可验证，但回复是本地示例文本。
- **切换真实智能体（Codex 引擎）**：
  1. 在 `web/.env` 追加并重启构建（构建时把 Codex CLI 装进镜像）：
     ```bash
     INSTALL_CODEX=1
     WEB_CHAT_ENGINE=codex
     WEB_CHAT_MODEL=<模型名，可选>
     OPENAI_API_KEY=<你的 API Key / 中转站 Key>
     ```
     `cd web && docker compose up -d --build`（已构建过的镜像需 `--build` 让 `INSTALL_CODEX=1` 生效）。
  2. 引擎数据（登录态/配置）持久化在卷内 `/data/codex-home`（`CODEX_HOME`）；自定义供应商（中转站 baseURL 等）写到 `<卷>/codex-home/config.toml`。
  3. 每个会话的工作目录：`<hubDir>/web-chat/workspaces/<userId>/<sessionId>`（`mkdir -p` 自动创建），沙箱默认 `workspace-write`、审批策略 `never`（可用 `WEB_CODEX_SANDBOX` / `WEB_CODEX_APPROVAL` 调整）。
- **MVP 限制**：引擎发起的交互式审批/询问卡在网页版会被拒绝（头像提示不支持）；不注入桌面端 dynamicTools / 技能 / 记忆；尚未做文件上传与文件树面板。

## 登录 / 账号

- 首次启动自动把 hub 配置写成团队模式；无任何账户时网页显示「初始化管理员账户」。
- 登录走 `/api/hub/login`（scrypt 校验 + 登录限流 + 审计，与桌面端同一实现）。
- 管理员在「账号与团队」页可：新增成员、改角色、启停、重置密码、删除、开启/关闭「管理员管理普通账号的权限与功能展示」并逐个普通账号配置可见功能（含是否可见「项目协同」）与操作权限、查看最近审计日志。
- 忘记管理员密码：在仓库/容器里运行离线工具重置（同一 `CODEX_HARNESS_HUB_DIR` 数据目录）：
  - 容器内：`docker compose exec web node scripts/hub-recover.mjs reset-password --username <用户名>`（不传 `--password` 会生成一次性随机密码并显示一次）；
  - 本机/仓库：`node scripts/hub-recover.mjs reset-password --username <用户名>`；详见 `docs/HUB-AUTH.md`。

## 接口一览

- `GET /api/web/health` 健康检查；`GET /api/web/meta`（管理员）部署信息与权限目录；`POST /api/web/account-control`（管理员）普通账号策略总开关。
- `/api/hub/*`：与桌面端控制面 HTTP 一致（`status` / `setup` / `login` / `logout` / `me` / `users` 增删改查 / `audit` / `runtime`）。
- `/api/project-hub/*`：
  - `GET ping`、`GET state`；
  - `POST save-company | save-project | delete-project | save-member | remove-member | save-subsystem | save-milestone | save-deliverable | save-submission | submission-action | save-meeting | meeting-action | save-decision | decision-action | save-action | save-risk | save-knowledge | knowledge-action | save-sync | remove-entity | create-demo | save-pm-connector | test-pm-connector | sync-subsystem | sync-project | set-enabled | create-token | revoke-token`
  - 鉴权：Hub 登录会话（Cookie/Bearer，写请求要 `x-hub-requested-with: harness-hub`）或项目 API 令牌 `Authorization: Bearer phb_...`（角色收窄到令牌所属项目）。
  - 总开关关闭时除 `set-enabled` 外一律 403。

## 与桌面端的差异（首期有意不做）

| 能力 | 网页版现状 | 说明 |
|---|---|---|
| 项目协同全页面 | ✅ 完整（复用桌面端同一套组件） | 29 个操作全部开放 |
| 团队账号管理 | ✅ | 含权限与功能展示策略 |
| 网页会话（对话 + 流式 + 停止 + 历史） | ✅ 第二批 MVP | 默认演示引擎；配 `INSTALL_CODEX=1` + `WEB_CHAT_ENGINE=codex` + Key 切真实 Codex 引擎 |
| 终端 / 内置浏览器 / 文件树 / 语音 / 桌面宠物 | ❌ 未包含 | 属后续批次（需在服务器侧替换或降级桌面 Electron 原生能力） |
| 桌面收件箱的提交审批通知 | — | 网页版不写桌面收件箱；审批在网页「提交审核」页内完成 |
| 外部 PM 自动同步定时器 | 仅手动触发 | 「测试连接 / 立即同步 / 全部同步」可用；后台 60s 自动巡检未启动（桌面端运行时才跑） |
| PM 连接器令牌加密 | 明文落盘（0600） | 无 Electron `safeStorage`，与桌面端便携/无密钥库模式同一回退口径 |
| 提交附件 | 仅支持**服务器项目工作区内**路径或正文/链接 | 浏览器上传文件未包含；桌面端原有口径一致（`files` 为服务器路径） |

## 目录

```
web/
  client/                 React 外壳（登录门禁 / 账号与团队 / 复用项目协同组件 / window.codex 垫片）
  server/                 Node 服务端入口、项目协同路由、Electron 最小 shim
  Dockerfile  docker-compose.yml
  vite.config.ts          前端构建（web/dist）
  vite.server.config.ts   服务端构建（web/server-dist/server.mjs）
  package.json / package-lock.json
```

相关文档：`docs/HUB-AUTH.md`（团队模式与账号）、`docs/PROJECT-HUB.md`（项目协同）、`docs/PROJECT-HUB-REMOTE.md`（API 令牌与远程接入）。
