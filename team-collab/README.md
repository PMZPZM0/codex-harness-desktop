# 团队协作（team-collab）—— 服务器端子项目（本地先行）

> 配套本地桌面端「项目协同」的团队协作改造（12-29）：把**项目主体放服务器、团队下载拓展、提交审核、开发记录/记忆同步、管理员生成 API 接口并决定权限**做成独立子项目。
> 本阶段零依赖（只用 Node 内置模块）先在本地跑通，部署上线后面再说。
> **局域网内怎么把桌面端、门户、AI API 串起来**：见 `docs/TEAM-COLLAB-LAN.md`（局域网串联操作手册）。

## 本地启动

要求 Node ≥ 20（无需 `npm install`）。

```bash
node team-collab/server.mjs
# 打开 http://127.0.0.1:8795
# 首次访问 → 初始化管理员 → 新建项目 → 上传基线包（zip）→ 成员里建团队账号 / API 接口里生成 Key
```

环境变量：`TEAM_COLLAB_PORT`（默认 8795）· `TEAM_COLLAB_HOST`（默认 127.0.0.1；服务器部署时设 0.0.0.0 并放 HTTPS 反代后）· `TEAM_COLLAB_DATA`（数据目录，默认 `team-collab/data`，存 `store.json`）。

测试（起真实子进程 + 临时数据目录，跑完整链路）：

```bash
node team-collab/scripts/smoke-test.mjs   # 或 cd team-collab && npm test
```

## 角色与流程

1. **管理员**（网页）：
   - 新建项目（名称/编号/说明/主体来源/扩展点约定）
   - 上传项目主体基线包（zip + 版本号 + 说明；可直接上传本地桌面端「项目设置 → 导出基线包」产出的 `PRJ-xx-v1.0.zip`，内含 manifest.json/project.json/README.md/extensions.md/knowledge/master.md）
   - 生成 **API Key** 并决定权限：模板（只读 / AI 拓展助手 / 外部团队 / 全部）或逐项勾选 6 个 scope；可设到期天数；吊销立即生效；列表只显示前缀与用量，原 Key 只在创建时显示一次
   - 审核提交：下载团队/ AI 上传的提交包 zip、看说明 → 通过 / 退回（退回必填意见）
   - 维护项目主档记忆（master / authoritative 会进入 AI 上下文）、查看开发记录与审计
   - 管理成员：创建团队账号（team）、管理员账号
2. **外部团队**（网页登录）：
   - 看项目列表与最新基线版本 → 下载基线包 → 本地拓展
   - 上传提交（zip + 标题 + 说明）→ 在「我的提交」看审核结果与意见，可重新提交
   - 上传开发记录（append-only）、提交记忆提案（proposed，需管理员确认）
3. **AI / 脚本**（管理员生成的 API Key，`Authorization: Bearer tck_...`）：
   - `GET  /api/v1/project/<projectId>` → 项目状态（scope `project.read`）
   - `GET  /api/v1/project/<projectId>/context` → 项目主档/扩展点/基线 manifest/已确认记忆/最近开发记录（`project.read`）
   - `GET  /api/v1/project/<projectId>/baseline` → 最新基线包（JSON + base64）（`baseline.read`）
   - `POST /api/v1/project/<projectId>/submissions` → 代 AI 创建提交（`submission.write`）
   - `GET  /api/v1/project/<projectId>/submissions/<id>` → 提交状态（`project.read`）
   - `GET  /api/v1/project/<projectId>/records` → 开发记录（`record.read`）
   - `POST /api/v1/project/<projectId>/records` → 上传开发记录（`record.write`）
   - `GET  /api/v1/project/<projectId>/memory` → 已确认/权威记忆（`project.read`）
   - `POST /api/v1/project/<projectId>/memory` → 记忆提案（`memory.write`，固定 proposed/team）
   - 缺权限返回 403 且明确告知缺哪个 scope；Key 绑定的项目之外返回 403；无效/吊销/过期返回 401。

## API Key 权限（与桌面端 `PROJECT_API_SCOPES` 同口径）

| scope | 含义 | 只读模板 | AI 拓展助手 | 外部团队 | 全部 |
|---|---|:-:|:-:|:-:|:-:|
| `project.read` | 读项目状态/上下文/已确认记忆/提交状态 | ✓ | ✓ | ✓ | ✓ |
| `submission.write` | 创建提交（代 AI / 团队） | | ✓ | ✓ | ✓ |
| `record.read` | 读开发记录 | ✓ | ✓ | ✓ | ✓ |
| `record.write` | 上传开发记录（append-only） | | ✓ | ✓ | ✓ |
| `memory.write` | 提交记忆提案（proposed） | | ✓ | ✓ | ✓ |
| `baseline.read` | 下载基线包 | | | ✓ | ✓ |

## 与本地桌面端的关系

- **本地桌面端**（项目协同 → 项目设置）：新增「项目主体来源 / 基线版本 / 扩展点约定」字段与「导出基线包」按钮；API 令牌升级为**管理员按接口权限勾选（6 项 scope / 4 套模板 / 到期时间）**，`/api/project-hub/*` 服务端逐接口校验；新增「开发记录」页签（append-only）与 `/api/project-hub/save-dev-record`、`/export-baseline`。
- **团队协作子项目**：面向外部团队的服务器侧（本项目）；后续可把桌面端导出的基线包直接上传到这里、把这里的提交审核结果回写桌面端项目协同（本期先各自独立，接口语义已对齐：同一套 scope 名、同一套基线 manifest 格式 `codex-harness-baseline@1`）。

## 当前边界（本地先行阶段）

- 存储是单文件 JSON（`data/store.json`）+ base64 文件字节，仅适合本地验证与单机小规模；上线前应换数据库 + 对象存储并增加备份。
- 提交是 zip 包上传 + 人工审核（MVP），还没有接 Git 分支/自动合并与 CI 构建；审核通过不会自动把提交包合入基线包，需要管理员自行发布新基线（下一阶段接 Git 或自动解包合并）。
- 团队账号可看到全部项目（MVP）；多团队按项目隔离/授权名单待上线阶段补充。
- 安全基线：scrypt 密码哈希、会话与 API Key 只存 sha256、Cookie 写请求带 CSRF 头、审计日志；公网部署务必 HTTPS + 限制来源。
