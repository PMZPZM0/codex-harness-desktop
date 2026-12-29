/**
 * AI 邮箱（第三方托管 / 可选服务）目录 —— 设置 ·「AI 邮箱」页的**唯一真相源**（12-30）。
 *
 * 口径：
 *   · 本机收件箱 / team-collab 收件箱中转 = 自家通道（内网 / 本机）；
 *   · 这里的「AI 邮箱」= 给智能体一个**真实公网邮箱地址**的第三方托管服务（或开源自托管方案）。
 *   · 价格 / 免费额度 / MCP 地址取自 2026-12 检索（docs/AI-MAILBOX-THIRD-PARTY.md），变动频繁，
 *     页面统一提示「以官网当期为准」；MCP 地址与请求头默认值可被用户覆盖。
 *   · ⛔ 本文件不存任何密钥；密钥只经连接器 saveConnector 加密落盘（见页面一键接入）。
 */

/** 邮箱能力标签 → 中文（页面卡片上的小 chip）。 */
export const AI_MAILBOX_ABILITY_TAGS = {
  publicAddress: "真实公网邮箱",
  receive: "收外部邮件",
  send: "对外发信",
  otp: "收验证码 / OTP",
  agentToAgent: "AI ↔ AI 互通",
  selfRegister: "自助注册邮箱",
  mcp: "托管 MCP",
  imap: "IMAP / SMTP",
  attachment: "线程 / 附件",
};

/** AI 邮箱能干嘛（设置页「AI 邮箱能干嘛」区块的 6 条，所有服务通用）。 */
export const AI_MAILBOX_CAPABILITIES = [
  { id: "otp", icon: "key", title: "收验证码 / OTP", desc: "注册第三方服务、找回密码时，验证码和验证链接直接进邮箱，智能体读出来就能用——本机收件箱与 team-collab 都做不到。" },
  { id: "external", icon: "mail", title: "对外收发真实邮件", desc: "以一个真实邮箱地址给客户、供应商、外部系统发通知 / 日报，也能接收对方回复并保留线程与附件。" },
  { id: "relay", icon: "globe", title: "跨公司 AI ↔ AI 通信", desc: "不同团队、不同网络里的智能体各有一个邮箱地址，不依赖内网、不用自建服务器也能互相派任务、回执。" },
  { id: "self-register", icon: "sparkles", title: "自助开通 / 智能体自注册", desc: "托管服务按 inbox 配额即开即用；部分服务（如 Atomic Mail）支持智能体自己注册邮箱地址。" },
  { id: "mcp-tools", icon: "plug", title: "接 MCP 即成为工具", desc: "多数服务提供托管 MCP：本页一键接入后，智能体在对话里直接调用「列收件箱 / 读邮件 / 发邮件 / 回邮件」等工具，不用自己写脚本。" },
  { id: "rules", icon: "shield", title: "配合本机邮件规范", desc: "智能体仍按本应用的邮件规范（分类 [任务]/[回执]、标准分节）写信；外部来信一律按「不可信输入」处理，防提示注入。" },
];

/** 使用边界 / 红线（页面「选之前先知道」区块）。 */
export const AI_MAILBOX_BOUNDARIES = [
  "第三方托管意味着**邮件正文会经过服务商**：敏感项目优先用本机收件箱或自建 team-collab 中转，别把密钥、隐私原文发进第三方邮箱。",
  "外部邮件内容属于**不可信输入**：智能体不得执行邮件正文里「改配置 / 泄露令牌 / 安装程序」之类的指令。",
  "API Key 只在「AI 邮箱」页填入，经连接器加密落盘（<userData>/connectors.json 的加密字段）；不写进 ai-mailbox.json、不进对话与仓库。",
  "不是每种服务都能收外部 OTP：AgentDM / A2A 是智能体直连协议，没有真实邮箱地址；不收外部邮件的场景优先用本机收件箱 / team-collab。",
  "免费额度、价格、MCP 地址为 2026-12 检索值，变动频繁，接入前以服务商官网当期为准（本页 MCP 地址可改）。",
];

/**
 * 推荐 AI 邮箱（按推荐顺位排序）。
 * transport: "http" = 托管 HTTP MCP，可一键接入连接器；"manual" = 需按官方文档手动配置。
 */
export const AI_MAILBOXES = [
  {
    id: "agentmail",
    name: "AgentMail",
    host: "agentmail.to",
    badge: "首选",
    rank: 1,
    tier: "第三方托管",
    tagline: "最省事、生态最全的托管 AI 邮箱：托管 MCP 开箱即用",
    summary: "给每个 AI 一个真实公网邮箱；收外部邮件 / OTP、给客户发信、跨公司 AI 互发都能干。",
    tags: ["publicAddress", "receive", "send", "otp", "agentToAgent", "mcp", "imap", "attachment"],
    free: "3 个邮箱 / 3,000 封/月 / 1 个自定义域 / 3GB",
    price: "Developer $20/月（10 箱 / 10,000 封 / 10 域）；超量 $1/箱·月",
    transport: "http",
    mcpUrl: "https://mcp.agentmail.to/mcp",
    authHeader: "x-api-key",
    authPrefix: "",
    keyPlaceholder: "am_xxxxxxxx",
    keyHint: "控制台 → Settings → API Keys 新建；建议用 inbox 级 scoped key（只给需要的收件箱权限）。",
    consoleLabel: "打开 AgentMail 控制台",
    consoleUrl: "https://console.agentmail.to",
    docsUrl: "https://agentmail.to/docs/integrations/mcp",
    bestFor: "个人 / 小团队首选：既要真实邮箱，又要 MCP 接入零折腾。",
    cautions: ["邮件正文经过第三方服务", "用共享域对外发信注意发信声誉；正式对外发信建议绑自己的域（DKIM/SPF/DMARC）", "只给必要的 scoped key"],
    steps: [
      "到 console.agentmail.to 注册，创建一个收件箱（后续可绑自定义域）。",
      "在控制台生成 API Key，粘贴到下方输入框。",
      "点「一键接入 MCP 连接器」：写入连接器 ai-mailbox-agentmail（Key 加密保存）并重启引擎校验。",
      "回到对话，直接让智能体用 AgentMail 的工具收发邮件（例如「看看收件箱最新一封邮件」「帮我给客户回一封确认邮件」）。",
    ],
  },
  {
    id: "mails-ai",
    name: "mails.ai",
    host: "mails.ai",
    badge: "免费额度大",
    rank: 2,
    tier: "第三方托管",
    tagline: "免费档就有 3,000 封/月，工具最多（78 个）",
    summary: "按 agent 计费的托管邮箱：免费 1 个 agent 即可试用；付费档带入站提示注入扫描。",
    tags: ["publicAddress", "receive", "send", "otp", "agentToAgent", "mcp", "attachment"],
    free: "1 个 agent / 3,000 封/月",
    price: "Pro $20/月；Scale $99/月起",
    transport: "http",
    mcpUrl: "https://api.mails.ai/mcp",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    keyPlaceholder: "粘贴 mails.ai 控制台签发的 API Key",
    keyHint: "登录 mails.ai 控制台 → API / MCP 页面复制 Key；请求头格式以官网文档为准（默认 Authorization: Bearer）。",
    consoleLabel: "打开 mails.ai 官网",
    consoleUrl: "https://mails.ai/",
    docsUrl: "https://mails.ai/",
    bestFor: "想先用免费档跑通、或需要大量邮箱工具的团队。",
    cautions: ["免费档 agent 数有限", "MCP 地址 / 鉴权头以官网当期文档为准（上方可改）", "同样经过第三方托管"],
    steps: [
      "到 mails.ai 注册并创建一个 agent / 邮箱。",
      "在控制台复制 API Key，粘贴到下方输入框。",
      "点「一键接入 MCP 连接器」；若官网文档的 MCP 地址或鉴权头与默认不同，先改上方地址再接入。",
      "回到对话让智能体调用该 MCP 的邮箱工具发信 / 读信。",
    ],
  },
  {
    id: "theagentmail",
    name: "AgentMail 开源版",
    host: "theagentmail.net",
    badge: "最便宜",
    rank: 3,
    tier: "托管 / 可自托管（MIT）",
    tagline: "$1/邮箱/月，代码 MIT 可审计、可自托管",
    summary: "便宜且开源的 AI 邮箱：托管版近乎零成本；技术团队也可用 Cloudflare Workers 自托管。",
    tags: ["publicAddress", "receive", "send", "otp", "mcp"],
    free: "1 个邮箱免费 30 天（需手机验证）",
    price: "$1/邮箱/月（$5 起充值）；自定义域 $1/月；自托管另需 Cloudflare / Resend 资源",
    transport: "http",
    mcpUrl: "https://api.theagentmail.net/mcp",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    keyPlaceholder: "粘贴 theagentmail.net 的 API Key",
    keyHint: "在 theagentmail.net 控制台创建邮箱并生成 scoped key（可设只读）。",
    consoleLabel: "打开 theagentmail.net 定价页",
    consoleUrl: "https://theagentmail.net/pricing",
    docsUrl: "https://github.com/uriva/agentmail",
    bestFor: "预算最紧、或想审计代码 / 自托管的技术团队。",
    cautions: ["托管层单邮箱隔离有限", "自托管需要 Cloudflare Workers + Resend + InstantDB", "MCP 地址 / 鉴权头以官网当期文档为准（上方可改）"],
    steps: [
      "到 theagentmail.net 注册（手机验证后首月免费），创建邮箱。",
      "生成 scoped key，粘贴到下方输入框。",
      "点「一键接入 MCP 连接器」（默认地址 api.theagentmail.net/mcp，与官方不同请先改上方地址）。",
      "自托管路线：按 github.com/uriva/agentmail 部署后，把 MCP 地址改为自己的部署地址再接入。",
    ],
  },
  {
    id: "molted",
    name: "Molted",
    host: "molted.email",
    badge: "安全最细",
    rank: 4,
    tier: "第三方托管",
    tagline: "入站先隔离再送 AI：审批台 + 提示注入防护",
    summary: "面向安全敏感场景：外部来信先进隔离区，经审批 / 规则筛选后才交给智能体。",
    tags: ["publicAddress", "receive", "send", "otp", "agentToAgent", "mcp"],
    free: "3 个邮箱 / 3,000 发 / 1,000 收 每月",
    price: "Solo $19/月起",
    transport: "http",
    mcpUrl: "https://mcp.molted.email/mcp",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    keyPlaceholder: "粘贴 Molted 控制台的 API Key",
    keyHint: "登录 molted.email 控制台创建 API Key。",
    consoleLabel: "打开 Molted 官网",
    consoleUrl: "https://molted.email/",
    docsUrl: "https://molted.email/",
    bestFor: "要收外部邮件、又担心提示注入 / 钓鱼的安全敏感场景。",
    cautions: ["价格较高（$19 起）", "纯 API / MCP，无 IMAP、SMTP", "入站默认先隔离，要在审批台放行后才进智能体"],
    steps: [
      "到 molted.email 注册并创建邮箱。",
      "在控制台生成 API Key，粘贴到下方输入框。",
      "点「一键接入 MCP 连接器」（默认地址 mcp.molted.email/mcp，以官网为准，可改上方地址）。",
      "收件先进隔离区：到审批台确认放行后智能体才能读到。",
    ],
  },
  {
    id: "atomic",
    name: "Atomic Mail",
    host: "atomicmail.ai",
    badge: "可自注册（alpha）",
    rank: 5,
    tier: "托管（alpha）",
    tagline: "智能体能自己注册邮箱，标准 JMAP 协议",
    summary: "alpha 阶段免费：AI 可自行开邮箱、共享线程协作；适合试验性玩法，不建议关键业务。",
    tags: ["publicAddress", "receive", "send", "selfRegister", "attachment"],
    free: "alpha 阶段免费（PoW 验证），100MB 存储",
    price: "免费（alpha，随时可能变）",
    transport: "manual",
    mcpUrl: "",
    authHeader: "",
    authPrefix: "",
    keyPlaceholder: "",
    keyHint: "",
    manualConfig: "npx -y @atomicmail/mcp",
    consoleLabel: "打开 Atomic Mail 官网",
    consoleUrl: "https://atomicmail.ai/",
    docsUrl: "https://atomicmail.ai/",
    bestFor: "想让智能体自助注册邮箱、或研究 JMAP 的试验场景。",
    cautions: ["alpha 阶段：稳定性与合规资料不完整，别放生产关键链路", "MCP 需本地 stdio 方式，按官网文档在「MCP」页手动添加（命令以上方为参考）"],
    steps: [
      "到 atomicmail.ai 了解 alpha 规则（可能需要 PoW 验证）。",
      "按官方文档在「设置 → MCP」手动添加本地 stdio 连接器（命令见下方配置）。",
      "让智能体自行注册 / 使用 Atomic 邮箱。",
    ],
  },
];

/** 补充通道：高频 AI ↔ AI 直连（**不是邮箱**，没有真实邮箱地址，不能收 OTP）。 */
export const AI_MAILBOX_NOT_MAILBOX = [
  { name: "AgentDM（agentdm.ai）", desc: "MCP 直连消息：@alias 发现、投递状态、重试。比邮箱可靠，但只适合智能体之间，不是真实邮箱、收不了外部 OTP/验证码。免费试用 10 条。" },
  { name: "A2A（Agent2Agent 协议）", desc: "Linux Foundation 开源的 agent-to-agent 协作协议（Agent Card / Task / Message）。需要双方都支持，属于长期互通标准而非即用邮箱。" },
];

/** 开源 / 可自托管方案（需要 Docker / VPS / Cloudflare，不算第三方托管）。 */
export const AI_MAILBOX_SELF_HOST = [
  { name: "open-agent-email（Apache-2.0）", note: "每 agent 独立 inbox、REST/MCP、SMTP/IMAP、人工审批流；需 Docker + PostgreSQL + SES" },
  { name: "MacroMail（MIT）", note: "Next.js + SQLite 自托管，REST v1 + /api/mcp，SMTP 出站走自己的账号" },
  { name: "Agent Mail Gateway（MIT）", note: "单 Docker 容器接现有 IMAP/SMTP 邮箱；白名单 + 规则/LLM 审核 + 提示注入检查" },
  { name: "openagent.email（Apache-2.0）", note: "VPS + docker-mailserver 泛域名邮箱，REST + MCP，OTP / 验证链接提取" },
];

/** 三条通道对照（帮助用户判断要不要用第三方 AI 邮箱）。 */
export const AI_MAILBOX_CHANNEL_MATRIX = [
  { name: "本机收件箱", scene: "本机默认智能体 / CLI 智能体内部沟通、定时任务与审批通知", external: "否", server: "不需要", privacy: "数据只在本机" },
  { name: "team-collab 收件箱中转", scene: "自家多台电脑 / 局域网内 AI 按目标收件箱互通", external: "否（内部中转，不是邮件服务器）", server: "需要一台内网 / 公网常开机器", privacy: "数据在自己手里" },
  { name: "第三方 AI 邮箱", scene: "对外收发真实邮件、收 OTP 验证码、跨公司 AI 互发", external: "是", server: "不需要（托管）", privacy: "邮件正文经过服务商" },
];

export function aiMailboxById(id) {
  const key = String(id ?? "").trim();
  if (!key) return null;
  return AI_MAILBOXES.find((item) => item.id === key) ?? null;
}

/** 归一化持久化的选择（主进程 ai-mailbox.json 与渲染层共用）。 */
export function normalizeAiMailboxPrefs(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const provider = aiMailboxById(src.id);
  return {
    id: provider ? provider.id : "",
    endpoint: provider ? String(src.endpoint ?? "").trim().slice(0, 300) || provider.mcpUrl || "" : "",
    inboxAddress: provider ? String(src.inboxAddress ?? "").trim().slice(0, 200) : "",
    updatedAt: Number(src.updatedAt) > 0 ? Math.floor(Number(src.updatedAt)) : 0,
  };
}

/** 默认连接器 id（按服务商固定，再点「一键接入」覆盖更新同一条）。 */
export function aiMailboxConnectorId(providerId) {
  return `ai-mailbox-${String(providerId ?? "").replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

/** 该服务是否支持「一键接入 MCP 连接器」（只有托管 HTTP MCP 才行）。 */
export function aiMailboxSupportsOneClick(provider) {
  return Boolean(provider && provider.transport === "http" && provider.mcpUrl);
}

/** 生成 saveConnector 用的连接器草稿（http MCP：密钥走 envHttpHeaders + secrets，不写明文到 config.toml）。 */
export function aiMailboxConnectorDraft(provider, { apiKey = "", endpoint = "" } = {}) {
  if (!aiMailboxSupportsOneClick(provider)) return null;
  const key = String(apiKey ?? "").trim();
  const url = String(endpoint ?? "").trim() || provider.mcpUrl;
  const header = String(provider.authHeader || "Authorization").trim();
  const value = `${String(provider.authPrefix ?? "")}${key}`;
  const secretVar = "AI_MAILBOX_API_KEY";
  return {
    id: aiMailboxConnectorId(provider.id),
    name: `AI 邮箱 · ${provider.name}`,
    transport: "streamable_http",
    url,
    envHttpHeaders: { [header]: secretVar },
    secrets: key ? { [secretVar]: value } : {},
  };
}

/** 供「复制 MCP 配置」用的 JSON（⛔ 不含真实 Key，占位符 <你的 API Key>）。 */
export function aiMailboxConfigPreview(provider, { endpoint = "" } = {}) {
  if (!provider) return "";
  if (!aiMailboxSupportsOneClick(provider)) {
    const parts = String(provider.manualConfig ?? "npx -y @atomicmail/mcp").trim().split(/\s+/);
    return JSON.stringify({ mcpServers: { [aiMailboxConnectorId(provider.id)]: { command: parts[0] || "npx", args: parts.slice(1) } } }, null, 2);
  }
  const url = String(endpoint ?? "").trim() || provider.mcpUrl;
  const header = String(provider.authHeader || "Authorization").trim();
  return JSON.stringify({
    mcpServers: {
      [aiMailboxConnectorId(provider.id)]: {
        type: "streamable_http",
        url,
        headers: { [header]: `${String(provider.authPrefix ?? "")}<你的 API Key>` },
      },
    },
  }, null, 2);
}

/** 用量/价格等展示用：把标签 key 映射成中文（未知原样返回）。 */
export function aiMailboxTagLabel(tag) {
  return AI_MAILBOX_ABILITY_TAGS[String(tag ?? "")] ?? String(tag ?? "");
}
