# 智能体配置联动审查（2027-01-01）

> 范围：智能体预设、个人档案（agents/<id>/files）、专家人设（专家中心）、个性化设置（含人格市场）、
> 团队/群（harness-teams）、机器人归属与绑定、飞书跨会话记忆。结论 = **哪些是真相源、改一份时谁要跟着动、用增量还是全量、坑在哪**。

## 1. 真相源清单（谁拥有什么）

| 配置/文件 | 落点 | 写入方 | 消费/派发方 | 性质 |
|---|---|---|---|---|
| 智能体预设 | `userData/agent-presets.json` | 设置页/新建弹窗 → `agentpresets:save/remove` | 切换器、工具面、渠道入站人设、群聊 `talkAgentPersona`、机器人归属视图 | **被引用方**（被按 id 引用） |
| 个人档案 | `userData/agents/<agentId>/files/*.md`（SOUL / AGENTS / PROFILE / MEMORY / CONTACTS / HEARTBEAT + 自定义） | 文件工作台 `agentfiles:write`；保存预设时 `ensureAgentFiles`；飞书回合结束写 `MEMORY.md` 自动段 | `buildAgentFilesInjection`（渠道入站、群聊人设、注入预览） | **依附预设生命周期**：建则补模板、删则归档 `agents/_removed/` |
| 专家人设 | `userData/expert-teams.json`（lead / members 的 name / profession / systemPrompt / description / tools / skills） | 专家页 `teams:save/remove`、`expert_save` | `talkAgentPersona`（专家型预设、群成员）、渠道入站（专家型预设，本轮补齐）、专家团调度 | **被引用方**：`expertSource = teamId:memberId` |
| 个性化设置 | `userData/personalization.json` → 派生产物 `$CODEX_HOME/AGENTS.md` | 设置页/引导 `personalization:*`；人格市场 `skillhub-souls` 写 `persona / soulSlug` | 所有引擎会话（AGENTS.md 用户消息层）；专家会话另有 `personalNormsBlock` | **全局层**，独立于智能体预设；AGENTS.md 是派生物 |
| 团队/群 | `userData/harness-teams.json`（`leadId`、`members[].managerId / targetKey / avatar / botId`、`feishu.chatIds`） | 群设置、一键组团、`teamsetup:link-feishu` | 花名册、`CONTACTS.md` 自动段、飞书团队意识注入、团队运行 | 关系真相源；按 id 引用预设/机器人 |
| 机器人归属 | `userData/bots.json` + `feishu-bots/<botId>.json` + `bot-bindings.json` | 智能体管理/向导/入站 | 入站路由（botId → agentId → 人设）、会话绑定 | 按 id 引用预设（`agent:<id>` / `partner:` / `team:`） |
| 渠道会话绑定 | `bot-bindings.json` 键 `feishu:<botId>:<chatId>` | 入站首条消息、`bot-binding:set` | 流式计划、卡片回调/追问反查 botId | 由 bot + chat 派生 |
| 跨会话记忆 | `agents/<id>/files/MEMORY.md` 自动段 | 飞书回合结束（`appendAgentMemoryDigest`） | 注入（档案 + 最近记忆） | 跨群聊/单聊共享，随智能体 |

## 2. 变更触发关系

### 2.1 正向（改 A → 谁必须跟着变）

| 触发 | 连带变化 | 做法 | 现状 |
|---|---|---|---|
| 新建/保存预设 | `agents/<id>/files` 六个固定模板（已有文件不覆盖）；改名不动文件 | **增量**（`ensureAgentFiles`） | ✓ |
| 删除预设 | 文件归档 `_removed`；机器人转默认智能体；切换器回落默认 | 归档 + 迁移 | ⚠️ 机器人迁移只在「智能体管理」页面做（直接调 `agentpresets:remove` 不迁移）；群成员 `targetKey` 未清理（只标失效） |
| 专家团保存/删除/改名/改人设 | 专家型预设的可用性（`agentPresetAvailability` 实时判定）；群聊/渠道人设实时取专家 `systemPrompt` | 实时派生（不复制） | ✓（本轮补齐渠道入站同口径）；⚠️ `reassignTeamBots` 无调用点 |
| 个性化保存 | `$CODEX_HOME/AGENTS.md` 重写（`buildAgentsMd` 全量）；专家会话 norms 每次拼 | **全量重写派生物** + 实时拼 | ✓ |
| 人格市场应用/还原 | `personalization.persona/soulSlug` → 同上 | 同上 | ✓ |
| 团队加/减成员、改直属上级 | `CONTACTS.md` 自动段、飞书团队意识 | **局部块替换**（`replaceContactsAutoBlock`） | ✓ 本轮补：`add-partner / remove-partner / set-manager` 成功后触发 `refreshContactsAutoBlocks()`（此前只在组团向导收尾刷） |
| 一键组团 | TeamGroup + 共享文件夹 + `feishu.chatIds / members[].botId` + CONTACTS | 一次建 + 模板增量补 | ✓ |
| 飞书机器人连接/断开 | 凭据按 botId 分文件；绑定键 `feishu:<botId>:<chatId>` | 增量 | ✓ |
| 飞书回合结束 | `MEMORY.md` 自动段前插一条（含流式答复） | **块内增量** + 裁剪最旧 | ✓ 本轮 01-01 |
| 单聊/群聊消息 | 会话按 chat 隔离（不串上下文）；记忆按智能体共享 | 增量 | ✓ 本轮 01-01 |

### 2.2 反向（配置/文件被改 → 谁受影响 / 要不要反写）

| 反向场景 | 结论 | 处理 |
|---|---|---|
| 用户手改 `CONTACTS.md` 自动段 | 会被下一次刷新覆盖 | 设计如此（段内标注勿手改）；AUTO 区间外的手写段保留 |
| 用户手改 `SOUL/AGENTS/PROFILE/MEMORY` | 下一条消息生效（每轮读盘，无缓存） | 无需同步；MEMORY 手写内容保留（自动段只动 header 下、下一个 `## ` 之前） |
| 用户手改 `$CODEX_HOME/AGENTS.md` | `personalization:verify` 逐字比对不一致 → **重写覆盖** | 设计如此（派生文件）；**风险：手写内容丢失** |
| 专家改名/改人设 | 群聊、渠道入站、专家团调度实时取 → 立即生效；预设里的 `name` 是独立副本（不自动跟） | 派生优先：专家型预设人设 = `你是「预设名」。` + 专家 `systemPrompt`；预设名仅展示/头部 |
| 删除专家 / 卸载 CLI | 预设不删，界面标「专家来源已失效 / CLI 引擎未安装」，切换器回落默认（`agentPresetFallbackDecision`） | 保留以便重选；不级联删 |
| 删除机器人 / 凭据缺失 | 入站回到默认人设或提示；绑定记录保留 | 不反写配置 |
| 团队上下级/成员变化 | 花名册与飞书团队意识每轮实时生成 | 无需同步；CONTACTS 由本轮补的钩子刷 |
| 预设改名后模板标题里仍是旧名 | 展示残留，不影响注入（注入只取文件正文） | **不建议自动改用户文件**（SOUL 等是用户资产）；如需可在文件工作台提示 |

## 3. 建议的改动策略（增量 vs 全量）

- **增量（局部块 / 补齐，绝不覆盖用户内容）**——适合有手写语义的文件：
  - `agents/<id>/files` 模板补齐（只补缺的固定文件）；
  - `CONTACTS.md` 只替换 `<!-- AUTO:team START/END -->` 之间（`replaceContactsAutoBlock`）；
  - `MEMORY.md` 只动「自动沉淀」header 与下一个 `## ` 之间（`appendAutoMemoryLine`：最新在前、40 条 / 3200 字裁剪）；
  - 团队共享文件夹 `ensureTeamShared` 只补缺文件。
- **全量重写（派生产物）**——适合无用户编辑语义、需要与配置逐字一致的：
  - `$CODEX_HOME/AGENTS.md` 由 `buildAgentsMd(personalization)` 生成；`personalization:verify` 比对纠偏；
  - 失败回滚：派生文件可随时重建，不要把它当真相源。
- **实时派生（不存储、不复制）**：花名册、团队意识、专家人设、位置/归属都按 id 实时查；预设改名不需要同步文件；**不要为联动再落一份副本**（两份必漂）。
- **一次性事务 + 串行写**：组团（建群 → 成员 → 共享 → 飞书 → CONTACTS）按序；同文件写入走队列（`agent-presets` 串行、`appendAgentMemoryDigest` 串行），避免并行写互相覆盖。

## 4. 风险点（按影响排序）

1. **`$CODEX_HOME/AGENTS.md` 手改会被覆盖**（真相源是 `personalization.json`）；文档/设置页应写明。
2. **删除预设的机器人迁移在前端**：不经界面调 `agentpresets:remove` 时机器人变孤儿（会被 `botsOfAgent` 收容到默认视图）；建议移到主进程 `removeAgentPreset`。
3. **群成员 `targetKey` 引用已删预设/专家**：仅标「失效」，无清理/替换提示；删除时建议同时清理群里的 `targetKey` 或置失效标记。
4. **`reassignTeamBots` 无调用点**：专家团删除/成员移除时成员机器人不迁移——本次核查确认的缺口。
5. **个人档案 vs 专家人设的优先级**：档案追加在专家 `systemPrompt` 之后（专家优先，符合 §2.1）；专家型预设头部 `你是「预设名」。` 与专家文案可能轻微重复（无害）。
6. **MEMORY 自动段是线性最近 40 条**：无向量/无作用域（AstrBot/LangBot 有向量 + `user`/`channel` 作用域）；更早记忆靠 memory 索引/`memory_recall`；活跃群聊会把旧条目挤出——后续可做「按来源（群/私聊/人）」分池或进索引。
7. **跨会话记忆的隐私面**：同一智能体的群聊内容会进入它的 MEMORY，单聊/他人提问也会被注入（智能体维度全局可见）；多租户/多人群混用需按「用户/群作用域」再分。
8. **单聊免配对**：边界是飞书应用「可用范围」；若可用范围过宽（全公司），任何人私聊机器人即可驱动本机——应引导收紧应用可用范围。
9. **绑定键迁移**：旧 `feishu:<botId>` 单线程绑定保留作 fallback；老会话历史仍在老 thread（首次新消息按 chat 开新线程），不丢数据但历史会分散。

## 5. 本轮已补的两处

- `electron/features/harness-team-ipc.ts`：`add-partner` / `remove-partner` / `set-manager` 成功后 `refreshContactsAutoBlocks()`（此前只在组团向导收尾调，群设置里改上下级/成员后 `CONTACTS.md` 会过时）。
- `electron/agent-bots.ts`：专家型预设的渠道入站人设改为优先取专家中心 `systemPrompt`（与 `talkAgentPersona` 同口径；此前只给了预设名+描述）。

> 未改、建议后续：删除预设的机器人迁移移到主进程；删预设/专家时清理群 `targetKey`；把 `reassignTeamBots` 接到 `teams:remove` 与成员删除处；MEMORY 自动段按来源分池。

## 6. 用户信息联动（增补，同轮核查）

> 用户信息分散在 **四份真相源**：`personalization.json`（身份字段 + 结构化档案）、`USER.md`（L0 长期画像）、
> `hub` 本地账号（团队协作网页端）、群/团队的 `kind: human` 成员。另有 `agents/<id>/files/MEMORY.md`
> 自动沉淀区会顺带记下「用户：…」。四者当前**互不写入、各自消费**，联动靠「实时读取」而不是互拷。

### 6.1 用户信息真相源

| 信息 | 落点 | 写入方 | 消费方 | 性质 |
|---|---|---|---|---|
| 称呼 `nickname` / 助手名 `assistantName` | `userData/personalization.json` | 设置页 `personalization:save`、左下角改名 `personalization:setNickname`、`identity_onboard` / `identity_update` 经 `personalization:save-identity`（`userName` 在 `writePersonalization` 收口为 `nickname`） | `buildAgentsMd` → `$CODEX_HOME/AGENTS.md`；`user:name`（回落 OS 用户名）；启动回读覆盖 `localStorage.username` 与用户消息头 `userIdentity` | **身份字段唯一落点**（⛔ 不许进 `USER.md`，`IDENTITY_NOT_PROFILE`） |
| 结构化档案 `about / occupation / replyStyle / tone / interests / habits / userContext` | 同上 | 同上；`persona_apply` 用 `userPersonaFields` 一次写 7 栏 | `buildAgentsMd` 的 `- Address the user as…` / `- Occupation…` 等英文条目 | 设置页/引导/人格市场共用一份 |
| L0 长期画像 `USER.md` | `userData/memory/USER.md`（跨项目） | 模型自动捕获 `appendUserProfile`（归一化去重、只追加）；设置页 `memory:layers:write(scope=user)`（全量写）；收藏转记忆 `favorites` `writeUser(appendBlock)` | `MemoryLayers.context()` 的 `## 用户档案`（受 `budget.user` 截断）；`snapshot()`；记忆卫生保护名单（永不自动清） | 手写资产为主，只增不删 |
| 账号中心 | `hub` 本地账号（`username` / `displayName` / `role` / `policy`） | `hub:setup-admin` / `hub:create-user` / `hub:update-user` | 团队协作网页端登录与权限 | **与桌面称呼无联动**（有意：多账号 vs 个人称呼） |
| 群/团队人类成员 | `harness-teams.json` / boss 群 `members` 的 `kind: human` 项 | 建群/加人 | 群聊发言者标注、@ 对象 | 席位名，**不读** `nickname` / `USER.md` |

看起来像用户信息但不是：`agents/<id>/files/SOUL.md` 等是**智能体**的个人档案；`agents/<id>/files/MEMORY.md` 自动段是「本智能体与用户的最近对话摘要」，归属智能体而非用户画像。

### 6.2 正向联动（改 A → 谁跟着变）

| 触发 | 连带变化 | 做法 | 现状 |
|---|---|---|---|
| 设置页保存 / 引导 `identity_onboard` / `identity_update` / `persona_apply` | `$CODEX_HOME/AGENTS.md` 全量重写（`applyPersonalizationToAgentsMd`）+ `refreshSkillDiscipline`；`identity_update` 另 `applyIdentityToUi` 即时刷界面与 toast | 全量重写派生文件 + 即时刷 UI | ✓ 写入方 3 个全部收敛到 `writePersonalization` |
| 左下角改名 `saveAccountName` | `localStorage.username` + `setNickname` → `nickname` + `AGENTS.md`；其余字段按 `pick(undefined)=保持现值` 不丢 | 增量单字段 | ✓ |
| 启动 | `readPersonalization()` 回读 `nickname` 覆盖 localStorage、`assistantName` 灌 `codexIdentity`；`user:name` 无昵称回落 OS 用户名 | 读回 + 回退 | ✓ |
| 写 `USER.md`（任意入口） | 下一轮 `context()` 注入（每轮读盘、无缓存）；设置页 `snapshot()` 可见 | 实时读盘 | ✓ |
| 应用用户人格 `persona_apply` | `userPersonaFields` → `occupation / userContext / interests / habits / about / replyStyle / tone` | 多字段一次写 | ✓（不动 `nickname` / `assistantName`，不写 `USER.md`） |
| 收藏转记忆 `scope=user` | `USER.md` 追加一段 | 增量追加 | ✓ |

### 6.3 反向联动（用户信息被改/被读 → 谁受影响）

| 反向场景 | 结论 | 处理 / 缺口 |
|---|---|---|
| 手改 `USER.md` | 下一轮注入生效；卫生流程不碰 | ✓ |
| 手改 `$CODEX_HOME/AGENTS.md` | `personalization:verify` 逐字比对 → 重写覆盖 | 派生文件，风险同 §4.1 |
| 改称呼后**旧会话**里的模型 | 引擎按会话启动读 `AGENTS.md`；`identity_update` 回执「立刻生效」但旧会话未必重新注入 | ⚠️ 注释两处口径冲突（`setNickname` 注「每个请求动态加载」 vs `identity_update` 注「新会话」类表述）；验收须新开会话，回执措辞宜改「新会话起」 |
| 写 `USER.md` 后检索 | `buildMemoryIndex({ logs, lessons, project, background })` **没有 `user`**；`memory_recall` 的 `kinds` 也只放 `log / project / background` + lessons 专段 | ⚠️ **缺口**：搜「我的偏好」命中不了 `USER.md`；一旦 `budget.user` 截断，尾部在上下文里也没有、检索也搜不到 |
| 用户信息进**非主会话** | 主会话经 `AGENTS.md` + `MemoryLayers.context()` 拿到；飞书/渠道入站（`agent-bots.ts` 的 `agentExtrasForPreset`）、群聊（`talkAgentPersona`）、专家/专家团/子智能体（`delegation.ts`、`team-invoke.ts`、`teams-ipc.ts` 仅拼 `personalNormsPrompt`）**都不带称呼与 `USER.md`** | ⚠️ **缺口**：同一用户在桌面知道、飞书群里不知道；需按 §6.4 抽 `userProfileBlock` 实时拼 |
| 改称呼是否更新群 `human` 成员名 / hub `displayName` | 不更新，三者独立 | 有意独立；UI 文案需说明免得误解 |
| 同一用户事实多处写 | `personalization`（结构化）+ `USER.md`（画像行）+ `agents/<id>/files/MEMORY.md` 自动段（回合摘要） | ⚠️ 漂移风险；优先级应为 身份字段 > 结构化档案 > `USER.md` 手写 > MEMORY 最近摘要 |
| 模型把「用户自称 XX」写进 `USER.md` | prompt 已明令禁止（`IDENTITY_NOT_PROFILE`），执行端无拦截 | 残留风险：违反时界面称呼不变、画像却被污染 |
| 备份/恢复 | `personalization.json` 与 `USER.md` 同在 `userData` 但不同文件 | 恢复需成对，否则称呼与画像分家 |

### 6.4 用户信息的改动策略

- **单点写**：身份字段与结构化档案只经 `writePersonalization`（`userName→nickname` 收口也在此）；界面任何入口不许绕过它直写 localStorage 当作真相源。
- **派生全量 / 手写增量**：`AGENTS.md` 永远全量重写；`USER.md` 只追加或由设置页显式全量保存；自动捕获归一化去重、绝不删既有行。
- **实时派生不复制**：需要「把用户信息带进别的会话」时，抽纯函数 `userProfileBlock(personalization, userMd)`（形态同 `personalNormsPrompt` / `efficiencyHint`），在 `resolveChannelBotAgent`（渠道入站）、`talkAgentPersona`（群聊）、`personalNormsBlock`（专家/团/子）三处各调一次，**限 ≤800 字**，不往各提示词里抄第二份文案、不改 `USER.md`。
- **把 `USER.md` 纳入索引**：`buildMemoryIndex` 增 `user` 文档（按行切块）；`KIND_LABEL / KIND_WEIGHT` 各加一项；`kinds` 默认放行 `user`；写入点 `writeUser` / `appendUserProfile` / `favorites` 之后补 `reindexQuiet`（与现有写入点同做法）。
- **称呼变更的生效口径**：验收一律新开会话；若要旧会话立刻变，需要在 `identity_update` 成功时向活跃会话补一条「称呼已改为 X」的系统注记，而不是依赖重读 `AGENTS.md`。

### 6.5 用户信息专项风险（按影响排序）

1. **非主会话拿不到用户信息**（飞书/群聊/专家/子会话）：称呼与长期画像缺位，体验不一致；建议按 §6.4 第二条补。
2. **`USER.md` 搜不到**（索引与 `memory_recall` 都不覆盖）：用户写了画像、模型检索却不命中，预算截断后更彻底消失。
3. **改名「立刻生效」的承诺与引擎会话级注入不一致**：需要实测确认并统一文案。
4. **三处并存导致重复/矛盾**：需在设置页文案里写清各自管什么（称呼/档案 vs 长期画像 vs 智能体近期对话摘要）。
5. **`IDENTITY_NOT_PROFILE` 仅靠 prompt 纪律**：建议在 `appendUserProfile` 侧加一条轻量过滤（拒绝含「自称/给你起名/叫你」的画像行），避免污染。
6. **hub 账号与称呼独立**：属设计选择，风险在文档未说明导致的误解。

## 7. 多智能体 / CLI 智能体适配升级（12-31 本轮落地）

> 问题：用户人格、智能体人格、记忆三块长期只服务「Codex 主引擎」（靠 `$CODEX_HOME/AGENTS.md` 注入），
> 已创建的智能体（agent preset：Codex / 专家 / CLI 引擎）与 CLI 直连会话拿不到。本轮把三块的读写面全部接到预设与 CLI 通路。

### 7.1 用户人格（`user-personas.mjs`）

- 抽纯函数 `userProfilePrompt(personalization)`（≤900 字：称呼 / 助手名 / 职业 / 场景 / 自述 / 兴趣 / 习惯 / 风格 / 语气 / 自定义指令）。
- 注入面：**CLI 直连会话**（`cli-sessions.ts` → `buildCliSharedContext` 的 `userProfile` 段，放最前保预算）；
  Codex 引擎会话继续走 `AGENTS.md`（不重复注入）；`agent-bots` 渠道入站如归属 Codex 引擎也读 AGENTS.md（不另拼）。
- 生效：每轮 `readPersonalization()` 实时读 ⇒ 改称呼 / 职业 / 自定义指令后，CLI 智能体下一轮即生效。
- 同时把 `personalNormsPrompt`（前端设计 / 后端工程 / 架构规范）也拼进 CLI 段，与专家 / 团会话同一份。

### 7.2 智能体人格（人格市场按智能体应用）

- 预设 schema：`agent-presets.json` 增 `soulSlug` + `persona`（`AGENT_PRESET_PERSONA_MAX = 8000`）；
  `normalizeAgentPreset` 保留、`saveAgentPreset` 编辑不传不清空；新增 `updateAgentPresetSoul(id, soul|null)`（串行写盘）。
- 注入面（都读同一份预设字段，改完即生效，不需要重开会话）：
  - 桌面 Codex 智能体会话：`send.tsx` 实时从 `getAgentPresetsState()` 补全 `persona` → `taskAgentInstruction` → `agentPresetEngineInstruction`；
  - 飞书 / 渠道入站：`agent-bots.ts` 的 `agentPresetEngineInstruction(preset)`（预设已带 persona）；
  - 群聊：`talkAgentPersona` → `agentPresetPersonaPrompt(preset)`；
  - CLI 引擎智能体 / CLI 直连会话：`cli-sessions.ts` 每轮从预设实时取 `agentPresetPersonaPrompt(workerPreset)` 覆盖 rolePrompt（旧记录无 persona 也自动补）；
  - 桌面 CLI 快捷路径 `send.tsx` 也用预设目录实时生成 rolePrompt。
- 应用口径：`soul-market:apply` / `soul-market:current` 增可选 `agentId`：不给 = 全局（原行为：personalization + AGENTS.md）；
  给了 = 只写该预设（不写全局）。`skillhub-souls.ts` 的 `apply/reset/current` 同步支持。
- UI：`SoulMarketSection` 顶部新增「应用对象」切换条（全局 Codex / 各智能体，带 CLI / 专家标签与「已应用人格」圆点），
  状态文案区分「全局 / 某智能体 · 生效范围」；帮助与新手教程同步。

### 7.3 记忆（按智能体 + CLI 文件联动）

- **CLI 会话注入**（`cli-sessions.ts` → `buildCliSharedContext` 新增三段，按此顺序放最前）：
  `userProfile`（用户档案 + 规范）、`agentMemory`（`readAgentFilesInjection(归属预设 || default)`：SOUL/AGENTS/PROFILE + MEMORY 自动沉淀）、
  `recall`（`memoryLayers.searchMemoryIndex(projectRoot, 本轮文本, kinds=[log,project,background,lesson,user], ≤800 字)`）。
- **CLI 回写**：回合成功结束（非停止）→ `appendAgentMemoryDigest(归属预设 || default, { source: "CLI · <CLI 名>", question, answer })` 写 `agents/<id>/files/MEMORY.md` 自动沉淀区。
- **桌面智能体会话读取**：`send.tsx` 新会话首条消息带 `agentFilesInjection(agentId)`（隐藏指令块；随会话上下文保留，后续轮不重复）。
- **索引纳入 USER.md**：`memory-index.mjs` 新增 `user` 层（`splitUserEntries` 按行切条；`KIND_LABEL/KIND_WEIGHT` 加项；
  索引存 `userChars`）；`memory-layers.ts` 重建索引时读 `USER.md`，查询时 `userChars` 不一致先重建（USER.md 全局、写入时无 workspace）；
  `memory:recall` / `delegate-memory` 的 `kinds` 加 `user`。
- **记忆设置页**：新增「智能体记忆」卡片 + `AgentMemoryPanel`（按智能体列出文件数 / MEMORY 字节 / 自动沉淀条数 / 人格，按钮打开 `AgentFilesDialog` 文件工作台）。

### 7.4 其余板块巡检（哪些仍只面向 Codex 单引擎）

| 板块 | 现状 | 本轮结论 |
|---|---|---|
| 技能 / 插件 / 自定义指令 | `buildCliSharedContext` 已共享同一份目录（12-26） | ✓ 已适配 |
| 个性化（风格 / 规范 / 自定义指令） | AGENTS.md（Codex）；规范已进专家 / 团；**CLI 原先没有** | ✓ 本轮补：CLI 段带 `userProfilePrompt`（含自定义指令）+ `personalNormsPrompt` |
| 用户中心（称呼） | 写 personalization → AGENTS.md | ✓ 本轮后 CLI / 渠道之外的引擎经 `userProfilePrompt` 同步；界面回读逻辑不变 |
| 人格市场（用户人格 / 智能体人格） | 只写全局 personalization | ✓ 本轮改为「全局 / 按智能体」双作用域，CLI 同源 |
| 记忆（项目 / 原子 / 群聊 / 协作模式 / 后端） | 原子 / 日志 / 群聊已分域；智能体 MEMORY 仅飞书 / 群聊 | ✓ 本轮补 CLI 注入 + 回写、桌面智能体读取、USER.md 入索引、智能体记忆面板 |
| 专家 / 专家团 / 委派子会话 | `personalNormsBlock` 已联动；人设取专家中心 | ✓ 已适配（专家人设非人格市场范畴） |
| 定时任务 / 收件箱 / 巡检 | 与人格 / 记忆无关 | 无需适配 |
| 新手教程 / 设置总览（HelpDialog） | 人格市场、个性化、记忆文案仍写「全局 / Codex」 | ✓ 本轮同步为多智能体 / CLI 说明 |
| 桌面 Codex 智能体回合回写 MEMORY.md | 12-31 补：主进程 thread→agent 映射镜像（`electron/thread-agent-map.ts` + `agentfiles:bind-thread`），`turn/completed` 捕获处按映射 `appendAgentMemoryDigest(source=桌面)` | ✓ 已补（见 §7.5） |
| 仍需后续 | 飞书渠道入站未单独注入 `userProfilePrompt`（归属 Codex 引擎会话经 AGENTS.md 已有；如未来有非 AGENTS.md 渠道再补） | 观察项 |

### 7.5 后续两项已落地（12-31 同轮补齐）

1. **桌面 Codex 智能体回合回写 `MEMORY.md`**
   - 新增主进程映射镜像 `electron/thread-agent-map.ts`（`<userData>/thread-agents.json`，串行写、惰性路径）：`bindThreadAgentPreset` / `agentPresetOfThread` / `clearThreadAgentBindings`。
   - 新通道 `agentfiles:bind-thread`（agentfiles 6→7，manifest + registry + gen:ipc）；渲染层 `send()` 在已有会话每次发送时顺手登记、新会话建 thread 后立即登记。
   - `boot.ts` 的 `turn/completed` 捕获块（在 `captureScopeOf` 非 skip、`memoryStore.captureTurn` 之后）按 `agentPresetOfThread(threadId)` 调 `appendAgentMemoryDigest(agentId, { source: "桌面", question, answer })` —— 与飞书 / 群聊 / CLI 写同一份 `agents/<id>/files/MEMORY.md`。
   - 删除智能体时 `clearThreadAgentBindings` 清映射（避免写回已删智能体）。
   - 边界：只对**用户直接对话**的线程回写（调度 / 内部线程被 `captureScopeOf` 跳过，不回写）。

2. **全局 / 按智能体人格对已开会话生效（「人格注记」）**
   - 原因：引擎只在会话启动时读 `$CODEX_HOME/AGENTS.md`，旧会话不会重读；按智能体人格此前是每轮拼全文（费上下文）。
   - 渲染层 `send()` 计算「当前有效人格」（预设 `persona` 优先，否则全局 `currentSoulMarket()`）→ 指纹 `slug#len#hash` → 与 `localStorage[thread-soul-rev:<threadId>]` 比较：
     - 指纹变了：注入一次隐藏注记「【人格已更新（覆盖此前会话中的人格设定…）】+ 新人设全文（≤6000 字）」；
     - 旧会话首次遇到（无记录）且当前有人格：注入「【人格设定（补发…）】」一次；
     - 当前还原为默认（原先有）：注入「【人格已还原默认】…不要再沿用旧人设」；
     - 无变化：不注入（不再每轮重复灌全文）；新会话首条只有「预设单独人格」才注入（全局人格由 AGENTS.md 自带）；
     - 新会话建 thread 后立即写入当前指纹（避免第二轮补发）。
   - 结果：全局人格 / 按智能体人格 / 还原默认 在**已开会话的下一次发送**即生效。

### 7.6 人格市场多选批量 + 已安装 CLI 智能体（2027-01-01 第二轮，用户令）

> 用户原话：「人格市场也要更新一下，现在只有两个，cli智能体没有，已安装，这里要同步展示，然后智能体做成下拉框选项，然后也可以一键应用到全部智能体，下拉框也可以多选，这样可以批量应用」+「还要有一个，全部还原默认人格功能」。

**数据面（新增真相源位置）**
- 已安装 CLI 智能体的人格落在它自己身上：`cli-agents.json` 条目新增 `soulSlug` / `persona`（`electron/cli-agents.ts` 的 `CliAgentDef` + `normalizeCliAgent` 省略空值 + `writeDoc` diff 白名单加两键 + 新增 `updateCliAgentSoul(id, soul|null)`）。
  ⛔ 空值不落 key：内置条目在 `writeDoc` 里按「与预设不同的字段」做 diff，恒带 `soulSlug:""` 会把每条内置 CLI 都写成 diff。
- 目标口径下沉纯函数 `src/lib/soul-targets.mjs`：`""` 全局 / `agent:<id>`（或其它非空非 cli）预设 / `cli:<cliId>` 已安装 CLI 智能体 / `"*"` 全部（全局 + 全部预设 + 全部已安装 CLI，**由主进程展开**，前端不自己拼清单）。

**主进程**
- `skillhub-souls.ts`：`currentSkillHubSoul` / `apply` / `reset` 三路分流（全局 / `cli:` → `updateCliAgentSoul` / 预设 → `updateAgentPresetSoul`），共用 `writeSoulToTarget`；新增 `expandSoulTargets` 与 `applySkillHubSoulTargets(slug|null, codexHome, targets[])`（人格内容只拉一次、逐目标写盘、失败不中断返回 `applied[]`）。
- `soul-market:apply` 入参加 `agentIds?: string[]`（保留 `agentId` 兼容）；返回 `{ slug, displayName, applied: [{ target, ok, error? }] }`（manifest + gen:ipc）。
- `cli-sessions.ts`：CLI 直连会话（无预设）把该 CLI 自己的人格块 `agentPresetSoulBlock(activeCli)` 每轮拼在 `record.rolePrompt` 之后 —— 改人格下一轮即生效；预设型智能体仍用预设人设（已含人格）。
- `CliAgentEntry` 类型（`src/vite-env.d.ts`）加 `soulSlug? / persona?`（棘轮 1277→1278）。

**渲染层（`SoulMarketSection.tsx` + `24-soul-market.css`）**
- 应用对象：pill 切换条 → **多选下拉**（portal 到 body、`placePopover` 定位；`role="listbox" aria-multiselectable`），分组：全局（Codex 主引擎）/ 已创建智能体（Codex / 专家 / CLI 引擎标签）/ 已安装 CLI 智能体（`listDispatchCatalog` 的 `kind=cli && installed` + `listCliAgents` 补名与人格圆点）；面板顶部工具：全选（含全局）/ 全部智能体 / 清空。
- 状态栏：单选沿用原「当前生效」卡；多选显示「已选 N 个对象」与名单；操作按钮：「恢复默认人格」（对所选批量还原）+ **「全部还原默认」**（清全局与全部智能体）。
- 预览弹窗底部：「一键应用到全部智能体」（`agentIds: ["*"]`，含全局与全部智能体）+ 「应用此人格 / 应用到已选 N 个」（多选批量）；回执如实报部分失败。

### 7.7 CLI 智能体「技能 / 插件真能用上」（2027-01-01 第三轮：A+B+C 全做）

> 背景（实测本机）：`$CODEX_HOME/skills` 90 个启用技能（约 51MB）；Windows CLI 单轮 prompt 只 6800 字符、共享段原帽 3200；
> 原共享段里固定文案 1713 + 技能目录 1800（只列得下 18 个、其余「另有 74 个未列出」）+ 档案/召回在前 ⇒ 长档案时技能目录被裁。

**A 预算与排版（共享上下文真的装得下技能）**
- `tool-efficiency-hint.mjs` 的 CLI 版 826→517 字符、`CLI_HOST_TOOL_HINT` 887→约 430；`cli-session-prompt.mjs`：`SHARED_MAX` 3200→4200、占比 0.55→0.70。
- `buildCliSharedContext` 自控总帽（`CLI_SHARED_CONTEXT_MAX_WIN = 3900`），按优先级累加、超帽停段（不再靠外部截尾）：
  用户档案 420 → 宿主工具提示 → 效率纪律 → **技能库目录 1500** → 本轮 `#技能` 正文 800 → 智能体档案/最近记忆 600 → 记忆召回 280 → 指令 140 → 插件名单 110；
  `cli-sessions.ts` 同步把 `userProfilePrompt(maxChars 420)` / `readAgentFilesInjection(maxChars 600)` / `searchMemoryIndex(maxChars 280)` 调小。
- 技能目录两档（`src/lib/cli-skill-catalog.mjs` `formatSkillCatalog`）：带描述放得下就用；放不下退「只列名字（、分隔）」
  —— 实测 90 个真实技能名 lean 模式 **1365 字符全列**；再放不下才截断并标「另 N 个未列出」。标题带根目录路径，CLI 可直接去读 `SKILL.md`。

**B 原生技能目录镜像（CLI 的 `/skills` 也能看到）**
- 新 `src/lib/cli-skill-mirror.mjs`（计划纯函数 `planCliSkillMirror` + 安全闸 `isMirrorDestAllowed`）与 `electron/cli-skill-mirror.ts`（FS 执行）：
  把启用技能以**符号链接**（Windows junction，零拷贝）投到已安装 CLI 的用户级 skills 目录 —— 均已核实：
  Claude Code `~/.claude/skills`、Qwen Code `~/.qwen/skills`、Qoder CLI `~/.qoder/skills`、CodeBuddy `~/.codebuddy/skills`、
  通用兼容 `~/.agents/skills`（qwen/codebuddy 任一已装才投）、应用自己的 codex CLI home `<userData>/cli-codex-home/skills`。
- 判定：**「bin 在 PATH（已安装）」或「该 CLI home 已存在（用过）」**才投（用户自己装的 CLI 即使还没跑过也会投；没装的 CLI 不建目录）。
- ⛔ 绝不覆盖用户自己的同名项（如 ego-browser 的第三方链接 → 判 foreign 跳过）；清单 `userData/cli-skill-mirror.json` 记录我们建的镜像，
  技能删除/停用后按清单清理（只删清单里的 + 安全闸校验直接子项 + 跨 profile 用「链接形如 `.../codex-home/skills/<同名>`」识别）。
- 触发：启动（boot）、每次 CLI 会话前（cli-sessions）、CLI 安装完成后（cliagents:install）；30s 节流 + 技能目录指纹变更立即同步 + 每 5 分钟重算已安装集合。
- ⛔ 隔离 profile（`CODEX_HARNESS_USER_DATA`，e2e 用）不写真实用户 home。
- 真机实测（真实 userData 启动应用）：`.claude` / `.qoder` / `.codebuddy` / `.agents` 各 90 条、`cli-codex-home/skills` 90 条，
  链接指向 `%APPDATA%\Codex Harness Desktop\codex-home\skills\<名>`；`ego-browser` 仍是原第三方链接；manifest 447 条（89/89/90/89/90，foreign 跳过 4 个）。

**C 插件接入 CLI（skills / commands / MCP）**
- `codex-market.ts` 新增 `listInstalledPluginAssets(codexHome)`：读 `<plugin>/skills/*/SKILL.md`、`commands/*.md`、`.mcp.json`（与 `.claude-plugin/plugin.json` 的 `mcpServers`）。
- 插件技能并入 `collectCliSkills`（scope `plugin`，排最后不覆盖同名）、插件指令并入 `collectCliCommands`。
- `src/lib/cli-native-mcp.mjs` 新增 `convertPluginMcpServer(s)`，`nativeMcpConfigContent(kind, url, extraServers)` / `mergeKimiMcpConfig(..., extraServers)`
  按各 CLI 形状并入插件 MCP（harness 名不可被覆盖；未核实形状的传输方式跳过：opencode 只写 harness、copilot/amp 的 stdio 跳过）；`cli-native-mcp.ts` 每次运行读取已装插件并传入。

**验证**：`npm run build` 通过；`tests/cli-skill-mirror.test.mjs` 4/4、`cli-native-mcp` / `cli-session-prompt` / `files-tool` / `cli-tool-parse` 合计 29/29；`npm run check` 预检通过（exit=0）。

### 7.8 让智能体帮忙批量创建智能体（2027-01-01，用户问「智能体可以批量创建吗」）

**原状**：只有 `subagent_save`（子智能体）与 `expert_save`（专家 / 专家团）；「已创建的智能体」（主界面下拉框 / 智能体管理页）没有模型侧工具，也没有批量接口；智能体预设无「技能」字段（技能是全局 / 项目 / 插件共享）。

**落地**：
- 新宿主工具 **`agent_preset_save`**（`dispatch-core.ts` schema + `dispatch-rpc.ts` 执行，经 `harness_tools` 网关可达；渲染层 `01-seg.tsx` 网关描述已列名字，守卫 11i 同源）：
  `agents` 数组 1~20 条，每条 `name`（必填）/ `description` / `type`（`codex` 默认、`cli`、`expert`）/ `engine`（`codex` 或 CLI 引擎 id，`cli_agent_list` 可查，如 `builtin-claude-code`；`type=cli` 必填）/ `expertSource`（`teamId:memberId`，`expert_list` 可查）/ `persona`（身份全文）/ `files`（覆盖个人文件 SOUL.md、AGENTS.md、PROFILE.md、MEMORY.md 等，任意 `.md`，⛔ 不可覆盖 `CONTACTS.md`）/ `skills`（常用技能名 → 写进该智能体 `AGENTS.md` 的「常用技能」段，技能库找不到的如实回报）。
- 主进程 `electron/agent-presets.ts`：抽 `upsertPresetInList` 供单条/批量共用（⛔ 两套校验）；新增 `saveAgentPresetsBatch`（一次读盘一次写盘，逐条独立校验、失败不中断，**同名同类型默认 upsert**，单条保存仍 `upsertByName:false` 保持原语义）、`applyAgentPresetExtras`（写 `files` / `skills` → `AGENTS.md` 原位替换「常用技能」段，幂等）、`availableAgentSkillNames`（`$CODEX_HOME/skills` 启用项 + 已装插件技能）。
- 纯函数 `src/lib/agent-presets.mjs`：`AGENT_PRESET_BATCH_MAX = 20`、`AGENT_SKILLS_SECTION_HEAD`、`normalizeAgentSkillNames`、`upsertAgentSkillsSection`（追加 / 原位替换 / 清空删段）。

**验证**：`agent_preset_save` 真机（ElectronHarness 隔离 profile）调用：codex 型（含 persona / files / skills）+ cli 型（`builtin-claude-code`）创建成功、坏引擎第 3 条失败并报字段；同参数重发 → 新建 0 更新 2（幂等）；`agent-presets.json`、六个固定文件、SOUL/PROFILE 覆盖、`AGENTS.md` 常用技能段均落盘。`npm run check` 通过（`tests/agent-presets.test.mjs` 9/9；棘轮 dispatch-core 1083→1119、dispatch-rpc 1110→1133）。

**说明**：`skills` 只是「常用技能」引导段（写进 AGENTS.md，被注入看到），**不是**按智能体禁用其它技能 —— Codex 引擎原生枚举 `$CODEX_HOME/skills`，无 per-agent 技能子集；CLI 智能体对应 CLI 的原生 skills 目录已由技能镜像覆盖（§7.7）。

### 7.9 「类型即引擎」：新建智能体不再出现「Codex 引擎智能体 · Claude Code」错配（2027-01-01 第二轮，用户截图令）

**根因**：`AgentPresetDialog.tsx` 的 `pickType` 从「CLI 引擎智能体」切回「Codex 引擎智能体」时，`setEngine((cur) => cur && cur !== "" ? cur : "codex")` 保留了之前选中的 CLI 引擎；且 Codex 类型的引擎下拉仍列出全部 CLI 引擎（`engineOptions = [codex, ...cli]`），保存后落成 `type=codex` + `engine=<cliId>`；`normalizeAgentPreset` 原样保留该错配，卡片/切换器显示「Codex 引擎智能体 · Claude Code」，执行时也按 `preset.engine` 走了 CLI。

**口径（用户令：「选 codex 引擎就是 codex 引擎，其他就是 cli 引擎，创建出来后，也是识别到是什么」）**：
- **类型决定引擎**：`codex` 型固定 `codex` 引擎；`cli` 型必须选一个本机 CLI 引擎；`expert` 型默认 Codex、可改选 CLI。`type` 缺省时按 `engine` 推断：给了 CLI 引擎 id ⇒ `cli`，否则 `codex`。
- 纯函数 `src/lib/agent-presets.mjs`：新增 `agentPresetTypeOf(rawType, engine)`；`normalizeAgentPreset` 用它推类型、`type==="codex"` 时 `engine` 强制 `"codex"`（旧数据错配读出自愈，落盘在下次保存时写回）；`validateAgentPreset` 的 CLI 引擎存在性校验只对 `cli` / `expert` 生效。
- 弹窗 `src/features/agent-presets/AgentPresetDialog.tsx`：新增 `defaultEngineFor(type, current, cliAgents, cliIds)`（codex ⇒ codex；cli ⇒ 保留合法 CLI 或第一个已安装 CLI；expert ⇒ 保留合法 CLI 否则 codex），初始状态与 `pickType` 都用它归位；`type==="codex"` 渲染只读引擎位 `.cli-agent-form-locked`（「由类型决定 · Codex 引擎」），⛔ 不再渲染引擎下拉；保存提交 `engine: type === "codex" ? "codex" : engine`；下拉仅在 `cli`（只列 CLI）/ `expert`（Codex 引擎（默认）+ CLI）出现。样式 `src/styles/57-cli-agents.css`（`.cli-agent-form-field` / `.cli-agent-form-locked`）。
- 批量创建 `agent_preset_save`：`electron/agent-presets.ts` 的 `upsertPresetInList` 同名同类型匹配改用 `agentPresetTypeOf(input?.type, input?.engine)`（与归一同口径；`type` 缺省 + `engine` 为 CLI id ⇒ 按 `cli` 匹配/新建）；`dispatch-core.ts` schema 描述改为「引擎就是类型……codex 型传 CLI 引擎 id 不生效；type 不填会自动识别为 cli」；`dispatch-rpc.ts` 回执写明中文类型 + 引擎 id（`CLI 引擎智能体 · 引擎 <id>` / `Codex 引擎智能体`）。

**验证**：`npm run build` 通过；`tests/agent-presets.test.mjs` 10/10（新增「类型即引擎」用例 + 归一/校验断言）；`npm run check` 通过（exit=0）；ElectronHarness 隔离 profile 真机 12/12：新建弹窗初始只读「Codex 引擎」无下拉 → 切 CLI 类型出现下拉（仅 CLI 引擎，无「Codex 引擎（默认）」）→ 切专家类型下拉含「Codex 引擎（默认）」+ CLI → 切回 Codex 类型引擎归位只读「Codex 引擎」（不再残留 Claude Code）→ 保存落盘 `type=codex, engine=codex`、卡片标签「Codex 引擎智能体 / Codex 引擎」→ 手工写入旧错配数据（`type=codex, engine=builtin-claude-code`）重载后卡片自愈为「Codex 引擎智能体 / Codex 引擎」。

### 7.10 CLI 智能体会话的「上下文容量」徽标接线（2027-01-01 第三轮，用户截图「cli 智能体这里一直是空的」）

**根因**：右下「上下文容量」徽标（`ContextUsageBadge` / `ContextRing`）读的是 `bag.tokenUsage`（按会话快照 `tokenUsageByThreadRef`）；引擎会话由 `thread/tokenUsage/updated` 事件驱动，而 CLI 直连会话（`cli-session:` 前缀）**不走引擎事件流**、主进程也没从 CLI 输出里解析 usage ⇒ 该会话 `tokenUsage` 恒为 null ⇒ 环空、弹层显示「0.0万/窗口（—%）」「已用 0%」。

**落地**：
- 解析纯函数 `src/lib/cli-usage.mjs`（+ `.d.mts`）：`cliUsageOfEvent(parsed)` → `{ modelContextWindow?, last? }`，`mergeCliUsage(current, piece)` 合并；`last` 与引擎 `tokenUsage.last` 同口径（`{ inputTokens, cachedInputTokens, outputTokens, totalTokens }` = **当前上下文规模**不是累计）。认的来源：
  - Claude Code `stream-json`：`assistant.message.usage`（Anthropic 口径：总输入 = input_tokens + cache_read + cache_creation；逐次覆盖 = 最后一次模型调用）；`result.modelUsage[model].contextWindow` 给窗口（多个取最大）；⛔ `result.usage` 是回合累计，不当 last（有 Claude 特征的 result 不再落入通用拾取）。
  - Codex CLI `--json`：`turn.completed.usage`（OpenAI 口径：input_tokens 已含 cached_input_tokens）。
  - Hermes Agent `stream-json`：`result.tokens`（`{ input, output, total, cache_read, cache_write }`，01-01 本机实测确认形状）。
  - 最终 JSON 信封（QwenPaw / OpenClaw 等）：顶层 `usage` / `stats` / `tokens`（通用 OpenAI / Anthropic 字段名，含 `prompt_tokens_details.cached_tokens`）。
  - ⛔ 认不出 / 全零返回 null（不编数字，也不写 0 覆盖上一次真实值）。
- 主进程：
  - `electron/features/group-talk/04-cli.ts` 的 `runTalkCliDirect`：闭包 `usageSnap` + `feedUsage`，每条 NDJSON 事件在 `emitJsonLine` 里喂一次；`finish` 时若还没认到，把整段 stdout `tryJson` 再喂一次（多行 pretty JSON 的最终信封）；返回值加 `usage?`。
  - `electron/cli-sessions.ts`：`CliSessionRecord.tokenUsage?: CliUsageSnapshot`；`runCliSessionTurn` 本轮 `res.usage` 有效（有 last）时写进存档（`appendSessionMessages` 的 patch，和助手消息同一笔写盘，并发安全），并随 `cli-session-live` 的 `finished` 广播 + 返回值带 `tokenUsage`；没认到就保持原值（不清空）。
  - IPC 类型：`electron/ipc-channels.manifest.json` 的 `readCliSession` / `sendCliSessionMessage` 的 `returns` 补 `tokenUsage?`，重跑 `npm run gen:ipc`（`vite-env.d.ts` / `preload.ts` 生成物更新）。
- 渲染层：
  - `src/lib/cli-session-store.mjs`：state 加 `tokenUsage: null`（`normalizeCliTokenUsage` 容错归一）；`finished` 事件带 `tokenUsage` 时写入；`ensureCliSessionLoaded` 读存档时带入；`sendCliSessionMessage` 结束时带入返回值里的 `tokenUsage`。
  - `src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx`（CLI 会话 sync 订阅）：`state.tokenUsage` 变化时走引擎同一份「按会话快照」接口 —— `persistTokenUsageSnapshot(id, usage)` + 当前会话 `setTokenUsage(usage)`（引用比较，不每帧写盘）；`open-thread.tsx` CLI 分支打开会话时先把存档里的 `cliState.tokenUsage` 写进按会话快照表（`part05` 的切会话 effect 随即显示；刷新/重启从 localStorage 快照恢复）。
  - `src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx`：CLI 会话不传 `onCompact`（`thread/compact/start` 走引擎 thread，CLI 会话没有引擎 thread；压缩按钮对 CLI 无意义，隐藏）。
  - `ContextUsageBadge` / `ContextRing` 不改（同口径：`last.totalTokens` 作分子、`modelContextWindow ?? fallbackWindow` 作分母；缓存命中率 = `cachedInputTokens / inputTokens`）。

**验证**：`npm run build` 通过；`tests/cli-usage.test.mjs` 6/6（Claude assistant/result、Codex turn.completed、Hermes result.tokens 实测形状、通用信封、merge 容错、接线断言）；ElectronHarness 隔离 profile 真机 8/8（seed 一条 `tokenUsage: { modelContextWindow: 200000, last: { 12300 / 8000 / 350 / 12650 } }` 的 CLI 会话）：切到 CLI 引擎型智能体 → 点开会话 → 环 `aria-valuenow=6`、title「上下文 6% · 12,650 / 200,000 Token」→ 弹层「1.3万/20万（6.3% · 累计 65% 缓存）· 已用 6.3% · 本轮缓存命中率 65% · 缓存输入 8,000 / 12,300」、无压缩按钮 → reload 后再开仍 6% → 切到无 usage 的老 CLI 会话不残留上一会话数字（「上下文窗口 1,050,000 Token · 用量未同步」）。真实 CLI：Hermes `result.tokens` 形状本机实测；QwenPaw 真机跑通一轮（返回「好」）但本机 QwenPaw 输出未带可识别 usage ⇒ `tokenUsage` 保持 null（不写 0）；Claude Code 二进制在本机开发沙箱被拒（拒绝访问）⇒ 真实 Claude 输出未能在本轮真机复跑，其事件形状按公开 stream-json 格式 + 单测样本覆盖。
**边界**：纯文本输出、无 usage 的 CLI 会话保持「用量未同步」空态（与引擎会话无用量时一致）；Claude Code 版本若 `result.modelUsage` 不带 `contextWindow`，分母回落主界面当前模型窗口（`fallbackWindow`，可能偏大，百分比仅作参考）；`last` 对 CLI 是「本轮发出去的上下文输入」（CLI 单轮无状态、每轮重建 prompt），不是累计计费量。

**追补（同日二版，用户 15:08 反馈「还是空的，怎么还变得这么简洁了」）**：
- 排查：用户 15:03 已重启（`boot-timing.json` 末条 07:03:45Z > build 15:00:20）→ 15:04-15:05 跑了一轮 Claude Code（本机转录确认 2 次 API 调用，input_tokens 23042 / 23401，usage 形状为 Anthropic 标准）→ 但 `cli-sessions/a3b55175-….json` 无 `tokenUsage` 字段 ⇒ **新主进程 + 真实 Claude Code 2.1.358 输出下，现有 `assistant.message.usage` 分支没认到**（编译产物已确认含 `feedUsage`/`tokenUsage` 代码）。本机沙箱拒绝执行 `claude.exe`（EPERM / 拒绝访问）⇒ 不能在会话内直接复跑真实输出。
- 兜底与留样（`04-cli.ts`）：`cliUsageOfEvent` 的 `assistant` 分支改为认 `message.usage` 或顶层 `usage`、认不到不再提前 `return null`（继续走通用拾取）；`runTalkCliDirect` 结束时**若仍未认到 usage 且有 stdout**，把原始 stdout（截断 200KB）写到 `<userData>/cli-usage-miss-<cliId>.log`（每 CLI 一个文件、覆盖写、失败静默）——用户再跑一轮即可对着真实事件行修解析器。
- 弹层不再「简洁」：`ContextUsageBadge` 加 `cliSession?: boolean`（`composer-form` 传 `isCliSessionId(thread?.id)`）；CLI 会话补「输出」「剩余」两格（有 `last` 时）并在按钮区补说明「本会话由本机 CLI 智能体直接执行：数字取自 CLI 本轮返回的 token 统计；上下文压缩由 CLI 自己完成（不提供引擎压缩按钮）」。
- 验证：`tests/cli-usage.test.mjs` 6/6（补 assistant 顶层 usage 用例 + 留样/弹层断言）；`npm run build` 通过；`npm run check` exit=0（0 红）。简单说：**老会话（无 usage 存档）在再跑一轮之前仍是空态——这轮之后若还空，`cli-usage-miss-builtin-claude-code.log` 会自动落盘，下一轮按真实样本修**。

**追补（同日三版，用户 18:04 反馈仍 0%——留样到手，按真实形状修）**：
- 留样 `userData/cli-usage-miss-builtin-claude-code.log`（26 行：`system:init`×1 / `assistant`×13 / `user`×10 / `result:success`×1）揭示真实形状：
  - `assistant` 事件 `message.usage = {"input_tokens":0,"output_tokens":0}`（该环境走 gpt-6.3-astra 网关，Claude Code 流式 assistant 不填实际 usage；本机转录里单次上下文约 20.0k→21.5k 但 stdout 流没有）；
  - `result` 事件：`usage = { input_tokens: 82878, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 844 }`（4 次模型调用累计）、`modelUsage["gpt-6.3-astra"] = { inputTokens: 82878, outputTokens: 844, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, contextWindow: 1000000, maxOutputTokens: 32000, … }`、`num_turns: 11`。
  - 之前为空的原因：assistant 全零 → `bucketFrom` null；result 的窗口（1,000,000）被 `mergeCliUsage`「无 last 返回 null」丢弃 ⇒ `usageSnap` null。缓存命中率 0% 是真实值（网关报 `cache_read_input_tokens: 0`），不是没算。
- `src/lib/cli-usage.mjs`（+ `.d.mts`）：`result.usage` 只进 `total`（⛔ 不冒充单次 last）；`mergeCliUsage` 保留 `{ modelContextWindow?, last?, total? }` 任一（`CliUsageAccumulator`）；新增 `finalizeCliUsage(acc)` —— 有 `last` 用 last（精确）；只有 `total` ⇒ `last = total` + `estimated: true` + 带 `total`；只有窗口无用量 ⇒ null。
- `04-cli.ts`：`usageSnap: CliUsageAccumulator`，返回 `finalizeCliUsage(usageSnap)`（留样条件仍按「finalize 为空」）。
- `src/lib/cli-session-store.mjs`：`normalizeCliTokenUsage` 保留 `estimated` / `total`。
- `src/features/status/Status.tsx`：`estimated` 时明细格「已用」→「本轮累计」；说明补「该 CLI 未回传单次请求的上下文规模，此处按本轮累计输入量估算（含多轮工具调用的累计，可能高于当前上下文）」。
- 验证：`tests/cli-usage.test.mjs` 7/7（新增真实留样形状用例）；`npm run build` 通过；真机 ElectronHarness 4/4（seed `{ modelContextWindow: 1000000, last/total: 83722, estimated: true }`：环 `aria-valuenow=8`、title「上下文 8% · 83,722 / 1,000,000 Token」、弹层「8.4万/100万（8.4% · 累计 0% 缓存）」「本轮累计 8.4% / 输出 0.1% / 剩余 91.6%」「缓存输入 0 / 82,878」+ 估算说明）；`npm run check` exit=0。
- 边界：旧会话（此前跑过、无 usage 存档）再发一条前仍是空态（不追溯）；带真实单次 usage 的供应商（Anthropic 直连等）仍显示精确「已用」、不带估算说明；缓存命中率随供应商上报的真实 cache 字段走（当前网关恒 0）。

**追补（同日四版，20:35 用户「两回合 30 万了，缓存命中率差不多都是 0」+「cli 智能体都要检查一下」）**：
- 上游实测（本机供应商真实配置直连 `/v1/chat/completions`，两次相同约 5,489 token 前缀）：第 1 次 `prompt_tokens: 5489`（无 cached 字段）；第 2 次 `prompt_tokens: 5489, prompt_tokens_details: { cached_tokens: 4724 }` ⇒ **该中转支持前缀缓存且回报命中（86%）**；三版说的「网关恒 0」不成立。
- 缓存 0% 的直接原因：本地代理 `anthropicUsageOf` 只取 `input_tokens/output_tokens`，把 `prompt_tokens_details.cached_tokens` 丢掉 ⇒ Claude Code 的 `cache_read_input_tokens` 恒 0。
  - 修（`src/lib/claude-local-proxy.mjs` + `.d.mts`）：按 Anthropic 口径拆三段（`input_tokens` = prompt − cached，`cache_read_input_tokens` = 命中，`cache_creation_input_tokens` = 写入；原生 Anthropic 形状原样保留）；`ChatToAnthropicStream` 透传两段并在 `message_delta.usage` 带出、新增 `usageSnapshot()`；`anthropicMessageToSse` 的 `message_start/message_delta` 同带；新增 `contextBucketOfAnthropicUsage()`（Anthropic usage → 总输入含缓存的用量桶）。
- 「两回合 30 万」的真相：Claude Code `result.usage` 是**整轮累计**（13 次工具循环调用之和 291,557），真实上下文只有最后一次调用的 24,303（2.4%）——三版的「累计兜底」把累计量显示成「已用 29.4%」。
  - 修：新增 `src/lib/claude-call-usage.mjs`（内存台账，按会话记最近一次请求的用量：`claudeSessionIdOfRequest` 认 `metadata.user_id` 的 `session_<uuid>` 与 `x-claude-code-session-id`）；协议桥 `responses-bridge.ts` 在 Anthropic→Chat 响应结束把**单次**用量（含缓存）记进台账；`04-cli.ts` 只在 Claude（bin=claude / builtin-claude-code）的 `result` 事件上按 `session_id` 取该次值覆盖 `last`（`result.usage` 累计留作 `total`，⛔ 别串到别的 CLI）；弹层（`Status.tsx`）新增「本轮累计」格，并写明「已用 = 当前上下文（最后一次模型调用）；本轮累计 = 本轮所有模型调用输入之和」。
- 验证：`tests/claude-local-proxy.test.mjs`（新增真实 5489/4724 缓存映射用例 + 流式 message_delta/usageSnapshot + 原生 Anthropic 直通 + 无缓存网关）；`tests/claude-call-usage.test.mjs`（新增：会话 id 解析 / 台账边界 / 「两回合 29.4 万 vs 当前 2.4 万」真数字 / 接线断言）；`tests/cli-usage.test.mjs` 保持通过（三文件 17/17）；`npm run build` 通过；`npm run check` exit=0；ElectronHarness 隔离 profile 真机 9/9：环 2%、title「上下文 2% · 24,813 / 1,000,000 Token」、弹层「2.5万/100万（2.5% · 累计 74.6% 缓存）」「已用 2.5% / 输出 0.1% / 本轮累计 29.3% / 剩余 97.5% / 本轮缓存命中率 80.6% / 会话累计命中率 74.6% / 缓存输入 19,600 / 24,303」+ 新说明。
- 其余 CLI 智能体排查（用户「cli 智能体都要检查一下」）：
  - **Claude Code**：本轮修好（代理缓存映射 + 单次上下文）。直连官方 Anthropic（未开本地代理）时 `assistant.message.usage` 本身带 cache 三段，`cli-usage.mjs` 已按 Anthropic 口径算。
  - **Codex CLI**：`--json` 的 `turn.completed.usage` 已接（OpenAI 口径含 `cached_input_tokens`，`bucketFrom` 读 `cached_input_tokens`）；本机没有 `codex` CLI 命令（桌面引擎走 app-server，不是这条）⇒ 未实测；它是整轮 turn 汇总，多工具循环时会偏累计。
  - **Hermes Agent**：`--format stream-json` 的 `result.tokens`（`input/output/total/cache_read/cache_write`）已接，`cache_read` 作命中量；按 Hermes 源码 `hermes_cli/chat_launch.py` / `oneshot.py` 它是**整轮 api_calls 汇总**（非单次），多工具循环时会偏累计；本轮沙箱里 `hermes chat` 起不来网关（`service_manager_unavailable`），未重跑。
  - **Qoder / Qoder CLI**：Claude Code 同源 fork（打包内含 Anthropic usage 字段），但 CLI `-o/--output-format` 只接受 `text|json`（bundle `.choices(["text","json"])`）、不认识 `--verbose` ⇒ 现在按纯文本采集、没有 usage，徽标保持空态；本机未登录（`Not logged in · Please run /login`）没法验证 `-o json` 是否带 usage。
  - **QwenPaw**：此前真机跑通一轮，输出无 usage 字段 ⇒ 空态。
  - **其余 18 个内置 CLI**（Gemini / Aider / OpenClaw / Harness / Qwen Code / iFlow / Kimi / CodeBuddy / Comate / Trae / OpenCode / Copilot / Cursor / Cline / Amp / Continue / Kiro / Droid 等）：本机未安装；`applyStructuredCliOutput` 只对核实过事件格式的 claude / codex / hermes 加 JSON 输出参数（不猜开关）⇒ 纯文本输出、无 usage ⇒ 空态；通用解析对带 `usage`/`stats`/`tokens` 的 OpenAI/Anthropic 字段名 JSON 信封仍然生效。
