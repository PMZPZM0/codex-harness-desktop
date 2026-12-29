/**
 * Hub 控制面存储（账户 / 会话 / 启动票据 / 配置 / 审计 / 登录限流）—— 主进程唯一的落盘实现。
 *
 * ⛔ 账户只存 scrypt 哈希；会话 / 启动票据只存 sha256（明文只在创建那一刻返回一次）。
 * ⛔ 所有写入走「临时文件 + rename」原子写（0600）；读坏了回落安全默认（不崩、不半写）。
 * ⛔ 这里的函数都是同步的（启动早期 app.setPath 之前与 IPC/HTTP 同步路径都要用）。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  HUB_LAUNCH_TTL_MS,
  HUB_SESSION_TTL_MS,
  applyUserPolicy,
  auditEntry,
  createSessionToken,
  evaluateLoginLimit,
  hashPassword,
  hashToken,
  nextLoginLimit,
  normalizeAccountPolicy,
  normalizeHubConfig,
  normalizeUsername,
  publicUser,
  sanitizeStoredUser,
  validatePassword,
  verifyPassword,
} from "../../src/lib/hub-auth.mjs";
import type { HubConfig, PublicHubUser, StoredHubUser } from "../../src/lib/hub-auth.mjs";
import { ensureHubDir, hubAuditFile, hubConfigFile, hubControlRoot, hubSessionsFile, hubTicketsFile, hubUsersFile } from "./paths";

export type HubSession = { id: string; userId: string; tokenHash: string; createdAt: number; expiresAt: number };
export type HubLaunchTicket = { ticketHash: string; userId: string; sessionId: string; expiresAt: number };
export type HubAuditEntry = { at: number; action: string; actor: string; detail: string };
type LoginLimit = { failures: number; windowStart: number; blockedUntil: number };

/** 登录失败计数（进程内）；按归一化用户名计，跨重启清空（可接受：限流是减速带不是持久封禁）。 */
const loginLimits = new Map<string, LoginLimit>();

function writeJsonFile(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJsonFile(file: string, fallback: unknown): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

/** 读 Hub 配置（缺失/损坏回落安全默认：个人模式、共享智能体、HTTP 服务关闭）。 */
export function readHubConfig(): HubConfig {
  return normalizeHubConfig(readJsonFile(hubConfigFile(), {}));
}

/** 保存 Hub 配置（局部合并；返回规范化后的完整配置）。 */
export function saveHubConfig(patch: Partial<HubConfig>): HubConfig {
  const current = readHubConfig();
  const next = normalizeHubConfig({
    ...current,
    ...patch,
    server: { ...current.server, ...(patch?.server ?? {}) },
    accountControl: { ...current.accountControl, ...(patch?.accountControl ?? {}) },
    updatedAt: Date.now(),
  });
  writeJsonFile(hubConfigFile(), next);
  return next;
}

/** 读全部账户记录（过滤坏记录；⛔ 不外传密码字段，对外一律走 publicUser）。 */
export function listUsers(): StoredHubUser[] {
  const raw = readJsonFile(hubUsersFile(), []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => sanitizeStoredUser(entry))
    .filter((user) => Boolean(user.id && user.username));
}

function saveUsers(users: StoredHubUser[]): void {
  writeJsonFile(hubUsersFile(), users);
}

/** 公开用户列表（不含哈希/盐）。 */
export function publicUsers(): PublicHubUser[] {
  return listUsers().map((user) => publicUser(user));
}

/** 按 id 查账户（内部用，含哈希）。 */
export function findUserById(id: string): StoredHubUser | null {
  return listUsers().find((user) => user.id === String(id ?? "")) ?? null;
}

/** 按用户名查账户（自动小写规范化）。 */
export function findUserByUsername(username: string): StoredHubUser | null {
  const key = normalizeUsername(username);
  if (!key) return null;
  return listUsers().find((user) => user.username === key) ?? null;
}

/** 创建账户（首个账户强制为管理员；重名 / 弱密码 / 非法用户名都拒绝）。 */
export function createUser(input: { username: string; password: string; displayName?: string; role?: string }): { ok: boolean; user?: PublicHubUser; error?: string } {
  const username = normalizeUsername(input?.username);
  if (!username) return { ok: false, error: "用户名只能是小写字母/数字开头，含字母数字与 _ . -，长度 2~32" };
  const check = validatePassword(input?.password);
  if (!check.ok) return { ok: false, error: check.error };
  const users = listUsers();
  if (users.some((user) => user.username === username)) return { ok: false, error: "用户名已存在" };
  const role = users.length === 0 ? "admin" : input?.role === "admin" ? "admin" : "user";
  const now = Date.now();
  const record: StoredHubUser = {
    id: `u_${crypto.randomUUID().slice(0, 12)}`,
    username,
    displayName: String(input?.displayName ?? "").trim().slice(0, 40) || username,
    role,
    enabled: true,
    password: hashPassword(input.password),
    policy: normalizeAccountPolicy(undefined),
    createdAt: now,
    updatedAt: now,
    lastLoginAt: 0,
  };
  saveUsers([...users, record]);
  return { ok: true, user: publicUser(record) };
}

/** 首次初始化管理员（仅当没有任何账户时可用；之后一律拒绝）。 */
export function bootstrapAdmin(input: { username: string; password: string; displayName?: string }): { ok: boolean; user?: PublicHubUser; error?: string } {
  if (listUsers().length > 0) return { ok: false, error: "管理员账户已初始化，请直接登录" };
  return createUser({ ...input, role: "admin" });
}

/** 管理员改用户（角色 / 启停 / 显示名 / 重置密码）—— 权限规则全在 applyUserPolicy。 */
export function updateUserRecord(actorId: string, targetId: string, patch: { role?: string; enabled?: boolean; displayName?: string; password?: string; policy?: unknown }): { ok: boolean; user?: PublicHubUser; error?: string } {
  const applied = applyUserPolicy(listUsers(), actorId, targetId, patch ?? {});
  if (!applied.ok) return { ok: false, error: applied.error };
  saveUsers(applied.users);
  const updated = applied.users.find((user) => user.id === String(targetId)) ?? null;
  if (updated && (patch?.enabled === false || patch?.password)) revokeUserSessions(updated.id);
  return { ok: true, user: updated ? publicUser(updated) : undefined };
}

/** 删除账户（管理员不能删自己；同时吊销其全部会话；运行时目录保留不删，避免误删数据）。 */
export function deleteUserRecord(actorId: string, targetId: string): { ok: boolean; error?: string } {
  const users = listUsers();
  const actor = users.find((user) => user.id === String(actorId ?? ""));
  if (!actor || actor.role !== "admin" || actor.enabled === false) return { ok: false, error: "仅管理员可以删除账户" };
  const target = users.find((user) => user.id === String(targetId ?? ""));
  if (!target) return { ok: false, error: "找不到该用户" };
  if (target.id === actor.id) return { ok: false, error: "不能删除当前登录的管理员账户" };
  saveUsers(users.filter((user) => user.id !== target.id));
  revokeUserSessions(target.id);
  return { ok: true };
}

function readSessions(): HubSession[] {
  const raw = readJsonFile(hubSessionsFile(), []);
  return Array.isArray(raw) ? raw.filter((s): s is HubSession => Boolean(s && typeof s === "object" && typeof (s as HubSession).tokenHash === "string")) : [];
}

function saveSessions(sessions: HubSession[]): void {
  writeJsonFile(hubSessionsFile(), sessions);
}

/** 登录：限流 → 校验密码 → 建会话；用户名不存在与密码错给同一句提示（不泄露账户是否存在）。 */
export function login(usernameRaw: string, passwordRaw: string): { ok: boolean; token?: string; user?: PublicHubUser; sessionId?: string; error?: string; retryAfterMs?: number } {
  const username = normalizeUsername(usernameRaw);
  const key = username || "__invalid__";
  const limitEntry = loginLimits.get(key);
  const limit = evaluateLoginLimit(limitEntry);
  if (limit.blocked) return { ok: false, error: `登录尝试过于频繁，请 ${Math.ceil(limit.retryAfterMs / 1000)} 秒后再试`, retryAfterMs: limit.retryAfterMs };
  const user = username ? findUserByUsername(username) : null;
  const ok = Boolean(user && user.enabled !== false && verifyPassword(passwordRaw, user.password));
  loginLimits.set(key, nextLoginLimit(limit.reset ? undefined : limitEntry, ok));
  if (!ok) return { ok: false, error: user && user.enabled === false ? "该账户已被停用，请联系管理员" : "用户名或密码错误" };
  const now = Date.now();
  const token = createSessionToken();
  const session: HubSession = { id: `s_${crypto.randomUUID().slice(0, 12)}`, userId: user!.id, tokenHash: hashToken(token), createdAt: now, expiresAt: now + HUB_SESSION_TTL_MS };
  const sessions = readSessions().filter((entry) => entry.expiresAt > now).concat(session);
  saveSessions(sessions);
  const users = listUsers().map((entry) => (entry.id === user!.id ? { ...entry, lastLoginAt: now } : entry));
  saveUsers(users);
  return { ok: true, token, user: publicUser({ ...user!, lastLoginAt: now }), sessionId: session.id };
}

/** 读会话（过期、账户停用/不存在一律无效）；有效则滑动续期。 */
export function readSession(token: string): { user: StoredHubUser; session: HubSession } | null {
  const hash = hashToken(token);
  if (!hash) return null;
  const now = Date.now();
  const sessions = readSessions();
  const session = sessions.find((entry) => entry.tokenHash === hash && entry.expiresAt > now);
  if (!session) return null;
  const user = findUserById(session.userId);
  if (!user || user.enabled === false) return null;
  if (session.expiresAt - now < HUB_SESSION_TTL_MS - 60 * 60 * 1000) {
    session.expiresAt = now + HUB_SESSION_TTL_MS;
    saveSessions(sessions);
  }
  return { user, session };
}

/** 吊销一个会话令牌（退出登录）。 */
export function revokeSessionToken(token: string): void {
  const hash = hashToken(token);
  if (!hash) return;
  const sessions = readSessions();
  const next = sessions.filter((entry) => entry.tokenHash !== hash);
  if (next.length !== sessions.length) saveSessions(next);
}

/** 按会话 id 吊销（当前登录态的退出 / 切换用户）。 */
export function revokeSessionById(sessionId: string): void {
  if (!sessionId) return;
  const sessions = readSessions();
  const next = sessions.filter((entry) => entry.id !== sessionId);
  if (next.length !== sessions.length) saveSessions(next);
}

/** 吊销某用户的全部会话（停用 / 改密 / 删除时调用）。 */
export function revokeUserSessions(userId: string): void {
  const sessions = readSessions();
  const next = sessions.filter((entry) => entry.userId !== userId);
  if (next.length !== sessions.length) saveSessions(next);
}

/** 列出当前所有活动会话（管理员在线状态展示用，不含令牌哈希）。 */
export function listSessionsPublic(): Array<{ id: string; userId: string; createdAt: number; expiresAt: number }> {
  const now = Date.now();
  return readSessions()
    .filter((entry) => entry.expiresAt > now)
    .map((entry) => ({ id: entry.id, userId: entry.userId, createdAt: entry.createdAt, expiresAt: entry.expiresAt }));
}

/** 某会话 id 是否仍有效且属于该用户（启动票据换身份时复核：改密/停用/退出后旧票据不能复活）。 */
export function sessionAliveById(sessionId: string, userId: string): boolean {
  if (!sessionId || !userId) return false;
  const now = Date.now();
  return readSessions().some((entry) => entry.id === sessionId && entry.userId === userId && entry.expiresAt > now);
}

function readTickets(): HubLaunchTicket[] {
  const raw = readJsonFile(hubTicketsFile(), []);
  return Array.isArray(raw) ? raw.filter((t): t is HubLaunchTicket => Boolean(t && typeof t === "object" && typeof (t as HubLaunchTicket).ticketHash === "string")) : [];
}

/** 创建一次性启动票据（登录成功后交给新实例换身份；落盘只存 sha256）。 */
export function createLaunchTicket(userId: string, sessionId: string): string {
  const ticket = createSessionToken();
  const now = Date.now();
  const tickets = readTickets().filter((entry) => entry.expiresAt > now);
  tickets.push({ ticketHash: hashToken(ticket), userId, sessionId, expiresAt: now + HUB_LAUNCH_TTL_MS });
  writeJsonFile(hubTicketsFile(), tickets);
  return ticket;
}

/** 消费一次性启动票据（匹配即删除；过期/不存在返回 null —— fail-closed）。 */
export function consumeLaunchTicket(ticketRaw: string): { userId: string; sessionId: string } | null {
  const hash = hashToken(String(ticketRaw ?? ""));
  if (!hash) return null;
  const now = Date.now();
  const tickets = readTickets();
  const hit = tickets.find((entry) => entry.ticketHash === hash && entry.expiresAt > now);
  const remaining = tickets.filter((entry) => entry !== hit && entry.expiresAt > now);
  if (hit && remaining.length !== tickets.length) writeJsonFile(hubTicketsFile(), remaining);
  return hit ? { userId: hit.userId, sessionId: hit.sessionId } : null;
}

/** 解析命令行里的 `--hub-launch=<ticket>`（别的参数不看）。 */
export function readLaunchArg(argv: string[] = process.argv): string {
  for (const arg of Array.isArray(argv) ? argv : []) {
    const hit = /^--hub-launch=(.+)$/.exec(String(arg ?? ""));
    if (hit) return hit[1].trim();
  }
  return "";
}

/** 追加一条审计流水（JSONL；失败静默——审计写不进去不能反过来打断登录/管理操作）。 */
export function appendAudit(action: string, detail: string, actor = "system"): void {
  try {
    ensureHubDir(hubControlRoot());
    fs.appendFileSync(hubAuditFile(), `${JSON.stringify(auditEntry(action, detail, actor))}\n`, { encoding: "utf8", mode: 0o600 });
  } catch { /* 审计失败不抛 */ }
}

/** 读最近 N 条审计记录（新 → 旧）。 */
export function readAudit(limit = 50): HubAuditEntry[] {
  try {
    const raw = fs.readFileSync(hubAuditFile(), "utf8");
    const lines = raw.split(/\r?\n/).filter(Boolean).slice(-Math.max(1, Math.min(500, Number(limit) || 50)));
    const entries: HubAuditEntry[] = [];
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as HubAuditEntry;
        if (parsed && typeof parsed === "object") entries.push({ at: Number(parsed.at) || 0, action: String(parsed.action ?? ""), actor: String(parsed.actor ?? ""), detail: String(parsed.detail ?? "") });
      } catch { /* 坏行跳过 */ }
    }
    return entries.reverse();
  } catch {
    return [];
  }
}

/** 清空进程内登录限流计数（测试用 / 模式切换后调用）。 */
export function resetLoginLimits(): void {
  loginLimits.clear();
}
