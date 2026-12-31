# 智能体文件管理 · 一键组团 · 上下级关系 · 团队共享文件夹（设计稿）

> 状态：**待确认，尚未实现**（2026-12-31）。目标：让「已创建的智能体」有身份/行为文件可管，能一键组成团队并明确上下级与共享规范，最终在**飞书群聊**里默契配合完成任务。

## 0. 一句话方案

- **每个智能体一份「个人档案」**（真实 Markdown 文件，仿 QwenPaw 的 agent 工作区：身份 / 行为规范 / 记忆 / 联系人 / 心跳），编辑即注入。
- **团队 = 现有「群聊」里的一个群（TeamGroup）**，不是新建概念：复用它的 `members / managerId（上下级）/ leadId / memory / rules`。
- **一键组团** = 选智能体 → 定负责人 → 生成上下级 → 建群 + 建团队共享文件夹 + 写默认 SOP/规范 + 把「所属团队/上级/下级/共享文件权限」写进每个成员的档案。
- **团队共享文件夹** = 团队（群）名下的一份真实目录（规范 / SOP / 协作流程），按「主体 × 文件 × 动作」（read / edit / use）授权，主进程执行端判定。
- **飞书群聊** = 给团队绑定一个「团队机器人」：飞书群里的 @ 机器人消息进入团队路由，按「点名成员 → 成员接；只 @ 机器人 → 负责人接单并分派/汇总」配合，群里的回复带成员署名。

## 1. 概念与总览

```
个人层（每个已创建智能体）                     团队层（一键组团产生）
┌ agents/<agentId>/files/ ────────────┐    ┌ TeamGroup（群聊里的团队）──────────────┐
│ SOUL.md      身份：人格/原则         │    │ leadId  负责人（主理人）               │
│ AGENTS.md    行为规范：职责/流程/发言 │    │ members[].managerId 上下级（已有）     │
│ PROFILE.md   画像：能力边界/偏好      │───▶│ members[].canDelegate 委派白名单（已有）│
│ MEMORY.md    长期记忆（自动沉淀）     │    │ memory / rules 群简介 / 群规矩（已有） │
│ CONTACTS.md  联系人（自动写团队/上下级）│    │ shared/ 团队共享文件夹（新增）          │
│ HEARTBEAT.md 主动巡检清单             │    │ bot             团队机器人（新增）      │
└────────────────────────────────────┘    └────────────────────────────────────────┘
        ▲ 注入：系统提示 / 派活上下文              ▲ 注入：SOP 摘要 / 团队关系 / 共享文件（use 权限）
        └────────────── 飞书群聊：团队机器人接单 → 点名或负责人分派 → 成员产出署名回群 ──────────┘
```

四层职责边界（防重复、防串味）：

| 层 | 放什么 | 谁能改 | 怎么生效 |
|---|---|---|---|
| 个人档案（Agent Files） | 这个智能体「是谁、怎么做事、怎么说话」 | 本机用户；智能体只在 MEMORY.md 自动沉淀 | 会话/派活时注入（有预算） |
| 团队共享文件夹（Team Shared） | 团队「一起怎么干」：规范、SOP、协作流程、模板 | 负责人/被授权者（按 ACL） | 派活/飞书接单时把 `use` 文件摘要注入；成员可用工具读全文 |
| 群配置（已有） | 群简介、群规矩、成员关系、定时任务、菜单 | 用户/负责人 | 已有机制，本期只扩展 |
| 飞书机器人（已有「智能体管理」里的机器人连接） | 渠道与归属 | 用户 | 入站路由新增「团队机器人」归属 |

## 2. 功能结构

### 2.1 个人智能体文件（「智能体管理」页内）

- **存放**：`<userData>/agents/<agentId>/files/`（每个已创建智能体一个目录；内置默认智能体用 `agents/builtin/files/`）。
- **文件类型**（仿 QwenPaw 工作区的文件分工，统一 `.md` + frontmatter）：

| 文件 | 类型 | 模板内容（创建智能体时自动初始化） | 注入方式 |
|---|---|---|---|
| `SOUL.md` | 身份 | 人格、原则、不可越过的底线 | 进系统提示 |
| `AGENTS.md` | 行为规范 | 职责范围、工作流程、**群聊发言规则**（何时说、何时沉默、向谁汇报） | 进系统提示 |
| `PROFILE.md` | 画像 | 岗位、擅长、能力边界 | 进系统提示（可引用 AGENTS 摘要） |
| `MEMORY.md` | 记忆 | 长期经验（自动沉淀区 + 用户可补） | 按需：`memory_recall` 可读 |
| `CONTACTS.md` | 关系 | 所属团队、直属上级、下级、可委派对象（**自动写入段**，不覆盖手写段） | 团队摘要注入 |
| `HEARTBEAT.md` | 节奏 | 主动巡检/定时自检清单 | 不常驻（定时任务/按需读取） |

- 允许**新建自定义 `.md`**（如 `checklists/交付前检查.md`），归 `custom` 类型；路径走安全校验（`..`/绝对路径/符号链接拒绝，只许 `.md`）。
- frontmatter：`title`、`summary`（一句话，注入用）、`readWhen`（何时读，仿 QwenPaw `read_when`）、`updatedAt`、`updatedBy`；正文即编辑区。
- **生效**：会话/派活注入时**只读** SOUL/AGENTS/PROFILE（+自动生成的关系摘要），按字符上限截断并明示；文件修改后「下一条消息/下一次派活」生效（不重建会话）。文件面板提供「预览注入结果（字符数 / 预算）」。
- **专家型智能体**：专家来源（专家中心）的原始人设有优先级——专家自带 `systemPrompt` 优先，个人文件作为**补充层**（追加在其后），冲突以专家中心为准（提示文案说明）。
- **备份/删除**：`agent-backup` 纳入 `agents/<id>/files/`；删除智能体时文件目录移入 `agents/_removed/<id>/`（可恢复），而非直接删。

### 2.2 一键组团

- **入口**：智能体管理页工具栏「一键组团」；机器人连接弹窗里选归属为「智能体团队」时也可新建。
- **向导（3 步弹窗）**：
  1. **选人**：列出「已创建智能体 + 内置默认 + 专家/子智能体/CLI 目标」，多选；指定负责人（lead，默认第一个勾选的）；填团队名。
  2. **定关系**：默认「所有成员向上挂负责人」；可逐个改直属上级（树形预览，实时成环/跨人校验）；标签写清「上级可给下级派活，下级向直属上级汇报」。
  3. **共享与飞书**（可跳过）：是否创建团队共享文件夹（默认勾选，模板：README / SOP / 协作规范 / 交付标准 / 任务卡模板）；是否绑定飞书机器人（选已有机器人 / 扫码新建，提示「飞书群里 @ 这个机器人即召唤整个团队」）。
- **一次生成**（同一事务，失败回退）：
  1. `TeamGroup`（leadId、members 含 `managerId`、默认 `memory/rules`、`shared` 配置、`bot` 绑定）；
  2. `agent-teams/<groupId>/shared/` 模板文件 + 默认 `_acl.json`；
  3. 每个成员：若还没有个人文件 → 初始化 6 个模板文件；`CONTACTS.md` 的「自动段」写入「所属团队 / 直属上级 / 下级」；
  4. 若绑定了飞书机器人：`bots.json` 该机器人 `agentId = "team:<groupId>"`（团队机器人）；若渠道已被别的启用机器人占用 → 在向导里当场提示并给「替换归属」确认。
- **结果**：直接打开该群聊（团队视图），提示「已就绪：成员 N 人、共享文件夹 M 个文件、飞书机器人已绑定/未绑定」。

### 2.3 上下级关系管理

- **真相源**：**群内** `members[].managerId`（已有）。一个成员在同一团队一个直属上级；`leadId` 是团队负责人（不等同于群管理员 `adminId`，保持现有区分）。
- **全局视图**：智能体管理页新增「团队与关系」页签——汇总所有团队里的关系（每个智能体一条：所属团队 / 直属上级 / 下属 / 可委派谁）。跨团队的全局上级本期不做（不同团队关系独立，避免两套真相源）。
- **约束**：不能把自己或自己的下级设成自己的上级（成环即拒绝并内联报错）；上级必须是同团队成员；移除成员时若其有下级 → 默认把下级改挂到其上级（没有则挂 lead），保存前弹确认。
- **与权限/派活联动**：
  - 负责人（lead）可给任意成员派活；成员仅可派给**其直接/间接下级**且在其 `canDelegate` 白名单内（沿用现有群聊派活校验，补「上级链」判定）。
  - 下级完成产出默认汇报给直属上级；上级不在线/未接时按团队配置可回落到 lead。
  - 个人文件永不因上下级共享（上级也读不到下级的个人档案）；团队共享才在团队层。

### 2.4 团队共享文件夹

- **位置**：`<userData>/agent-teams/<groupId>/shared/`（独立于项目工作区，避免污染用户 git 仓库）。默认目录模板：

```
README.md               共享文件夹说明：谁维护、怎么提修改
SOP/index.md            团队工作流程总览
SOP/<流程>.md           具体流程（如「接单→分派→交付→验收」）
norms/协作规范.md       发言规则、交付口径、升级路径
norms/交付标准.md
templates/任务卡模板.md
archive/                归档（只读）
_acl.json               权限表（隐藏文件）
```

- **团队（群）设置页新增「共享文件夹」区块**：目录树 + 文件预览/编辑 + 新建/重命名/归档 + **权限矩阵**（按文件或目录设置：谁能看 / 谁能改 / 谁的任务自动带入）。
- 与旧「群文件（路径引用）」的关系：旧的是「引用外部路径」（只读参考，保留不动）；共享文件夹是团队自有目录（新增），两者在设置页分区显示，不混在一起。
- **智能体怎么用**：
  - `use` 权限的文件：派活/飞书接单时自动把「文件路径 + summary」拼进该成员的任务上下文（受字符预算限制）；
  - 需要全文时：给智能体一个受控工具 `team_shared_read`（走权限判定；CLI 智能体经 `harness-tool` 垫片同口径调用），**不把共享目录磁盘路径直接交给 CLI 自由读**，防止绕过 ACL；
  - 修改：`team_shared_write`（需 edit 权限），写后 `audit.jsonl` 记一条，并通知团队（群聊灰行/飞书群里提示）。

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
  bots.json                              现有：新增 agentId = "team:<groupId>"（团队机器人）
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

- `TeamGroup` 新增：`shared?: { enabled: boolean; version: number }`（真实内容在 `agent-teams/<groupId>/shared`）；`bot?: { botId: string; mode: "summon" | "lead" }`（团队机器人绑定；mode 见 §5）；`dispatch?: { speakerRule: "mention-then-lead"; fallback: "lead" }`。`members[].managerId / canDelegate / leadId / memory / rules / files` 全部复用。
- `bots.json`：`AgentBotEntry.agentId` 新增取值 `team:<groupId>`（团队机器人）。新增纯函数 `teamBotAgentId(groupId)` / `parseTeamBotAgentId(agentId)`，与现有 `partner:<groupId>:<memberId>`、`team:<teamId>:<memberId>`、`agent:<presetId>` 同一套路。**同渠道单启用机器人的约束不变**（团队机器人作为该渠道 owner）。
- `AgentPreset` 不变（不加文件字段，目录按 id 派生，删除/导出以目录为单位）。
- **关系派生**：`TeamRoster`（只读派生）= 从所有 `TeamGroup.members[].managerId` 汇总出 `{ agentId, teamId, teamName, managerId, managerName, reportsTo[], canDelegate[], inTeams[] }`，给界面与智能体的 CONTACTS 自动段使用，不落盘第二份。

## 4. 权限规则（逐条）

| 场景 | 规则 |
|---|---|
| 个人文件读/写 | 本机用户恒可读可写；**该智能体运行时只读注入**自己的文件；其他智能体（含同团队上级/下级）不可读不可写；负责人不可编辑成员个人文件 |
| 团队共享读 | 默认全体成员可读；`restricted` 可在 `_acl.json` 里对某路径 deny `member`，只给 `agent:X`/`lead`/`user` |
| 团队共享写 | 默认仅 `user` 与 `lead` 可写；对某路径/目录可单独把 `edit:true` 授予 `member` 或某 `agent:X`（例如成员维护自己那份 SOP） |
| 团队共享 use | 默认只有 `norms/**`、`SOP/**` 的 use=true；`lead/user` 恒可；其他文件要显式开（`templates/**`、`README.md` 默认 false） |
| 负责人/管理员 | `lead` 看/改全部共享文件并可改 ACL 吗：**改 ACL 与删归档仅 user（本地管理员）**；`lead` 可编辑全部共享内容、可改上下级；团队模式下（hub-auth managed）再叠加账号权限：非管理员账号不能改团队 ACL |
| 委派/派活 | 用户任意；`lead` 任意成员；成员仅直接/间接下级且 `canDelegate` 含目标（沿用现有）；同级/上级派活拒绝并说明 |
| 飞书群成员（外部人类） | 不是本机用户的飞书群成员**不能**直接读写共享目录；他们只能通过团队机器人获得权限内的结果（机器人代读公开/use 文件），文件写入类请求需本机用户确认后才执行（沿用渠道审批/门控） |
| CLI 智能体 | 不向其暴露共享目录真实路径；只通过 `team_shared_read/write`（经 `harness-tool` 垫片）访问，主进程按 ACL 判定；`use` 注入的是内容摘要而非路径 |
| 未授权时 | 返回结构化错误（`{ ok:false, code:"TEAM_ACL_DENIED", need:"edit", who:"lead" }`），提示「向负责人申请」；不静默失败，不泄露不可见文件存在性（目录列表按 read 过滤） |
| 审计 | `edit`、ACL 变更、越权拒绝 → `agent-teams/<groupId>/audit.jsonl` 一行；团队设置「共享文件夹」区块可看最近 N 条 |

一致性规则（贯穿个人/共享/关系/飞书）：

1. 一个智能体的「团队身份」只来自 `TeamGroup`：`CONTACTS.md` 自动段 = 从 TeamRoster 生成（不存第二份真相源）；用户手写段保留。
2. 改名/改头像/删除：团队与 ACL 里引用的是稳定 id，显示名实时解析；删除智能体走 §2.1 归档 + 团队成员移除（下级改挂） + ACL 保留失效引用（界面标「已移除」）。
3. 权限变更即时生效：主进程按 `_acl.json` 的 `mtime+size` 缓存失效，读写前必查。
4. 团队共享文件夹**不进**个人智能体的系统提示全文（只注入 `use` 文件的摘要 + 路径提示）；全文靠工具读，避免占预算。
5. 注入预算：个人档案（SOUL/AGENTS/PROFILE）+ 团队摘要 + use 文件摘要统一受一个上限（建议合计 ≤ 4,000 字符，超出标 ⛔ 截断提示并可调）。

## 5. 飞书群聊协作（「默契配合」的关键）

**形态**：一个团队（群）绑定**一个团队机器人**（渠道 owner bot，`agentId = team:<groupId>`）。飞书群里的人 **@机器人** 即与「整个团队」对话——飞书侧看到的不是单个智能体，而是一支有分工的队伍。

入站消息 → 团队路由（不直接进单人会话）：

| 触发 | 谁接 | 说明 |
|---|---|---|
| 消息里出现成员名/岗位（如「@机器人 请晓析看下…」「交给数据组」） | 被点名成员（可多个 → 「一次一人」：第一个被点名者先接，其余由它 @ 移交） | 发言权由点名授予 |
| 只 @机器人，不点成员 | 负责人（lead） | lead 读团队规范与任务上下文 → 按职责/上下级分派（复用群聊派活账本），汇总回群 |
| 群里的普通聊天（没 @机器人） | 无人 | 不接话、不烧 token（除开启「值守」模式外） |
| 成员认为不该自己接 | 回 `[PASS]` 保持沉默，发言权回到 lead | 借鉴既有群聊编排方案（一次只有一人说话） |

配合所需的上下文自动注入（按接收者裁剪）：
- 接收成员：`个人档案（SOUL/AGENTS/PROFILE）` + `团队身份摘要（你在团队里：直属上级 X / 下级 Y / 可委派 Z）` + `共享文件夹中对该成员 use=true 的文件摘要（SOP/规范/流程）` + 最近团队消息摘要。
- 负责人：额外拿到全队名单（岗位 + 上下级树 + 每人 use 文件权限）。
- 成员产出回群：飞书消息/卡片前缀 `【晓析｜数据分析】`（或卡片小标题），必要时多成员结果合并成一张卡（复用现有 `feishu-stream-card` 阶段卡）；**同一任务只一张卡片**，避免刷屏。
- 审批：飞书群聊里不做危险操作审批（沿用现有策略：需确认的能力回落到本机用户/私聊确认）。

数据与配置：
- `bots.json`：`{ agentId: "team:<groupId>", channel: "feishu", enabled: true }`；`TeamGroup.bot = { botId, mode: "summon" | "lead" }`。
- 飞书群 `chat_id` 与 `groupId` 的映射：绑定一个飞书群（向导里可一键「绑定当前飞书群」：从机器人最近会话/群里选，或首次收到 @ 消息时询问是否创建团队/绑定该群）。
- 飞书里的人类权限：默认群里任何人 @机器人可读任务结果；要求改共享文件（edit）时由本机用户确认（渠道确认卡，沿用既有门控）；团队设置里可加「只允许指定飞书群/群成员」白名单（可选，P1）。

## 6. 页面交互

### 6.1 智能体管理页（现有 settings: agent-presets）
- 卡片右上角：既有「机器人连接」；新增「文件」按钮（带文件数徽标，hover 显示「SOUL · AGENTS · 5 个文件」）→ 打开**文件工作台**（全屏抽屉，占设置内容区）。
- 工具栏：`＋ 新建智能体`、`一键组团`（主按钮灰底高亮）、`团队与关系`（切页签）。
- **文件工作台**：左栏（智能体头像 + 名称 + 类型；分组：身份 / 行为规范 / 记忆与关系 / 其他；每行文件名 + summary 一行 + 更新时间；底部「＋ 新建文件」从模板）；中栏（frontmatter 表单：标题 / 摘要 / 何时读；Markdown 编辑/预览切换；字数；保存：自动 800ms 防抖 + Ctrl+S 立即保存 + 保存成功状态；「下次消息生效」提示）；右栏（可折叠：注入预览：字符数/预算/拼好的文本；「入组情况」：属于哪些团队、上级/下级）。
- **团队与关系**页签：组织树列表（按团队分组；行 = 头像/名字/岗位/直属上级/下级数/飞书机器人状态；点上级可换；内联错误显示成环）。
- **一键组团向导**：全屏模态弹窗；底部步骤条（选人 → 定关系 → 共享与飞书）；每步可返回；最后一步按钮「创建团队」；成功后 toast「已创建团队并打开群聊」。

### 6.2 群聊（团队）设置页
- 「上下级」区块升级为**组织关系**：树形缩进 + 每行「上级：[下拉]」，顶部提示「上级可给下级派活，下级向直属上级汇报」，底部「把未指定的成员挂到负责人」（一键）。
- 新增「团队共享文件夹」区块：目录树（文件类型图标 + 名称 + 修改时间 + 权限徽标 `只读`/`可编辑`/`带入上下文`）+ 右上「新建文件」「新建文件夹」「权限设置」；点文件 → 侧栏预览/编辑器（无 edit 权限则只读并说明原因）；「权限设置」弹出矩阵表（行：负责人 / 成员 / 指定智能体；列：查看 / 编辑 / 带入上下文；可对整目录套用）；底部「最近操作」审计摘要。
- 新增「飞书机器人」区块：显示绑定状态（已绑定：机器人名 + 飞书群名；未绑定：按钮「绑定/新建机器人」+ 引导「飞书群里 @ 机器人即可召唤整个团队」）。

### 6.3 飞书群聊内
- @机器人 → 飞书卡片显示「团队正在接单：负责人 [名字] 正在分派…」→ 成功后卡片显示各成员结果（`【晓析｜数据分析】…`）；被点名的成员直接回。
- 群里发「/team」或「@机器人 团队」→ 返回团队名片（成员、上级关系、共享文件夹目录概览），方便人看。

## 7. 落地拆解（供实施按序估量）

**纯函数（可单测）**：`src/lib/agent-files.mjs`（固定文件名/模板/frontmatter 解析与序列化/路径安全/注入拼装）；`src/lib/team-shared.mjs`（路径通配匹配、ACL 解析与判定、默认模板生成、目录树）；`src/lib/team-roster.mjs`（从 TeamGroup 汇总上下级树 + 成环校验 + CONTACTS 自动段）；`src/lib/team-bot.mjs`（`team:<groupId>` agentId 解析与路由判定：点名 → 成员 / 只 @ → lead / 无 → 不接）。

**主进程**：`electron/agent-files.ts`（读写个人文件、初始化模板、注入读取、删除归档）；`electron/team-shared.ts`（shared 目录读写/ACL/审计）；`electron/features/agent-files-ipc.ts`（`agentfiles:*` 通道）；`electron/features/team-shared-ipc.ts` / 复用 `harness-team-ipc.ts`（共享文件 + 一键组团 `teams:create-from-agents` + 绑定团队机器人）；`electron/agent-bots.ts` 增加 `team:` 路由分支（入站到团队派活，而非单人会话）；`electron/features/im-inbound.ts` 飞书入口按路由分流。

**注入触点**：会话启动/派活时的指令拼装（`developer-instructions`/`delegate-memory`/`agentPresets` 人设）追加「个人档案 + 团队摘要 + use 共享摘要」；`harness_tools` 网关新增 `team_shared_list / team_shared_read / team_shared_write` 与 `team_roster`。

**分期**：
- **P0（核心闭环）**：个人智能体文件（6 模板 + 工作台 + SOUL/AGENTS 注入）→ 团队共享文件夹（目录 + 默认 ACL + 负责人/成员只读 + use 注入 + 审计）→ 群内上下级树 UI/校验 → 智能体档案里的关系摘要。先**不**动飞书路由。
- **P1（组团 + 飞书）**：一键组团向导 + 模板生成 + CONTACTS 自动段 → 团队机器人（`team:<groupId>`）+ 飞书群路由（点名/负责人分派/署名回群）→ 权限矩阵 UI + 反向引用。
- **P2**：协作工具（`team_report` 上报上级 / `team_assign` 派活 / 共享文件版本与归档）、跨团队组织视图、飞书白名单、定时巡检（HEARTBEAT）。

## 8. 待确认

1. 「飞书群聊配合」是否按本文 §5 的**单团队机器人**（一个机器人代表整个团队，点名/负责人分派）来定？另一种是多成员各自机器人同群应答（需要改掉“同渠道仅一个启用机器人”的约束，且要做抢答抑制）——不推荐首选。
2. 是否直接按 **P0 先落地**（个人文件 + 共享文件夹 + 上下级，不动飞书），还是 P0+P1 一起做（含一键组团 + 飞书团队机器人）？
3. 团队共享文件夹放 `userData/agent-teams/<groupId>/shared`（默认，不进项目 git）还是可配置挂到群工作区 `.codex-harness/team-shared`（可被 git 版本管理）？
