# Hub 鉴权与团队模式（登录系统）

> 12-28 用户令：「为现有项目实现鉴权登录系统，并支持个人模式与团队模式。个人模式面向单用户使用，保持轻量配置；
> 团队模式面向服务器部署，支持多用户登录、身份鉴权与权限隔离。团队模式需提供两种工作方式：共享智能体模式
> （用户共享同一智能体能力/配置）和用户名独立文件模式（按用户名隔离文件、配置与工作数据，禁止跨用户访问）。
> 整体多用户架构参考 qwenpaw 开源的 qwenpaw hub 中每个用户使用独立容器的设计，确保用户环境、数据与资源访问边界清晰，
> 并支持按模式启用或切换。」

## 1. 两种模式

| 模式 | 面向 | 登录 | 数据根（userData） | 说明 |
|---|---|---|---|---|
| **个人模式**（默认） | 单用户本机 | 不需要 | 原有 `<userData>` | 轻量配置，行为与升级前完全一致（零迁移） |
| **团队模式 · 共享智能体**（team / shared） | 多用户 / 服务器 | 每人独立账户登录 | 原有 `<userData>`（全员共享） | 成员共享同一套智能体能力与配置（模型、技能、插件、工作区数据）；身份、角色、操作各有审计 |
| **团队模式 · 用户名独立文件**（team / isolated） | 多用户 / 服务器 | 每人独立账户登录 | `<hubRoot>/runtimes/<username>/` | 每个用户名一个独立运行时目录；配置 / 文件 / 工作数据按用户隔离，跨用户访问在路径边界处被拒绝并写审计 |

设置入口：**设置 → 账户与模型 →「登录与团队」**（启用/切换模式、账号管理、控制面 HTTP 服务、审计）。
个人模式下任何本机使用者可启用团队模式；进入团队模式后，切换工作方式 / 切回个人模式 / 账户管理 / 服务配置**仅管理员**可做。
模式切换与登录都会**重启应用**并进入对应运行时根（界面显示「正在进入工作区…」）。

## 2. 架构（参考 QwenPaw Hub：控制面 + 每用户独立运行时）

```
应用主进程（桌面 / 服务器常驻）
├─ 控制面 electron/hub/*
│   ├─ config.json          模式 personal / team(shared|isolated) + 控制面 HTTP 服务设置
│   ├─ users.json           账户：scrypt 加盐哈希（⛔ 不存明文）
│   ├─ sessions.json        会话：令牌的 sha256 + 过期时间（12h 滑动续期）
│   ├─ launch-tickets.json  一次性启动票据（60 秒有效；登录后经 --hub-launch=<ticket> 交给新实例）
│   ├─ audit.jsonl          审计流水（登录 / 用户管理 / 模式切换 / 路径越权拒绝）
│   ├─ prelogin/            未登录时的隔离空目录（fail-closed：绝不挂真实数据）
│   └─ runtimes/<username>/ 用户名独立文件模式的每用户运行时目录（含 runtime.json 归属标记）
└─ 运行时（每次以对应 userData 启动的完整应用进程）
```

- **启动解析**：`electron/main.ts` 在 `app.setPath("userData", …)` **之前**调用 `initHubRuntime()`：
  - 个人模式 → 原 `baseUserData`；
  - 团队模式 + 有效一次性票据（且会话仍有效、账户未停用）→ 共享根 或 `<hubRoot>/runtimes/<username>`；
  - 否则 → `<hubRoot>/prelogin`（隔离空目录）→ 渲染层只显示登录 / 首次创建管理员界面。
- **边界断言**：团队模式下 `fs-ipc` 的全部文件通道（写 / 读预览 / 存在性 / 资源管理器定位 / 定位文件）先过
  `assertHubPathAccess()`：落在 Hub 控制目录内且不属于当前用户独立运行时根的路径（其他用户目录、`users.json`、
  `sessions.json`、`config.json`、`audit.jsonl`、`launch-tickets.json`）一律拒绝并写审计 `path-denied`；
  工作区项目文件（控制目录之外）照常可用。共享模式把 `<userData>/hub` 包在运行时根里，仍不能借道读控制数据。
- **隔离模型（如实说明）**：本仓的 **Local 运行时** = 每用户独立数据目录 + 各自独立的应用进程（重启进入），
  对应 QwenPaw Hub 的 Local 模式；不是容器/虚拟机级强隔离。Docker 容器方式属于后续扩展点（provisioner 抽象），
  未在此版本实现，⛔ 不声称具备容器隔离。

## 3. 身份鉴权与权限

- **密码**：scrypt（N=16384, r=8, p=1、64 字节、每用户随机盐）+ `timingSafeEqual` 校验；明文只在输入瞬间经过内存。
- **会话**：32 字节随机令牌（base64url），落盘只存 sha256；12 小时滑动续期；停用 / 改密 / 删除用户即吊销全部会话。
- **启动票据**：登录成功签发一次性票据（60s、只存 sha256），新进程消费即删除；票据对应的会话须仍有效。
- **登录限流**：同一用户名窗口 5 分钟内失败 5 次 → 封禁 5 分钟（IPC 与 HTTP API 共用 `store.login`）。
- **角色**：`admin` / `user`。仅启用中的管理员可管理账户、切换模式、配置控制面服务；普通成员只读。
  保护规则集中在 `src/lib/hub-auth.mjs` 的 `applyUserPolicy`：不能给自己降级 / 停用 / 删除；保护最后一名启用管理员；
  用户名不可改（它是独立运行时目录名）。
- **审计**：`audit.jsonl` 记录 setup-admin / login / login-failed / logout / user-create / user-update / user-delete /
  mode-set / server-config / server-start / server-refused / runtime-launch(+denied|error) / path-denied。

## 4. 服务器部署与控制面 HTTP API

设置页勾选「控制面 HTTP 服务」并保存后，主进程在团队模式下监听（默认 `127.0.0.1:17900`）。**默认只允许回环地址**；
对局域网 / 公网监听需显式设置 `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1`，并置于 HTTPS 反向代理之后（服务本身不终止 TLS）。

| 方法与路径 | 权限 | 说明 |
|---|---|---|
| `GET /api/hub/status` | 公开 | 模式 / 团队工作方式 / 是否已初始化管理员 / 当前令牌是否有效 |
| `POST /api/hub/setup` | 仅无账户时 | 首次初始化管理员 → 返回令牌 + Set-Cookie |
| `POST /api/hub/login` | 公开 | `{ username, password }` → 令牌（Bearer / Cookie `harness_hub`，HttpOnly） |
| `POST /api/hub/logout` | 登录 | 吊销当前令牌 |
| `GET /api/hub/me` | 登录 | 当前用户（不含哈希） |
| `GET /api/hub/runtime` | 登录 | 自己所属工作方式（shared / isolated） |
| `GET /api/hub/users` · `POST /api/hub/users` | 管理员 | 列表 / 创建成员 |
| `PATCH /api/hub/users/<id>` · `DELETE /api/hub/users/<id>` | 管理员 | 改角色 / 启停 / 显示名 / 重置密码 / 删除 |
| `GET /api/hub/audit` | 管理员 | 最近审计流水（最多 100 条） |

- 鉴权：`Authorization: Bearer <token>` 或 Cookie；**Cookie 身份的非 GET 请求必须带 `x-hub-requested-with: harness-hub`**（防 CSRF）。
- 请求体 ≤64KB JSON；响应 `cache-control: no-store`；令牌只在创建时返回一次。
- 控制目录可用环境变量 `CODEX_HARNESS_HUB_DIR` 指定（默认 `<默认 userData>/hub`，固定锚点，不随运行时切换漂移）。

部署步骤（示意）：
1. 个人模式启动应用 → 设置 →「登录与团队」→ 选择工作方式 → 启用团队模式（应用重启）→ 创建管理员账户并进入；
2. 在「登录与团队」添加团队成员、按需启用控制面 HTTP 服务；
3. 需要时用 `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1` + HTTPS 反向代理（Caddy / Nginx）暴露 `/api/hub/*`；
4. 备份：备份整个 `<hubRoot>`（控制数据）与 `<hubRoot>/runtimes/<username>`（独立用户数据）即可；
   共享模式的数据就是原 `<userData>`。

## 5. 代码落点

| 层 | 文件 |
|---|---|
| 纯规则（可单测） | `src/lib/hub-auth.mjs`（+ `.d.mts`） |
| 控制面存储 / 运行时状态 / HTTP | `electron/hub/paths.ts`、`store.ts`、`runtime-state.ts`、`http-api.ts`、`http-server.ts`、`relaunch.ts` |
| IPC 域 `hub`（11 通道，essential） | `electron/features/hub-ipc.ts`；`composition.json`、`essential-domains.ts`、`ipc-registry.ts`、`ipc-channels.manifest.json` |
| 启动接线 | `electron/main.ts`（`initHubRuntime` 先于 `app.setPath`）、`electron/features/boot.ts`（启动控制面 HTTP 服务） |
| 路径边界 | `electron/features/fs-ipc.ts`（五条文件通道接 `assertHubPathAccess`） |
| 登录门禁 | `src/features/hub-auth/HubAuthGate.tsx`（`src/main.tsx` 中包在 AppLockGate 内） |
| 设置页 | `src/features/settings-hub-auth/HubAuthSettingsSection.tsx`（设置页 id `hub-auth`） |
| 测试 | `tests/hub-auth.test.mjs`（纯函数）、`tests/hub-api.test.mjs`（HTTP API + 运行时解析 + 跨用户边界，编译产物上真跑） |
| 守卫 | `scripts/guards/12cj-hub-auth.mjs` |

## 6. 已知边界

- 独立文件模式隔离的是**应用数据目录**（配置 / 会话 / 技能 / 记忆 / 缓存）与进程；本机操作系统的其他目录（如项目工作区）
  按原有口径仍可访问（共享同一宿主机账号）。需要强隔离（互不信任用户）时请为每个用户使用独立系统账号 / 容器 / 虚拟机。
- 登录限流计数在进程内（重启清零）；审计与账户状态落盘。
- 控制面 HTTP API 只覆盖身份与管理，不代理完整桌面 UI；完整界面在桌面 / 服务器本机的应用窗口中。
- Docker provisioner 未实现（扩展点），当前仅 Local 运行时。

## 管理员管理普通账号的权限与功能展示（12-29）

- **开关位置**：设置 →「登录与团队」→ 团队模式卡片内「管理员管理普通账号的权限与功能展示」，存在 `<hubRoot>/config.json` 的 `accountControl.enabled`，**默认开启**；仅启用中的管理员可切换，普通成员只读。
- **关闭时**：所有普通账号统一按默认完整功能与权限展示；已保存的账号策略保留但暂不生效；接口拒绝再修改普通账号策略（提示先打开开关）。
- **开启时**：管理员在团队成员列表对普通账号点「权限与功能」，可配置：
  - **功能展示（8 项）**：项目协同、工作伙伴与中枢、智能体与专家、模型与订阅、能力与内容、自动化与扩展、数据与备份、外观与体验；
  - **操作权限（5 项）**：安装与更新、运行自动化、连接外部渠道、备份与恢复、使用 CLI 智能体。
- **生效规则**：管理员账号始终全部开放（不可单独配置，避免锁死管理入口）；个人模式不生效；普通账号未单独配置时默认全开（向后兼容）。
- **双层执行**：
  - 渲染层：`hubStatus.accountAccess` 写入共享 store；设置左栏隐藏未开放页面（空分组整组隐藏）、直达未开放页面显示锁定说明；侧栏「工作伙伴 / 指挥中枢 / 项目协同」入口按功能隐藏；备份/自动化/CLI 等动作型页面按操作权限隐藏。
  - 主进程：`ipc-host` 统一调用 `checkAccountChannel(channel)`，按通道前缀拦截未开放功能域与受限权限（安装/更新、定时与自动化、渠道机器人、备份恢复、CLI 智能体会话）；`/api/project-hub/*` 对 Hub 登录会话同样校验项目协同功能；项目 API 令牌按令牌自身角色不受普通账号策略影响。
- **接口**：IPC `hub:status` 返回 `accountControl` 与当前用户 `accountAccess`；`hub:update-user` 支持 `policy: { features, permissions }`；新增 `hub:set-account-control`。HTTP 对应 `PATCH /api/hub/users/<id>`（body.policy）与 `POST /api/hub/account-control`。
- **文件**：规则 `src/lib/hub-auth.mjs`；主进程执行 `electron/hub/account-access.ts`；渲染层范围 `src/features/hub-auth/account-access.ts`。


## 忘记密码 / 离线恢复（12-29）

- 团队模式登录门禁在认证前不挂真实数据目录（fail-closed），忘记管理员密码时进不了设置页，需用本机离线工具 `scripts/hub-recover.mjs`（纯 Node，直接读写 `<hubRoot>`，不联网）：
  - `node scripts/hub-recover.mjs list`：列出账户（用户名 / 角色 / 启用 / 最近登录；不打印哈希）；
  - `node scripts/hub-recover.mjs reset-password --username <用户名>`：重置密码（省略 `--password` 时生成一次性随机密码并只显示一次），新密码沿用 hub-auth 的 `hashPassword` 与 `validatePassword`（≥6 位）；同时清掉该用户的旧会话与启动票据并写审计 `offline-reset-password`；
  - `node scripts/hub-recover.mjs personal`：临时切回个人模式（免登录进入原个人数据目录；团队账户与运行时目录保留，可再开回团队模式）。
- 所有写入前自动备份为 `<文件>.bak-<时间戳>`。重置后回登录界面直接登录，登录后可在「设置 → 登录与团队」成员行「重置密码」改成自己的密码。

## 记住账号密码（12-29）

- 登录门禁新增勾选框「记住账号密码（本机加密保存，下次自动填入）」：仅在登录成功时由主进程写入，失败不会覆盖已有记忆；取消勾选立即清除。
- 存储位置：`<hubRoot>/remembered-login.json`，经 `electron/secure-state.ts` 用系统密钥库（safeStorage：DPAPI / Keychain）加密为 `enc:v1:` 密文；无系统密钥库环境自动回退明文并输出一次 warn（与连接器凭据同口径）。
- 读写只走登录门禁两个通道：`hub:get-remembered-login`（回填表单）、`hub:clear-remembered-login`（取消勾选立即清除）；保存发生在 `hub:login` 主进程处理内、签发启动票据重启之前，不存在渲染层竞态。
- 失效同步：管理员重置密码 / 停用 / 删除账号时，若 remembered 用户名匹配则自动清除；离线 `scripts/hub-recover.mjs reset-password` 也会删除该文件，避免自动填入旧口令。
- ⛔ 共享电脑多人共用同一操作系统账户时请勿勾选；记住的是该用户名最近一次成功登录的口令。

## 登录门禁窗框与关闭行为（12-29）

- 团队模式登录门禁（`hub-auth-gate`）启用无边框窗框的三钮（最小化 / 最大化 / 关闭）：`.window-controls` 抬到 z 10001，整屏背景可拖动（卡片与控件 no-drag）；真锁屏 `AppLockGate` 仍保持整窗失活不抬升。
- 关窗确认卡 `.close-confirm-backdrop` 在登录门禁时抬到 z 10002；`window-factory` 对登录门禁（team 且未认证）**跳过「不再询问」快捷退出**，始终弹确认卡（最小化到托盘 / 完全退出 / 取消），避免误点关闭或 Alt+F4 直接退出；选「最小化到托盘」后可由托盘菜单「显示主窗口」回到登录页。
