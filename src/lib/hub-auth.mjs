/**
 * Hub 鉴权与多用户核心（12-28 用户令：鉴权登录系统 + 个人模式 / 团队模式）。
 *
 * 架构参考 QwenPaw Hub（控制面 + 每用户独立运行时）：
 *   · 控制面（本文件参与的纯规则 + electron/hub/* 落盘）：账户、角色、会话令牌、审计、运行时根目录分配；
 *   · 个人模式（默认）：单用户、无登录门禁，直接用原有 userData（轻量配置，行为不变）；
 *   · 团队模式：多用户登录 + 身份鉴权 + 权限隔离，分两种工作方式：
 *       - 共享智能体（shared）：所有成员共享同一套智能体能力与配置（同一个运行时根）；
 *       - 用户名独立文件（isolated）：每个用户名一个独立运行时目录（<hub>/runtimes/<username>），
 *         文件 / 配置 / 工作数据按用户隔离，跨用户访问在路径边界处被拒绝。
 *
 * ⛔ 本文件是纯函数（除 node:crypto / node:path 外无 I/O）：单测直接覆盖；落盘与进程状态在 electron/hub/。
 */
import crypto from "node:crypto";
import path from "node:path";

export const HUB_MODES = ["personal", "team"];
export const HUB_TEAM_MODES = ["shared", "isolated"];
export const HUB_ROLES = ["admin", "user"];
export const HUB_PASSWORD_MIN = 6;
export const HUB_PASSWORD_MAX = 128;
/** 会话有效期（12 小时，滑动续期由 store 负责）。 */
export const HUB_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** 登录成功后的启动票据（一次性、60 秒内有效；通过命令行参数交给新实例换回身份）。 */
export const HUB_LAUNCH_TTL_MS = 60 * 1000;
/** 登录限流：窗口内最多 5 次失败，超限封禁 5 分钟（按用户名归一后的 key 计）。 */
export const HUB_LOGIN_LIMIT = { max: 5, windowMs: 5 * 60 * 1000, blockMs: 5 * 60 * 1000 };
export const HUB_DEFAULT_SERVER_PORT = 17900;

/** Windows 保留设备名（做目录名会失败/诡异）—— 用户名一律拒绝。 */
const RESERVED_USERNAMES = new Set([
  "con", "prn", "aux", "nul",
  "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
  "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
]);

/** 路径比较是否忽略大小写（Windows / macOS 默认文件系统不区分大小写）。 */
function foldCase(value) {
  return process.platform === "linux" ? value : value.toLowerCase();
}

/** 归一化 Hub 配置（坏值回落安全默认：个人模式、共享智能体、HTTP 服务关闭且只监听回环）。 */
export function normalizeHubConfig(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const mode = HUB_MODES.includes(String(src.mode)) ? String(src.mode) : "personal";
  const teamMode = HUB_TEAM_MODES.includes(String(src.teamMode)) ? String(src.teamMode) : "shared";
  const serverRaw = src.server && typeof src.server === "object" ? src.server : {};
  const port = Number(serverRaw.port);
  const host = String(serverRaw.host ?? "").trim() || "127.0.0.1";
  return {
    version: 1,
    mode,
    teamMode,
    server: {
      enabled: serverRaw.enabled === true,
      host,
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : HUB_DEFAULT_SERVER_PORT,
    },
    updatedAt: Number(src.updatedAt) > 0 ? Number(src.updatedAt) : 0,
  };
}

/** 用户名规范化：小写字母数字开头，可含 `_.-`，2~32 位；保留设备名 / 非法字符 → 空串。 */
export function normalizeUsername(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{1,31}$/.test(value)) return "";
  if (RESERVED_USERNAMES.has(value)) return "";
  if (value.endsWith(".")) return "";
  return value;
}

/** 校验密码强度（长度 6~128；不做复杂度强约束 —— 团队模式推荐配合 HTTPS 与强口令）。 */
export function validatePassword(raw) {
  const value = String(raw ?? "");
  if (value.length < HUB_PASSWORD_MIN) return { ok: false, error: `密码至少 ${HUB_PASSWORD_MIN} 位` };
  if (value.length > HUB_PASSWORD_MAX) return { ok: false, error: `密码不能超过 ${HUB_PASSWORD_MAX} 位` };
  return { ok: true, error: "" };
}

/** 生成密码哈希（scrypt + 每用户随机盐）；返回可落盘记录（永不存明文）。 */
export function hashPassword(password, salt) {
  const useSalt = String(salt ?? "").trim() || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password ?? ""), useSalt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return { algo: "scrypt", salt: useSalt, hash };
}

/** 常数时间校验密码；记录损坏 / 缺字段一律判失败（不抛）。 */
export function verifyPassword(password, record) {
  try {
    const src = record && typeof record === "object" ? record : {};
    if (src.algo !== "scrypt" || typeof src.salt !== "string" || typeof src.hash !== "string") return false;
    if (!src.salt || !src.hash) return false;
    const expected = Buffer.from(src.hash, "hex");
    const actual = crypto.scryptSync(String(password ?? ""), src.salt, 64, { N: 16384, r: 8, p: 1 });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** 新建会话令牌（32 字节随机，base64url；只在创建时返回一次，落盘只存 sha256）。 */
export function createSessionToken() {
  return crypto.randomBytes(32).toString("base64url");
}

/** 令牌哈希（sha256 hex）——落盘/查询只用哈希，明文不落盘。 */
export function hashToken(token) {
  return crypto.createHash("sha256").update(String(token ?? "")).digest("hex");
}

/** 对外暴露的用户信息（⛔ 永不含 password 哈希/盐）。 */
export function publicUser(user) {
  const src = user && typeof user === "object" ? user : {};
  return {
    id: String(src.id ?? ""),
    username: String(src.username ?? ""),
    displayName: String(src.displayName ?? src.username ?? ""),
    role: src.role === "admin" ? "admin" : "user",
    enabled: src.enabled !== false,
    createdAt: Number(src.createdAt) || 0,
    updatedAt: Number(src.updatedAt) || 0,
    lastLoginAt: Number(src.lastLoginAt) || 0,
  };
}

/** 归一化落盘的用户记录（字段缺失回落安全值；角色只认 admin/user）。 */
export function sanitizeStoredUser(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const username = normalizeUsername(src.username);
  const pwd = src.password && typeof src.password === "object" ? src.password : {};
  return {
    id: String(src.id ?? ""),
    username,
    displayName: String(src.displayName ?? "").trim() || username,
    role: src.role === "admin" ? "admin" : "user",
    enabled: src.enabled !== false,
    password: {
      algo: String(pwd.algo ?? ""),
      salt: String(pwd.salt ?? ""),
      hash: String(pwd.hash ?? ""),
    },
    createdAt: Number(src.createdAt) || 0,
    updatedAt: Number(src.updatedAt) || 0,
    lastLoginAt: Number(src.lastLoginAt) || 0,
  };
}

/** 登录限流判定（纯）：该 key 当前是否处于封禁 / 窗口是否过期需清空。 */
export function evaluateLoginLimit(entry, now = Date.now()) {
  const src = entry && typeof entry === "object" ? entry : null;
  if (!src) return { blocked: false, retryAfterMs: 0, reset: true };
  const blockedUntil = Number(src.blockedUntil) || 0;
  if (blockedUntil > now) return { blocked: true, retryAfterMs: blockedUntil - now, reset: false };
  const windowStart = Number(src.windowStart) || 0;
  if (!windowStart || now - windowStart > HUB_LOGIN_LIMIT.windowMs) return { blocked: false, retryAfterMs: 0, reset: true };
  return { blocked: false, retryAfterMs: 0, reset: false };
}

/** 记录一次登录结果，返回更新后的限流条目（成功清空；失败累计到阈值即封禁）。 */
export function nextLoginLimit(entry, ok, now = Date.now()) {
  if (ok) return { failures: 0, windowStart: 0, blockedUntil: 0 };
  const src = entry && typeof entry === "object" ? entry : {};
  const stale = !Number(src.windowStart) || now - Number(src.windowStart || 0) > HUB_LOGIN_LIMIT.windowMs;
  const failures = (stale ? 0 : Number(src.failures) || 0) + 1;
  const windowStart = stale ? now : Number(src.windowStart);
  const blockedUntil = failures >= HUB_LOGIN_LIMIT.max ? now + HUB_LOGIN_LIMIT.blockMs : 0;
  return { failures: blockedUntil ? 0 : failures, windowStart: blockedUntil ? 0 : windowStart, blockedUntil };
}

/** 判断 target 是否位于 root 之内（含 root 本身；按平台规则比较大小写；拒绝 `..` 逃逸）。 */
export function isPathInside(root, target) {
  const r = String(root ?? "").trim();
  const t = String(target ?? "").trim();
  if (!r || !t) return false;
  const resolvedRoot = foldCase(path.resolve(r));
  const resolvedTarget = foldCase(path.resolve(t));
  if (resolvedTarget === resolvedRoot) return true;
  const rel = path.relative(resolvedRoot, resolvedTarget);
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * 计算某用户应使用的运行时数据根（对应 QwenPaw Hub 的「每用户独立运行环境」）：
 *   · personal → baseUserData（原有单用户数据不动）；
 *   · team + shared → baseUserData（全员共享同一套智能体能力/配置/数据）；
 *   · team + isolated → <controlRoot>/runtimes/<username>（按用户名隔离的一组目录，互不可见）。
 * ⛔ 返回前校验 username 合法、结果严格位于<controlRoot>/runtimes 内（防路径穿越）。
 */
export function effectiveRuntimeRoot(input) {
  const baseUserData = path.resolve(String(input?.baseUserData ?? ""));
  const controlRoot = path.resolve(String(input?.controlRoot ?? ""));
  const config = normalizeHubConfig(input?.config);
  if (config.mode !== "team") return baseUserData;
  if (config.teamMode !== "isolated") return baseUserData;
  const username = normalizeUsername(input?.username);
  if (!username) throw new Error("用户名不合法，无法分配独立运行时目录");
  const runtimesRoot = path.join(controlRoot, "runtimes");
  const root = path.join(runtimesRoot, username);
  if (!isPathInside(runtimesRoot, root) || foldCase(root) === foldCase(runtimesRoot)) {
    throw new Error("独立运行时路径越界（疑似路径穿越）");
  }
  return root;
}

/**
 * 「这个路径能不能被当前运行时读 / 写」的边界判定（禁止跨用户访问与读取 Hub 控制数据）：
 *   · 不在 Hub 控制目录内 → 允许（工作区项目文件在别处，照常可用）；
 *   · 位于当前用户自己的运行时根内 → 允许（isolated 模式下它就在控制目录的 runtimes/<me> 里）；
 *   · 其余落在控制目录内（其他用户的 runtimes/<other>、users.json / sessions.json / config.json / audit.jsonl …）→ 拒绝。
 */
export function runtimePathAccess(input) {
  const targetPath = String(input?.targetPath ?? "").trim();
  const controlRoot = String(input?.controlRoot ?? "").trim();
  const runtimeRoot = String(input?.runtimeRoot ?? "").trim();
  if (!targetPath) return { allowed: true, reason: "" };
  if (!controlRoot) return { allowed: true, reason: "" };
  const resolvedTarget = path.resolve(targetPath);
  if (!isPathInside(controlRoot, resolvedTarget)) return { allowed: true, reason: "" };
  /* 只有「独立运行时目录」（位于控制目录之下的 runtimes/<user>）才算自己的地盘；
     共享模式/个人模式的运行时根就是基础 userData（往往把控制目录也包在里面），⛔ 不能因此放行控制数据。 */
  if (runtimeRoot && isPathInside(controlRoot, runtimeRoot) && isPathInside(runtimeRoot, resolvedTarget)) {
    return { allowed: true, reason: "" };
  }
  return { allowed: false, reason: "拒绝访问：该路径属于其他用户或 Hub 控制数据（跨用户访问被禁止）" };
}

/** 校验操作者是否是可用管理员；返回空串表示通过，否则给中文原因。 */
export function adminDeniedReason(actor) {
  if (!actor || typeof actor !== "object") return "需要管理员登录";
  if (actor.role !== "admin") return "仅管理员可以执行此操作";
  if (actor.enabled === false) return "该账户已被停用";
  return "";
}

/**
 * 应用一条用户变更（角色 / 启停 / 显示名 / 密码哈希），全部权限规则集中在这里（纯）：
 *   · 只有启用的管理员可改；
 *   · 不能给自己降级或停用（避免把自己锁在门外）；
 *   · 最后一名启用的管理员不能被降级或停用（与 QwenPaw Hub 同款保护）；
 *   · 用户名不可改（它是独立运行时目录名）。
 * 返回 `{ ok, users, error }`：ok=true 时 users 为新数组（不原地改入参）。
 */
export function applyUserPolicy(users, actorId, targetId, patch) {
  const list = Array.isArray(users) ? users.map((u) => sanitizeStoredUser(u)) : [];
  const actor = list.find((u) => u.id === String(actorId ?? ""));
  const denied = adminDeniedReason(actor);
  if (denied) return { ok: false, users: list, error: denied };
  const target = list.find((u) => u.id === String(targetId ?? ""));
  if (!target) return { ok: false, users: list, error: "找不到该用户" };
  const src = patch && typeof patch === "object" ? patch : {};
  const next = { ...target };
  if (src.role !== undefined) {
    if (!HUB_ROLES.includes(String(src.role))) return { ok: false, users: list, error: "角色只能是 admin 或 user" };
    next.role = String(src.role);
  }
  if (src.enabled !== undefined) next.enabled = src.enabled !== false;
  if (src.displayName !== undefined) next.displayName = String(src.displayName ?? "").trim().slice(0, 40) || next.username;
  if (src.password !== undefined && src.password !== null) {
    const check = validatePassword(src.password);
    if (!check.ok) return { ok: false, users: list, error: check.error };
    next.password = hashPassword(src.password);
  }
  const nextEnabled = next.enabled !== false;
  const losesAdmin = target.role === "admin" && nextEnabled && (next.role !== "admin" || next.enabled === false);
  const disablesAdmin = target.role === "admin" && target.enabled !== false && next.enabled === false;
  if (target.id === actor.id && (next.role !== "admin" || !nextEnabled)) {
    return { ok: false, users: list, error: "不能给自己降级或停用账户" };
  }
  if (target.role === "admin" && (losesAdmin || disablesAdmin)) {
    const remaining = list.filter((u) => u.id !== target.id && u.role === "admin" && u.enabled !== false && u.username);
    if (remaining.length === 0) return { ok: false, users: list, error: "最后一名管理员不能被降级或停用" };
  }
  next.updatedAt = Date.now();
  return { ok: true, users: list.map((u) => (u.id === next.id ? next : u)), error: "" };
}

/** 生成一条审计记录对象（调用方负责落盘；time 可用测试注入）。 */
export function auditEntry(action, detail, actor, now = Date.now()) {
  return {
    at: now,
    action: String(action ?? ""),
    actor: String(actor ?? "system"),
    detail: String(detail ?? "").slice(0, 500),
  };
}
