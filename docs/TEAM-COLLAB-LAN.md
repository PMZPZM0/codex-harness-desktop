# 团队协作 · 局域网串联操作手册

> 适用版本：桌面端 0.0.87（含项目协同「团队协作改造」）+ `team-collab/` 子项目（本地先行版）。
> 配套可视化指南：浏览器直接打开 `docs/TEAM-COLLAB-VISUAL-GUIDE.html`（全景拓扑 / 网页门户两种视角 / 六步落地 / 权限与密钥 / 日常数据流 / 验收排障）。
> 目标：在公司局域网内，用一台常开电脑做「中心节点」，把**桌面端项目管理**、**团队协作门户**、**AI/脚本 API** 串成一条可用的协作链路。
> 说明：文中所有地址均用占位符 `<中心节点IP>` 等表示，真实值以你所在局域网为准；请勿把本手册里的端口直接映射到公网。

---

## 1. 这套串联解决什么问题

- 甲方（管理员）在**桌面端**维护项目主档、扩展点约定、开发记录，并导出「项目主体基线包」。
- 外部团队通过**浏览器登录团队协作门户**：下载基线包 → 本地开发拓展 → 上传提交 zip → 等待审核 → 上传开发记录 / 记忆提案。
- AI / 脚本通过**管理员签发的 API Key** 读写项目上下文、主体、提交、记录与记忆；桌面端内部智能体通过**项目 API 令牌（`phb_`）**调用本机 `/api/project-hub/*`。
- 管理员在门户里统一审核，通过/退回，并决定每个 Key 能用哪些接口（6 项 scope）。

### 当前阶段的口径（重要）

| 能力 | 现状 |
|---|---|
| 团队浏览器访问门户 | ✅ 可用（`team-collab` 默认 8795） |
| 外部 AI / 脚本调项目 API | ✅ 可用（`/api/v1/project/<id>/*`，Bearer Key） |
| 桌面端本机项目协同 + `phb_` 令牌 | ✅ 可用（控制面 HTTP 默认 17900） |
| 桌面端 ↔ 门户自动同步 | ❌ 未内置，**当前靠基线包 zip 手工上传 / 重新上传** |
| 两套账号体系 | ❌ 不互通：桌面端 Hub 账号与门户账号需各自创建 |
| 提交审核通过后自动合入基线 / CI | ❌ 未实现，需管理员手工发布新基线 |
| 多团队按项目隔离 | ✅ 项目卡「可见团队」勾选可访问账号；未分配默认不可见（管理员恒可见） |

---

## 2. 拓扑与角色

```
                    公司局域网（同一网段，<中心节点IP> 固定不变）
                                  │
      ┌───────────────────────────┴──────────────────────────────────────┐
      │ 中心节点（常开电脑，Node ≥ 20）                                       │
      │                                                                   │
      │  ① team-collab 门户  监听 0.0.0.0:8795                              │
      │     · 浏览器：管理员 / 团队 登录、下载基线、上传提交、审核、开发记录、记忆 │
      │     · API：/api/v1/project/<id>/*  （tck_ Key，按 scope 校验）        │
      │     · 数据：TEAM_COLLAB_DATA 目录下的 store.json                     │
      │                                                                   │
      │  ② 桌面端 Codex Harness（团队模式 + 控制面 HTTP 127.0.0.1 或 0.0.0.0:17900） │
      │     · 完整桌面界面：项目协同、导出基线包、开发记录页签、生成 phb_ 令牌    │
      │     · 项目开关必须打开，且须先开通团队模式才能打开                       │
      └───────────────────────────────────────────────────────────────────┘
              ↑ 浏览器 / curl                                  ↑ 浏览器 / API
       外部团队电脑、手机、平板                          甲方内部开发机、AI 脚本
```

**角色**

- **系统管理员**：桌面端与门户的管理员。负责建项目、定基线、审核、发 Key、管账号。
- **外部团队**：只有门户账号，看不到桌面端；只能看到管理员分配的项目，并拿基线、交提交、传记录/提案。
- **AI / 脚本**：只带 API Key 调 `team-collab`；桌面端内部脚本带 `phb_` 令牌调 `/api/project-hub/*`。
- **中心节点**：跑服务的机器，建议是公司内网里长期开机、IP 固定的那台（可以就是管理员自己的开发机）。

---

## 3. 部署前准备清单

- [ ] 中心节点已安装 **Node.js ≥ 20**（`node -v` 验证），并且本仓库/发布目录可执行。
- [ ] 中心节点在路由器里做了 **DHCP 静态绑定**，拿到固定内网 IP（记为 `<中心节点IP>`）。
- [ ] 其他电脑 / 手机与中心节点在**同一局域网网段**，能 ping 通或能访问其共享。
- [ ] 管理员知道中心节点 Windows 防火墙的放行方法（需管理员权限终端；Linux 用 `ufw`/`firewalld`）。
- [ ] 准备一个**固定的数据目录**存放门户数据（如 `D:\CodexTeamCollabData`），并被纳入备份。
- [ ] 规划好项目编号体系（门户项目编号与桌面端项目编号保持一致，便于人工对账）。

---

## 4. 第一步：网络与防火墙

### 4.1 找到中心节点内网 IP

- Windows：`ipconfig` 看 IPv4 地址（形如 `192.168.x.x` 或 `10.x.x.x`）；或 PowerShell：
  ```powershell
  Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' } | Select-Object IPAddress, InterfaceAlias
  ```
- Linux：`hostname -I`

### 4.2 放行端口（Windows 管理员终端）

```bat
netsh advfirewall firewall add rule name="team-collab" dir=in action=allow protocol=TCP localport=8795
netsh advfirewall firewall add rule name="codex-hub" dir=in action=allow protocol=TCP localport=17900
```

Linux（ufw）：
```bash
sudo ufw allow 8795/tcp
sudo ufw allow 17900/tcp
```

> 只在可信内网放行；不要把这两个端口直接映射到公网。跨网/远程访问请走 VPN（WireGuard/Tailscale）或 HTTPS 反向代理（见第 11 节）。

### 4.3 验证网络可达

在**另一台**局域网设备上打开：`http://<中心节点IP>:8795/api/status`，能返回 JSON（未初始化时也是合法响应）即网络通。浏览器截图或 `curl` 均可。

---

## 5. 第二步：启动 team-collab 门户

### 5.1 临时启动（先验证）

在仓库根目录执行（Git Bash）：
```bash
TEAM_COLLAB_HOST=0.0.0.0 TEAM_COLLAB_PORT=8795 TEAM_COLLAB_DATA="D:/CodexTeamCollabData" node team-collab/server.mjs
```

Windows PowerShell：
```powershell
$env:TEAM_COLLAB_HOST="0.0.0.0"
$env:TEAM_COLLAB_PORT="8795"
$env:TEAM_COLLAB_DATA="D:\CodexTeamCollabData"
node team-collab\server.mjs
```

启动后终端应打印监听地址；保持终端不关，先用本机与另一台设备验证（第 5.4 节）。

### 5.2 首次访问与初始化

浏览器打开 `http://<中心节点IP>:8795`：
1. 初始化第一个管理员账号（记住用户名/密码；密码以 scrypt 哈希存储，**忘记只能重置**）。
2. 登录后进入管理员后台，先建一个测试项目确认流程。
3. 按第 8 节把桌面端导出的基线上传进来。

### 5.3 设成开机自启（稳定运行必备）

**Windows（NSSM，推荐）**：
```bat
nssm install TeamCollab "C:\Program Files\nodejs\node.exe" "D:\Codex Harness Desktop\team-collab\server.mjs"
nssm set TeamCollab AppEnvironmentExtra TEAM_COLLAB_HOST=0.0.0.0 TEAM_COLLAB_PORT=8795 TEAM_COLLAB_DATA=D:\CodexTeamCollabData
nssm set TeamCollab AppDirectory "D:\Codex Harness Desktop"
nssm set TeamCollab AppStdout "D:\CodexTeamCollabData\server.log"
nssm set TeamCollab AppStderr "D:\CodexTeamCollabData\server.err.log"
nssm start TeamCollab
```
没有 NSSM 时，可用「任务计划程序」新建任务：触发器「计算机启动时」，操作「启动程序 node.exe，参数 `team-collab\server.mjs`，起始于仓库根目录」，并在系统环境变量里配置上面三个变量。

**Linux（systemd）**：写 `/etc/systemd/system/team-collab.service`，`ExecStart=/usr/bin/node /opt/.../team-collab/server.mjs`，`Environment=` 三个变量，然后 `systemctl enable --now team-collab`。

### 5.4 门户冒烟

- 本机：`curl http://127.0.0.1:8795/api/status`
- 另一台设备：`http://<中心节点IP>:8795` 能出登录/初始化页面。
- 仓库自带端到端测试（使用临时数据目录，不碰生产数据）：
  ```bash
  node team-collab/scripts/smoke-test.mjs
  ```
  期望末尾输出全部通过（54 项）。

> 注意：`team-collab/data/` 已被 `.gitignore` 忽略；生产数据请用 `TEAM_COLLAB_DATA` 指到仓库外目录，避免误提交和清理时误删。

---

## 6. 第三步：准备桌面端（中心节点本机）

### 6.1 打开团队模式与项目协同

1. 启动桌面端 → 「设置 → 登录与团队」→ 开通**团队模式**（推荐「用户名独立文件」）。
2. 进入「项目协同」→ 右上角打开**项目协同总开关**。
   - 个人模式下开关是置灰的，必须先开通团队模式；
   - 总开关关闭时，智能体不注入项目上下文、`project_*` 工具不可见、HTTP 接口返回 403。
3. 在「项目设置」里建项目、成员、子系统；需要时点「导出基线包」得到 `PRJ-xx-v1.0.zip`。

### 6.2 打开控制面 HTTP 服务（给局域网脚本 / AI 用）

1. 「设置 → 登录与团队 → 控制面 HTTP 服务」：
   - 打开开关；
   - **监听地址**：`0.0.0.0`（或 `<中心节点IP>`）；
   - **端口**：`17900`（默认）；
   - 点「保存并应用」，状态应显示「运行中」。
2. ⚠️ 代码强制要求：非回环监听必须带环境变量 `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1`，否则服务拒绝启动并写审计。带变量启动桌面端：

   Git Bash：
   ```bash
   CODEX_HARNESS_HUB_ALLOW_PUBLIC=1 npm start
   ```
   PowerShell：
   ```powershell
   $env:CODEX_HARNESS_HUB_ALLOW_PUBLIC="1"; npm start
   ```
   打包版：在「系统属性 → 环境变量」里加该变量后重启应用，或用带变量的快捷方式启动。

3. 从另一台设备验证：
   ```bash
   curl http://<中心节点IP>:17900/api/project-hub/state
   ```
   未登录时应返回 401；能返回 401 即服务可达，再用管理员会话或令牌调通（第 10 节）。

> 桌面端是运行打包产物的：改了代码必须 `npm run build` 并重启应用；仅在本机用则监听 `127.0.0.1` 更安全。

---

## 7. 第四步：账号、项目与基线对接

### 7.1 两套账号（需分别创建）

| 体系 | 位置 | 用途 |
|---|---|---|
| 桌面端 Hub 账号 | 桌面端「设置 → 登录与团队」 | 登录桌面端、作为项目协同成员/负责人 |
| 门户账号 | `http://<中心节点IP>:8795` 管理员后台 → 成员 | 外部团队登录网页、下载/提交/记录/提案 |

建议：同一批人两边用相同用户名，便于人工对应；门户里只给外部团队建 `team` 角色。

### 7.2 基线对接（目前手工）

1. 桌面端管理员：项目协同 → 项目设置 → **导出基线包**，得到 `PRJ-xx-v1.0.zip`（内含 `manifest.json / project.json / README.md / extensions.md / knowledge/master.md`）。
2. 门户管理员：新建项目（**编号与桌面端一致**，如 `PRJ-01`），上传这个 zip 作为基线，填版本号与说明。
3. **分配可见团队**：在项目卡片「可见团队」里勾选团队账号并保存；未勾选的团队看不到该项目（默认拒绝，管理员恒可见）。
4. 团队在门户下载同一份 zip，在本地仓库按 `extensions.md` 的约定拓展。
5. 团队完成后在门户上传提交 zip + 标题 + 说明；管理员审核（通过/退回，退回必填意见）。
6. 审核通过后，管理员把新的主体重新打包（或把提交内容并入本地工作区后再次导出基线包），在门户上传为**新版本基线**，进入下一轮。

> 桌面端「导出基线包」只包含 **confirmed / authoritative 的 master 记忆**（proposed、已废止口径不进包）与项目白名单字段（不含成员邮箱、令牌、workspace 路径）；厂家角色令牌导出的包只含本厂家子系统/交付物。

> 后续若实现「桌面端绑定服务器」，第 4~5 步可自动化；当前版本先按手工流程走。

---

## 8. 第五步：生成 API Key 与桌面端令牌

### 8.1 门户 API Key（给外部团队 / AI / 脚本）

管理员在门户项目页「API 接口」里生成：

- **模板**：只读 / AI 拓展助手 / 外部团队 / 全部 / AI 收件箱中转（只含 `inbox.read` + `inbox.write`，给多台电脑的 AI 互发收件箱消息，见 8.3）；
- **逐项权限**（8 项 scope：既有 6 项与桌面端同口径，另加 `inbox.read` / `inbox.write` 两项用于 Web 端收件箱中转）：

| scope | 含义 | 只读 | AI 拓展助手 | 外部团队 | 全部 |
|---|---|:-:|:-:|:-:|:-:|
| `project.read` | 读项目状态 / 上下文 / 已确认记忆 / 提交状态 | ✓ | ✓ | ✓ | ✓ |
| `submission.write` | 创建提交 | | ✓ | ✓ | ✓ |
| `record.read` | 读开发记录 | ✓ | ✓ | ✓ | ✓ |
| `record.write` | 上传开发记录（append-only） | | ✓ | ✓ | ✓ |
| `memory.write` | 提交记忆提案（固定 proposed / team） | | ✓ | ✓ | ✓ |
| `baseline.read` | 下载基线包 | | | ✓ | ✓ |
| `inbox.read` | 读自己收件箱消息 / 收件箱列表 | | | | ✓ |
| `inbox.write` | 向目标 AI 收件箱投递 / 改自己收件箱消息状态 | | | | ✓ |

- **到期天数**：建议给外部团队/AI 设 7~30 天；到期或吊销立即失效（返回 401）。
- **原 Key 只在创建时显示一次**，服务端只存 sha256；列表只显示前缀与用量。丢失只能重新生成。
- 模板可选 4 套预设，也可选「自定义」逐项勾选（显式 `scopes` 必须是 id 数组且至少 1 项；与模板不一致时按勾选保存并记为 `custom`）；`scopes` 缺失/非法的 Key 一律无权限（fail-closed）。
- 每个 Key 绑定一个项目；跨项目访问返回 403。

### 8.2 桌面端项目 API 令牌（`phb_`，给本机/内网脚本调 `/api/project-hub/*`）

桌面端 → 项目协同 → 项目设置 → 「新建令牌」：
- 选角色（厂家成员 / 评审人 / 负责人等）、所属厂家（厂家角色必选）；
- 选模板或勾选 6 项 scope、到期天数；
- 原令牌只显示一次；吊销立即失效。
- 调用示例：`Authorization: Bearer phb_...` 调 `http://<中心节点IP>:17900/api/project-hub/<操作>`。

> 注意：门户 Key（`tck_`）只对 `team-collab` 有效；桌面端令牌（`phb_`）只对桌面端 Hub HTTP 有效。两者不要混用。

### 8.3 AI 收件箱中转（局域网多台电脑的 AI 互通）

Web 端（`team-collab`，8795）同时充当**不同电脑上 AI 的收件箱中转站**：不需要另开服务或额外端口，局域网里能访问 8795 的电脑上的 AI 都能用。每台电脑 / 每个 AI 拿一个带 `inbox.read` + `inbox.write` 的 Key（管理员在「API 接口」生成：模板选「AI 收件箱中转」，填**收件箱标识 `inboxId`**，如 `dev-a`、`dev-b`），即可按目标投递与读取：

```bash
BASE=http://<中心节点IP>:8795
PID=<项目id>
KEY_A=tck_...   # inboxId = dev-a
KEY_B=tck_...   # inboxId = dev-b

# 电脑 A 的 AI → 投递给电脑 B 的收件箱（来源固定 dev-a，不可伪造）
curl -s -X POST "$BASE/api/v1/project/$PID/inbox/send" \
  -H "Authorization: Bearer $KEY_A" -H "Content-Type: application/json" \
  -d '{"to":"dev-b","subject":"联调请求","body":"请给我接口 schema","metadata":{"ticket":"T-1"}}'

# 电脑 B 的 AI → 看收件箱列表 / 读未读 / 标已读 / 回复
curl -s "$BASE/api/v1/project/$PID/inbox/boxes" -H "Authorization: Bearer $KEY_B"
curl -s "$BASE/api/v1/project/$PID/inbox/messages?status=unread" -H "Authorization: Bearer $KEY_B"
curl -s -X PATCH "$BASE/api/v1/project/$PID/inbox/messages/<消息id>" \
  -H "Authorization: Bearer $KEY_B" -H "Content-Type: application/json" -d '{"status":"read"}'
curl -s -X POST "$BASE/api/v1/project/$PID/inbox/send" \
  -H "Authorization: Bearer $KEY_B" -H "Content-Type: application/json" \
  -d '{"to":"dev-a","body":"schema 已发","replyTo":"<消息id>"}'
```

- 收件箱地址 = Key 生成时填的 `inboxId`（1~48 位字母/数字/`._-`；不填则 `key-<keyid>`）；同一 `inboxId` 的多个 Key 共享一个收件箱，适合同一 AI 多台设备轮询或接管。
- 权限边界：`from` 只能等于自己 Key 绑定的收件箱（冒用 403）；只能读 / 改发给自己的消息（收件箱隔离）；状态 `unread` → `read` → `archived`（可回退 `unread`）；向尚未登记的目标发消息会自动建收件箱。
- 网页端也可查看：门户「AI 收件箱」页签（管理员 + 可见项目团队）能看收件箱列表、未读数、消息、按状态/分类筛选、改状态/分类与手工代发测试消息；未分配项目的团队账号 403。
- 邮件分类：`category` 支持 `chat / task / result / question / notice / project / approval / system`，`POST inbox/send` 可带 `category`（或按主题前缀 `[任务]` 等推断），`GET inbox/messages?category=task` 按分类取，`PATCH inbox/messages/<id> {"category":"project"}` 改分类；桌面端收件箱使用教程（「使用教程」按钮弹窗）有完整分类与邮件规范/配套工具说明。
- 轮询建议：`GET inbox/messages?status=unread&since=<上次最新 createdAt>` 取增量（`limit` 默认 50、上限 200）；Key 沿用每分钟 120 次限流；单项目上限 500 收件箱 / 5000 消息。
- 跨网同样走第 11 节安全口径（VPN 或 HTTPS 反代；不要把 8795 直接映射公网）；Key 泄露立即在门户吊销重建。

---

## 9. 日常操作流程

### 9.1 外部团队（网页）

1. 浏览器打开 `http://<中心节点IP>:8795`，用管理员分配的账号登录。
2. 项目列表 → 下载最新基线包 → 本地开发。
3. 「我的提交」→ 上传 zip + 标题 + 说明 → 等待审核 → 看意见，必要时重新提交。
4. 「开发记录」上传本次拓展的说明（append-only，只增不改）。
5. 「记忆提案」提交新的接口口径/约定（状态 proposed；管理员在「项目记忆」里点「确认为已确认 / 设为权威 / 驳回」，确认或设权威后才进入给 AI 的上下文，驳回的不进）。

### 9.2 管理员（网页 + 桌面端）

1. 门户：审核队列逐条处理（通过 / 退回并写原因）；「项目记忆」里确认 / 设权威 / 驳回提案；维护主档记忆；看开发记录与审计。
2. 门户：「成员」建团队账号、重置密码（重置后旧会话立即失效）、停用 / 启用账号；项目卡「可见团队」勾选可访问该项目的团队；「API 接口」生成 / 吊销 Key、看到期与用量。
3. 桌面端：把通过的主体并入本地工作区；用「导出基线包」发新版本；在本机项目协同里继续内部开发与 AI 协作。

### 9.3 AI / 脚本（API 调用示例）

变量：`BASE=http://<中心节点IP>:8795`，`KEY=tck_...`，`PID=<项目id>`。

```bash
# 读项目上下文（project.read）
curl -s "$BASE/api/v1/project/$PID/context" -H "Authorization: Bearer $KEY"

# 下载最新基线包（baseline.read）→ 返回 base64
curl -s "$BASE/api/v1/project/$PID/baseline" -H "Authorization: Bearer $KEY"

# 上传开发记录（record.write）
curl -s -X POST "$BASE/api/v1/project/$PID/records" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"title":"接口改动说明","content":"...","tags":["v1"]}'

# 创建提交（submission.write）：base64 为提交 zip 的 base64 字符串，必填 title 与 base64
curl -s -X POST "$BASE/api/v1/project/$PID/submissions" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d "{\"title\":\"扩展模块提交\",\"note\":\"改动说明\",\"filename\":\"ext.zip\",\"base64\":\"$(base64 -w0 ext.zip)\"}"

# 记忆提案（memory.write，固定 proposed；scope 只能 master 或 team）
curl -s -X POST "$BASE/api/v1/project/$PID/memory" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"title":"扩展点约定-诊断接口","content":"...","scope":"team"}'
```

把 `BASE` 与 `KEY` 放到脚本环境变量或 `.env`（不要提交进仓库）；Key 一旦泄露，立刻在门户吊销并重新生成。

---

## 10. 验收清单（上线前逐条打勾）

- [ ] 另一台设备能打开 `http://<中心节点IP>:8795` 并看到登录页
- [ ] 管理员能登录门户、建项目、上传桌面端导出的基线 zip
- [ ] 门户新建团队账号 → 该账号登录后能下载基线包
- [ ] 团队账号上传提交 zip → 管理员看到待审 → 退回（必填意见）→ 团队看到意见并重新提交
- [ ] 管理员通过后，门户基线列表可上传新版本基线
- [ ] 生成 `tck_` Key：`context` 可用；缺 `record.write` 的 Key 调 `records` 返回 403 且明示缺哪个 scope；吊销后返回 401
- [ ] 门户上传开发记录成功，管理员可见；记忆提案出现在待确认列表
- [ ] 桌面端控制面 HTTP 可达（401 正常响应）；管理员或 `phb_` 令牌能调 `/api/project-hub/state` 拿到项目快照
- [ ] 桌面端「开发记录」页签可上传、列表可见
- [ ] 重启桌面端后上述能力仍在；重启中心节点后门户自动恢复（若配了自启）

---

## 11. 安全与备份

- **只在内网使用**：8795 / 17900 不映射公网。确需跨网，用 WireGuard / Tailscale 组网，或加反向代理（Caddy/Nginx）+ HTTPS + 访问控制。
- **最小权限**：外部团队只发 `external_team` 或更小模板；给 AI 的 Key 不配 `baseline.read` 时无法拿整包；到期天数从紧；定期在门户审一遍 Key 列表，吊销不用的。
- **密钥卫生**：`tck_`、`phb_`、管理员密码不进代码、不进日志、不进群聊；只放环境变量/本机配置。发现泄露立即吊销。
- **内置限额（12-29 加固，防止单文件存储被撑爆）**：
  - 上传：提交包 ≤ 8 MB、基线包 ≤ 16 MB（均须为合法 zip：校验 PK 魔数 + 严格 base64）；每项目 ≤ 200 个提交、100 个基线、2000 条开发记录、500 条记忆；
  - 限流：登录同一来源 10 分钟内失败 10 次锁定 10 分钟（429，异步 scrypt 不阻塞事件循环）；API Key 每分钟最多 120 次（429）；
  - 会话 Cookie 在 HTTPS/反代 `x-forwarded-proto: https` 下自动带 `Secure`；响应带 `X-Frame-Options: DENY`、`nosniff`、`Referrer-Policy: no-referrer`，门户静态页带 CSP。
- **数据备份**：门户全部数据在 `TEAM_COLLAB_DATA` 下的 `store.json`（以及可能的日志）。每日复制备份一份到另一块盘/另一台机；恢复时停服务 → 放回文件 → 起服务。
- **桌面端备份**：项目协同数据在其用户数据目录，随桌面端数据定期备份；基线包 zip 也建议归档一份。
- **账号恢复（门户）**：忘记密码由另一名管理员在门户「成员」里重置密码（重置后该账号旧会话立即失效）或停用/启用账号；仅有一个管理员且忘记密码时，停服务后离线修改 `store.json` 里相应用户的 `password` 字段（参照 `team-collab/lib/auth.mjs` 的哈希格式并先备份）。
- **离线工具（桌面端 hub-recover）**：建议先退出桌面端应用再执行（脚本与运行中的应用不共享文件锁）；优先省略 `--password` 让工具生成一次性随机密码，避免明文留在命令历史。

---

## 12. 常见故障排查

| 症状 | 可能原因 | 处理 |
|---|---|---|
| 本机能打开，另一台设备打不开 | 防火墙没放行 / 服务只监听 127.0.0.1 | 确认启动时 `TEAM_COLLAB_HOST=0.0.0.0`；检查防火墙规则；确认同网段、未开 AP 隔离 |
| 门户 8795 正常，桌面端 17900 连不上 | 桌面端服务未启动 / 未设 `ALLOW_PUBLIC` / 监听地址仍为 127.0.0.1 | 设置里改监听地址并存应用；带 `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1` 启动桌面端；看服务状态提示的原因 |
| 桌面端 `/api/project-hub/*` 全 403 | 项目协同总开关关闭 / 个人模式 | 先开通团队模式 → 打开项目协同总开关 |
| AI 调 API 返回 403 | Key 缺少对应 scope / 跨项目 / 项目协同未开 | 看错误里明示的 scope；在门户生成带该权限的 Key；确认 Key 所属项目与 `PID` 一致 |
| AI 调 API 返回 401 | Key 被吊销 / 过期 / 拼写错 | 重新生成 Key 并更新脚本环境变量 |
| 忘记门户管理员密码 | 单管理员无他人可重置 | 有多个管理员时在「成员」重置密码；单管理员见第 11 节离线重置 |
| 登录返回 429 | 同一来源 10 分钟内失败 10 次被锁定 | 等待 10 分钟或重启门户服务清除计数；核对密码大小写 |
| 上传返回 400/413/429 | 非 zip、包体超限（提交 8 MB / 基线 16 MB）或达到数量上限 | 检查文件头与大小；清理旧数据或改用更大规模存储 |
| 团队打开项目返回 403 | 管理员未在项目卡「可见团队」勾选该账号 | 管理员在项目卡勾选并保存 |
| 重启后门户未恢复 | 未设开机自启 | 按第 5.3 节配置 NSSM/systemd/计划任务 |
| 提交通过后团队拿到的基线没变 | 当前不自动合并 | 管理员手工并包后导出新基线并重新上传（第 7.2 节） |
| 桌面端看不到「开发记录」页签 / 权限化令牌弹窗 | 还在跑旧构建产物 | `npm run build` 后**重启桌面端** |

---

## 13. 当前边界与下一步

**已知边界（本阶段有意未做）**
- 桌面端 ↔ 门户没有自动同步：基线上传、记录/记忆回写均为手工；
- 两套账号体系不互通；
- 门户为单 JSON + base64 存储，适合单机小规模（已有上传体量 / 数量配额 / 登录与 Key 限流，但仍是单文件，不适合大规模）；
- 提交审核不自动合入基线，无 CI、无 Git 分支；
- 门户本身无 HTTPS（仅内网使用可接受；跨网请前置 HTTPS 反代，Cookie 会自动带 Secure）。

**下一步建议（按优先级）**
1. 桌面端项目设置新增「团队协作服务器」：填服务器地址 + `tck_` Key，实现一键上传基线、拉取提交与审核结果、同步开发记录与记忆；
2. 打开门户账号与桌面端团队账号（同一套用户库或单点登录）；
3. 门户换数据库 + 对象存储、自动备份；
4. 接入 Git 分支与 CI，审核通过后自动发布新基线；
5. 若需跨网访问，给门户加 HTTPS 反向代理与访问控制。

---

## 14. 速查

```bash
# 启动门户（对内网开放）
TEAM_COLLAB_HOST=0.0.0.0 TEAM_COLLAB_PORT=8795 TEAM_COLLAB_DATA="D:/CodexTeamCollabData" node team-collab/server.mjs

# 门户端到端自测（临时数据目录）
node team-collab/scripts/smoke-test.mjs

# 带内网监听许可启动桌面端（Git Bash）
CODEX_HARNESS_HUB_ALLOW_PUBLIC=1 npm start

# 验证
curl http://<中心节点IP>:8795/api/status
curl http://<中心节点IP>:17900/api/project-hub/state
```

- 门户代码与接口：`team-collab/README.md`
- 桌面端项目协同与令牌：`docs/PROJECT-HUB.md`、`docs/PROJECT-HUB-REMOTE.md`
- 团队账号与模式：`docs/HUB-AUTH.md`
