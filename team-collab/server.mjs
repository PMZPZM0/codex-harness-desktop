/**
 * 团队协作服务器（本地先行；零依赖 Node，运行：node team-collab/server.mjs）。
 *
 * 定位：按「服务器项目主档 + 团队下载主体拓展 + 提交审核 + 开发记录/记忆同步 + 管理员生成 API 接口并授权限」思路
 * 做的独立子项目。本阶段先用 JSON 文件存储 + 原生网页门户在本地跑通流程，上线部署后面再说。
 *
 * 角色：
 *   · 管理员（admin）：建项目、上传项目主体基线包（zip+版本+manifest/说明）、审核提交（通过/退回）、
 *     生成/吊销 API Key 并勾选接口权限、管理团队账号、维护主档记忆；
 *   · 团队（team）：登录网页看项目 → 下载基线包 → 本地拓展 → 上传提交 zip+说明 → 查看审核结果 → 上传开发记录/记忆提案；
 *   · API Key（tck_ 前缀，管理员生成）：给 AI/脚本调 /api/v1/project/<id>/*，按管理员授予的 scope 逐接口校验。
 *
 * 环境变量：
 *   TEAM_COLLAB_PORT（默认 8795）· TEAM_COLLAB_HOST（默认 127.0.0.1）· TEAM_COLLAB_DATA（默认 team-collab/data）
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword, newApiKey, newSession, normalizeUsername, publicUser, sha256, userBySession, validatePassword, verifyPasswordAsync } from "./lib/auth.mjs";
import { API_SCOPES, API_TEMPLATES, normalizeScopes, scopeLabel, templateScopes } from "./lib/scopes.mjs";
import { audit, base64Buffer, dataDir as resolveDataDir, loadDb, saveDb, uid } from "./lib/store.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const COOKIE_NAME = "tc_session";
/* 12-29 审查加固：上传体量/数量配额 + 登录限流 + API Key 限频。 */
const MAX_BASELINE_BYTES = 16 * 1024 * 1024;
const MAX_SUBMISSION_BYTES = 8 * 1024 * 1024;
const MAX_BASELINES_PER_PROJECT = 100;
const MAX_SUBMISSIONS_PER_PROJECT = 200;
const MAX_RECORDS_PER_PROJECT = 2000;
const MAX_MEMORY_PER_PROJECT = 500;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const LOGIN_BLOCK_MS = 10 * 60 * 1000;
const API_RATE_WINDOW_MS = 60 * 1000;
const API_RATE_MAX = 120;
/* 12-29 AI 收件箱中转：来源/目标标识格式、状态枚举与配额（防单文件存储被撑爆）。 */
const INBOX_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const INBOX_STATUSES = ["unread", "read", "archived"];
const MAX_INBOXES_PER_PROJECT = 500;
const MAX_INBOX_MESSAGES_PER_PROJECT = 5000;
const INBOX_BODY_MAX = 20000;
const INBOX_METADATA_MAX = 4000;
/* 12-30 邮件分类（与桌面端 src/lib/mailbox-spec.mjs 同名同义；本子项目保持自包含不跨目录 import）。 */
const INBOX_CATEGORIES = ["chat", "task", "result", "question", "notice", "project", "approval", "system"];
const INBOX_CATEGORY_PREFIX = { "[对话]": "chat", "[任务]": "task", "[回执]": "result", "[提问]": "question", "[通知]": "notice", "[项目]": "project", "[审批]": "approval", "[系统]": "system" };

const HOST = String(process.env.TEAM_COLLAB_HOST || "127.0.0.1");
const PORT = Number(process.env.TEAM_COLLAB_PORT || 8795);
const DATA_DIR = resolveDataDir();

/** 登录失败计数（按来源地址；内存态，重启清零）。 */
const loginFailures = new Map();
/** API Key 限频滑窗（按 key id；内存态）。 */
const apiRate = new Map();
/** API Key lastUsedAt/usageCount 落盘节流（避免每次调用整库重写）。 */
const keyTouchSaved = new Map();

function loginGate(ip) {
  const now = Date.now();
  const entry = loginFailures.get(ip);
  if (!entry) return { blocked: false };
  if (entry.blockedUntil && entry.blockedUntil > now) return { blocked: true, retryAfterMs: entry.blockedUntil - now };
  if (now - entry.firstAt > LOGIN_WINDOW_MS) { loginFailures.delete(ip); return { blocked: false }; }
  return { blocked: false };
}

function noteLoginFailure(ip) {
  const now = Date.now();
  const entry = loginFailures.get(ip);
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) { loginFailures.set(ip, { count: 1, firstAt: now, blockedUntil: 0 }); return; }
  entry.count += 1;
  if (entry.count >= LOGIN_MAX_FAILURES) { entry.blockedUntil = now + LOGIN_BLOCK_MS; entry.count = 0; entry.firstAt = now; }
}

function allowApiCall(keyId) {
  const now = Date.now();
  const entry = apiRate.get(keyId);
  if (apiRate.size > 2000) {
    for (const [id, value] of apiRate) if (now - value.windowStart > API_RATE_WINDOW_MS * 2) apiRate.delete(id);
  }
  if (!entry || now - entry.windowStart > API_RATE_WINDOW_MS) { apiRate.set(keyId, { windowStart: now, count: 1 }); return true; }
  entry.count += 1;
  return entry.count <= API_RATE_MAX;
}

/** 路径参数安全解码（畸形百分号编码返回空串，避免 500）。 */
function decodeParam(raw) {
  try { return decodeURIComponent(String(raw ?? "")); } catch { return ""; }
}

/** 是否为 zip 文件头（PK\x03\x04 / PK\x05\x06 空包 / PK\x07\x08 分卷）。 */
function looksLikeZip(buf) {
  return Boolean(buf && buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && [3, 5, 7].includes(buf[2]) && [4, 6, 8].includes(buf[3]));
}

/** 公开写接口（初始化/登录/退出）必须带 JSON Content-Type + 自定义头，拦跨站 text/plain 表单 CSRF。 */
function requireJsonCsrf(req) {
  const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
  const marker = String(req.headers["x-tc-requested-with"] ?? "");
  return contentType.includes("application/json") && marker === "team-collab";
}

function sameScopeSet(a, b) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((item) => set.has(item));
}

/* ── 小工具 ── */

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
};

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function fail(res, status, error) { json(res, status, { ok: false, error }); }

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on("data", (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { done = true; reject(Object.assign(new Error("请求体过大（上限 25MB）"), { status: 413 })); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (done) return;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reject(Object.assign(new Error("请求体必须是 JSON 对象"), { status: 400 }));
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error("请求体不是合法 JSON"), { status: 400 }));
      }
    });
    req.on("error", (err) => { if (!done) reject(err); });
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    try {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      /* 畸形 Cookie 跳过，避免 500 */
    }
  }
  return out;
}

/** 是否走 HTTPS（直连 TLS 或反代 x-forwarded-proto: https）→ 决定 Cookie 是否带 Secure。 */
function isHttps(req) {
  if (req?.socket?.encrypted) return true;
  return String(req?.headers?.["x-forwarded-proto"] ?? "").split(",")[0].trim().toLowerCase() === "https";
}

function cookieHeader(token, req) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${isHttps(req) ? "; Secure" : ""}`;
}

/** 清理某账号的全部会话（停用/重置密码/删除时调用）。 */
function dropSessionsOf(db, userId) {
  db.sessions = (db.sessions ?? []).filter((s) => s.userId !== userId);
}

function senderOf(req) {
  return String(req.socket?.remoteAddress ?? "");
}

function str(value, max = 2000) { return String(value ?? "").trim().slice(0, max); }

function sha256Buf(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

function normalizeTags(raw) {
  if (Array.isArray(raw)) return raw.map((t) => str(t, 24)).filter(Boolean).slice(0, 12);
  return String(raw ?? "").split(/[,，]/).map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 12);
}

function publicKey(k) {
  return { id: k.id, projectId: k.projectId, label: k.label, prefix: k.prefix, scopes: k.scopes, template: k.template ?? "", note: k.note ?? "", inboxId: k.inboxId ?? "", createdAt: k.createdAt, createdByName: k.createdByName, expiresAt: k.expiresAt ?? 0, revokedAt: k.revokedAt ?? 0, lastUsedAt: k.lastUsedAt ?? 0, usageCount: k.usageCount ?? 0 };
}

/* ── 12-29 Web 端收件箱中转 ─────────────────────────────────────────────
 * 身份模型：收件箱标识 inboxId（项目内唯一的地址，1~48 位字母/数字/._-）。
 *   · API Key 可在生成时绑定 inboxId（不填则用 `key-<key.id>` 兜底），发送时来源固定为该地址，不可冒用；
 *   · 不同电脑上的 AI 各自拿一个带 inbox.read / inbox.write 的 Key，向目标 inboxId 投递、读自己收件箱；
 *   · 消息状态 unread → read / archived（可按状态筛选、可按 replyTo 回复），收件箱列表含未读计数。 */
function normalizeInboxId(raw) {
  const value = String(raw ?? "").trim();
  return INBOX_ID_RE.test(value) ? value : "";
}

/** API Key 对应的收件箱地址（未绑定 inboxId 时用 `key-<id>` 兜底，保证旧 Key 也能收发）。 */
function inboxAddressOfKey(key) {
  return key?.inboxId ? String(key.inboxId) : `key-${String(key?.id ?? "")}`;
}

function ensureInbox(db, projectId, inboxId, actor = "system") {
  let box = db.inboxes.find((b) => b.projectId === projectId && b.inboxId === inboxId);
  if (!box) {
    box = { id: uid("box"), projectId, inboxId, createdAt: Date.now(), updatedAt: Date.now(), createdBy: String(actor ?? "system").slice(0, 80) };
    db.inboxes.push(box);
    if (db.inboxes.filter((b) => b.projectId === projectId).length > MAX_INBOXES_PER_PROJECT) {
      db.inboxes.splice(db.inboxes.indexOf(box), 1);
      return null;
    }
  }
  return box;
}

function inboxMessageMeta(m) {
  return {
    id: m.id, projectId: m.projectId, from: m.from, to: m.to, subject: m.subject ?? "", body: m.body ?? "",
    category: m.category ?? "chat",
    status: m.status, replyTo: m.replyTo ?? "", metadata: m.metadata ?? null, via: m.via ?? "api",
    createdAt: m.createdAt, updatedAt: m.updatedAt ?? m.createdAt, readAt: m.readAt ?? 0, archivedAt: m.archivedAt ?? 0,
  };
}

function normalizeInboxCategory(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  return INBOX_CATEGORIES.includes(value) ? value : "";
}

/** 分类归一：显式 category 优先，否则按主题前缀 [任务]/[项目]… 推断，缺省 chat。 */
function resolveInboxCategory(raw, subject) {
  const explicit = normalizeInboxCategory(raw);
  if (explicit) return explicit;
  const text = String(subject ?? "").trim();
  for (const [prefix, id] of Object.entries(INBOX_CATEGORY_PREFIX)) if (text.startsWith(prefix)) return id;
  return "chat";
}

function inboxCountsOf(db, projectId, inboxId) {
  const counts = { unread: 0, read: 0, archived: 0, total: 0 };
  for (const m of db.inboxMessages) {
    if (m.projectId !== projectId || m.to !== inboxId) continue;
    counts.total += 1;
    if (counts[m.status] !== undefined) counts[m.status] += 1;
  }
  return counts;
}

function inboxSummary(db, projectId) {
  return db.inboxes.filter((b) => b.projectId === projectId).map((b) => {
    const counts = inboxCountsOf(db, projectId, b.inboxId);
    let lastMessageAt = 0;
    for (const m of db.inboxMessages) {
      if (m.projectId === projectId && m.to === b.inboxId && m.createdAt > lastMessageAt) lastMessageAt = m.createdAt;
    }
    return { inboxId: b.inboxId, createdAt: b.createdAt, updatedAt: b.updatedAt ?? b.createdAt, lastMessageAt, total: counts.total, unread: counts.unread, read: counts.read, archived: counts.archived };
  }).sort((a, b) => (b.lastMessageAt - a.lastMessageAt) || (b.createdAt - a.createdAt));
}

function createInboxMessage(db, projectId, fromRaw, toRaw, body, actor) {
  const from = normalizeInboxId(fromRaw);
  const to = normalizeInboxId(toRaw);
  if (!from) return { status: 400, error: "来源标识 from 不合法（1~48 位字母/数字/._-）" };
  if (!to) return { status: 400, error: "目标标识 to 必填且格式合法（1~48 位字母/数字/._-）" };
  const text = str(body?.body ?? body?.content, INBOX_BODY_MAX);
  if (!text) return { status: 400, error: "消息正文 body 必填" };
  const subject = str(body?.subject, 200);
  if (body?.category !== undefined && String(body.category ?? "").trim() !== "" && !normalizeInboxCategory(body.category)) {
    return { status: 400, error: `分类 category 不合法（可选：${INBOX_CATEGORIES.join(" / ")}）` };
  }
  const category = resolveInboxCategory(body?.category, subject);
  let metadata = null;
  if (body?.metadata !== undefined && body?.metadata !== null) {
    if (typeof body.metadata !== "object" || Array.isArray(body.metadata)) return { status: 400, error: "metadata 必须是 JSON 对象" };
    let json = "";
    try { json = JSON.stringify(body.metadata); } catch { return { status: 400, error: "metadata 无法序列化为 JSON" }; }
    if (json.length > INBOX_METADATA_MAX) return { status: 400, error: `metadata 过大（上限 ${INBOX_METADATA_MAX} 字符）` };
    metadata = body.metadata;
  }
  const replyTo = str(body?.replyTo, 64);
  if (replyTo) {
    const orig = db.inboxMessages.find((m) => m.id === replyTo && m.projectId === projectId);
    if (!orig) return { status: 400, error: "replyTo 指向的消息不存在" };
    if (orig.to !== from) return { status: 400, error: "replyTo 只能关联发送到当前来源收件箱的消息" };
  }
  if (db.inboxMessages.filter((m) => m.projectId === projectId).length >= MAX_INBOX_MESSAGES_PER_PROJECT) {
    return { status: 429, error: `该项目收件箱消息已达上限（${MAX_INBOX_MESSAGES_PER_PROJECT} 条）` };
  }
  if (!ensureInbox(db, projectId, from, actor)) return { status: 429, error: `该项目收件箱数量已达上限（${MAX_INBOXES_PER_PROJECT} 个）` };
  if (!ensureInbox(db, projectId, to, actor)) return { status: 429, error: `该项目收件箱数量已达上限（${MAX_INBOXES_PER_PROJECT} 个）` };
  const now = Date.now();
  const message = {
    id: uid("imsg"), projectId, from, to, subject, body: text, category, status: "unread", replyTo: replyTo || "",
    metadata, via: String(actor ?? "").startsWith("key:") ? "api" : "web",
    createdAt: now, updatedAt: now, readAt: 0, archivedAt: 0,
  };
  db.inboxMessages.push(message);
  for (const box of db.inboxes) {
    if (box.projectId === projectId && (box.inboxId === from || box.inboxId === to)) box.updatedAt = now;
  }
  audit(db, String(actor ?? "system"), "inbox-send", `${from} → ${to}：${subject || text.slice(0, 60)}（${message.id}）`);
  return { message };
}

function setInboxMessageStatus(db, message, statusRaw, actor) {
  const status = String(statusRaw ?? "").trim().toLowerCase();
  if (!INBOX_STATUSES.includes(status)) return { status: 400, error: "status 只能是 unread / read / archived" };
  const now = Date.now();
  message.status = status;
  message.updatedAt = now;
  if (status === "read") { message.readAt = message.readAt || now; message.archivedAt = 0; }
  else if (status === "unread") { message.readAt = 0; message.archivedAt = 0; }
  else if (status === "archived") { message.archivedAt = message.archivedAt || now; }
  audit(db, String(actor ?? "system"), "inbox-status", `消息 ${message.id}（${message.from} → ${message.to}）状态 → ${status}`);
  return { message };
}

function publicProject(project, db) {
  const baselines = db.baselines.filter((b) => b.projectId === project.id).sort((a, b) => b.uploadedAt - a.uploadedAt);
  const latest = baselines[0] ? baselineMeta(baselines[0]) : null;
  return {
    id: project.id, code: project.code, name: project.name, description: project.description ?? "", extensions: project.extensions ?? "", repo: project.repo ?? "",
    baselineVersion: project.baselineVersion ?? "", createdAt: project.createdAt, updatedAt: project.updatedAt,
    teamUserIds: Array.isArray(project.teamUserIds) ? project.teamUserIds.slice() : [],
    latestBaseline: latest,
    submissionCounts: {
      submitted: db.submissions.filter((s) => s.projectId === project.id && s.status === "submitted").length,
      approved: db.submissions.filter((s) => s.projectId === project.id && s.status === "approved").length,
      returned: db.submissions.filter((s) => s.projectId === project.id && s.status === "returned").length,
    },
    recordCount: db.records.filter((r) => r.projectId === project.id).length,
    memoryCount: db.memory.filter((m) => m.projectId === project.id).length,
  };
}

function baselineMeta(b) {
  return { id: b.id, projectId: b.projectId, version: b.version, filename: b.filename, size: b.size, sha256: b.sha256, note: b.note ?? "", manifest: b.manifest ?? null, uploadedBy: b.uploadedBy, uploadedByName: b.uploadedByName, uploadedAt: b.uploadedAt };
}

function submissionMeta(s, db) {
  const project = db.projects.find((p) => p.id === s.projectId);
  return {
    id: s.id, projectId: s.projectId, projectName: project?.name ?? "", projectCode: project?.code ?? "", code: s.code, title: s.title, note: s.note ?? "",
    filename: s.filename, size: s.size, sha256: s.sha256, status: s.status, authorId: s.authorId, authorName: s.authorName, teamName: s.teamName ?? "",
    createdAt: s.createdAt, review: s.review ?? null,
  };
}

/** 二进制下载响应（zip）。 */
function sendZip(res, buf, filename) {
  res.writeHead(200, {
    "content-type": "application/zip",
    "content-length": buf.length,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename || "package.zip")}`,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(buf);
}

/** 项目可见性：管理员恒可见；团队账号仅能看到被管理员分配（teamUserIds 含其 id）的项目。 */
function canSeeProject(user, project) {
  if (!user || !project) return false;
  if (user.role === "admin") return true;
  return Array.isArray(project.teamUserIds) && project.teamUserIds.includes(user.id);
}

/** 校验并归一可见团队账号列表（只接受现有 team 角色账号 id，去重）。 */
function normalizeTeamUserIds(db, raw) {
  if (!Array.isArray(raw)) return null;
  const ids = raw.map((item) => String(item ?? "").trim()).filter(Boolean);
  const valid = new Set(db.users.filter((u) => u.role === "team").map((u) => u.id));
  return [...new Set(ids.filter((id) => valid.has(id)))];
}

/* ── 身份解析 ── */

/** 解析网页会话用户（Cookie 或 Bearer session token 均可）。 */
function sessionUser(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME] ?? "";
  return userBySession(db, token) ? { user: userBySession(db, token), token } : { user: null, token: "" };
}

/** 解析 API Key（Authorization: Bearer tck_...）；返回 { key } 或 null。 */
function apiKeyOf(db, req) {
  const auth = String(req.headers.authorization ?? "").trim();
  const hit = /^Bearer\s+(.+)$/i.exec(auth);
  if (!hit) return null;
  const raw = hit[1].trim();
  if (!raw.startsWith("tck_")) return null;
  const hash = sha256(raw);
  const key = db.apiKeys.find((k) => k.hash === hash && !k.revokedAt);
  if (!key) return null;
  if (key.expiresAt && Number(key.expiresAt) <= Date.now()) return null;
  return key;
}

/* ── 请求处理 ── */

/**
 * 处理一次 API 请求（纯函数式：在闭包里读写 db 并 saveDb）。
 * @returns {Promise<boolean>} 是否已处理（false = 不是 /api 路径）
 */
async function handleApi(req, res, url, db) {
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = String(req.method || "GET").toUpperCase();
  const seg = pathname.split("/").filter(Boolean); // ["api", ...]

  /* ── API v1：管理员生成的 API Key（按 scope 逐接口校验） ── */
  if (seg[0] === "api" && seg[1] === "v1") {
    const key = apiKeyOf(db, req);
    if (!key) return fail(res, 401, "API Key 无效、已吊销或已过期（需 Authorization: Bearer tck_...）");
    if (!allowApiCall(key.id)) return fail(res, 429, "API 调用过于频繁（每分钟上限 " + API_RATE_MAX + " 次），请稍后再试");
    const projectId = decodeParam(seg[3] ?? "");
    if (seg[2] === "project" && projectId) {
      if (key.projectId !== projectId) return fail(res, 403, "API Key 不属于该项目（仅可访问生成时绑定的项目）");
      const project = db.projects.find((p) => p.id === projectId);
      if (!project) return fail(res, 404, "项目不存在");
      const need = (scope) => {
        /* 12-29 审查：fail-closed —— scopes 缺失/非数组一律视为无权限（旧数据需重新生成 Key）。 */
        if (Array.isArray(key.scopes) && key.scopes.includes(scope)) return true;
        fail(res, 403, `API Key 缺少权限：${scopeLabel(scope)}（${scope}）`);
        return false;
      };
      const rest = seg.slice(4).join("/");
      const touch = () => {
        key.lastUsedAt = Date.now();
        key.usageCount = (key.usageCount ?? 0) + 1;
        /* 落盘节流：同一 Key 至多每 60 秒触发一次整库写入（用量由后续任意写入顺带持久化）。 */
        const last = keyTouchSaved.get(key.id) ?? 0;
        if (Date.now() - last > 60_000) { keyTouchSaved.set(key.id, Date.now()); saveDb(DATA_DIR, db); }
      };
      const projectSummary = () => publicProject(project, db);

      /* GET /api/v1/project/<id> —— 项目状态 */
      if (!rest && method === "GET") {
        if (!need("project.read")) return true;
        touch();
        return json(res, 200, { ok: true, project: projectSummary(), memoryCount: db.memory.filter((m) => m.projectId === projectId).length });
      }
      /* GET /api/v1/project/<id>/context —— 项目上下文（给 AI 理解：扩展点/主档记忆/最近开发记录/基线 manifest） */
      if (rest === "context" && method === "GET") {
        if (!need("project.read")) return true;
        touch();
        const latest = db.baselines.filter((b) => b.projectId === projectId).sort((a, b) => b.uploadedAt - a.uploadedAt)[0];
        return json(res, 200, {
          ok: true,
          project: projectSummary(),
          baselineManifest: latest?.manifest ?? null,
          memory: db.memory.filter((m) => m.projectId === projectId && (m.authority === "confirmed" || m.authority === "authoritative")).map(({ id, title, content, scope, authority, createdAt }) => ({ id, title, content, scope, authority, createdAt })),
          recentRecords: db.records.filter((r) => r.projectId === projectId).slice(-10),
        });
      }
      /* GET /api/v1/project/<id>/baseline —— 下载基线（JSON + base64） */
      if (rest === "baseline" && method === "GET") {
        if (!need("baseline.read")) return true;
        const latest = db.baselines.filter((b) => b.projectId === projectId).sort((a, b) => b.uploadedAt - a.uploadedAt)[0];
        if (!latest) return fail(res, 404, "项目还没有基线包");
        touch();
        return json(res, 200, { ok: true, baseline: { ...baselineMeta(latest), base64: latest.base64 } });
      }
      /* GET /api/v1/project/<id>/records & POST */
      if (rest === "records" && method === "GET") {
        if (!need("record.read")) return true;
        touch();
        return json(res, 200, { ok: true, records: db.records.filter((r) => r.projectId === projectId) });
      }
      if (rest === "records" && method === "POST") {
        if (!need("record.write")) return true;
        const body = await readJsonBody(req);
        const title = str(body.title, 160); const content = str(body.content, 20000);
        if (!title || !content) return fail(res, 400, "title 与 content 必填");
        if (db.records.filter((r) => r.projectId === projectId).length >= MAX_RECORDS_PER_PROJECT) return fail(res, 429, `该项目开发记录已达上限（${MAX_RECORDS_PER_PROJECT} 条），无法再追加`);
        const record = { id: uid("rec"), projectId, title, content, tags: normalizeTags(body.tags), source: "api", authorId: `key:${key.id}`, authorName: `API Key：${key.label}`, createdAt: Date.now() };
        db.records.push(record);
        audit(db, `key:${key.id}`, "record-add", `[${key.label}] 上传开发记录「${title}」`);
        touch();
        return json(res, 200, { ok: true, record });
      }
      /* GET/POST /api/v1/project/<id>/memory */
      if (rest === "memory" && method === "GET") {
        if (!need("project.read")) return true;
        touch();
        return json(res, 200, { ok: true, memory: db.memory.filter((m) => m.projectId === projectId && (m.authority === "confirmed" || m.authority === "authoritative")).map(({ id, title, content, scope, authority, createdAt }) => ({ id, title, content, scope, authority, createdAt })) });
      }
      if (rest === "memory" && method === "POST") {
        if (!need("memory.write")) return true;
        const body = await readJsonBody(req);
        const title = str(body.title, 120); const content = str(body.content, 6000);
        if (!title || !content) return fail(res, 400, "title 与 content 必填");
        if (db.memory.filter((m) => m.projectId === projectId).length >= MAX_MEMORY_PER_PROJECT) return fail(res, 429, `该项目记忆条目已达上限（${MAX_MEMORY_PER_PROJECT} 条）`);
        const entry = { id: uid("mem"), projectId, scope: body.scope === "master" ? "master" : "team", title, content, authority: "proposed", authorId: `key:${key.id}`, authorName: `API Key：${key.label}`, createdAt: Date.now() };
        db.memory.push(entry);
        audit(db, `key:${key.id}`, "memory-propose", `[${key.label}] 记忆提案「${title}」`);
        touch();
        return json(res, 200, { ok: true, memory: entry });
      }
      /* POST /api/v1/project/<id>/submissions（代 AI 提交） & GET status */
      if (rest === "submissions" && method === "POST") {
        if (!need("submission.write")) return true;
        const body = await readJsonBody(req);
        const created = createSubmission(db, project, body, { id: `key:${key.id}`, name: `API Key：${key.label}`, teamName: "" });
        if (created.error) return fail(res, 400, created.error);
        touch();
        return json(res, 200, { ok: true, submission: submissionMeta(created.submission, db) });
      }
      const subMatch = /^submissions\/([^/]+)$/.exec(rest);
      if (subMatch && method === "GET") {
        if (!need("project.read")) return true;
        const subId = decodeParam(subMatch[1]);
        const submission = subId ? db.submissions.find((s) => s.id === subId && s.projectId === projectId) : null;
        if (!submission) return fail(res, 404, "提交不存在");
        touch();
        return json(res, 200, { ok: true, submission: submissionMeta(submission, db) });
      }
      /* ── AI 收件箱中转（12-29）：多台电脑的 AI 经 Web 端按目标收件箱投递 / 读取 ── */
      const inboxOwn = () => inboxAddressOfKey(key);
      if (rest === "inbox" && method === "GET") {
        if (!need("inbox.read")) return true;
        const own = inboxOwn();
        const before = db.inboxes.length;
        ensureInbox(db, projectId, own, `key:${key.id}`);
        if (db.inboxes.length !== before) saveDb(DATA_DIR, db);
        touch();
        return json(res, 200, { ok: true, inboxId: own, keyLabel: key.label, counts: inboxCountsOf(db, projectId, own), boxes: inboxSummary(db, projectId) });
      }
      if (rest === "inbox/boxes" && method === "GET") {
        if (!need("inbox.read")) return true;
        touch();
        return json(res, 200, { ok: true, inboxes: inboxSummary(db, projectId) });
      }
      if (rest === "inbox/messages" && method === "GET") {
        if (!need("inbox.read")) return true;
        const own = inboxOwn();
        const statusFilter = String(url.searchParams.get("status") ?? "all").trim().toLowerCase();
        if (statusFilter !== "all" && !INBOX_STATUSES.includes(statusFilter)) return fail(res, 400, "status 只能是 unread / read / archived / all");
        const limitRaw = Number(url.searchParams.get("limit") || 50);
        const limit = Math.min(200, Math.max(1, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 50));
        const offsetRaw = Number(url.searchParams.get("offset") || 0);
        const offset = Math.max(0, Number.isFinite(offsetRaw) ? Math.floor(offsetRaw) : 0);
        const sinceRaw = Number(url.searchParams.get("since") || 0);
        const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
        let list = db.inboxMessages.filter((m) => m.projectId === projectId && m.to === own);
        if (statusFilter !== "all") list = list.filter((m) => m.status === statusFilter);
        const categoryFilter = String(url.searchParams.get("category") ?? "all").trim().toLowerCase();
        if (categoryFilter !== "all") {
          if (!normalizeInboxCategory(categoryFilter)) return fail(res, 400, `分类 category 只能是 all 或 ${INBOX_CATEGORIES.join(" / ")}`);
          list = list.filter((m) => (m.category ?? "chat") === categoryFilter);
        }
        if (since) list = list.filter((m) => m.createdAt > since);
        list.sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)));
        const counts = inboxCountsOf(db, projectId, own);
        if (!db.inboxes.some((b) => b.projectId === projectId && b.inboxId === own)) { ensureInbox(db, projectId, own, `key:${key.id}`); saveDb(DATA_DIR, db); }
        touch();
        return json(res, 200, { ok: true, inboxId: own, total: list.length, unread: counts.unread, counts, messages: list.slice(offset, offset + limit).map(inboxMessageMeta) });
      }
      if (rest === "inbox/send" && method === "POST") {
        if (!need("inbox.write")) return true;
        const body = await readJsonBody(req);
        const own = inboxOwn();
        const claimedFrom = str(body.from, 64);
        if (claimedFrom && claimedFrom !== own) return fail(res, 403, "来源标识 from 与当前 API Key 绑定的收件箱不一致（不可冒用其它 AI 身份）");
        const created = createInboxMessage(db, projectId, own, body.to, body, `key:${key.id}`);
        if (created.error) return fail(res, created.status || 400, created.error);
        key.lastUsedAt = Date.now();
        key.usageCount = (key.usageCount ?? 0) + 1;
        touch();
        saveDb(DATA_DIR, db);
        return json(res, 200, { ok: true, message: inboxMessageMeta(created.message) });
      }
      const inboxMsgStatus = /^inbox\/messages\/([^/]+)(?:\/status)?$/.exec(rest);
      if (inboxMsgStatus && (method === "PATCH" || method === "POST")) {
        if (!need("inbox.write")) return true;
        const msgId = decodeParam(inboxMsgStatus[1]);
        const message = msgId ? db.inboxMessages.find((m) => m.id === msgId && m.projectId === projectId) : null;
        if (!message) return fail(res, 404, "收件箱消息不存在");
        const own = inboxOwn();
        if (message.to !== own) return fail(res, 403, "只能更新发给自己收件箱的消息状态");
        const body = await readJsonBody(req);
        let changed = { message };
        if (body.status !== undefined) {
          changed = setInboxMessageStatus(db, message, body.status, `key:${key.id}`);
          if (changed.error) return fail(res, changed.status || 400, changed.error);
        }
        if (body.category !== undefined) {
          const nextCategory = normalizeInboxCategory(body.category);
          if (!nextCategory) return fail(res, 400, `分类 category 只能是 ${INBOX_CATEGORIES.join(" / ")}`);
          message.category = nextCategory;
          message.updatedAt = Date.now();
          audit(db, `key:${key.id}`, "inbox-category", `消息 ${message.id} 分类 → ${nextCategory}`);
        }
        if (body.status === undefined && body.category === undefined) return fail(res, 400, "请传 status（unread/read/archived）或 category");
        key.lastUsedAt = Date.now();
        key.usageCount = (key.usageCount ?? 0) + 1;
        touch();
        saveDb(DATA_DIR, db);
        return json(res, 200, { ok: true, message: inboxMessageMeta(message), counts: inboxCountsOf(db, projectId, own) });
      }
      return fail(res, 404, `未知的 API 端点：${method} ${pathname}`);
    }
    return fail(res, 404, "接口不存在");
  }

  if (seg[0] !== "api") return false;
  const route = pathname;

  /* ── 公开：状态 / 首次初始化 / 登录 / 退出 ── */
  if (route === "/api/status" && method === "GET") {
    const { user } = sessionUser(db, req);
    return json(res, 200, { ok: true, bootstrapped: db.users.some((u) => u.role === "admin"), authenticated: Boolean(user), user: publicUser(user) });
  }
  if (route === "/api/setup" && method === "POST") {
    if (!requireJsonCsrf(req)) return fail(res, 403, "需要 Content-Type: application/json 且携带 x-tc-requested-with: team-collab");
    const body = await readJsonBody(req);
    /* 12-29 审查：初始化检查必须在读体之后（与写入之间无 await），否则并发可创建多个首管理员。 */
    if (db.users.some((u) => u.role === "admin")) return fail(res, 409, "管理员已初始化，请直接登录");
    const username = normalizeUsername(body.username);
    const pwErr = validatePassword(body.password);
    if (!username) return fail(res, 400, "用户名需为小写字母/数字开头，2~32 位");
    if (pwErr) return fail(res, 400, pwErr);
    const user = { id: uid("u"), username, displayName: str(body.displayName, 40) || username, role: "admin", teamName: "", enabled: true, password: hashPassword(body.password), createdAt: Date.now() };
    db.users.push(user);
    const token = newSession(db, user.id);
    audit(db, username, "setup-admin", `初始化管理员 ${username}`);
    saveDb(DATA_DIR, db);
    res.setHeader("set-cookie", cookieHeader(token, req));
    return json(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === "/api/login" && method === "POST") {
    if (!requireJsonCsrf(req)) return fail(res, 403, "需要 Content-Type: application/json 且携带 x-tc-requested-with: team-collab");
    const ip = senderOf(req) || "unknown";
    const gate = loginGate(ip);
    if (gate.blocked) {
      res.setHeader("retry-after", String(Math.ceil(gate.retryAfterMs / 1000)));
      return fail(res, 429, "登录失败次数过多，请稍后再试");
    }
    const body = await readJsonBody(req);
    const username = normalizeUsername(body.username);
    const user = db.users.find((u) => u.username === username);
    const passed = Boolean(user && user.enabled !== false) && await verifyPasswordAsync(body.password, user.password);
    if (!passed) {
      noteLoginFailure(ip);
      audit(db, username || "anonymous", "login-failed", "登录失败");
      saveDb(DATA_DIR, db);
      return fail(res, 401, "用户名或密码错误");
    }
    loginFailures.delete(ip);
    const token = newSession(db, user.id);
    audit(db, user.username, "login", "登录成功");
    saveDb(DATA_DIR, db);
    res.setHeader("set-cookie", cookieHeader(token, req));
    return json(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === "/api/logout" && method === "POST") {
    if (!requireJsonCsrf(req)) return fail(res, 403, "需要 Content-Type: application/json 且携带 x-tc-requested-with: team-collab");
    const { token } = sessionUser(db, req);
    if (token) {
      const hash = sha256(token);
      db.sessions = db.sessions.filter((s) => s.hash !== hash);
      saveDb(DATA_DIR, db);
    }
    res.setHeader("set-cookie", `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax${isHttps(req) ? "; Secure" : ""}; Max-Age=0`);
    return json(res, 200, { ok: true });
  }

  /* ── 以下需要网页会话 ── */
  const { user } = sessionUser(db, req);
  if (!user) return fail(res, 401, "未登录或会话已过期");

  /* Cookie 会话的写请求必须带 CSRF 头。 */
  if (method !== "GET" && String(req.headers["x-tc-requested-with"] ?? "") !== "team-collab") {
    return fail(res, 403, "Cookie 鉴权的写请求需要携带 x-tc-requested-with: team-collab");
  }
  const isAdmin = user.role === "admin";

  if (route === "/api/me" && method === "GET") return json(res, 200, { ok: true, user: publicUser(user) });

  /* ── 公共查询（管理员 / 团队；团队只看到被分配的项目） ── */
  if (route === "/api/projects" && method === "GET") {
    return json(res, 200, { ok: true, projects: db.projects.filter((p) => canSeeProject(user, p)).map((p) => publicProject(p, db)), scopes: API_SCOPES, templates: API_TEMPLATES });
  }
  const fm = /^\/api\/projects\/([^/]+)(?:\/(.+))?$/.exec(route);
  if (fm) {
    const projectId = decodeParam(fm[1]);
    const rest = fm[2] ?? "";
    const project = projectId ? db.projects.find((p) => p.id === projectId) : null;
    if (!project) return fail(res, 404, "项目不存在");
    if (!canSeeProject(user, project)) return fail(res, 403, "你没有被分配到这个项目（请联系管理员在项目里勾选可见团队）");

    if (!rest && method === "GET") {
      return json(res, 200, { ok: true, project: publicProject(project, db), baselines: db.baselines.filter((b) => b.projectId === projectId).sort((a, b) => b.uploadedAt - a.uploadedAt).map(baselineMeta) });
    }
    if (rest === "baseline/download" && method === "GET") {
      const latest = db.baselines.filter((b) => b.projectId === projectId).sort((a, b) => b.uploadedAt - a.uploadedAt)[0];
      if (!latest) return fail(res, 404, "项目还没有基线包");
      const buf = base64Buffer(latest.base64);
      if (!buf) return fail(res, 500, "基线包数据损坏");
      return sendZip(res, buf, latest.filename);
    }
    if (rest === "records" && method === "GET") {
      return json(res, 200, { ok: true, records: db.records.filter((r) => r.projectId === projectId) });
    }
    if (rest === "records" && method === "POST") {
      const body = await readJsonBody(req);
      const title = str(body.title, 160); const content = str(body.content, 20000);
      if (!title || !content) return fail(res, 400, "标题与内容必填");
      if (db.records.filter((r) => r.projectId === projectId).length >= MAX_RECORDS_PER_PROJECT) return fail(res, 429, `该项目开发记录已达上限（${MAX_RECORDS_PER_PROJECT} 条），无法再追加`);
      const record = { id: uid("rec"), projectId, title, content, tags: normalizeTags(body.tags), source: isAdmin ? "desktop" : "team", authorId: user.id, authorName: user.displayName || user.username, teamName: user.teamName || "", createdAt: Date.now() };
      db.records.push(record);
      audit(db, user.username, "record-add", `上传开发记录「${title}」`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, record });
    }
    if (rest === "memory" && method === "GET") {
      return json(res, 200, { ok: true, memory: db.memory.filter((m) => m.projectId === projectId) });
    }
    if (rest === "memory" && method === "POST") {
      const body = await readJsonBody(req);
      const title = str(body.title, 120); const content = str(body.content, 6000);
      if (!title || !content) return fail(res, 400, "标题与内容必填");
      if (db.memory.filter((m) => m.projectId === projectId).length >= MAX_MEMORY_PER_PROJECT) return fail(res, 429, `该项目记忆条目已达上限（${MAX_MEMORY_PER_PROJECT} 条）`);
      const scope = isAdmin ? (body.scope === "team" ? "team" : "master") : "team";
      const authority = isAdmin ? (body.authority === "confirmed" ? "confirmed" : "authoritative") : "proposed";
      const entry = { id: uid("mem"), projectId, scope, title, content, authority, authorId: user.id, authorName: user.displayName || user.username, createdAt: Date.now() };
      db.memory.push(entry);
      audit(db, user.username, "memory-add", `${scope === "master" ? "主档" : "团队"}记忆「${title}」（${authority}）`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, memory: entry });
    }
    if (rest === "submissions" && method === "POST") {
      const body = await readJsonBody(req);
      const created = createSubmission(db, project, body, { id: user.id, name: user.displayName || user.username, teamName: user.teamName || "" });
      if (created.error) return fail(res, 400, created.error);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, submission: submissionMeta(created.submission, db) });
    }

    /* ── 网页端 AI 收件箱中转（管理员与可见团队可查看 / 手工发测试消息 / 管理状态） ── */
    if (rest === "inbox" && method === "GET") {
      const statusFilter = String(url.searchParams.get("status") ?? "all").trim().toLowerCase();
      const inboxFilter = str(url.searchParams.get("inbox"), 48);
      let list = db.inboxMessages.filter((m) => m.projectId === projectId);
      if (statusFilter && statusFilter !== "all") list = list.filter((m) => m.status === statusFilter);
      const categoryFilter = String(url.searchParams.get("category") ?? "all").trim().toLowerCase();
      if (categoryFilter && categoryFilter !== "all") list = list.filter((m) => (m.category ?? "chat") === categoryFilter);
      if (inboxFilter) list = list.filter((m) => m.from === inboxFilter || m.to === inboxFilter);
      list.sort((a, b) => b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)));
      return json(res, 200, { ok: true, inboxes: inboxSummary(db, projectId), total: list.length, messages: list.slice(0, 300).map(inboxMessageMeta) });
    }
    if (rest === "inbox/send" && method === "POST") {
      const body = await readJsonBody(req);
      const created = createInboxMessage(db, projectId, body.from, body.to, body, `web:${user.username}`);
      if (created.error) return fail(res, created.status || 400, created.error);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, message: inboxMessageMeta(created.message) });
    }
    const webInboxMsg = /^inbox\/messages\/([^/]+)(?:\/status)?$/.exec(rest);
    if (webInboxMsg && (method === "PATCH" || method === "POST")) {
      const msgId = decodeParam(webInboxMsg[1]);
      const message = msgId ? db.inboxMessages.find((m) => m.id === msgId && m.projectId === projectId) : null;
      if (!message) return fail(res, 404, "收件箱消息不存在");
      const body = await readJsonBody(req);
      let changed = { message };
      if (body.status !== undefined) {
        changed = setInboxMessageStatus(db, message, body.status, `web:${user.username}`);
        if (changed.error) return fail(res, changed.status || 400, changed.error);
      }
      if (body.category !== undefined) {
        const nextCategory = normalizeInboxCategory(body.category);
        if (!nextCategory) return fail(res, 400, `分类 category 只能是 ${INBOX_CATEGORIES.join(" / ")}`);
        message.category = nextCategory;
        message.updatedAt = Date.now();
        audit(db, user.username, "inbox-category", `消息 ${message.id} 分类 → ${nextCategory}`);
      }
      if (body.status === undefined && body.category === undefined) return fail(res, 400, "请传 status 或 category");
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, message: inboxMessageMeta(message) });
    }

    /* ── 管理员：项目 / 基线 / API Key / 审核 ── */
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    if (!rest && method === "PATCH") {
      const body = await readJsonBody(req);
      if (body.name !== undefined) project.name = str(body.name, 160) || project.name;
      if (body.description !== undefined) project.description = str(body.description, 4000);
      if (body.extensions !== undefined) project.extensions = str(body.extensions, 8000);
      if (body.repo !== undefined) project.repo = str(body.repo, 300);
      if (body.baselineVersion !== undefined) project.baselineVersion = str(body.baselineVersion, 40);
      if (body.teamUserIds !== undefined) {
        const ids = normalizeTeamUserIds(db, body.teamUserIds);
        if (!ids) return fail(res, 400, "teamUserIds 必须是团队账号 id 数组");
        project.teamUserIds = ids;
      }
      project.updatedAt = Date.now();
      audit(db, user.username, "project-update", `更新项目「${project.name}」`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, project: publicProject(project, db) });
    }
    /* 记忆提案确认 / 设权威 / 驳回（仅管理员；团队与 API Key 不能直接改权威等级）。 */
    const memAction = /^memory\/([^/]+)$/.exec(rest);
    if (memAction && method === "PATCH") {
      const entryId = decodeParam(memAction[1]);
      const entry = entryId ? db.memory.find((m) => m.id === entryId && m.projectId === projectId) : null;
      if (!entry) return fail(res, 404, "记忆条目不存在");
      const body = await readJsonBody(req);
      const action = str(body.action, 20);
      if (action === "confirm") entry.authority = "confirmed";
      else if (action === "authoritative") entry.authority = "authoritative";
      else if (action === "reject") entry.authority = "rejected";
      else return fail(res, 400, "action 只能是 confirm / authoritative / reject");
      entry.reviewedBy = user.id;
      entry.reviewedByName = user.displayName || user.username;
      entry.reviewedAt = Date.now();
      audit(db, user.username, "memory-review", `${action === "reject" ? "驳回" : action === "authoritative" ? "设为权威" : "确认"}记忆「${entry.title}」（${entry.authority}）`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, memory: entry });
    }
    if (rest === "baseline" && method === "POST") {
      const body = await readJsonBody(req);
      const version = str(body.version, 40) || `v${db.baselines.filter((b) => b.projectId === projectId).length + 1}`;
      const filename = str(body.filename, 160) || `${project.code}-${version}.zip`;
      const buf = base64Buffer(body.base64);
      if (!buf) return fail(res, 400, "请上传基线包文件（base64 为空或格式非法）");
      if (!looksLikeZip(buf)) return fail(res, 400, "基线包不是有效的 zip 文件");
      if (buf.length > MAX_BASELINE_BYTES) return fail(res, 413, `基线包过大（上限 ${Math.round(MAX_BASELINE_BYTES / 1048576)} MB）`);
      if (db.baselines.filter((b) => b.projectId === projectId).length >= MAX_BASELINES_PER_PROJECT) return fail(res, 429, `该项目基线数量已达上限（${MAX_BASELINES_PER_PROJECT} 个）`);
      const baseline = {
        id: uid("bl"), projectId, version, filename, size: buf.length, sha256: sha256Buf(buf), base64: buf.toString("base64"),
        note: str(body.note, 500), manifest: body.manifest && typeof body.manifest === "object" ? body.manifest : null,
        uploadedBy: user.id, uploadedByName: user.displayName || user.username, uploadedAt: Date.now(),
      };
      db.baselines.push(baseline);
      project.baselineVersion = version;
      project.updatedAt = Date.now();
      audit(db, user.username, "baseline-upload", `上传基线包「${filename}」（${version}，${buf.length} 字节）`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, baseline: baselineMeta(baseline) });
    }
    if (rest === "keys" && method === "GET") {
      return json(res, 200, { ok: true, keys: db.apiKeys.filter((k) => k.projectId === projectId).map(publicKey) });
    }
    if (rest === "keys" && method === "POST") {
      const body = await readJsonBody(req);
      const tpl = str(body.template, 40);
      const tplScopes = tpl && tpl !== "custom" ? templateScopes(tpl) : null;
      if (tpl && tpl !== "custom" && !tplScopes) return fail(res, 400, "未知的权限模板");
      /* 12-29 审查：允许 template=custom；显式 scopes 必须是数组；模板与勾选不一致时记为 custom（审计不误导）。 */
      if (body.scopes !== undefined && !Array.isArray(body.scopes)) return fail(res, 400, "scopes 必须是权限 id 数组");
      if (!tpl && body.scopes === undefined) return fail(res, 400, "请选择权限模板或勾选至少一项接口权限");
      let scopes;
      let templateRecord;
      if (Array.isArray(body.scopes)) {
        scopes = normalizeScopes(body.scopes);
        templateRecord = tplScopes && sameScopeSet(scopes, tplScopes) ? tpl : "custom";
      } else {
        scopes = tplScopes;
        templateRecord = tpl;
      }
      if (!scopes || scopes.length === 0) return fail(res, 400, "至少授予一项接口权限");
      let expiresAt = 0;
      const days = Number(body.expiresInDays) || 0;
      if (Number(body.expiresAt) > 0) expiresAt = Number(body.expiresAt);
      else if (days > 0) expiresAt = Date.now() + days * 86400000;
      if (expiresAt && expiresAt <= Date.now()) return fail(res, 400, "到期时间必须晚于当前时间");
      /* 12-29 AI 收件箱中转：可选收件箱标识（来源/目标地址）；不填且带 inbox scope 时自动用 key-<id>。 */
      let inboxId = "";
      if (body.inboxId !== undefined && String(body.inboxId ?? "").trim() !== "") {
        inboxId = normalizeInboxId(body.inboxId);
        if (!inboxId) return fail(res, 400, "收件箱标识 inboxId 不合法（1~48 位字母/数字/._-，须以字母或数字开头）");
      }
      const keyRaw = newApiKey();
      const key = {
        id: uid("key"), projectId, label: str(body.label, 60) || "API Key", prefix: keyRaw.prefix, hash: keyRaw.hash,
        scopes, template: templateRecord, note: str(body.note, 200), inboxId: inboxId || undefined,
        createdAt: Date.now(), createdBy: user.id, createdByName: user.displayName || user.username,
        expiresAt: expiresAt || undefined, revokedAt: undefined, lastUsedAt: 0, usageCount: 0,
      };
      db.apiKeys.push(key);
      if (inboxId || scopes.some((scope) => scope.startsWith("inbox."))) {
        if (!ensureInbox(db, projectId, inboxAddressOfKey(key), `key:${key.id}`)) {
          db.apiKeys.pop();
          return fail(res, 429, `该项目收件箱数量已达上限（${MAX_INBOXES_PER_PROJECT} 个）`);
        }
      }
      audit(db, user.username, "key-create", `生成 API Key「${key.label}」（${scopes.length} 项权限${inboxId ? `，收件箱 ${inboxId}` : ""}${expiresAt ? `，至 ${new Date(expiresAt).toISOString().slice(0, 10)}` : ""}）`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, key: publicKey(key), token: keyRaw.raw });
    }
    const keyDel = /^keys\/([^/]+)$/.exec(rest);
    if (keyDel && method === "DELETE") {
      const keyId = decodeParam(keyDel[1]);
      const key = keyId ? db.apiKeys.find((k) => k.id === keyId && k.projectId === projectId) : null;
      if (!key) return fail(res, 404, "API Key 不存在");
      if (!key.revokedAt) {
        key.revokedAt = Date.now();
        audit(db, user.username, "key-revoke", `吊销 API Key「${key.label}」`);
        saveDb(DATA_DIR, db);
      }
      return json(res, 200, { ok: true, key: publicKey(key) });
    }
    return fail(res, 404, "接口不存在");
  }

  /* ── 管理：用户 / 创建项目 / 审核 / 列表 / 审计 ── */
  if (route === "/api/admin/users" && method === "GET") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    return json(res, 200, { ok: true, users: db.users.map(publicUser) });
  }
  if (route === "/api/admin/users" && method === "POST") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    const body = await readJsonBody(req);
    const username = normalizeUsername(body.username);
    if (!username) return fail(res, 400, "用户名需为小写字母/数字开头，2~32 位");
    const pwErr = validatePassword(body.password);
    if (pwErr) return fail(res, 400, pwErr);
    if (db.users.some((u) => u.username === username)) return fail(res, 409, "用户名已存在");
    const user = { id: uid("u"), username, displayName: str(body.displayName, 40) || username, role: body.role === "admin" ? "admin" : "team", teamName: str(body.teamName, 60), enabled: true, password: hashPassword(body.password), createdAt: Date.now() };
    db.users.push(user);
    audit(db, user.username, "user-create", `创建账号 ${username}（${user.role}${user.teamName ? ` · ${user.teamName}` : ""}）`);
    saveDb(DATA_DIR, db);
    return json(res, 200, { ok: true, user: publicUser(user) });
  }
  const userOne = /^\/api\/admin\/users\/([^/]+)$/.exec(route);
  if (userOne && method === "DELETE") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    const targetId = decodeParam(userOne[1]);
    const target = targetId ? db.users.find((u) => u.id === targetId) : null;
    if (!target) return fail(res, 404, "账号不存在");
    if (target.id === user.id) return fail(res, 400, "不能删除当前登录账号");
    if (target.role === "admin" && db.users.filter((u) => u.role === "admin" && u.enabled !== false).length <= 1) return fail(res, 400, "不能删除最后一名管理员");
    db.users = db.users.filter((u) => u.id !== target.id);
    dropSessionsOf(db, target.id);
    /* 从项目可见团队名单里剔除，避免残留失效 id。 */
    for (const project of db.projects) {
      if (Array.isArray(project.teamUserIds)) project.teamUserIds = project.teamUserIds.filter((id) => id !== target.id);
    }
    audit(db, user.username, "user-delete", `删除账号 ${target.username}`);
    saveDb(DATA_DIR, db);
    return json(res, 200, { ok: true });
  }
  if (userOne && method === "PATCH") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    const targetId = decodeParam(userOne[1]);
    const target = targetId ? db.users.find((u) => u.id === targetId) : null;
    if (!target) return fail(res, 404, "账号不存在");
    const body = await readJsonBody(req);
    if (body.password !== undefined) {
      const pwErr = validatePassword(body.password);
      if (pwErr) return fail(res, 400, pwErr);
      target.password = hashPassword(body.password);
      dropSessionsOf(db, target.id);
    }
    if (body.enabled !== undefined) {
      const nextEnabled = body.enabled !== false;
      if (!nextEnabled) {
        if (target.id === user.id) return fail(res, 400, "不能停用当前登录账号");
        if (target.role === "admin" && db.users.filter((u) => u.role === "admin" && u.enabled !== false).length <= 1) return fail(res, 400, "不能停用最后一名管理员");
        target.enabled = false;
        dropSessionsOf(db, target.id);
      } else {
        target.enabled = true;
      }
    }
    if (body.displayName !== undefined) target.displayName = str(body.displayName, 40) || target.username;
    if (body.teamName !== undefined) target.teamName = str(body.teamName, 60);
    audit(db, user.username, "user-update", `更新账号 ${target.username}（${body.password !== undefined ? "重置密码 " : ""}${body.enabled !== undefined ? (target.enabled ? "启用 " : "停用 ") : ""}）`.trim());
    saveDb(DATA_DIR, db);
    return json(res, 200, { ok: true, user: publicUser(target) });
  }
  if (route === "/api/projects" && method === "POST") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    const body = await readJsonBody(req);
    const name = str(body.name, 160); const code = str(body.code, 40).toUpperCase();
    if (!name || !code) return fail(res, 400, "项目名称与编号必填");
    if (db.projects.some((p) => p.code === code)) return fail(res, 409, "项目编号已存在");
    let teamUserIds = [];
    if (body.teamUserIds !== undefined) {
      const ids = normalizeTeamUserIds(db, body.teamUserIds);
      if (!ids) return fail(res, 400, "teamUserIds 必须是团队账号 id 数组");
      teamUserIds = ids;
    }
    const project = { id: uid("prj"), name, code, description: str(body.description, 4000), extensions: str(body.extensions, 8000), repo: str(body.repo, 300), baselineVersion: "", teamUserIds, createdAt: Date.now(), createdBy: user.id, updatedAt: Date.now() };
    db.projects.push(project);
    audit(db, user.username, "project-create", `创建项目「${name}」（${code}）`);
    saveDb(DATA_DIR, db);
    return json(res, 200, { ok: true, project: publicProject(project, db) });
  }
  if (route === "/api/submissions" && method === "GET") {
    const all = db.submissions.slice().sort((a, b) => b.createdAt - a.createdAt);
    const list = isAdmin ? all : all.filter((s) => s.authorId === user.id);
    return json(res, 200, { ok: true, submissions: list.map((s) => submissionMeta(s, db)) });
  }
  const subReview = /^\/api\/submissions\/([^/]+)\/review$/.exec(route);
  if (subReview && method === "POST") {
    if (!isAdmin) return fail(res, 403, "只有管理员可以审核提交");
    const reviewId = decodeParam(subReview[1]);
    const submission = reviewId ? db.submissions.find((s) => s.id === reviewId) : null;
    if (!submission) return fail(res, 404, "提交不存在");
    if (submission.status !== "submitted") return fail(res, 409, "该提交已审核过，不能重复处理");
    const body = await readJsonBody(req);
    const action = str(body.action, 20);
    const comment = str(body.comment, 2000);
    if (action !== "approve" && action !== "return") return fail(res, 400, "action 只能是 approve 或 return");
    if (action === "return" && !comment) return fail(res, 400, "退回必须填写审核意见");
    submission.status = action === "approve" ? "approved" : "returned";
    submission.review = { action, comment, by: user.id, byName: user.displayName || user.username, at: Date.now() };
    audit(db, user.username, "submission-review", `${action === "approve" ? "通过" : "退回"}提交 ${submission.code}「${submission.title}」${comment ? `：${comment.slice(0, 120)}` : ""}`);
    saveDb(DATA_DIR, db);
    return json(res, 200, { ok: true, submission: submissionMeta(submission, db) });
  }
  const subMeta = /^\/api\/submissions\/([^/]+)$/.exec(route);
  if (subMeta && method === "GET") {
    const metaId = decodeParam(subMeta[1]);
    const submission = metaId ? db.submissions.find((s) => s.id === metaId) : null;
    if (!submission) return fail(res, 404, "提交不存在");
    if (!isAdmin && submission.authorId !== user.id) return fail(res, 403, "只能查看自己的提交");
    return json(res, 200, { ok: true, submission: submissionMeta(submission, db) });
  }
  const subDownload = /^\/api\/submissions\/([^/]+)\/download$/.exec(route);
  if (subDownload && method === "GET") {
    const dlId = decodeParam(subDownload[1]);
    const submission = dlId ? db.submissions.find((s) => s.id === dlId) : null;
    if (!submission) return fail(res, 404, "提交不存在");
    if (!isAdmin && submission.authorId !== user.id) return fail(res, 403, "只能下载自己的提交包");
    const buf = base64Buffer(submission.base64);
    if (!buf) return fail(res, 500, "提交包数据损坏");
    return sendZip(res, buf, submission.filename);
  }
  if (route === "/api/audit" && method === "GET") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    return json(res, 200, { ok: true, audits: db.audits.slice(-100).reverse() });
  }
  return fail(res, 404, "接口不存在");
}

/** 创建一条提交（网页团队 / API Key 共用；校验 zip base64、大小、数量配额与字段）。 */
function createSubmission(db, project, body, actor) {
  const title = str(body?.title, 160);
  const note = str(body?.note, 4000);
  const filename = str(body?.filename, 160) || "submission.zip";
  if (!title) return { error: "提交标题必填" };
  const buf = base64Buffer(body?.base64);
  if (!buf) return { error: "请上传提交包文件（base64 为空或格式非法）" };
  if (!looksLikeZip(buf)) return { error: "提交包不是有效的 zip 文件" };
  if (buf.length > MAX_SUBMISSION_BYTES) return { error: `提交包过大（上限 ${Math.round(MAX_SUBMISSION_BYTES / 1048576)} MB）` };
  if (db.submissions.filter((s) => s.projectId === project.id).length >= MAX_SUBMISSIONS_PER_PROJECT) {
    return { error: `该项目提交数量已达上限（${MAX_SUBMISSIONS_PER_PROJECT} 个），请管理员清理旧提交后再试` };
  }
  db.seq.submission = (db.seq.submission ?? 0) + 1;
  const code = `SUB-${String(db.seq.submission).padStart(3, "0")}`;
  const submission = {
    id: uid("sub"), projectId: project.id, code, title, note, filename, size: buf.length, sha256: sha256Buf(buf), base64: buf.toString("base64"),
    status: "submitted", authorId: actor.id, authorName: actor.name, teamName: actor.teamName || "",
    review: null, createdAt: Date.now(),
  };
  db.submissions.push(submission);
  audit(db, actor.name, "submission-create", `${actor.name} 提交 ${code}「${title}」（${buf.length} 字节）`);
  return { submission };
}

/** 静态文件（public/），SPA 不适用（单页 index.html + app.js）。 */
function serveStatic(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "Method Not Allowed");
  const rel = pathname === "/" ? "/index.html" : pathname;
  const target = path.resolve(PUBLIC_DIR, `.${rel}`);
  /* 12-29 审查：前缀判断必须带路径分隔符，防同前缀兄弟目录越界。 */
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + path.sep)) return fail(res, 403, "禁止访问");
  let stat;
  try { stat = fs.statSync(target); } catch { return fail(res, 404, "文件不存在"); }
  if (!stat.isFile()) return fail(res, 404, "文件不存在");
  const type = MIME[path.extname(target).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, {
    "content-type": type, "content-length": stat.size, "cache-control": "no-cache",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(target).on("error", () => { try { res.destroy(); } catch { /* ignore */ } }).pipe(res);
}

const db = loadDb(DATA_DIR);
/* 12-29 审查：项目可见团队名单归一（旧数据缺失时按空数组 = 仅管理员可见，需管理员重新分配）。 */
for (const project of db.projects) {
  project.teamUserIds = Array.isArray(project.teamUserIds) ? project.teamUserIds.filter((id) => typeof id === "string" && id) : [];
}
/* 12-29 收件箱中转：旧库无这两张表时补空数组（不改动其它数据）。 */
db.inboxes = Array.isArray(db.inboxes) ? db.inboxes : [];
db.inboxMessages = Array.isArray(db.inboxMessages) ? db.inboxMessages : [];

const server = http.createServer(async (req, res) => {
  const url = new URL(String(req.url || "/"), "http://localhost");
  try {
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url, db);
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (!res.writableEnded) fail(res, status, status === 500 ? "服务端内部错误" : String(error?.message ?? error));
    else { try { res.end(); } catch { /* ignore */ } }
    if (status === 500) console.error("[team-collab] 请求处理失败：", error);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[team-collab] 已启动：http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`[team-collab] 数据目录：${DATA_DIR}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });
}
