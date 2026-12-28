/**
 * 智能体备份的纯规则（12-28）—— 与主进程 electron/agent-backup.ts、渲染层设置页共用同一份口径：
 *   · 备份包含哪些可选模块（部分备份逐项勾选）；敏感模块默认不勾；
 *   · 选项归一（完整 / 部分、模块、智能体列表、名称/描述）；
 *   · 备份 id 生成（`harness-<版本>-<YYYYMMDD-HHmmss>-<6位随机>`，与 QwenPaw 同款样式）；
 *   · 备份 meta 校验（导入时分不清是不是本应用备份 → 在这里收口）；
 *   · 体积格式化。
 * ⛔ 纯函数，不碰磁盘、不读 app（可在渲染层与单测直接跑）。
 */

/** 备份包格式标识（meta.json.format）。 */
export const AGENT_BACKUP_FORMAT = "codex-harness-agent-backup";
export const AGENT_BACKUP_VERSION = 1;

/** 备份上限（12-28 审查补齐）：单份备份打包内容总量上限 1 GB、备份库最多保留 40 份（超限创建直接报错，不删旧备份）。 */
export const AGENT_BACKUP_LIMITS = { maxSourceBytes: 1024 * 1024 * 1024, maxCount: 40 };

/**
 * 备份内容模块表（备份选项的唯一真相源）。
 * `sensitive` = 含凭据/密钥（部分备份默认不勾，界面标红提醒）；`partialDefault` = 部分备份里的默认勾选状态。
 */
export const AGENT_BACKUP_MODULES = [
  { id: "agents", label: "智能体与配置", desc: "智能体预设（可勾选具体智能体）、专家团、子智能体、CLI 智能体与工作伙伴群", sensitive: false, partialDefault: true },
  { id: "skills", label: "技能", desc: "全局技能目录（codex-home/skills）与已安装技能包", sensitive: false, partialDefault: true },
  { id: "memory", label: "记忆", desc: "全局记忆碎片（memory.json）、记忆目录与角色记忆索引", sensitive: false, partialDefault: true },
  { id: "workspaces", label: "项目工作区数据", desc: "已知项目下 .codex-harness 的 memory（项目记忆 / 日志 / 纠错）与 sessions（会话专属工作区）；恢复时只写回本机已知且存在的项目目录", sensitive: false, partialDefault: false },
  { id: "sessions", label: "CLI 会话记录", desc: "CLI 智能体的历史会话", sensitive: false, partialDefault: false },
  { id: "engineSessions", label: "引擎会话记录", desc: "codex-home/sessions 与 archived_sessions 的对话记录（rollout，体积较大）", sensitive: false, partialDefault: false },
  { id: "bots", label: "机器人连接（含渠道凭据）", desc: "机器人清单与绑定/流式设置，以及飞书 / QQ / 钉钉 / Telegram / 企微 / 微信的渠道凭据与回调机器人配置", sensitive: true, partialDefault: false },
  { id: "models", label: "模型与密钥", desc: "模型供应商配置与加密密钥、中转站账号令牌、OpenAI 订阅账号（换机后可能需要重新登录/填写 Key）", sensitive: true, partialDefault: false },
];

const MODULE_IDS = AGENT_BACKUP_MODULES.map((entry) => entry.id);

/** 取模块定义；未知 id 返回 null。 */
export function agentBackupModule(id) {
  const key = String(id ?? "").trim();
  return AGENT_BACKUP_MODULES.find((entry) => entry.id === key) ?? null;
}

/** 某模式下的默认模块列表：完整 = 全部；部分 = 各模块的 partialDefault。 */
export function defaultModulesForMode(mode) {
  if (mode === "full") return [...MODULE_IDS];
  return AGENT_BACKUP_MODULES.filter((entry) => entry.partialDefault).map((entry) => entry.id);
}

/** 去重并过滤出合法模块 id（保持模块表顺序，避免界面顺序乱跳）。 */
export function normalizeModuleIds(input) {
  const wanted = new Set((Array.isArray(input) ? input : []).map((entry) => String(entry ?? "").trim()));
  return MODULE_IDS.filter((id) => wanted.has(id));
}

/** 备份名称清理：去首尾空白、压缩换行、截到 80 字。 */
export function cleanBackupName(input) {
  return String(input ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** 备份描述清理：保留换行、去首尾空白、截到 300 字。 */
export function cleanBackupDescription(input) {
  return String(input ?? "").replace(/\r\n/g, "\n").trim().slice(0, 300);
}

/** 智能体 id 列表归一：去空白、去重、限制条数（防止异常大数组）。 */
export function normalizeAgentIdList(input) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(input) ? input : []) {
    const id = String(entry ?? "").trim().slice(0, 120);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 500) break;
  }
  return out;
}

/** 本地时间戳 `YYYYMMDD-HHmmss`（备份 id 用；按传入时间便于测试）。 */
export function backupStamp(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** 生成备份 id：`harness-<版本>-<YYYYMMDD-HHmmss>-<6位十六进制>`。 */
export function makeBackupId(version, date, randomHex) {
  const ver = String(version ?? "0.0.0").replace(/[^0-9A-Za-z._-]/g, "") || "0.0.0";
  const rand = String(randomHex ?? "").replace(/[^0-9a-f]/gi, "").toLowerCase().padEnd(6, "0").slice(0, 6);
  return `harness-${ver}-${backupStamp(date)}-${rand}`;
}

/** 备份 id 是否安全（只允许字母数字 . _ -，长度 4~96）—— 用作文件名前必须过这一关。 */
export function isSafeBackupId(id) {
  const value = String(id ?? "");
  return /^[A-Za-z0-9._-]{4,96}$/.test(value) && !value.includes("..");
}

/**
 * 归一创建备份的选项。
 * · mode：full（默认，全选所有模块，忽略逐项勾选）/ partial（按勾选模块）；
 * · partial 下 modules 为空 ⇒ 报错（至少选一项）；
 * · agents：只在「智能体与配置」模块被勾选时生效；空数组 = 备份全部智能体；full 模式固定为空数组（= 全部）。
 * @returns {{ ok: true, options: { mode: "full" | "partial", modules: string[], agents: string[], name: string, description: string } } | { ok: false, error: string }}
 */
export function normalizeBackupOptions(input) {
  const raw = input && typeof input === "object" ? input : {};
  const mode = raw.mode === "partial" ? "partial" : "full";
  const name = cleanBackupName(raw.name);
  const description = cleanBackupDescription(raw.description);
  if (mode === "full") {
    return { ok: true, options: { mode, modules: defaultModulesForMode("full"), agents: [], name, description } };
  }
  const modules = normalizeModuleIds(raw.modules);
  if (!modules.length) return { ok: false, error: "请至少勾选一项要备份的内容" };
  const agents = modules.includes("agents") ? normalizeAgentIdList(raw.agents) : [];
  return { ok: true, options: { mode, modules, agents, name, description } };
}

/**
 * 校验备份 meta（导入、列表读取、恢复前都走这里）。
 * 缺省的可选字段补默认值；格式/版本/字段类型不对返回 null。
 */
export function validateBackupMeta(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw;
  if (String(obj.format ?? "") !== AGENT_BACKUP_FORMAT) return null;
  const version = Number(obj.version);
  if (!Number.isFinite(version) || version < 1 || version > AGENT_BACKUP_VERSION) return null;
  const id = String(obj.id ?? "");
  if (!isSafeBackupId(id)) return null;
  const createdAt = Number(obj.createdAt);
  if (!Number.isFinite(createdAt) || createdAt <= 0) return null;
  const modules = normalizeModuleIds(obj.modules);
  if (!modules.length) return null;
  const agents = normalizeAgentIdList(obj.agents);
  const agentNames = {};
  if (obj.agentNames && typeof obj.agentNames === "object" && !Array.isArray(obj.agentNames)) {
    for (const key of Object.keys(obj.agentNames).slice(0, 500)) {
      const label = String(obj.agentNames[key] ?? "").trim().slice(0, 80);
      if (label) agentNames[String(key)] = label;
    }
  }
  return {
    format: AGENT_BACKUP_FORMAT,
    version,
    id,
    name: cleanBackupName(obj.name) || "未命名备份",
    description: cleanBackupDescription(obj.description),
    createdAt,
    appVersion: String(obj.appVersion ?? "").slice(0, 40),
    mode: obj.mode === "partial" ? "partial" : "full",
    modules,
    agents,
    agentNames,
    sensitive: modules.some((moduleId) => Boolean(agentBackupModule(moduleId)?.sensitive)),
  };
}

/** 字节数转可读体积。 */
export function formatBackupSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** 模块 id 列表 → 中文标签列表（展示用；未知 id 原样返回）。 */
export function moduleLabels(ids) {
  return (Array.isArray(ids) ? ids : []).map((id) => agentBackupModule(id)?.label ?? String(id));
}
