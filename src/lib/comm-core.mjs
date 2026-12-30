/**
 * 统一内部沟通（Agent Comm）口径（12-26）—— 主进程、收件箱与渲染层共用的纯函数单一真相源。
 *
 * 背景：默认智能体（引擎会话 / 中枢 / 工作伙伴）与 CLI 智能体各有各的沟通入口
 * （agent_invoke / group_say / 中枢派活 / CLI outbox / CLI Runtime 派活），
 * 消息有的只在各自通道里看得见。这里把它们统一成**同一份信封 + 同一个收件箱 + 同一套同步状态**：
 *
 *   · 通道 channel（消息从哪来）：tool（智能体工具 agent_message） / outbox（CLI 文件投递） /
 *     hub（中枢群派活与交活） / partner（工作伙伴群） / cli（CLI 内部沟通 / 派活回执） /
 *     scheduler（定时任务） / manual（手动在收件箱写）；
 *   · 发送 / 接收方类型 fromKind / toKind：user / agent（默认智能体）/ cli / hub / partner / scheduler / system；
 *   · 关联线索 groupId / taskId / runId / scheduledTaskId（可追踪）；
 *   · 同步状态由 `commSyncOf()` 从 wake / wokenAt / wakeMethod / wakeError 推导（⛔ 不另存一份会漂的状态）：
 *       inbox     仅入箱（wake=false，不唤醒任何人）
 *       pending   待投递（wake=true，尚无投递结果）
 *       delivered 已送达（wokenAt 有值；wakeMethod 说明方式）
 *       failed    投递失败（wakeError 有值）
 *   · 交互规则：`parseCommTarget(to)` 统一解析收件人写法（中枢 / partner:群名 / cli:智能体名 / cli-session:<id> / 其它原样）。
 *
 * ⛔ 本模块不 import electron、不读盘：主进程与渲染层都能直接引用。
 */

/** 宿主通用沟通工具名（引擎会话经 harness_tools 网关调用；CLI 智能体走同一收件箱的 outbox）。 */
export const COMM_TOOL_NAME = "agent_message";

/** 收件箱通道（展示顺序固定）。 */
export const COMM_CHANNELS = ["tool", "outbox", "hub", "partner", "cli", "scheduler", "projecthub", "manual"];

/** 通道中文标签（收件箱 chip / 通知 / 唤醒正文共用）。 */
export const COMM_CHANNEL_LABELS = {
  tool: "智能体工具",
  outbox: "CLI 投递",
  hub: "协作模式",
  partner: "群聊",
  cli: "CLI 智能体",
  scheduler: "定时任务",
  projecthub: "项目协同",
  manual: "手动",
};

/** 发送 / 接收方类型 → 中文标签（收件箱署名与来源徽标）。 */
export const COMM_PEER_KIND_LABELS = {
  user: "用户",
  agent: "默认智能体",
  cli: "CLI 智能体",
  hub: "协作模式会话",
  partner: "群聊",
  scheduler: "定时任务",
  system: "系统",
};

/** 通道标签；未知 / 空返回空串（兼容旧消息）。 */
export function commChannelLabel(channel) {
  return COMM_CHANNEL_LABELS[String(channel ?? "").trim()] ?? "";
}

/** 归一通道值：只认白名单，其它一律空串（⛔ 不把脏值当新通道）。 */
export function normalizeCommChannel(value) {
  const key = String(value ?? "").trim();
  return COMM_CHANNELS.includes(key) ? key : "";
}

/** 对方类型标签。 */
export function peerKindLabel(kind) {
  return COMM_PEER_KIND_LABELS[String(kind ?? "").trim()] ?? "";
}

/** 归一对方类型：只认白名单，未知 / 空返回空串。 */
export function normalizePeerKind(value) {
  const key = String(value ?? "").trim();
  return key in COMM_PEER_KIND_LABELS ? key : "";
}

/**
 * 解析收件人写法（统一入口，主进程路由与沟通工具共用）：
 *   · "" / "我" / "用户"         → { kind: "user", value }
 *   · "中枢" / "hub" / "boss"    → { kind: "hub", value }（泛称：由路由按调用方所属中枢 / 唯一中枢解析）
 *   · "中枢:<群名>" / "hub:<群名>" → { kind: "hub", value: 群名 }（精确寻址；多个中枢时必填）
 *   · "cli-session:<id>"          → { kind: "cli-session", value: "cli-session:<id>" }
 *   · "cli:名称" / "cli:智能体id" → { kind: "cli", value: 名称或 id }
 *   · 其它                        → { kind: "raw", value: 原文（会话 id / CLI 名称 / 自由文本） }
 */
export function parseCommTarget(to) {
  const raw = String(to ?? "").trim().replace(/^@/, "");
  const lower = raw.toLowerCase();
  if (!raw) return { kind: "empty", value: "" };
  if (lower === "user" || raw === "我" || raw === "用户" || raw === "管理员") return { kind: "user", value: raw };
  if (raw === "中枢" || raw === "指挥中枢" || raw === "协作模式" || lower === "hub" || lower === "boss") return { kind: "hub", value: raw };
  /* 12-26 审查 L3：带群名的精确寻址（多中枢时必须用它，⛔ 不能靠 live[0] 猜）。 */
  const hubNamed = /^(?:中枢|指挥中枢|协作模式|hub|boss)\s*[:：]\s*(.+)$/i.exec(raw);
  if (hubNamed) return { kind: "hub", value: hubNamed[1].trim() };
  const partner = /^(?:partner|伙伴|群)\s*[:：]\s*(.+)$/i.exec(raw);
  if (partner) return { kind: "partner", value: partner[1].trim() };
  if (lower.startsWith("cli-session:")) return { kind: "cli-session", value: raw };
  const cli = /^(?:cli智能体|cli 智能体|cli)\s*[:：]\s*(.+)$/i.exec(raw);
  if (cli) return { kind: "cli", value: cli[1].trim() };
  return { kind: "raw", value: raw };
}

/** 唤醒方式 → 可读说明（收件箱同步状态 chip）。 */
const WAKE_METHOD_LABELS = {
  steer: "已追加进当前回合",
  start: "已开始新回合",
  queue: "已进消息队列",
  orca: "已投给 CLI 会话",
  "orca-dispatch": "已派给 CLI 子会话",
  partner: "已送达群聊",
  hub: "已送达协作模式会话",
};

/**
 * 一条收件箱消息的同步状态（唯一判据；⛔ 不从别处再推一遍）：
 *   ① wakeError → failed；② wokenAt → delivered；③ wake → pending；④ 其余 → inbox。
 */
export function commSyncOf(message) {
  const m = message && typeof message === "object" ? message : {};
  const error = String(m.wakeError ?? "").trim();
  if (error) return { state: "failed", label: "投递失败", tone: "warn", detail: error };
  if (m.wokenAt) {
    const method = String(m.wakeMethod ?? "").trim();
    const how = WAKE_METHOD_LABELS[method] ?? "";
    return { state: "delivered", label: how ? `已送达 · ${how}` : "已送达", tone: "ok", detail: method };
  }
  if (m.wake) return { state: "pending", label: "待投递", tone: "idle", detail: "" };
  return { state: "inbox", label: "仅入箱", tone: "idle", detail: "" };
}

/** 收件箱条目属于哪个通道筛选组（未知 / 旧消息归 "manual" 展示兜底时为空串，由 UI 决定）。 */
export function commChannelOf(message) {
  return normalizeCommChannel(message && typeof message === "object" ? message.channel : "");
}
