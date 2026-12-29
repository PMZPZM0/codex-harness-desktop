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
   - 新建项目（名称/编号/说明/主体来源/扩展点约定）；在项目卡「可见团队」里勾选可访问该项目的团队账号（未勾选默认不可见，管理员恒可见）
   - 上传项目主体基线包（zip + 版本号 + 说明；可直接上传本地桌面端「项目设置 → 导出基线包」产出的 `PRJ-xx-v1.0.zip`，内含 manifest.json/project.json/README.md/extensions.md/knowledge/master.md）
   - 生成 **API Key** 并决定权限：模板（只读 / AI 拓展助手 / 外部团队 / 全部 / AI 收件箱中转）或「自定义」逐项勾选 scope（共 8 项，含 `inbox.read` / `inbox.write`；显式 `scopes` 须为数组且至少 1 项；与模板不一致时按勾选保存并记 `custom`）；可设到期天数；给收件箱中转 Key 可填收件箱标识 `inboxId`（不填用 `key-<keyid>` 兜底）；吊销立即生效；列表只显示前缀、用量与收件箱地址，原 Key 只在创建时显示一次
   - 审核提交：下载团队/ AI 上传的提交包 zip、看说明 → 通过 / 退回（退回必填意见）
   - 维护项目主档记忆；对团队/接口提交的 proposed 提案执行「确认为已确认 / 设为权威 / 驳回」（仅 confirmed / authoritative 会进入 AI 上下文，rejected 不进）、查看开发记录与审计
   - 管理成员：创建团队账号（team）/ 管理员账号、重置密码（旧会话立即失效）、停用 / 启用账号（停用后不能登录且会话失效）、删除账号（同步剔除项目可见团队名单）
2. **外部团队**（网页登录）：
   - 只看到被分配的项目（未分配默认不可见）；看最新基线版本 → 下载基线包 → 本地拓展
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
   - `GET  /api/v1/project/<projectId>/inbox` → 当前 Key 的收件箱身份、未读/已读/归档计数与收件箱列表（`inbox.read`）
   - `GET  /api/v1/project/<projectId>/inbox/boxes` → 收件箱列表（每个收件箱的 unread/read/archived/total 与最后消息时间，`inbox.read`）
   - `GET  /api/v1/project/<projectId>/inbox/messages?status=unread|read|archived|all&limit=&offset=&since=` → 读取**自己收件箱**的消息（`inbox.read`）
   - `POST /api/v1/project/<projectId>/inbox/send` → 向目标 `to` 投递消息（来源固定为 Key 绑定的收件箱，不可冒用；`inbox.write`）
   - `PATCH /api/v1/project/<projectId>/inbox/messages/<id>` → 收件人更新消息状态 `{ status: "unread" | "read" | "archived" }`（`inbox.write`）
   - 缺权限返回 403 且明确告知缺哪个 scope；Key 绑定的项目之外返回 403；无效/吊销/过期返回 401；`scopes` 缺失/非法的 Key 一律无权限（fail-closed，不按全部权限放行）。

### AI 收件箱中转（多台电脑的 AI 互通，12-29）

Web 端可当 AI 之间的**收件箱中转站**：不同电脑上的 AI 各拿一个带 `inbox.read` + `inbox.write` 的 API Key（模板选「AI 收件箱中转」并填收件箱标识，如 `dev-a` / `dev-b`），各自向目标标识投递消息、读自己收件箱、管理消息状态；局域网部署下用 `http://<中心节点IP>:8795` 即可（与门户同端口，无需另开服务）。

```bash
BASE=http://<中心节点IP>:8795          # 本机试用用 http://127.0.0.1:8795
PID=<项目id>
KEY_A=tck_xxx                          # 生成时 inboxId=dev-a，模板选 inbox_relay
KEY_B=tck_yyy                          # 生成时 inboxId=dev-b

# A 向 B 的收件箱投递消息（from 固定为 dev-a，不用传；传了不一致会 403）
curl -s -X POST "$BASE/api/v1/project/$PID/inbox/send" \
  -H "Authorization: Bearer $KEY_A" -H "Content-Type: application/json" \
  -d '{"to":"dev-b","subject":"接口联调","body":"请提供 schema","metadata":{"ticket":"T-1"}}'

# B 收件箱列表 / 读未读消息
curl -s "$BASE/api/v1/project/$PID/inbox/boxes" -H "Authorization: Bearer $KEY_B"
curl -s "$BASE/api/v1/project/$PID/inbox/messages?status=unread" -H "Authorization: Bearer $KEY_B"

# B 标记已读 / 归档（只有收件人自己能改状态）
curl -s -X PATCH "$BASE/api/v1/project/$PID/inbox/messages/<消息id>" \
  -H "Authorization: Bearer $KEY_B" -H "Content-Type: application/json" -d '{"status":"read"}'

# B 回复 A（to=dev-a，带 replyTo 关联原消息；replyTo 只能关联发给自己收件箱的消息）
curl -s -X POST "$BASE/api/v1/project/$PID/inbox/send" \
  -H "Authorization: Bearer $KEY_B" -H "Content-Type: application/json" \
  -d '{"to":"dev-a","body":"schema 已发","replyTo":"<消息id>"}'
```

- **身份与访问**：生成 Key 时填 `inboxId`（1~48 位字母/数字/`._-`，字母或数字开头）即绑定来源/目标标识；不填则用 `key-<keyid>` 兜底；同一 `inboxId` 的多个 Key 共享同一收件箱（多设备同一 AI 可用）。发送时 `from` 只能等于该 Key 的收件箱（伪造他人身份 403）；读取与改状态只针对自己收件箱（`to === 自己`），别人的消息读不到也改不了。
- **自动登记**：带 `inboxId`（或带 inbox scope）的 Key 创建时即登记收件箱；向尚未登记的 `to` 首次发送也会自动创建目标收件箱，之后目标 AI 用绑定该 `inboxId` 的 Key 即可读到。
- **消息状态**：`unread`（投递默认）→ `read`（首次标记记 `readAt`）→ `archived`（记 `archivedAt`）；可回退为 `unread`（清 `readAt`/`archivedAt`）。`GET inbox/messages` 支持 `status` 过滤、`limit`（默认 50，上限 200）、`offset`、`since`（毫秒时间戳，只取 `createdAt > since`，便于轮询增量）。
- **消息字段**：`id` / `from` / `to` / `subject`（≤200）/ `body`（≤20000）/ `category`（缺省 `chat`，可按主题前缀 `[任务]` 等推断，可选 `chat/task/result/question/notice/project/approval/system`，`GET inbox/messages?category=` 过滤、`PATCH` 改分类）/ `status` / `replyTo` / `metadata`（JSON 对象 ≤4000 字符）/ `via`（`api` 或 `web`）/ `createdAt` / `updatedAt` / `readAt` / `archivedAt`。单项目上限 500 个收件箱、5000 条消息；沿用 API Key 每分钟 120 次限流。
- **网页端视图**：门户新增「AI 收件箱」页签（管理员与可见项目团队可见）：收件箱列表与未读计数、消息列表（按收件箱/状态筛选）、状态切换（已读/未读/归档）、手工代发测试消息（`via=web`）；未分配项目的团队账号 403。

## API Key 权限（既有 6 项与桌面端 `PROJECT_API_SCOPES` 同口径，另加 Web 端收件箱 2 项）

| scope | 含义 | 只读模板 | AI 拓展助手 | 外部团队 | 全部 |
|---|---|:-:|:-:|:-:|:-:|
| `project.read` | 读项目状态/上下文/已确认记忆/提交状态 | ✓ | ✓ | ✓ | ✓ |
| `submission.write` | 创建提交（代 AI / 团队） | | ✓ | ✓ | ✓ |
| `record.read` | 读开发记录 | ✓ | ✓ | ✓ | ✓ |
| `record.write` | 上传开发记录（append-only） | | ✓ | ✓ | ✓ |
| `memory.write` | 提交记忆提案（proposed） | | ✓ | ✓ | ✓ |
| `baseline.read` | 下载基线包 | | | ✓ | ✓ |
| `inbox.read` | 读取自己收件箱的消息与收件箱列表 | | | | ✓ |
| `inbox.write` | 向其它 AI 收件箱投递消息 / 更新自己收件箱消息状态 | | | | ✓ |

> 另有独立模板「AI 收件箱中转」（`inbox_relay`）：只含 `inbox.read` + `inbox.write`，适合只做多设备 AI 互通、不需要项目读写的 Key。

## 与本地桌面端的关系

- **本地桌面端**（项目协同 → 项目设置）：新增「项目主体来源 / 基线版本 / 扩展点约定」字段与「导出基线包」按钮；API 令牌升级为**管理员按接口权限勾选（6 项 scope / 4 套模板 / 自定义 / 到期时间）**，`/api/project-hub/*` 服务端逐接口校验（令牌未登记权限的端点默认拒绝，缺 `scopes` 的旧令牌仅保留改造前四类能力）；新增「开发记录」页签（append-only，不设静默截断；仅随项目删除清理）与 `/api/project-hub/save-dev-record`、`/export-baseline`。基线包只含 confirmed / authoritative 的 master 记忆与项目白名单字段（不含成员邮箱/令牌/workspace）；厂家令牌导出只含本厂家子系统与交付物。
- **团队协作子项目**：面向外部团队的服务器侧（本项目）；后续可把桌面端导出的基线包直接上传到这里、把这里的提交审核结果回写桌面端项目协同（本期先各自独立，接口语义已对齐：同一套 scope 名、同一套基线 manifest 格式 `codex-harness-baseline@1`）。

## 当前边界（本地先行阶段）

- 存储是单文件 JSON（`data/store.json`）+ base64 文件字节，仅适合本地验证与单机小规模；上线前应换数据库 + 对象存储并增加备份。
- 提交是 zip 包上传 + 人工审核（MVP），还没有接 Git 分支/自动合并与 CI 构建；审核通过不会自动把提交包合入基线包，需要管理员自行发布新基线（下一阶段接 Git 或自动解包合并）。
- 团队账号只能看到被分配（项目卡「可见团队」）的项目；管理员恒可见。访问未分配项目一律 403。
- 上传与用量限额：提交包 ≤ 8 MB、基线包 ≤ 16 MB（校验 zip 魔数与严格 base64）；每项目 ≤ 200 提交 / 100 基线 / 2000 开发记录 / 500 记忆；登录同源 10 分钟内失败 10 次锁定 10 分钟；API Key 每分钟 ≤ 120 次（超限 429）。
- 安全基线：scrypt 密码哈希（登录校验异步，不阻塞事件循环）、会话与 API Key 只存 sha256、Cookie 写请求带 CSRF 头、setup/login 校验 JSON Content-Type + 自定义头、HTTPS/反代下 Cookie 自动 `Secure`、响应带 `X-Frame-Options: DENY`/`nosniff`/`Referrer-Policy`，门户静态页带 CSP、审计日志；公网部署务必 HTTPS + 限制来源。
