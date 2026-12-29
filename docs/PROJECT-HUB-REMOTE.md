# 项目协同 · 服务器 / 局域网 / 容器智能体接入

项目协同的所有能力（状态读取、提交审核、会议/决议/知识等）除桌面 IPC 外，还通过 Hub 控制面 HTTP 暴露为 `/api/project-hub/*`，供服务器部署、局域网客户端、容器智能体与自动化脚本使用。**默认全部关闭（项目协同总开关 + Hub HTTP 服务），不影响正常对话与本地运行。**

## 1. 部署形态

| 形态 | 数据位置 | 接入方式 |
|---|---|---|
| 个人模式（默认） | `<userData>/project-hub/store.json` | 本机桌面界面 / 本机智能体工具；HTTP 服务不启动 |
| 团队模式·同机多用户 | 共享 `<hubRoot>/project-hub/store.json` | 桌面登录账号 + Hub 身份；项目角色按成员绑定 |
| 服务器 / 局域网 | 团队模式 + Hub HTTP 监听 | 桌面客户端或远程脚本/容器用 `http://<服务器>:<端口>/api/project-hub/*` |

### 启用步骤（服务器或局域网）
1. 设置 →「团队与项目」→「登录与团队」：切到团队模式、初始化管理员、打开「控制面 HTTP 服务」，把监听地址设为 `localhost`（配合 Nginx/Caddy HTTPS 反向代理）或局域网网卡地址（界面上填写实际监听地址）。
   - 非回环监听必须显式设置环境变量 `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1`（否则服务拒绝启动并写审计，`electron/hub/http-server.ts`）。
   - 公网/不可信局域网请务必放在 HTTPS 反向代理之后，限制访问来源；令牌走 `Authorization: Bearer`。
2. 设置 →「团队与项目」→「项目协同」右上角打开**项目协同开关**（默认关闭；关闭时 `/api/project-hub/*` 一律 403）。
3. 项目设置里创建项目、子系统、成员（绑定 Hub 登录账号并分配项目角色：甲方负责人/评审人、厂家项目经理/成员、观察员）。
4. 确认项目工作区（默认 `<project-hub>/workspaces/<项目id>`，可在项目主档改成服务器上的绝对路径）。

## 2. 鉴权

两种 Bearer 令牌二选一：

1. **Hub 登录会话令牌**：`POST /api/hub/login` `{ username, password }` → `{ token }`。身份按该 Hub 账号在项目里的成员角色判权（管理员兜底）。适合人/脚本以某账号身份操作。
2. **项目 API 令牌**（推荐给容器智能体/远程脚本）：在桌面「项目协同 → 项目设置 → 项目 API 令牌」创建（甲方负责人/管理员），角色选定后原值只显示一次（`phb_...`）。身份被收窄到**该令牌绑定的项目 + 角色/厂家**，不是系统管理员，吊销立即失效。适合互不信任的厂家或独立容器。

## 3. API 端点

Base：`http://<host>:<port>`；请求/响应 JSON；写操作 `Content-Type: application/json`（≤512KB）。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/project-hub/ping` | 当前身份（是否令牌、角色、绑定项目） |
| GET | `/api/project-hub/state` | 当前身份可见的项目协同快照（已按角色与厂家裁剪） |
| POST | `/api/project-hub/save-submission` | 新建/修改提交草稿（字段同 IPC：projectId、subsystemId、title、type、description、content、attachments、files、submit? 不含 submit，送审用下一个） |
| POST | `/api/project-hub/submission-action` | `{ submissionId, action, comment? }`：submit / start_review / approve / return / resubmit / baseline / change / delete（退回必须 comment） |
| POST | `/api/project-hub/save-knowledge` | 写项目记忆（scope: master / vendor / interface） |
| POST | `/api/project-hub/knowledge-action` | 记忆确认 / 设权威 / 取代 / 废止 |
| POST | `/api/project-hub/save-deliverable`、`save-milestone`、`save-risk`、`save-action` | 交付物 / 里程碑 / 风险 / 待办维护（按角色受权） |
| POST | `/api/project-hub/save-meeting`、`meeting-action` | 会议与纪要动作（发布纪要确认决议并写主档） |

响应：成功 200 `{ ok: true, state?, result? }`（`state` 为按当前身份裁剪的新快照）；业务拒绝 400 `{ ok: false, error }`；未开启 403；令牌无效/未登录 401；未知路由 404。

### 示例（容器 / 脚本）
```bash
BASE=http://localhost:8787
TOKEN=phb_xxx   # 项目 API 令牌（或 /api/hub/login 拿到的会话令牌）

curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/project-hub/state"

curl -s -X POST "$BASE/api/project-hub/save-submission" \
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"projectId":"prj_xxx","subsystemId":"sys_xxx","title":"接口设计 V1","type":"design","content":"……","files":["dist/interface.pdf"]}'

curl -s -X POST "$BASE/api/project-hub/submission-action" \
  -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"submissionId":"SUB-001","action":"submit"}'
```
`files` 路径必须是**服务器上**项目工作区内的路径（容器需把服务器项目工作区挂载到容器同路径，或在 `content` 中直接给正文、用 `attachments` 传链接）。提交文件由服务端复制到 `<workspace>/.codex-harness/project/submissions/<stage>/<编号>/`。

## 4. 局域网 / 服务器注意事项

- 默认只允许回环监听；局域网访问需设 `host` + `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1`，并优先使用 HTTPS 反向代理与防火墙白名单。
- 团队模式的数据共享靠同一文件系统上的 `<hubRoot>/project-hub`；**不是**多机实时同步数据库——桌面端与服务器必须指向同一台机器的数据目录（桌面客户端不要各自用本地路径另存）。
- 多机多人同时写同一 `store.json` 由文件锁 + 原子 rename 保护；但高并发场景仍建议统一经服务器 HTTP 写入，避免共享盘锁语义差异。
- 收件箱是每用户本地运行时文件（`<userData>/inbox/inbox.json`）；服务端模式不会把审批通知推到远程客户端收件箱（远程智能体可轮询 `/api/project-hub/state` 的待审核列表）。桌面端操作通知正常进本机收件箱。
- 自动同步外部 PM 的定时器只在打开了项目协同开关且已登录的桌面运行进程中运行；服务器无人值守场景可先保持一台桌面/服务进程常驻，或后续按扩展点接定时任务。
- 项目 API 令牌只存 sha256，丢失去设置页吊销重建。

## 5. 容器智能体协作方式

1. 在项目设置里为容器创建专用项目 API 令牌（例如 `vendor_member` / `vendor_pm`，绑定某厂家）。
2. 容器通过环境变量拿到 `PROJECT_HUB_URL` 与 `PROJECT_HUB_TOKEN`，启动时先 `GET /api/project-hub/state` 读项目上下文、我的角色与待审核；产出通过 `save-submission` + `submission-action` 提交；需要看记忆用 `state` 里的 `knowledge`，写记忆用 `save-knowledge`。
3. 若容器里运行的是 Codex/CLI 智能体，也可以把桌面端项目协同的 `project_status / project_submit / project_submission_action / project_knowledge` 工具语义对应到上述 HTTP 调用（HTTP 是同一套 ops/RBAC）；或把容器挂载到项目工作区并只通过 HTTP 提交文件。
4. 独立容器/厂家之间**不共享**令牌与工作区：各拿各的项目令牌（角色/厂家不同），通过项目主档、接口区记忆与提交审核协作；甲方主档与验收权限仍在甲方角色手里。
