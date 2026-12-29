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
import { hashPassword, newApiKey, newSession, normalizeUsername, publicUser, sha256, userBySession, validatePassword, verifyPassword } from "./lib/auth.mjs";
import { API_SCOPES, API_TEMPLATES, normalizeScopes, scopeLabel, templateScopes } from "./lib/scopes.mjs";
import { audit, base64Buffer, dataDir as resolveDataDir, loadDb, saveDb, uid } from "./lib/store.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const COOKIE_NAME = "tc_session";

const HOST = String(process.env.TEAM_COLLAB_HOST || "127.0.0.1");
const PORT = Number(process.env.TEAM_COLLAB_PORT || 8795);
const DATA_DIR = resolveDataDir();

/* ── 小工具 ── */

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
};

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": Buffer.byteLength(body) });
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
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function cookieHeader(token) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax`;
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
  return { id: k.id, projectId: k.projectId, label: k.label, prefix: k.prefix, scopes: k.scopes, template: k.template ?? "", note: k.note ?? "", createdAt: k.createdAt, createdByName: k.createdByName, expiresAt: k.expiresAt ?? 0, revokedAt: k.revokedAt ?? 0, lastUsedAt: k.lastUsedAt ?? 0, usageCount: k.usageCount ?? 0 };
}

function publicProject(project, db) {
  const baselines = db.baselines.filter((b) => b.projectId === project.id).sort((a, b) => b.uploadedAt - a.uploadedAt);
  const latest = baselines[0] ? baselineMeta(baselines[0]) : null;
  return {
    id: project.id, code: project.code, name: project.name, description: project.description ?? "", extensions: project.extensions ?? "", repo: project.repo ?? "",
    baselineVersion: project.baselineVersion ?? "", createdAt: project.createdAt, updatedAt: project.updatedAt,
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
    const projectId = decodeURIComponent(seg[3] ?? "");
    if (seg[2] === "project" && projectId) {
      if (key.projectId !== projectId) return fail(res, 403, "API Key 不属于该项目（仅可访问生成时绑定的项目）");
      const project = db.projects.find((p) => p.id === projectId);
      if (!project) return fail(res, 404, "项目不存在");
      const need = (scope) => {
        if (!Array.isArray(key.scopes) || key.scopes.includes(scope)) return true;
        fail(res, 403, `API Key 缺少权限：${scopeLabel(scope)}（${scope}）`);
        return false;
      };
      const rest = seg.slice(4).join("/");
      const touch = () => { key.lastUsedAt = Date.now(); key.usageCount = (key.usageCount ?? 0) + 1; saveDb(DATA_DIR, db); };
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
          memory: db.memory.filter((m) => m.projectId === projectId && m.authority !== "proposed").map(({ id, title, content, scope, authority, createdAt }) => ({ id, title, content, scope, authority, createdAt })),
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
        return json(res, 200, { ok: true, memory: db.memory.filter((m) => m.projectId === projectId && m.authority !== "proposed").map(({ id, title, content, scope, authority, createdAt }) => ({ id, title, content, scope, authority, createdAt })) });
      }
      if (rest === "memory" && method === "POST") {
        if (!need("memory.write")) return true;
        const body = await readJsonBody(req);
        const title = str(body.title, 120); const content = str(body.content, 6000);
        if (!title || !content) return fail(res, 400, "title 与 content 必填");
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
        const submission = db.submissions.find((s) => s.id === decodeURIComponent(subMatch[1]) && s.projectId === projectId);
        if (!submission) return fail(res, 404, "提交不存在");
        touch();
        return json(res, 200, { ok: true, submission: submissionMeta(submission, db) });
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
    if (db.users.some((u) => u.role === "admin")) return fail(res, 409, "管理员已初始化，请直接登录");
    const body = await readJsonBody(req);
    const username = normalizeUsername(body.username);
    const pwErr = validatePassword(body.password);
    if (!username) return fail(res, 400, "用户名需为小写字母/数字开头，2~32 位");
    if (pwErr) return fail(res, 400, pwErr);
    const user = { id: uid("u"), username, displayName: str(body.displayName, 40) || username, role: "admin", teamName: "", enabled: true, password: hashPassword(body.password), createdAt: Date.now() };
    db.users.push(user);
    const token = newSession(db, user.id);
    audit(db, username, "setup-admin", `初始化管理员 ${username}`);
    saveDb(DATA_DIR, db);
    res.setHeader("set-cookie", cookieHeader(token));
    return json(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === "/api/login" && method === "POST") {
    const body = await readJsonBody(req);
    const user = db.users.find((u) => u.username === normalizeUsername(body.username));
    if (!user || user.enabled === false || !verifyPassword(body.password, user.password)) {
      audit(db, normalizeUsername(body.username) || "anonymous", "login-failed", "登录失败");
      saveDb(DATA_DIR, db);
      return fail(res, 401, "用户名或密码错误");
    }
    const token = newSession(db, user.id);
    audit(db, user.username, "login", "登录成功");
    saveDb(DATA_DIR, db);
    res.setHeader("set-cookie", cookieHeader(token));
    return json(res, 200, { ok: true, user: publicUser(user) });
  }
  if (route === "/api/logout" && method === "POST") {
    const { token } = sessionUser(db, req);
    if (token) {
      const hash = sha256(token);
      db.sessions = db.sessions.filter((s) => s.hash !== hash);
      saveDb(DATA_DIR, db);
    }
    res.setHeader("set-cookie", `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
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

  /* ── 公共查询（管理员 / 团队） ── */
  if (route === "/api/projects" && method === "GET") {
    return json(res, 200, { ok: true, projects: db.projects.map((p) => publicProject(p, db)), scopes: API_SCOPES, templates: API_TEMPLATES });
  }
  const fm = /^\/api\/projects\/([^/]+)(?:\/(.+))?$/.exec(route);
  if (fm) {
    const projectId = decodeURIComponent(fm[1]);
    const rest = fm[2] ?? "";
    const project = db.projects.find((p) => p.id === projectId);
    if (!project) return fail(res, 404, "项目不存在");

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

    /* ── 管理员：项目 / 基线 / API Key / 审核 ── */
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    if (!rest && method === "PATCH") {
      const body = await readJsonBody(req);
      if (body.name !== undefined) project.name = str(body.name, 160) || project.name;
      if (body.description !== undefined) project.description = str(body.description, 4000);
      if (body.extensions !== undefined) project.extensions = str(body.extensions, 8000);
      if (body.repo !== undefined) project.repo = str(body.repo, 300);
      if (body.baselineVersion !== undefined) project.baselineVersion = str(body.baselineVersion, 40);
      project.updatedAt = Date.now();
      audit(db, user.username, "project-update", `更新项目「${project.name}」`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, project: publicProject(project, db) });
    }
    if (rest === "baseline" && method === "POST") {
      const body = await readJsonBody(req);
      const version = str(body.version, 40) || `v${db.baselines.filter((b) => b.projectId === projectId).length + 1}`;
      const filename = str(body.filename, 160) || `${project.code}-${version}.zip`;
      const buf = base64Buffer(body.base64);
      if (!buf) return fail(res, 400, "请上传基线包文件（base64 为空）");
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
      const tplScopes = tpl ? templateScopes(tpl) : null;
      if (tpl && !tplScopes) return fail(res, 400, "未知的权限模板");
      const scopes = body.scopes !== undefined ? normalizeScopes(body.scopes) : (tplScopes ?? normalizeScopes(undefined));
      if (scopes.length === 0) return fail(res, 400, "至少授予一项接口权限");
      let expiresAt = 0;
      const days = Number(body.expiresInDays) || 0;
      if (Number(body.expiresAt) > 0) expiresAt = Number(body.expiresAt);
      else if (days > 0) expiresAt = Date.now() + days * 86400000;
      if (expiresAt && expiresAt <= Date.now()) return fail(res, 400, "到期时间必须晚于当前时间");
      const keyRaw = newApiKey();
      const key = {
        id: uid("key"), projectId, label: str(body.label, 60) || "API Key", prefix: keyRaw.prefix, hash: keyRaw.hash,
        scopes, template: tplScopes ? tpl : "custom", note: str(body.note, 200), createdAt: Date.now(), createdBy: user.id, createdByName: user.displayName || user.username,
        expiresAt: expiresAt || undefined, revokedAt: undefined, lastUsedAt: 0, usageCount: 0,
      };
      db.apiKeys.push(key);
      audit(db, user.username, "key-create", `生成 API Key「${key.label}」（${scopes.length} 项权限${expiresAt ? `，至 ${new Date(expiresAt).toISOString().slice(0, 10)}` : ""}）`);
      saveDb(DATA_DIR, db);
      return json(res, 200, { ok: true, key: publicKey(key), token: keyRaw.raw });
    }
    const keyDel = /^keys\/([^/]+)$/.exec(rest);
    if (keyDel && method === "DELETE") {
      const key = db.apiKeys.find((k) => k.id === decodeURIComponent(keyDel[1]) && k.projectId === projectId);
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
  const userDel = /^\/api\/admin\/users\/([^/]+)$/.exec(route);
  if (userDel && method === "DELETE") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    const target = db.users.find((u) => u.id === decodeURIComponent(userDel[1]));
    if (!target) return fail(res, 404, "账号不存在");
    if (target.id === user.id) return fail(res, 400, "不能删除当前登录账号");
    if (target.role === "admin" && db.users.filter((u) => u.role === "admin" && u.enabled !== false).length <= 1) return fail(res, 400, "不能删除最后一名管理员");
    db.users = db.users.filter((u) => u.id !== target.id);
    db.sessions = db.sessions.filter((s) => s.userId !== target.id);
    audit(db, user.username, "user-delete", `删除账号 ${target.username}`);
    saveDb(DATA_DIR, db);
    return json(res, 200, { ok: true });
  }
  if (route === "/api/projects" && method === "POST") {
    if (!isAdmin) return fail(res, 403, "需要管理员权限");
    const body = await readJsonBody(req);
    const name = str(body.name, 160); const code = str(body.code, 40).toUpperCase();
    if (!name || !code) return fail(res, 400, "项目名称与编号必填");
    if (db.projects.some((p) => p.code === code)) return fail(res, 409, "项目编号已存在");
    const project = { id: uid("prj"), name, code, description: str(body.description, 4000), extensions: str(body.extensions, 8000), repo: str(body.repo, 300), baselineVersion: "", createdAt: Date.now(), createdBy: user.id, updatedAt: Date.now() };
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
    const submission = db.submissions.find((s) => s.id === decodeURIComponent(subReview[1]));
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
    const submission = db.submissions.find((s) => s.id === decodeURIComponent(subMeta[1]));
    if (!submission) return fail(res, 404, "提交不存在");
    if (!isAdmin && submission.authorId !== user.id) return fail(res, 403, "只能查看自己的提交");
    return json(res, 200, { ok: true, submission: submissionMeta(submission, db) });
  }
  const subDownload = /^\/api\/submissions\/([^/]+)\/download$/.exec(route);
  if (subDownload && method === "GET") {
    const submission = db.submissions.find((s) => s.id === decodeURIComponent(subDownload[1]));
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

/** 创建一条提交（网页团队 / API Key 共用；校验 zip base64 与字段）。 */
function createSubmission(db, project, body, actor) {
  const title = str(body?.title, 160);
  const note = str(body?.note, 4000);
  const filename = str(body?.filename, 160) || "submission.zip";
  if (!title) return { error: "提交标题必填" };
  const buf = base64Buffer(body?.base64);
  if (!buf) return { error: "请上传提交包文件（base64 为空）" };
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
  if (!target.startsWith(PUBLIC_DIR)) return fail(res, 403, "禁止访问");
  let stat;
  try { stat = fs.statSync(target); } catch { return fail(res, 404, "文件不存在"); }
  if (!stat.isFile()) return fail(res, 404, "文件不存在");
  const type = MIME[path.extname(target).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "content-type": type, "content-length": stat.size, "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(target).on("error", () => { try { res.destroy(); } catch { /* ignore */ } }).pipe(res);
}

const db = loadDb(DATA_DIR);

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
