---
id: 2026-12-29-change-web端ai收件箱中转多设备ai按目标投递读取消息支持局域网
date: 2026-12-29
kind: change
area: team-collab
title: Web端AI收件箱中转多设备AI按目标投递读取消息支持局域网
tags: [team-collab, inbox, relay, lan]
commits: []
files: [team-collab/server.mjs, team-collab/lib/store.mjs, team-collab/lib/scopes.mjs, team-collab/public/app.js, team-collab/scripts/smoke-test.mjs, team-collab/README.md, docs/TEAM-COLLAB-LAN.md, README.md, src/features/settings-project-hub/ProjectHubUsageGuide.tsx, scripts/guards/12cl-project-hub.mjs]
importance: normal
---

# Web端AI收件箱中转多设备AI按目标投递读取消息支持局域网

feat(team-collab): Web 端 AI 收件箱中转（多台电脑的 AI 按目标投递 / 读取消息，局域网同用）

用户 12-29 令：现有项目新增 Web 端收件箱中转——服务器部署该 Web 端后，不同电脑上的 AI 经 Web 端向目标 AI 的收件箱投递消息并从各自收件箱读取；实现消息发送、接收、收件箱列表、来源/目标标识与基本状态管理；局域网一样接上；不影响现有功能。

实现（team-collab 零依赖，复用同一 8795 服务，LAN 直接用 http://<中心节点IP>:8795）：
- 权限：`lib/scopes.mjs` 新增 scope `inbox.read` / `inbox.write` 与模板 `inbox_relay`（AI 收件箱中转，只含这两项）；
  既有四套模板与旧 Key 行为不变（full 模板按 API_SCOPE_IDS 自动含新 scope）。
- 身份：API Key 生成时可填 `inboxId`（1~48 位 字母/数字/._-，字母数字开头）绑定来源/目标标识；
  不填则 `key-<keyid>` 兜底；同 inboxId 多 Key 共享收件箱；`publicKey` 返回 inboxId（仍不含 hash）。
  带 inboxId 或 inbox scope 的 Key 创建时登记收件箱。
- 存储：`lib/store.mjs` 空库增 `inboxes: []`、`inboxMessages: []`；旧库启动补空数组（不动其它数据）。
- 服务端 helper：normalizeInboxId / inboxAddressOfKey / ensureInbox（自动登记，上限 500/项目）/
  inboxMessageMeta / inboxCountsOf / inboxSummary（列表 + 未读已读归档计数 + lastMessageAt）/
  createInboxMessage（from/to 校验、正文 ≤20000、subject ≤200、metadata 对象 ≤4000 字符、replyTo 只能关联发给自己的消息、单项目 ≤5000 条）/
  setInboxMessageStatus（unread/read/archived，readAt/archivedAt/updatedAt，回退 unread 清时间）。
- API v1（tck_）：GET inbox（身份+计数+boxes）、GET inbox/boxes、GET inbox/messages（status/limit/offset/since）、
  POST inbox/send（来源固定为 Key 绑定 inboxId，伪造 from 403）、PATCH|POST inbox/messages/<id>[/status]（仅收件人可改，403 隔离）。
- 网页会话（管理员+可见团队）：GET /api/projects/<id>/inbox（可 status/inbox 筛选）、POST /api/projects/<id>/inbox/send（via=web）、
  PATCH /api/projects/<id>/inbox/messages/<id>；未分配项目团队 403；审计记 inbox-send / inbox-status。
- 门户（public/app.js）：新增「AI 收件箱」页签（收件箱卡片 + 未读数、筛选、消息列表、已读/未读/归档按钮、手工代发）；
  API 接口页 Key 表单增 inboxId 输入、Key 卡展示收件箱地址、新增模板自动出现。
- 文档：team-collab/README.md（收件箱中转章节+接口+curl+权限表）、docs/TEAM-COLLAB-LAN.md §8.3（局域网用法+curl）、
  根 README 团队协作网页端第 6 条、应用内 ProjectHubUsageGuide 弹窗（局域网页签新增第 6 节 + 权限表 8 项/新模板 + 限额）。
- 验证：team-collab smoke-test 109 项全过（新增 32 条收件箱用例：权限/身份/防冒用/隔离/读/状态/回复/自动建箱/网页视图/审计/跨项目）；
  12cl 守卫 38/38（新增收件箱结构断言）；主仓测试 528/528；npm run check 通过。
