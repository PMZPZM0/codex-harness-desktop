# Harness PM Bridge 协议（外部厂家 PM 系统对接规范）

版本 v1（12-29）。厂家自己的 PM 系统（自建、禅道/Redmine/TAPD 等）只要暴露下面 3 个 JSON 接口，就能在甲方 AI 客户端的「项目协同 → 外部 PM 连接器」里配置为
**标准桥接协议（Bridge）** 连接器，实现自动双向同步。Jira 无需桥接，直接选 Jira 适配器（见文末）。

- 根地址：配置里填的「系统地址」（如 `https://pm.vendor.example`，可带路径前缀，末尾斜杠自动去掉）
- 认证：请求头 `Authorization: Bearer <访问令牌>`（令牌在甲方客户端加密保存；如内网无需认证，令牌可留空）
- 请求/响应均为 `application/json; charset=utf-8`
- 所有接口响应建议带 `{ "ok": true }`；失败时返回非 2xx 或 `{ "ok": false, "error": "说明" }`
- 同步客户端单次请求超时 20 秒；同一 origin 的请求串行发送
- 单次同步最多处理 400 条

## 1. 连通性测试：`GET /api/harness-pm/v1/ping`

响应：

```json
{ "ok": true, "name": "厂家自建 PM" }
```

## 2. 拉取变更：`GET /api/harness-pm/v1/items?project=<外部项目编号>&since=<毫秒时间戳>`

- `project`：配置里的「外部项目编号」
- `since`：可选，上次成功拉取时间往前推 60 秒（增量窗口）；首次同步不带

响应：

```json
{
  "ok": true,
  "items": [
    {
      "externalId": "PROJ-TASK-12",
      "type": "deliverable",
      "name": "统一身份认证接口设计",
      "status": "in_progress",
      "dueDate": "2026-02-10",
      "ownerName": "王工",
      "note": "接口评审已通过",
      "acceptanceCriteria": "字段与甲方接口规范一致",
      "updatedAt": 1767000000000,
      "deleted": false
    }
  ]
}
```

字段说明：

| 字段 | 必填 | 说明 |
|---|---|---|
| externalId | 是 | 厂家系统内唯一 id（对账主键） |
| type | 是 | `deliverable` 交付物 / `risk` 风险缺陷（`milestone` 可返回，但甲方主档权威，会忽略） |
| name | 否 | 标题（风险为缺陷标题） |
| status | 否 | 交付物：`planned` / `in_progress` / `submitted` / `accepted` / `rejected`（也接受中英文状态名，客户端做关键字映射）；风险：`open` / `mitigating` / `closed` |
| dueDate | 否 | `YYYY-MM-DD` |
| ownerName | 否 | 负责人 |
| note | 否 | 备注/描述（风险作描述） |
| acceptanceCriteria | 否 | 交付物验收标准（仅新建时采用，本地权威字段之后不被覆盖） |
| severity | 否 | 风险等级（`low` / `medium` / `high` / `critical` 或中英文优先级词） |
| updatedAt | 建议 | 修改时间（毫秒时间戳或 ISO 字符串） |
| deleted | 否 | `true` 表示已在厂家系统删除（墓碑） |

## 3. 推送变更：`POST /api/harness-pm/v1/items?project=<外部项目编号>`

请求体：

```json
{
  "project": "VA-2026-018",
  "items": [
    {
      "clientId": "del_ab12cd34",
      "externalId": "PROJ-TASK-12",
      "type": "deliverable",
      "name": "统一身份认证接口设计",
      "acceptanceCriteria": "字段与甲方接口规范一致",
      "status": "accepted",
      "updatedAt": 1767000000000
    }
  ]
}
```

- 新增条目：不带 `externalId`，带完整字段（`name` / `status` / `dueDate` / `ownerName` / `note` / `acceptanceCriteria`）
- 更新条目：带 `externalId`，`type=deliverable` 时通常只带 **本地权威字段**（`name`、`acceptanceCriteria`），只有甲方给出验收结论（`accepted` / `rejected`）或回退状态时才带 `status`；`type=milestone` 时带 `name` / `status` / `dueDate` / `note`。**请按「传入字段才更新」做局部合并**，不要用空值覆盖未传字段。
- `clientId` 是甲方本地条目 id，必须在响应里原样回传用于对账。

响应：

```json
{
  "ok": true,
  "items": [
    { "clientId": "del_ab12cd34", "externalId": "PROJ-TASK-12", "updatedAt": 1767000100000 },
    { "clientId": "ms_99887766", "externalId": "PROJ-MS-03", "updatedAt": 1767000101000 }
  ]
}
```

- 每条回执：`clientId` + `externalId`（新增时为新分配的外部 id）+ 可选 `updatedAt`、`error`（单条失败原因）
- 缺少回执的条目按推送失败处理，下次同步会重试（新增失败可能造成重复创建 ⇒ 建议按 `clientId` 幂等）

## 4. 字段所有权与冲突规则（客户端内置）

| 对象 | 本地（甲方主档）权威 | 外部（厂家系统）权威 |
|---|---|---|
| 里程碑 | 名称 / 截止日期 / 状态；只推不拉，不被外部覆盖 | 只接收推送（`POST`） |
| 交付物 | 名称 / 验收标准；甲方验收结论（`accepted`/`rejected`）优先回写 | 执行状态 / 截止日期 / 负责人 / 备注 |
| 风险 | 描述 / 缓解措施 | 标题 / 严重程度 / 状态 |

- 同一条目在两次同步之间本地与外部都改过 ⇒ 记为**冲突**（日志/项目动态提示），按上表逐字段合并，不整条覆盖。
- 外部删除：外部创建的交付物/风险若本地无提交引用则同步删除；本地创建或被提交引用则保留本地并解除关联（写日志提示）。
- 首次拉取时，若甲方已有同子系统、同名称且未关联的交付物，会认领为同一条（不重复建档）。

## 5. Jira 适配器（无需桥接）

配置里协议选「Jira」：

| 配置项 | 说明 |
|---|---|
| 系统地址 | `https://<site>.atlassian.net`（Cloud）或数据中心站点地址 |
| Jira 项目 Key | Jira 项目 Key（如 `PROJ`） |
| 认证用户名 | Jira Cloud 填登录邮箱（走 `Basic base64(邮箱:API Token)`）；Jira 数据中心 PAT 可留空（走 `Bearer`） |
| 访问令牌 | Jira API Token 或 PAT |

同步行为：
- 拉取：`GET /rest/api/2/search`（`jql=project = "KEY" ORDER BY updated ASC`，最多 6 页 × 100 条）；`Bug` 类型归为**风险**，其余 Issue 归为**交付物**；状态按状态名关键字 / 状态类别（done/new/indeterminate）映射；优先级映射风险等级。
- 推送：新条目 `POST /rest/api/2/issue`（交付物/里程碑用 `Task` 类型）；更新 `PUT /rest/api/2/issue/{key}` 只写本地权威字段；状态变化读取 `/issue/{key}/transitions` 按目标列名/类别匹配后 `POST` 转移，工作流里没有匹配列时跳过并把提示写入同步日志（不判失败）。
