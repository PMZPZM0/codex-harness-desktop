# 项目协同（Project Hub）— 甲方多厂家项目总控

> 12-29 落地。设置 →「团队与项目」→「项目协同」；侧栏快捷入口「项目协同」。独立功能板块：`src/features/settings-project-hub/`
> + `electron/project-hub-*.ts` + `electron/features/projecthub-ipc.ts` + `src/styles/74-project-hub.css`。

## 借鉴的开源模型（不搬代码，取设计）

| 来源 | 借了什么 |
|---|---|
| OpenProject | 统一工作对象 + 按角色/类型的工作流状态转移；Meetings 的议程 outcomes（决议/待确认/行动项）并把结论回写工作对象 |
| Plane | 统一 work item + 看板/列表多视图 |
| Leantime | 公司角色与项目角色分离、项目级可见范围 |
| Doorstop / StrictDoc | 可追溯条目：每个条目带归属（本项目/子系统/厂家）与关联证据 |
| ADR 决策登记册 | 只增不改：`supersedes` 链 + 权威等级（proposed / confirmed / authoritative / superseded） |
| Girru / Blaze / ActionDesk（AI 会议） | “AI 提案 → 人工确认 → 落库”人机边界（本版先做人工结构化，发布纪要时确认决议并写主档） |

## 数据与存储

- 个人模式：`<userData>/project-hub/store.json`；团队模式（shared / isolated 都一样）：`<hubRoot>/project-hub/store.json`
  —— 项目主档在团队内共享，每个用户自己的会话/私有记忆仍在各自运行时根（与既有团队模式互补）。
- 写入走 `store.lock` 文件锁 + 临时文件 rename；每次操作返回**按当前登录身份裁剪后的快照**。
- 身份（actor）只从主进程 `hubBootState()` 取（⛔ 不信任渲染层传参）；RBAC / 状态机 / 记忆可见性规则在 `src/lib/project-hub.mjs`（前后端共用，主进程每次再判）。

## 核心对象

- `Company` 甲方/厂家/监理；`Project` 项目主档；`Subsystem` 子系统（承接厂家 + 外部 PM 系统映射）；`ProjectMember` 成员（可绑定 Hub 账号，否则仅署名）；`Milestone` / `Deliverable`；`Risk`。
- `Submission` 提交：编号/版本/作者/公司/子系统/附件/期望日期；**状态机** `draft → submitted → reviewing → approved | returned →（resubmit 版本+1）→ baselined`；已入基线后改口径走 **`change`**（新草稿关联旧条目，旧条目最终标记被替代）；每一步写 `history`（谁/何时/动作/前后状态/意见），退回必填原因。
- `Meeting` 会议：议程/参会人/逐字稿/纪要；`planned → in_progress → minutes_pending → published → closed`（可 reopen）；发布纪要需甲方负责人，自动把会上 `proposed` 决议确认并写入**甲方主档记忆（authoritative）**。
- `Decision` 决议：待确认 → 确认/替代（新决议 + 旧决议 superseded）/废止；`ActionItem` 待办：负责人/截止/状态/优先级/逾期标识；`SyncLog` 外部系统同步/对账记录。
- `KnowledgeEntry` 项目记忆：`master` 甲方主档（权威口径）/ `vendor` 厂家私有 / `interface` 跨厂家接口共享区；字段含 `authority`、来源、证据、标签、`conflictOf`（同域同名不同内容自动标记）、`supersedesId / supersededById`。

## 角色与可见范围

| 角色 | 能做什么 |
|---|---|
| 甲方项目负责人 client_pm | 管项目/成员/子系统/里程碑；评审通过/退回；纳入基线；管主档与接口记忆；发布纪要 |
| 甲方评审人 client_reviewer | 查看全部厂家提交、开始审核/通过/退回；不能管项目配置/入基线/确认主档 |
| 厂家项目经理 vendor_pm | 管本厂家子系统/交付物/风险；本厂家提交；起草会议/决议；本厂家私有记忆确认 |
| 厂家成员 vendor_member | 提交本厂家交付物；维护本厂家私有记忆与共享待办 |
| 观察员 observer | 只读主档/接口区/会议；不能写入 |
| Hub 系统管理员 | 兜底可访问/管理所有项目（项目内角色仍按成员表） |

- 厂家快照裁剪：厂家成员只看到**本厂家子系统**的提交与 `vendor` 私有记忆；甲方可见全部；观察员只看主档/接口区。
- 记忆可见性：`master` / `interface` 项目成员可读；`vendor` 仅本厂家 + 甲方/管理员可读；写入按作用域鉴权（主档/接口仅甲方负责人；vendor 仅本厂家）。

## 界面（六页签）

1. **总览**：6 KPI（整体进度 / 待审核提交 / 待确认决议 / 待办逾期 / 风险 / 项目记忆）、里程碑时间线、子系统交付矩阵、近期待办与会议、风险与冲突、最近动态。
2. **提交审核**：六列看板 + 筛选/搜索 + 草稿编辑 + 详情（提交人/版本/附件/评审人/流转历史/评审意见）与按权限显示的提交/审核/通过/退回/重提/入基线/变更按钮。
3. **计划与交付**：里程碑、交付物清单（验收标准/截止/状态）、风险台账。
4. **会议与决议**：会议台账/议程/逐字稿/纪要/发布；决议登记册（确认/替代/废止）；待办跟踪（完成/编辑/逾期）。
5. **记忆治理**：三作用域卡片、冲突高亮、确认/设权威、取代新版本、证据/来源显示。
6. **项目设置**：项目主档编辑/删除、参与单位、成员与项目角色（绑定 Hub 账号/角色说明）、子系统与外部 PM 映射、**外部 PM 连接器（自动双向同步）**、同步/对账记录。

## 总开关（默认关闭，不影响正常对话）

- 页面右上角「项目协同开关」，存在项目主档 `prefs.enabled`，**默认关闭**；仅系统管理员可切换（团队模式下所有成员共用同一状态）。
- 关闭时：不注入项目上下文（AGENTS.md 托管块会被移除、CLI 提示词前置跳过）、能力网关不出现 `project_*` 工具、外部 PM 自动同步暂停、`/api/project-hub/*` 返回 403；正常对话完全不受影响。数据保留，重新打开即可继续。
- 开启时：确保各项目工作区目录与说明就绪；可直接调用项目工具/HTTP。与团队模式联动：团队模式下主档落在 `<hubRoot>/project-hub` 全员共享，成员绑定 Hub 账号后按项目角色生效；个人模式仅本机。
- 与工作伙伴群联动：群设置 →「项目地址」里可「绑定项目协同」，绑定后群工作区同步为项目工作区，成员派活自动带项目上下文与工具。

## 项目工作区与提交文件（12-29）

- `Project.workspace`（绝对路径；新建项目默认 `<project-hub>/workspaces/<项目id>`）。统一目录：`<workspace>/.codex-harness/project/`
  - `project.json`（项目/子系统摘要）、`README.md`（人机共用协作说明）、`memory/project-memory.md`（主档/接口记忆只读导出）
  - `submissions/drafts/<提交编号>/`（草稿与已退回）、`submissions/pending/<提交编号>/`（待审核/审核中/已通过）、`submissions/baselined/<提交编号>/`（已入基线）
  - 每个提交目录有 `submission.md`（状态/作者/版本/说明/正文/附件清单）+ 复制的附件文件；状态流转自动搬目录
- 附件只接受**项目工作区内**的文件路径（相对或绝对），越界跳过并返回 warnings；提交记录 `workspacePath` 指向当前目录。

## 智能体如何协作（默认 Codex 与 CLI 同一套）

- **上下文**：默认 Codex 会话工作目录在项目工作区内时，`AGENTS.md` 自动维护「项目协同」托管块（项目 id/工作区/文件目录/工具与流程）；CLI 直跑（群聊 CLI、角色 CLI、CLI 会话）由 `runTalkCliDirect` 在提示词前自动注入同样内容的项目上下文块（总开关关闭时不注入）。
- **工具**（能力网关 `harness_tools` / CLI 原生 MCP，同一执行端）：
  - `project_status`：项目/我的角色/工作区/待审核/我的草稿被退回/里程碑/交付物/风险/待办/提交详情/项目记忆
  - `project_submit`：存草稿或一步送审（`files` 复制工作区内文件为附件）
  - `project_submission_action`：提交/开始审核/通过/退回/重提/入基线/变更/删除（权限走项目 RBAC）
  - `project_knowledge`：查/写三作用域项目记忆
- 工具身份取主进程登录者（或 HTTP actor/项目令牌），⛔ 不在模型参数里收 actor；权限与桌面界面同一套。

## 收件箱与审批联动（12-29）

- 提交流转自动写收件箱（`channel=projecthub`，只入箱不唤醒）：提交/重提/变更 → 通知甲方评审人；退回/通过/入基线 → 通知提交人；带 `projectId / submissionId / approval` 字段。
- 收件箱界面：项目协同通道独立样式（琥珀色「项目协同」chip）；**待审批消息 = 琥珀色盾牌图标 + 「待审批」chip + 「去项目协同审批」按钮**；审批结果 = 绿色对勾图标；与智能体沟通（蓝/绿系通道 chip + 圆点）明显区分。点击按钮会先标已读并打开「项目协同」设置页处理。

## 项目 API 令牌与远程/容器接入（12-29）

- 项目设置可创建/吊销项目 API 令牌（`phb_...`，落盘只存 sha256，原值只显示一次；角色/厂家绑定到具体项目，不是系统管理员）。详见 `docs/PROJECT-HUB-REMOTE.md`。
- Hub HTTP 控制面新增 `/api/project-hub/*`（项目令牌或 Hub 登录会话鉴权；总开关关闭返回 403）：state、save-submission、submission-action、save-knowledge、knowledge-action、交付物/里程碑/风险/待办/会议等；供服务器部署、局域网与容器智能体协作。

## 外部 PM 自动双向同步（12-29）

**连接器配置**（项目设置 →「外部 PM 连接器（自动双向同步）」→ 配置连接器）：
- 协议：`bridge` 标准桥接协议 / `jira`；系统地址、外部项目编号（Jira 为项目 Key）、认证用户名（可选）、访问令牌
- 方向：`both` 双向（先拉取合并再推送）/ `pull` 仅拉取 / `push` 仅推送
- 自动同步：开关 + 间隔分钟（5–1440，默认 15）；应用运行期间主进程每 60 秒检查到期子系统（`lastAttemptAt + interval`）

**字段所有权与冲突**：
- 里程碑：甲方主档权威（只推不拉）
- 交付物：本地 = 名称 / 验收标准 + 甲方验收结论（`accepted`/`rejected` 优先回写）；外部 = 执行状态 / 截止日期 / 负责人 / 备注
- 风险：外部 = 标题 / 严重程度 / 状态；本地 = 描述 / 缓解措施
- 两次同步之间双方都改过 ⇒ 记录冲突（同步日志 + 项目动态），按所有权逐字段合并；外部删除 ⇒ 外部创建且无提交引用的条目同步删除，否则保留并解除关联；首次拉取同名称本地交付物会认领不重复建档

**存储与安全**：
- 关联表 `syncLinks` 存在 `<project-hub>/store.json`（按子系统/角色裁剪后才进快照）
- 访问令牌存 `<project-hub>/pm-secrets.json`（`secure-state`：safeStorage 加密优先），⛔ 不进主档/快照/日志；界面只看到 `hasToken` 与密码框输入
- 每次同步写一条 `syncLogs`（direction `both`/`pull`/`push`，触发者 manual/auto，含拉取/新增/更新/删除/推送/冲突数）、更新子系统 `lastSyncAt` / `lastSyncStatus` / `lastSyncError` / `lastSummary`，并记项目动态

**失败处理**：任何环节异常都写一条 `status=error` 的同步日志并推进 `lastAttemptAt`（避免每分钟重锤外部系统）；推送单条失败不影响其它条目，失败项保留旧关联下次重试；自动同步完成后广播 `projecthub-sync` 事件，打开着的项目协同页自动刷新。

**适配器**：`electron/project-hub-pm.ts` 实现 Bridge 与 Jira（REST API v2）。Bridge 协议与 Jira 配置说明见 `docs/PM-BRIDGE-PROTOCOL.md`。

## 当前边界（如实）

- 外部 PM 系统已接入**自动双向同步**（12-29）：每个子系统可配置连接器（标准桥接协议 Bridge / Jira），支持加密保存令牌、测试连接、手动立即同步（单子系统 / 整个项目批量）与定时自动同步（间隔 5–1440 分钟可配）。协议规范见 `docs/PM-BRIDGE-PROTOCOL.md`。同步按字段所有权合并并标记冲突（见下节），主进程每分钟检查到期子系统，网络调用不在文件锁内。其它 PM 系统（禅道 / Redmine / TAPD / 自建）通过桥接协议接入或按适配器扩展。
- 各厂家本地 AI 记忆与项目协同主档目前是两个模块：本项目记忆治理台账独立落盘，尚未自动注入到引擎长期记忆；后续可从已确认主档条目生成注入段/导出。
- 团队模式共享/独立两种工作方式的隔离仍是 Local 运行时级（非容器）；互不信任厂家需独立系统账号/容器。
- 消息通知未单做站内推送；操作即时反映在快照与总览动态/审计里，可接现有机器人渠道扩展。
