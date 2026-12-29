/**
 * 团队协作 · 账户与会话（scrypt 密码哈希 + 会话令牌只存 sha256 + API Key 只存 sha256）。
 * 不依赖任何第三方库；仅用 node:crypto。
 */
import crypto from "node:crypto";

const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

/** 密码哈希（scrypt + 随机盐）；只落盘哈希，永不存明文。 */
export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password ?? ""), salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex");
  return { algo: "scrypt", salt, hash };
}

/** 常数时间校验密码。 */
export function verifyPassword(password, record) {
  try {
    if (!record || record.algo !== "scrypt" || !record.salt || !record.hash) return false;
    const expected = Buffer.from(record.hash, "hex");
    const actual = crypto.scryptSync(String(password ?? ""), record.salt, 32, { N: 16384, r: 8, p: 1 });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** 异步 scrypt 校验（登录热路径用：不阻塞事件循环，防并发登录拖死服务）。 */
export function verifyPasswordAsync(password, record) {
  return new Promise((resolve) => {
    try {
      if (!record || record.algo !== "scrypt" || !record.salt || !record.hash) return resolve(false);
      const expected = Buffer.from(record.hash, "hex");
      crypto.scrypt(String(password ?? ""), record.salt, 32, { N: 16384, r: 8, p: 1 }, (error, actual) => {
        if (error) return resolve(false);
        resolve(expected.length === actual.length && crypto.timingSafeEqual(expected, actual));
      });
    } catch {
      resolve(false);
    }
  });
}

/** 用户名归一（小写字母/数字开头，2~32 位，可含 _ . -）。 */
export function normalizeUsername(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{1,31}$/.test(value)) return "";
  return value;
}

/** 校验密码强度（6~128）。 */
export function validatePassword(raw) {
  const value = String(raw ?? "");
  if (value.length < 6) return "密码至少 6 位";
  if (value.length > 128) return "密码不能超过 128 位";
  return "";
}

export function sha256(text) {
  return crypto.createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}

/** 会话令牌（明文只在创建时给客户端一次，落盘只存 sha256）。 */
export function newSession(db, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.sessions = (db.sessions ?? []).filter((s) => s.expiresAt > now);
  db.sessions.push({ hash: sha256(token), userId, createdAt: now, expiresAt: now + SESSION_TTL_MS });
  return token;
}

/** 按会话令牌找用户。 */
export function userBySession(db, token) {
  if (!token) return null;
  const hit = (db.sessions ?? []).find((s) => s.hash === sha256(token) && s.expiresAt > Date.now());
  if (!hit) return null;
  const user = (db.users ?? []).find((u) => u.id === hit.userId && u.enabled !== false);
  return user ?? null;
}

/** 生成 API Key：形态 `tck_<48位hex>`；返回 { raw, hash, prefix }。 */
export function newApiKey() {
  const raw = `tck_${crypto.randomBytes(24).toString("hex")}`;
  return { raw, hash: sha256(raw), prefix: raw.slice(0, 12) };
}

/** 对外公开的用户字段（⛔ 不含密码哈希）。 */
export function publicUser(user) {
  if (!user) return null;
  return { id: user.id, username: user.username, displayName: user.displayName || user.username, role: user.role, teamName: user.teamName || "", enabled: user.enabled !== false, createdAt: user.createdAt };
}
