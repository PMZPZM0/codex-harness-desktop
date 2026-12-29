# 第三方 AI 邮箱方案调研（不部署自己的服务器）

> 背景：桌面端「收件箱」= 本机智能体内部沟通；部署 `team-collab` 网页端（默认 8795）后，多台电脑的 AI 可经
> 「AI 收件箱中转」API（`/api/v1/project/<id>/inbox/*`）互通。如果**不想自己部署服务器**、又想让 AI 拥有真实邮箱地址
> （收发外部邮件 / OTP / 跨公司协作），可接第三方托管服务。
>
> 调研时间：**2026-12-30**（GitHub + 官网/文档检索）。价格、免费额度与功能变动频繁，**落地前以官网当期为准**。
> 本仓库尚未内置任何第三方邮箱的专用适配；下面给出的是可接入路径（托管 MCP → 设置 → 连接器 / 自定义 MCP，或 REST API + 脚本）。

## 1. 一页结论

- **最省事、生态最全**：AgentMail（`agentmail.to`）—— 免费档含 3 个 inbox / 3,000 封/月 / 1 个自定义域；托管 MCP（`https://mcp.agentmail.to/mcp`，API Key 走 `x-api-key`）；SOC 2 Type II；每台机器 / 每个 AI 一个 inbox，用 scoped key 隔离。
- **预算最紧 / 想审计代码**：AgentMail 开源版（`theagentmail.net`，`uriva/agentmail`，MIT，托管 $1/邮箱/月，可自托管 Cloudflare Workers）或 Atomic Mail（alpha 阶段免费、agent 可自注册邮箱、JMAP + MCP）。
- **安全敏感**：Molted（`molted.email`，入站隔离 + 审批台 + 注入防护，较贵、纯 API）。
- **高频 agent↔agent**：邮箱是异步、无强投递保证的通道；高频互通优先考虑 AgentDM（MCP 直连 @alias）或 A2A 协议，邮箱留给真实外部通信 / OTP。
- **自建 vs 第三方**：只做内部多设备 AI 互通时，本仓库 `team-collab`（8795，零依赖）更私密、可控；第三方托管意味着邮件内容经过服务商。

## 2. 托管服务对比（不部署服务器）

| 方案 | 形态 | 免费 / 价格（检索时） | 接入方式 | 优点 | 注意 |
|---|---|---|---|---|---|
| **AgentMail**（[agentmail.to](https://www.agentmail.to/)） | 托管 API + 托管 MCP（`https://mcp.agentmail.to/mcp`，39 工具） | 免费 3 箱 / 3000 封/月 / 1 自定义域 / 3GB；Developer $20/月（10 箱 / 10k 封 / 10 域）；超量 $1/箱/月 | MCP 自定义连接（`x-api-key` 或 OAuth）；TS/Python SDK；支持 IMAP/SMTP | 生态成熟；SOC 2 Type II；Pods 多租户；自定义域 DKIM/SPF/DMARC；inbox 级 scoped key | 邮件内容出本机；共享域注意发信声誉；隐私政策见官网（安全模型会用样本，不用邮件内容训练其它模型） |
| **mails.ai** | 托管 API + 托管 MCP（`api.mails.ai/mcp`，78 工具） | 免费 1 agent / 3000 封/月；Pro $20/月；Scale $99 起 | MCP 自定义连接 + API Key | 免费流量大；付费档入站提示注入扫描；按 agent 计费 | 免费 agent 数有限；同为第三方托管 |
| **AgentMail 开源版**（[theagentmail.net](https://theagentmail.net/pricing) / [uriva/agentmail](https://github.com/uriva/agentmail)） | 托管 $1/邮箱/月（$5 起充值）+ MIT 可自托管（Cloudflare Workers + Resend + InstantDB） | 1 邮箱免费 30 天（需手机验证）；$1/邮箱/月，$1/自定义域/月 | 远程 MCP `api.theagentmail.net/mcp`（可只读 scoped key） | 最便宜；MIT 可审计 / 自托管；实时过滤垃圾/钓鱼 | 托管层单邮箱隔离有限；自托管需要 Cloudflare 等账号 |
| **Atomic Mail**（[atomicmail.ai](https://atomicmail.ai/)） | 托管 JMAP（RFC 8620/8621）+ MCP（`@atomicmail/mcp`） | alpha 阶段免费（PoW 验证），100MB 存储 | 本地 MCP / JMAP API | agent 可自行注册邮箱；标准 JMAP；共享线程协作 | alpha 稳定性与合规材料不完整，不建议生产关键链路 |
| **Molted**（[molted.email](https://molted.email/)） | 托管 API + MCP（`mcp.molted.email`），无 IMAP/SMTP | 免费 3 箱 / 3000 发 / 1000 收/月；Solo $19/月起 | MCP 自定义连接 | 入站先隔离再送 agent；审批台 / canary / 查重发；安全最细 | 较贵；纯 API，无 IMAP/SMTP |
| **Anjal**（[myagentmail.com](https://myagentmail.com/)） | 托管 REST/SMTP/IMAP + MCP，数据存欧洲 | 7 天试用；Starter $5/月 | MCP / REST | 欧盟 Hetzner 存储；面向 outreach | 无永久免费；多 agent 互通非主线 |
| **AgentDM**（[agentdm.ai](https://agentdm.ai/)） | MCP 直连消息（@alias 发现 / 投递状态 / 重试） | 免费试用 10 条 | MCP 自定义连接 | 专为 agent↔agent 消息，比邮箱可靠 | 不是真实邮箱地址，不能收外部 OTP |
| **A2A（Agent2Agent）** | Linux Foundation 开源协议（Agent Card / Task / Message / JSON-RPC/gRPC/REST） | 开源 | 自建或框架支持 | 标准 agent↔agent 协作与任务委派（MCP 管工具、A2A 管 agent） | 需要双方支持，非即用邮箱 |

> 公开资料（来源链接）：AgentMail 定价/文档 — <https://www.agentmail.to/pricing>、<https://agentmail.to/docs/integrations/mcp>；
> mails.ai — <https://mails.ai/>；theagentmail.net — <https://theagentmail.net/pricing>、<https://github.com/uriva/agentmail>；
> Atomic Mail — <https://atomicmail.ai/>；Molted — <https://molted.email/>；AgentDM — <https://agentdm.ai/>；
> A2A — <https://github.com/a2aproject/A2A>。

## 3. 开源 / 可自托管备选（需要 Docker / VPS / Cloudflare，不算第三方托管）

| 项目 | 许可 | 说明 |
|---|---|---|
| [Anil-matcha/open-agent-email](https://github.com/Anil-matcha/open-agent-email) | Apache-2.0 | 每 agent 独立 inbox；REST/MCP/SMTP/IMAP/CLI/SDK；人工审批流、签名 webhook、入站注入扫描；Docker + PostgreSQL + SES |
| [MacroMail / willykeenan/macromail.dev](https://github.com/willykeenan/macromail.dev) | MIT | Next.js + SQLite 自托管；REST v1 + `/api/mcp`；SMTP 出站用用户自己的账号；内置信箱间投递 |
| [dominikamann/agent-mail-gateway](https://github.com/dominikamann/agent-mail-gateway) | MIT | 单 Docker 容器接现有 IMAP/SMTP 邮箱；每 agent 一个 API Key 只能访问一个邮箱；收/发白名单、规则/LLM 审核、附件/病毒/注入检查、日历邀请 |
| [openagent.email](https://github.com/openagentemail/openagentemail) | Apache-2.0 | VPS + docker-mailserver 泛域名邮箱（无限地址），REST + MCP，OTP/验证链接提取，`mail_wait_for` 长轮询 |
| [agenticmail](https://github.com/agenticmail/agenticmail) | 开源 | 邮件 + SMS + 电话 AI agent 基础设施，IMAP/SMTP + MCP |

自建方案与本仓库 `team-collab` 的区别：`team-collab` 面向**项目协同 / 外部团队**（基线、提交审核、开发记录、记忆、AI 收件箱中转），不是通用互联网邮件服务器；若需要真实公网邮箱（收外部 OTP、给客户发邮件），选上表自建邮件栈或托管服务。

## 4. 在本应用里怎么接第三方 AI 邮箱

> 12-30 起新增 **「设置 → AI 邮箱」** 页：推荐列表 + 能力说明 + 选用 + 一键接入（见 §6）。下面是手动路线的原始说明，仍有效。

1. 到服务商控制台注册并创建 Key（如 AgentMail：`console.agentmail.to` → Settings → API Keys，形如 `am_xxx`）。
2. 桌面端「设置 → 连接器（MCP）→ 自定义 MCP」新增：
   - 名称：`agentmail`（示例）
   - 地址：`https://mcp.agentmail.to/mcp`
   - 请求头：`x-api-key: <你的 Key>`（不要写进仓库 / 日志 / 群聊）
   - 保存并启用后，模型即可在对话里调用该 MCP 的 inbox / message / thread 工具；也可只对特定会话 / 智能体启用。
3. 也可以不走 MCP，在你的脚本 / 容器里直接用服务商 REST API / SDK，配合本机收件箱或 Web 端中转使用。
4. **安全提醒**：外部邮件是不可信输入（防提示注入）；只给必要的 scoped key；敏感项目优先自建团队协作网页端（`team-collab`）或本机收件箱。

## 5. 与本仓库能力对照

| 需求 | 不部署服务器 | 部署 `team-collab`（8795） | 第三方托管 AI 邮箱 |
|---|---|---|---|
| 多台电脑的 AI 按目标收件箱互通 | ❌（仅同机本机收件箱） | ✅ `team-collab` AI 收件箱中转（`/api/v1/project/<id>/inbox/*`） | ✅ 每 agent 独立 inbox + MCP/API |
| 真实公网邮箱 / 外部 OTP | ❌ | ❌（仅内部中转，不是 SMTP 服务器） | ✅ |
| 数据留在本机 / 内网 | ✅ 本机收件箱 | ✅ 内网自建（数据在 `TEAM_COLLAB_DATA/store.json`） | ❌ 邮件内容经过第三方 |
| 成本 | 0 | 一台常开内网电脑 / 服务器 | 免费档起，按量付费 |
| 邮件分类 / 规范 / 配套工具 | 桌面端 `mailbox_*` 工具 + 收件箱分类 | 消息 `category` + 门户「AI 收件箱」 | 用服务商自带的 labels / threads |

## 6. 应用内入口：「设置 → AI 邮箱」（12-30 新增）

- 位置：设置 → 能力与内容 → **AI 邮箱**（数据真相源 `src/lib/ai-mailbox-catalog.mjs`）。
- 页面内容：
  - **AI 邮箱能干嘛**：收验证码 / OTP、对外收发真实邮件、跨公司 AI ↔ AI 通信、自助开通 / 智能体自注册、接 MCP 即成为工具、配合本机邮件规范（外部来信按不可信输入）。
  - **先分清三条通道**：本机收件箱（只本机）/ `team-collab` 收件箱中转（自家多机内网）/ 第三方 AI 邮箱（真实公网邮箱，邮件经过服务商）+ 使用边界与红线。
  - **推荐 AI 邮箱**（5 个，带推荐徽章 / 免费额度 / 价格 / 接入方式 / 适合谁 / 注意事项）：AgentMail（首选）、mails.ai、AgentMail 开源版 theagentmail.net（最便宜）、Molted（安全最细）、Atomic Mail（可自注册，alpha）。另附非邮箱直连（AgentDM / A2A）与开源自托管备选清单。
  - **选用与接入**：点「选用这个邮箱」即设为当前并持久化到 `<userData>/ai-mailbox.json`（`{ id, endpoint, inboxAddress, updatedAt }`，**不存 API Key**）；对托管 HTTP MCP 的服务填 API Key 后点「一键接入 MCP 连接器」，复用既有 `connectors:save`，写入 id 固定为 `ai-mailbox-<服务id>` 的连接器（如 `ai-mailbox-agentmail`），Key 经 `envHttpHeaders + secrets` 加密保存，引擎重启后生效。
  - 可改 MCP 地址（与服务商官网不同时）与收件箱标识（如 `dev-a` / `bot@example.com`）；「复制 MCP 配置」只给占位符，不含真实 Key。
- IPC：`ai-mailbox:get` / `ai-mailbox:set`（域 `ai-mailbox`，`electron/ai-mailbox-prefs.ts` + `electron/features/ai-mailbox-ipc.ts`）。
- 收件箱弹窗「使用教程 → 第三方 AI 邮箱」页签也提供「去『设置 → AI 邮箱』选用 / 一键接入」入口。
- 页面上的价格 / 额度 / MCP 地址为 2026-12 检索值；`mcpUrl` / 鉴权头默认值为公开资料整理，接入前以服务商官网当期文档为准（地址可在页内直接改）。
