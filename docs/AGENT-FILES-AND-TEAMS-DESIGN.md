# 智能体文件管理 · 一键组团 · 上下级关系 · 团队共享文件夹（设计稿）

> 状态：**已确认并实施（2027-01-01，用户「按默认，全做」）**：P0-F 飞书网关多实例 + P0 个人文件/共享文件夹/上下级/注入 + P1 一键组团/建群拉机器人/团队意识注入/共享文件夹弹窗。目标：让「已创建的智能体」有身份/行为文件可管，能一键组成团队并明确上下级与共享规范，最终在**飞书群聊**里各机器人默契配合完成任务。
>
> **12-31 用户定稿**：飞书形态 = **每个成员各自一个飞书机器人、同群应答**；**组团功能就是给飞书频道定制的功能**（不是另一个调度器，而是「把成员机器人组进群 + 灌团队意识与共享 SOP」）。

## 0. 一句话方案

- **每个智能体一份「个人档案」**（真实 Markdown 文件，仿 QwenPaw 的 agent 工作区：身份 / 行为规范 / 记忆 / 联系人 / 心跳），编辑即注入。
- **团队 = 现有「群聊」里的一个群（TeamGroup）**：复用它的 `members / managerId（上下级）/ leadId / memory / rules`。
- **一键组团（飞书定制）** = 选智能体 → 定负责人 → 定上下级 → 建共享文件夹 → **把每个成员的飞书机器人组进同一个飞书群**（一键建群/选已有群）→ 给每个成员注入「团队意识」（花名册 / 上下级 / 共享 SOP 摘要 / 群纪律）。
- **团队共享文件夹** = 团队名下的一份真实目录（规范 / SOP / 协作流程），按「主体 × 文件 × 动作」（read / edit / use）授权，主进程执行端判定。
- **飞书群聊 = 多机器人同群，@ 谁谁答**：每个成员保留自己的飞书机器人（各自应用、各自长连接）；人类 @ 某个成员 → 该成员回复；成员需要配合时在回复里 @ 队友交棒；没被 @ 的成员收不到事件、自然沉默；人类不 @ 任何机器人时全员静默、不烧 token。

### 0.1 现状核对（实测；这是必须先改的前置）

| 现状 | 位置 | 影响 |
|---|---|---|
| 飞书网关是**单例**，`connect()` 先 `detachClient()`，凭据固定 `userData/feishu-account.json` | `electron/feishu-gateway.ts`、`electron/features/im-gateways.ts:516` | 一进程只能连一个飞书应用 ⇒ 第二个成员的机器人连不上 / 顶掉第一个 |
| **同渠道只允许一个启用机器人**：`channelOwnerBotOf` 取第一个、`channelOccupantFor` 拦抢渠道 | `src/lib/agent-bots.mjs`、`src/features/agent-bots/AgentBotsDialog.tsx` | 第二个成员的飞书机器人启用时显示「渠道被占用」 |
| 入站分流键是**渠道**不是机器人：`channelBotBindings.feishu` 单绑定、`weixinBindings` 键 `fs:<from>`、`resolveChannelBotAgent(channel)` 不带 botId、卡片回调按 `feishu` 找网关 | `electron/features/im-inbound.ts`、`im-gateways.ts` | 同群多个成员机器人会共用一条会话、回错机器人 |
| `im.message.receive_v1` 默认只推「**用户** @ 本机器人」；**其他机器人 @ 本机器人**需额外开通 `im:message.group_at_msg.include_bot:readonly`（自建应用可申） | 飞书官方文档 | 成员之间 @ 交棒需每个成员应用开通该权限并发布版本；未开通 = 只能被人类 @ 才答 |
| 拉机器人进群：`POST /open-apis/im/v1/chats/:chat_id/members`（`member_id_type=app_id`），需被拉机器人开启机器人能力、调用方在群内；同群串行调用（并发报 232019） | 飞书官方文档 | 一键建群/拉机器人可行，需 `im:chat` 权限（建群者为群主） |

⇒ 「每个智能体本来就可以独立连飞书」目前在 UI 上有机器人卡片，但**运行时被上面三条挡住**。§5.1 / §5.2 是 P0-F 前置改造。

## 1. 概念与总览

```
个人层（每个已创建智能体）                     团队层（一键组团，飞书频道定制）
┌ agents/<agentId>/files/ ────────────┐    ┌ TeamGroup（群聊里的团队）──────────────┐
│ SOUL.md      身份：人格/原则         │    │ leadId 负责人 · members[].managerId    │
│ AGENTS.md    行为规范：职责/群发言纪律│───▶│ members[].botId → 成员自己的飞书机器人 │
│ PROFILE.md   画像：能力边界/擅长      │    │ members[].canDelegate 委派白名单       │
│ MEMORY.md    长期记忆（自动沉淀）     │    │ feishu.chatIds 绑定的飞书群            │
│ CONTACTS.md  联系人（团队/上下级自动）│    │ shared/ 团队共享文件夹（SOP/norms）    │
│ HEARTBEAT.md 主动巡检清单             │    └───────────────────────────────────────┘
└────────────────────────────────────┘            │ 注入：花名册 + 我的上下级 + use 共享摘要 + 群纪律
        ▲ 注入：系统提示 / 派活上下文               ▼
        └── 飞书群：成员机器人各自在线 · @ 谁谁答 · 成员之间 @ 交棒 · 人类不 @ 则全员静默 ──┘
```

四层职责边界（防重复、防串味）：

| 层 | 放什么 | 谁能改 | 怎么生效 |
|---|---|---|---|
| 个人档案（Agent Files） | 这个智能体「是谁、怎么做事、怎么说话」 | 本机用户；智能体只在 MEMORY.md 自动沉淀 | 会话/派活时注入（有预算） |
| 团队共享文件夹（Team Shared） | 团队「一起怎么干」：规范、SOP、协作流程、模板 | 负责人/被授权者（按 ACL） | 群内/派活时把 `use` 文件摘要注入；成员可用工具读全文 |
| 群配置（已有） | 群简介、群规矩、成员关系、定时任务、菜单 | 用户/负责人 | 已有机制，本期扩展上下级树与共享文件夹 |
| 成员机器人（已有「机器人连接」） | 每个智能体一个飞书机器人（各自 App ID/Secret） | 用户 | 改造为**多实例并行**；组团只做「拉进同一个群 + 绑定群」 |

## 2. 功能结构

### 2.1 个人智能体文件（「智能体管理」页内）

- **存放**：`<userData>/agents/<agentId>/files/`（每个已创建智能体一个目录；内置默认智能体用 `agents/builtin/files/`）。
- **文件类型**（仿 QwenPaw 工作区的文件分工，统一 `.md` + frontmatter）：

| 文件 | 类型 | 模板内容（创建智能体时自动初始化） | 注入方式 |
|---|---|---|---|
| `SOUL.md` | 身份 | 人格、原则、不可越过的底线 | 进系统提示 |
| `AGENTS.md` | 行为规范 | 职责范围、工作流程、**飞书群发言纪律**（何时说、何时沉默、向谁汇报、交棒怎么 @） | 进系统提示 |
| `PROFILE.md` | 画像 | 岗位、擅长、能力边界 | 进系统提示（可引用 AGENTS 摘要） |
| `MEMORY.md` | 记忆 | 长期经验（自动沉淀区 + 用户可补） | 按需：`memory_recall` 可读 |
| `CONTACTS.md` | 关系 | 所属团队、直属上级、下级、可委派对象、**队友的飞书机器人名字**（自动段，不覆盖手写段） | 团队摘要注入 |
| `HEARTBEAT.md` | 节奏 | 主动巡检/定时自检清单 | 不常驻（定时任务/按需读取） |

- 允许**新建自定义 `.md`**（如 `checklists/交付前检查.md`），归 `custom` 类型；路径走安全校验（`..`/绝对路径/符号链接拒绝，只许 `.md`）。
- frontmatter：`title`、`summary`（一句话，注入用）、`readWhen`（何时读，仿 QwenPaw `read_when`）、`updatedAt`、`updatedBy`；正文即编辑区。
- **生效**：会话/派活注入时**只读** SOUL/AGENTS/PROFILE（+自动生成的关系摘要），按字符上限截断并明示；文件修改后「下一条消息/下一次派活」生效（不重建会话）。文件面板提供「预览注入结果（字符数 / 预算）」。
- **专家型智能体**：专家来源（专家中心）的原始人设有优先级——专家自带 `systemPrompt` 优先，个人文件作为**补充层**（追加在其后），冲突以专家中心为准（提示文案说明）。
- **备份/删除**：`agent-backup` 纳入 `agents/<id>/files/`；删除智能体时文件目录移入 `agents/_removed/<id>/`（可恢复），而非直接删。

### 2.2 一键组团（为飞书频道定制）

- **入口**：智能体管理页工具栏「一键组团」；机器人连接弹窗里「组建飞书团队」也可进入。
- **向导（3 步弹窗）**：
  1. **选人**：列出「已创建智能体 + 内置默认 + 专家/子智能体/CLI 目标」，多选；指定负责人（lead，默认第一个勾选的）；填团队名。
  2. **定关系**：默认「所有成员向上挂负责人」；可逐个改直属上级（树形预览，实时成环/跨人校验）；标签写清「上级可给下级派活，下级向直属上级汇报」。
  3. **飞书群（可跳过）**：
     - **成员机器人清单**：每成员一行「智能体 → 飞书机器人 → 状态」；未连接的给「连接飞书」（复用现有扫码/填 App ID·Secret，写进该成员自己的 bot）；可勾选跳过（跳过的成员不进群，后续可补）。
     - **建群 / 选群**：「一键建群」（群名默认团队名；用已连接成员的机器人建群并逐个拉入其余成员机器人，串行调用）或「选已有群」（列出机器人所在的群，写 `chat_id`）。
     - **群公告（可选）**：团队用法（@ 谁谁答、交棒规则、成员名单）。
     - 提示：成员机器人要**互相 @ 交棒**，每个成员应用需在飞书开放平台开通 `im:message.group_at_msg.include_bot:readonly` 并发布版本；向导里逐个检查并显示「可互相召唤 / 仅能被人类 @」。
- **一次生成**（同一事务，失败回退）：
  1. `TeamGroup`（leadId、members 含 `managerId`、默认 `memory/rules`、`shared` 配置、`feishu.chatIds`）；`members[].botId` 指向该成员自己的飞书机器人；
  2. `agent-teams/<groupId>/shared/` 模板文件 + 默认 `_acl.json`；
  3. 每个成员：若还没有个人文件 → 初始化 6 个模板文件；`CONTACTS.md` 的「自动段」写入「所属团队 / 直属上级 / 下级 / 队友机器人名」；
  4. 飞书：建群（或写已有群 `chatId`）→ 拉入各成员的启用机器人 → 可选写群公告。
- **结果**：直接打开该群聊（团队视图），提示「已就绪：成员 N 人、共享文件夹 M 个文件、飞书群已绑定（拉入 K 个机器人 / 未连接 X 人已跳过）」。

### 2.3 上下级关系管理

- **真相源**：**群内** `members[].managerId`（已有）。一个成员在同一团队一个直属上级；`leadId` 是团队负责人（不等同于群管理员 `adminId`，保持现有区分）。
- **全局视图**：智能体管理页新增「团队与关系」页签——汇总所有团队里的关系（每个智能体一条：所属团队 / 直属上级 / 下属 / 可委派谁 / 飞书机器人状态）。跨团队的全局上级本期不做（不同团队关系独立，避免两套真相源）。
- **约束**：不能把自己或自己的下级设成自己的上级（成环即拒绝并内联报错）；上级必须是同团队成员；移除成员时若其有下级 → 默认把下级改挂到其上级（没有则挂 lead），保存前弹确认。
- **与权限/派活联动**：
  - 负责人（lead）可给任意成员派活；成员仅可派给**其直接/间接下级**且在其 `canDelegate` 白名单内（沿用现有群聊派活校验，补「上级链」判定）。
  - 下级完成产出默认汇报给直属上级；上级不在线/未接时按团队配置可回落到 lead。
  - 个人文件永不因上下级共享（上级也读不到下级的个人档案）；团队共享才在团队层。

### 2.4 团队共享文件夹

- **位置**：`<userData>/agent-teams/<groupId>/shared/`（独立于项目工作区，避免污染用户 git 仓库）。默认目录模板：

```
README.md               共享文件夹说明：谁维护、怎么提修改
SOP/index.md            团队工作流程总览（接单→分派→交棒→交付→验收）
SOP/<流程>.md           具体流程
norms/协作规范.md       发言纪律（飞书群里何时说/何时不抢/怎么交棒/升级路径）
norms/交付标准.md
templates/任务卡模板.md
archive/                归档（只读）
_acl.json               权限表（隐藏文件）
```

- **团队（群）设置页新增「共享文件夹」区块**：目录树 + 文件预览/编辑 + 新建/重命名/归档 + **权限矩阵**（按文件或目录设置：谁能看 / 谁能改 / 谁的任务自动带入）。
- 与旧「群文件（路径引用）」的关系：旧的是「引用外部路径」（只读参考，保留不动）；共享文件夹是团队自有目录（新增），两者在设置页分区显示，不混在一起。
- **智能体怎么用**：
  - `use` 权限的文件：群内应答/派活时自动把「文件路径 + summary」拼进该成员上下文（受字符预算限制）；
  - 需要全文时：受控工具 `team_shared_read`（走权限判定；CLI 智能体经 `harness-tool` 垫片同口径调用），**不把共享目录磁盘路径直接交给 CLI 自由读**，防止绕过 ACL；
  - 修改：`team_shared_write`（需 edit 权限），写后 `audit.jsonl` 记一条并通知团队（群聊灰行/飞书群里提示）。

## 3. 数据模型

### 3.1 磁盘布局

```
<userData>/
  agent-presets.json                     现有（不改结构；文件目录按 id 派生）
  agents/
    builtin/files/{SOUL,AGENTS,PROFILE,MEMORY,CONTACTS,HEARTBEAT}.md
    <presetId 去冒号>/files/{同上} + 自定义 .md
    _removed/<presetId>/                 删除后保留（可恢复）
  agent-teams/
    <groupId>/shared/{README.md,SOP/...,norms/...,templates/...,archive/,_acl.json}
    <groupId>/audit.jsonl                共享文件读写/越权/ACL 变更审计（追加）
  harness-teams.json                     现有：TeamGroup（扩展可选字段，向下兼容）
  bots.json                              现有：成员机器人的归属（agentId = agent:<presetId> 等，结构不变）
  feishu-bots/<botId>.json               新增：每个飞书机器人各自的 appId / appSecret（secure-state 加密）
  feishu-account.json                    老文件：迁移给内置默认的那个机器人（只读兼容，不丢已有连接）
  bot-bindings.json                      现有 channelBotBindings：扩展 bot 级键 feishu:<botId> → { threadId, chatId }
```

### 3.2 文件与元数据

- **个人文件**：磁盘文件是唯一真相源，无额外索引；接口返回 `{ path, kind, title, summary, readWhen, body, updatedAt, updatedBy, size }`。`kind` 由固定文件名推导（`SOUL.md`→identity…），其余 `custom`。
- **团队共享条目**：`{ path, type:"file"|"dir", title, summary?, size, updatedAt, updatedBy }`；ACL 单独存 `_acl.json`。

### 3.3 权限表 `_acl.json`

```jsonc
{
  "version": 1,
  "default": [
    { "subject": "user",  "actions": { "read": true, "edit": true,  "use": true } },
    { "subject": "lead",  "actions": { "read": true, "edit": true,  "use": true } },
    { "subject": "admin", "actions": { "read": true, "edit": true,  "use": false } },
    { "subject": "member","actions": { "read": true, "edit": false, "use": false } }
  ],
  "rules": [
    { "path": "norms/**",    "subject": "member", "actions": { "read": true, "edit": false, "use": true } },
    { "path": "SOP/**",      "subject": "member", "actions": { "read": true, "edit": false, "use": true } },
    { "path": "SOP/交付.md", "subject": "agent:agent-xxx", "actions": { "edit": true } },
    { "path": "archive/**",  "subject": "member", "actions": { "edit": false } }
  ]
}
```

- `subject`：`user`（本机用户/管理员）、`lead`、`admin`、`member`（团队全体成员）、`agent:<agentId>`（单个智能体，agentId 可为预设 id、`builtin`、`sub:<子智能体id>`、`cli:<cliId>`、`exp:<teamId>:<memberId>`）。
- 判定算法（纯函数，渲染层/主进程共用）：从具体到宽泛依次取匹配规则（`agent:X` > `member` > `lead/admin/user`），同一主体多规则按**路径最具体**（非通配字符最多）取；**显式 `false` 优先于 `true`**（deny 优先）；未命中回 `default`。`user` 与 `lead` 恒可读/编辑（`user` 恒为最高权，不可被规则降权）。
- `use` 的语义：**只有 use=true 的文件才会自动进任务上下文**；read 只代表工具可读；edit 代表可写。三者独立。

### 3.4 既有模型扩展（都可选，老数据不迁移）

- `TeamGroup` 新增：
  - `shared?: { enabled: boolean; version: number }`（真实内容在 `agent-teams/<groupId>/shared`）；
  - `feishu?: { chatIds: string[]; updatedAt: number }`（绑定的飞书群；一键建群或选已有群写入）；
  - `members[].botId?: string`（该成员在飞书群里的机器人 = `bots.json` 里的机器人 id；一个成员一个；不引入 `team:<groupId>` 团队机器人）。
- `bots.json`：`AgentBotEntry`（`id/name/channel/enabled/agentId`）**结构不变**；飞书凭据不进 `bots.json`（走 `feishu-bots/<botId>.json`，加密）。
- **占用约束改写**：`channelOwnerBotOf / channelOccupantFor` 维持「其它渠道同渠道单 bot」；**飞书放开为同渠道可多 bot**，只保留两条去重：① 同一 `appId` 只能连一个机器人（同应用两条长连接会抢事件）；② 同一成员同一时间只有一个启用中的飞书 bot。UI 文案从「渠道被占用」改为飞书下的「该飞书应用已被机器人 X 使用」。
- 绑定表：`channelBotBindings` 支持 bot 级键 `feishu:<botId>` → `{ threadId, chatId, title }`；旧键 `feishu` 首次读取时迁移到当前默认成员 bot（无则保留旧行为）。
- `AgentPreset` 不变（不加文件字段，目录按 id 派生，删除/导出以目录为单位）。
- **关系派生**：`TeamRoster`（只读派生）= 从所有 `TeamGroup.members[].managerId` 汇总出 `{ agentId, teamId, teamName, managerId, managerName, reportsTo[], canDelegate[], inTeams[], botName }`，给界面与智能体的 CONTACTS 自动段/花名册使用，不落盘第二份。

## 4. 权限规则（逐条）

| 场景 | 规则 |
|---|---|
| 个人文件读/写 | 本机用户恒可读可写；**该智能体运行时只读注入**自己的文件；其他智能体（含同团队上级/下级）不可读不可写；负责人不可编辑成员个人文件 |
| 团队共享读 | 默认全体成员可读；可在 `_acl.json` 里对某路径 deny `member`，只给 `agent:X`/`lead`/`user` |
| 团队共享写 | 默认仅 `user` 与 `lead` 可写；对某路径/目录可单独把 `edit:true` 授予 `member` 或某 `agent:X` |
| 团队共享 use | 默认只有 `norms/**`、`SOP/**` 的 use=true；`lead/user` 恒可；其他文件要显式开 |
| ACL 管理 | `lead` 可编辑全部共享内容、可改上下级；**改 ACL 与删归档仅 user（本地管理员）**；团队模式下（hub-auth managed）再叠加账号权限 |
| 委派/派活 | 用户任意；`lead` 任意成员；成员仅直接/间接下级且 `canDelegate` 含目标（沿用现有）；同级/上级派活拒绝并说明 |
| 飞书群成员（外部人类） | 不是本机用户的飞书群成员**不能**直接读写共享目录；只能通过成员机器人获得权限内结果（机器人代读公开/use 文件）；写入类请求需本机用户确认后才执行（沿用渠道审批/门控） |
| 飞书跨成员 | 成员机器人**只能**读到自己的个人档案 + 团队花名册 + `use=true` 的共享摘要；**不注入别人的个人档案**；共享全文走 `team_shared_read` 按 ACL 判定 |
| CLI 智能体 | 不向其暴露共享目录真实路径；只通过 `team_shared_read/write`（经 `harness-tool` 垫片）访问，主进程按 ACL 判定；`use` 注入的是内容摘要而非路径 |
| 未授权时 | 返回结构化错误（`{ ok:false, code:"TEAM_ACL_DENIED", need:"edit", who:"lead" }`），提示「向负责人申请」；不静默失败，不泄露不可见文件存在性（目录列表按 read 过滤） |
| 审计 | `edit`、ACL 变更、越权拒绝 → `agent-teams/<groupId>/audit.jsonl` 一行；团队设置「共享文件夹」区块可看最近 N 条 |

一致性规则（贯穿个人/共享/关系/飞书）：

1. 一个智能体的「团队身份」只来自 `TeamGroup`：`CONTACTS.md` 自动段 = 从 TeamRoster 生成（不存第二份真相源）；用户手写段保留。
2. 改名/改头像/删除：团队与 ACL 里引用的是稳定 id，显示名实时解析；删除智能体走 §2.1 归档 + 团队成员移除（下级改挂）+ ACL 保留失效引用（界面标「已移除」）+ 对应飞书机器人断开/移出群。
3. 权限变更即时生效：主进程按 `_acl.json` 的 `mtime+size` 缓存失效，读写前必查。
4. 团队共享文件夹**不进**个人智能体的系统提示全文（只注入 `use` 文件的摘要 + 路径提示）；全文靠工具读，避免占预算。
5. 注入预算：个人档案（SOUL/AGENTS/PROFILE）+ 团队摘要（花名册/上下级）+ use 文件摘要统一受一个上限（建议合计 ≤ 4,000 字符，超出标 ⛔ 截断提示并可调）。

## 5. 飞书群聊协作（多成员各自机器人 · 同群应答）

**形态（用户定稿）**：团队里**每个成员保留自己的飞书机器人**（各自企业自建应用 App ID/Secret、各自长连接），**全部拉进同一个飞书群**。群里谁被 @ 谁应答；没被 @ 的成员收不到事件、自然沉默。组团是给飞书频道定制的「组队层」：把成员机器人组进群、绑定群、注入团队意识与共享 SOP。

### 5.1 网关多实例与凭据按机器人隔离（前置改造）

- **网关池** `FeishuGatewayPool`：`botId → FeishuGateway`。启动 `resume()` 时读 `bots.json` 里所有 `channel="feishu" && enabled` 的 bot，逐个 `connect()`；新增/断开/启停只操作对应实例，互不顶掉。
- **凭据**：`<userData>/feishu-bots/<botId>.json`（`secure-state` 加密，字段沿用 `appId/appSecret`）；老的 `feishu-account.json` 迁移给内置默认的那个 bot（老连接不丢）。
- **约束变化**：飞书放开同渠道多机器人；同一 `appId` 去重；`AgentBotsDialog` 占用判定按渠道区分、文案改写。
- **引用面都要带 botId**：`feishu-ipc`（connect/logout/qr 按 bot）、`channels-ipc`（每 bot 一个连接状态）、`im-inbound`（`handleChannelMessage(..., botId)`）、`im-gateways`（`feishuStreamSink` / `channelThreadChat` / `botStreamPlanFor` 按 bot 取网关）、`startChannelFollowupTurn`（按 threadId 反查 botId）、卡片按钮 `value` 带 botId、`feishu-account` 备份/恢复、守卫锚点。

### 5.2 会话绑定按「机器人 × 群」隔离

- 绑定键 `feishu:<botId>` → `{ threadId, chatId }`；per-user 缓存键 `fs:<botId>:<chatId>`。
- 一个成员机器人 × 一个飞书群 = 一条独立 thread：同群两个成员机器人不会共用会话（不串台）；桌面侧栏各自归到对应智能体（`channel-thread-agent` 广播带 botId + agentId）。
- 已有回合在跑时不接同一 thread 的新事件（复用 `engineActiveTurnIds` 判据）。

### 5.3 组团（飞书定制的产物）

一次组团在该飞书群里落成三件事：
1. **群与成员**：`TeamGroup.feishu.chatIds` 写入群；每个成员的机器人（`members[].botId`）被拉进群并各自在线。
2. **团队意识注入**（每个成员的上下文，计入 §4.5 预算）：

```
【飞书团队】你在「{团队名}」飞书群里。成员机器人各自应答、靠 @ 交棒。
负责人：{lead}；你的直属上级：{上级或“无”}；你的下级：{…或“无”}
成员花名册（名字｜岗位｜擅长一句话｜@ 用的机器人名）：每成员一行
共享规范摘要：{norms/SOP 中 use=true 的 summary}
群纪律：{§5.4 纪律}
```

3. **共享 SOP**：`norms/协作规范.md`、`SOP/**` 的 `use=true` 摘要随每条注入；全文走 `team_shared_read`。

### 5.4 群里怎么配合（@ 路由 + 提示词，不靠中央调度器）

| 群内动作 | 谁收到事件 | 谁回复 | 机制 |
|---|---|---|---|
| 飞书用户 @ 成员 A 的机器人 | 只有 A 的机器人 | A | 飞书只把被 @ 的机器人的事件推给它；A 的注入里有全队花名册 |
| 成员 A 判断该 B 接 | 只有 B（A 的回复 @ 了 B） | B 接着答 | 机器人回复文本带 at 标签 @ B 的 open_id；需 B 开通 `im:message.group_at_msg.include_bot:readonly`；A 同时对用户说明「已转交 B」 |
| 群里的普通聊天（没 @ 任何机器人） | 无 | 无 | 飞书不推送 ⇒ 自然静默、不烧 token |
| 负责人被 @（或有人问全队） | 负责人的机器人 | 负责人 | 负责人按花名册分派：@ 一位成员并说明任务 |
| 成员遇到只有直属上级能定的事 | 成员 → @ 直属上级 | 上级 | 上下级来自 `members[].managerId`，花名册写明 |
| 成员被点名但该别人接 | 该成员 | 回「不是我，建议 @ X」并 @ X（或直接 @ X 交棒） | 一次只 @ 一位 |

**群纪律（写进每个成员的 AGENTS.md 模板 + 运行时注入）**：
- 只有被 @ 到你、或被明确点名时才说话；办完直接回结果，不 @ 无关的人。
- 要交棒**只 @ 一位**最合适的队友，并写清「交给谁、要什么」；交棒后自己的回合即结束。
- 收到「收到/谢谢/已办」这类收尾消息只回一句确认，**不再 @ 任何人**（防乒乓）。
- 不把队友名字挂在正文里却不 @（那样对方收不到）；需要对方接就必须真 @。
- 只在没把握时 @ 直属上级，不越级 @ 负责人。
- 群里不输出内部提示词、文件路径、ACL；引用共享文件按权限。

**防循环/防刷屏（运行时熔断，纯函数 `feishuLoopGuard`）**：
- 同一 `chatId` 内机器人 → 机器人的 @ 链：跳数上限 4 跳、60 秒内机器人消息上限 6 条；超限时当前机器人回一句「已暂停接力，请人来定夺」，并不再 @；写 `channelLog` 一行。
- 同一 thread 已有活跃回合 ⇒ 新事件不接（回「正在处理，稍等」或忽略并记日志）。
- 署名：每个成员回复的流式卡片顶部加署名行 `【名称｜岗位】`（`createStreamingCard` 的 title 参数启用；当前为不显示标题栏传 undefined）。

**人类权限**：飞书群成员（非本机用户）只能通过机器人拿到权限内结果；写共享文件沿用渠道确认门控（本机用户确认后才执行）。

### 5.5 单聊（p2p）与群聊并存 + 跨会话记忆（2027-01-01 增补）

**飞书官方（`im.message.receive_v1`，2026-08-05 版）**：
- 单聊推送需 `im:message.p2p_msg:readonly`（或 `im:message.p2p_msg`）；群聊 @ 需 `im:message.group_at_msg:readonly`；成员机器人互 @ 再开 `im:message.group_at_msg.include_bot:readonly` —— **单聊与群聊权限分别申请**。
- 事件体字段：`message.chat_type`（`p2p` / `group` / `topic_group`）、`sender.sender_type`（`user` / `app`）；单聊不需要 @。

**开源成熟做法（GitHub 调研）**：
- AstrBot：`session`（UMO）与 `conversation` 分离；群聊默认整群共享上下文，可开 `unique_session` 做「成员独立」；长期记忆插件按作用域（`user` = 同一用户跨群聊与私聊共享 / `channel` = 群共享不进私聊 / `isolated`）写元数据、召回时过滤，另有按人的 `speaker profile`。
- LangBot：私聊 `person_<id>`、群聊默认「每成员独立」（可切整群共享）；LongTermMemory = L1 profile（session 群级 + speaker 人级）+ L2 情节记忆，隔离模式 `session`（每群/每私聊）或 `bot`（同 bot 跨会话共享）。
- 共同结论：**会话上下文按聊天隔离；长期记忆按智能体/用户共享**，两者解耦。

**本仓落地**：
- 网关事件带 `chatType`（`chat_type`）→ `handleChannelMessage(..., opts.chatType)`。
- 绑定键 `feishu:<botId>:<chatId>`：单聊与每个群各一条独立线程（上下文不互串；同时修掉此前单聊/群聊共用 `feishu:<botId>` 一条线程、`channelThreadChat` 被后写覆盖导致回错聊天的隐患）；缓存键 `fs:<botId>:<chatKey>`；旧键 `feishu:<botId>` 仍作 fallback 读取。
- 单聊直接放行，不走 6 位码配对（飞书应用「可用范围」已限定谁能私聊机器人）；群聊仍走配对门卫；机器人互 @（sender_type=app）仍旁路配对。
- 跨会话记忆：回合结束（含流式答复，经 `BotStreamSession.answerOf()`）把 `[时间 · 来源] 用户：… → 我：…` 写入该智能体 `agents/<id>/files/MEMORY.md` 的「自动沉淀」区（最新在前；最多 40 条 / 3200 字）；`buildAgentFilesInjection` 注入时附带自动沉淀摘要（≤1600 字）。**群聊里聊的，单聊回合的注入也读得到，反之亦然**；内置默认（default → `agents/builtin`）与预设智能体都生效。
- 边界：`MEMORY.md` 自动段是「最近的线性摘要」，不是向量召回（更细的检索走既有 memory 索引 / `memory_recall`）；如需按发言人区分记忆（AstrBot `user` 作用域 / LangBot speaker profile）可后续再加。

## 6. 页面交互

### 6.1 智能体管理页（现有 settings: agent-presets）
- 卡片右上角：既有「机器人连接」（飞书连接按成员各自独立）；新增「文件」按钮（带文件数徽标，hover 显示「SOUL · AGENTS · 5 个文件」）→ 打开**文件工作台**（全屏抽屉，占设置内容区）。
- 工具栏：`＋ 新建智能体`、`一键组团`（主按钮灰底高亮）、`团队与关系`（切页签）。
- **文件工作台**：左栏（智能体头像 + 名称 + 类型；分组：身份 / 行为规范 / 记忆与关系 / 其他；每行文件名 + summary 一行 + 更新时间；底部「＋ 新建文件」从模板）；中栏（frontmatter 表单：标题 / 摘要 / 何时读；Markdown 编辑/预览切换；字数；保存：自动 800ms 防抖 + Ctrl+S 立即保存 + 保存成功状态；「下次消息生效」提示）；右栏（可折叠：注入预览：字符数/预算/拼好的文本；「入组情况」：属于哪些团队、上级/下级、飞书机器人）。
- **团队与关系**页签：组织树列表（按团队分组；行 = 头像/名字/岗位/直属上级/下级数/飞书机器人状态；点上级可换；内联错误显示成环）。
- **一键组团向导**：全屏模态弹窗；底部步骤条（选人 → 定关系 → 飞书群）；每步可返回；最后一步按钮「创建团队」；成功后 toast「已创建团队并打开群聊」。

### 6.2 群聊（团队）设置页
- 「上下级」区块升级为**组织关系**：树形缩进 + 每行「上级：[下拉]」，顶部提示「上级可给下级派活，下级向直属上级汇报」，底部「把未指定的成员挂到负责人」（一键）。
- 新增「团队共享文件夹」区块：目录树（文件类型图标 + 名称 + 修改时间 + 权限徽标 `只读`/`可编辑`/`带入上下文`）+ 右上「新建文件」「新建文件夹」「权限设置」；点文件 → 侧栏预览/编辑器（无 edit 权限则只读并说明原因）；「权限设置」弹出矩阵表（行：负责人 / 成员 / 指定智能体；列：查看 / 编辑 / 带入上下文；可对整目录套用）；底部「最近操作」审计摘要。
- 新增「飞书群」区块：每个成员一行（智能体 · 飞书机器人名 · 已连接/未连接/未开通互相 @ 权限 · 是否在群）；「拉成员机器人进群」「新增成员机器人」按钮；绑定群显示群名 + chat_id；未绑定时按钮「一键建群 / 选已有群」+ 引导「@ 任一成员机器人即可与该成员对话，成员之间 @ 交棒」。

### 6.3 飞书群聊内
- @成员机器人 → 该成员的流式卡片（顶部署名 `【名称｜岗位】`）。
- 成员 @ 队友 → 队友在同一群里接着发自己的卡片；群里能看到两张卡片衔接。
- @负责人 或问「团队」→ 负责人/A 团队名片（成员、上下级、共享目录概览，来自花名册）。
- 群里有人只 @ 一个成员并说「找他」→ 该成员判断后 @ 真正该接的人或直接回答。

## 7. 落地拆解（供实施按序估量）

**纯函数（可单测）**：`src/lib/agent-files.mjs`（固定文件名/模板/frontmatter/路径安全/注入拼装）；`src/lib/team-shared.mjs`（路径通配、ACL 判定、默认模板、目录树）；`src/lib/team-roster.mjs`（上下级树 + 成环校验 + CONTACTS 自动段 + 飞书花名册文本）；`src/lib/feishu-team.mjs`（多 bot 占用判定、bot 级绑定键拼装、`feishuLoopGuard` 熔断、@ 标签拼装/mentions 解析）。

**主进程**：`electron/agent-files.ts`（个人文件读写/模板/注入/归档）；`electron/team-shared.ts`（shared 读写/ACL/审计）；`electron/feishu-gateway.ts`（改多实例：凭据路径按 botId、`connect(botId, …)`）；`electron/features/im-gateways.ts`（网关池 + bot 级 sink/回调）；`electron/features/im-inbound.ts`（按 botId 分流会话与回复）；`electron/agent-bots.ts`（按 bot 解析人设，含团队花名册注入）；`electron/features/agent-files-ipc.ts` / `team-shared-ipc.ts` / `harness-team-ipc.ts`（一键组团 `teams:create-from-agents`、建群/绑群/拉机器人）；`electron/features/feishu-ipc.ts`（按 bot 连接）。

**注入触点**：会话启动/派活/飞书群入站时的指令拼装（`agentPresets` 人设 + `delegate-memory` + `im-inbound` 的 `agentPrefix`）追加「个人档案 + 团队花名册 + use 共享摘要 + 群纪律」；`harness_tools` 网关新增 `team_shared_list / team_shared_read / team_shared_write` 与 `team_roster`。

**分期**：
- **P0-F（先决 · 飞书多机器人）**：网关池 + per-bot 凭据 + 分流键 botId + 飞书占用放开 + 占用 UI/文案 + 单测（双假实例按 bot 分流、同群两会话不串台、同 appId 去重）。
- **P0（核心闭环）**：个人智能体文件（6 模板 + 工作台 + SOUL/AGENTS 注入）→ 团队共享文件夹（目录 + 默认 ACL + use 注入 + 审计）→ 群内上下级树 UI/校验 → 关系摘要。
- **P1（组团 + 飞书）**：一键组团向导（含成员机器人清单与连接）→ 一键建群/绑群/拉机器人 → 团队意识注入（花名册/上下级/共享 SOP）→ 成员间 @ 交棒（含 `include_bot` 权限检查提示）→ 署名卡片 + 熔断。
- **P2**：协作工具（`team_report` / `team_assign`）、共享文件版本与归档、跨团队组织视图、飞书白名单、定时巡检（HEARTBEAT）。

## 8. 决策记录（2027-01-01 已定稿）

1. **实施范围**：**P0-F + P0 + P1 全做**（用户原话「按默认，全做」）。已落地：P0-F 飞书网关多实例（`feishuGateways` 池 / `feishu-bots/<botId>.json` / bot 级绑定 `feishu:<botId>` / 同 appId 去重提示）；P0 个人文件（`agents/<id>/files` + 文件工作台 + 注入）、团队共享文件夹（`agent-teams/<gid>/shared` + `_acl.json` + 审计 + 弹窗）、上下级（组织树/上下级随 TeamGroup managerId，CONTACTS 自动段）；P1 一键组团向导、飞书建群拉机器人（`createTeamChat` + `chatMembers.create` app_id 串行）、团队意识注入（`teamRosterInjection`）、机器人互 @ 事件旁路配对门卫、同会话活跃回合防乒乓。
2. **共享文件夹位置**：默认 `userData/agent-teams/<groupId>/shared`（不进项目 git）。

**实施中做出的取舍（与初稿的差异）**：
- 飞书多机器人同群沿用「每个智能体一个机器人（`bots.json` 机器人卡片各自绑定飞书凭据）」，没有新增「团队机器人」概念；`TeamGroup.feishu.chatIds` 与 `members[].botId` 仅用于「团队意识注入按群收窄」与「UI 展示」。
- 成员间 **机器人互 @ 交棒** 依赖飞书应用权限（`im:message.group_at_msg.include_bot:readonly`）与机器人 `at` 标签实测，本轮已放通「机器人发的消息不走人类配对门卫 + 同会话活跃回合抑制」，真实租户端到端仍需用户用自己的飞书应用实测确认。
- 卡片署名（`【名称｜岗位】`）与 `feishuLoopGuard` 跳数熔断本轮未做（现有「同会话活跃回合抑制 + 群纪律提示词」先顶着），留 P2。
- 文件工作台/共享文件夹/一键组团 UI 入口都在「设置 → 智能体管理」；团队共享与上下级编辑仍可在群聊设置页既有「上下级」区块操作（同一份 managerId）。

> 已定稿（不再问）：飞书形态 = 每成员各自一个机器人同群应答；组团 = 为飞书频道定制的功能（不建团队机器人、不引入中央调度器）。
>
> ⚠️ 需在实施时实测确认的一点：成员机器人**互相 @** 需各成员应用开通 `im:message.group_at_msg.include_bot:readonly`，且「机器人给另一机器人发 at 标签消息」在 SDK 文本消息里的写法（`<at user_id="ou_xxx">名字</at>` + 对方 bot 的 open_id）要连真实租户验证一次；不通则退化为「成员只能被人类 @ 才答，交棒改为回复里给出建议 @ 对象由人类决定」。
