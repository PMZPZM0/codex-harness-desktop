/**
 * Hub 控制面 HTTP API（12-28）—— 纯请求处理函数（不监听端口，便于单测；端口生命周期在 http-server.ts）。
 *
 * 面向「服务器部署 / 外部客户端」的身份鉴权与用户管理：
 *   GET    /api/hub/status          公开：当前模式 / 团队工作方式 / 是否已初始化管理员
 *   POST   /api/hub/setup           首次初始化管理员（仅无账户时可用）→ 返回令牌
 *   POST   /api/hub/login           { username, password } → 返回令牌（同时 Set-Cookie）
 *   POST   /api/hub/logout          吊销当前令牌
 *   GET    /api/hub/me              当前登录用户
 *   GET    /api/hub/users           管理员：用户列表
 *   POST   /api/hub/users           管理员：创建用户
 *   PATCH  /api/hub/users/<id>      管理员：改角色 / 启停 / 显示名 / 重置密码 / 普通账号 policy（权限与功能展示）
 *   POST   /api/hub/account-control 管理员：开关「管理员管理普通账号的权限与功能展示」
 *   DELETE /api/hub/users/<id>      管理员：删除用户
 *   GET    /api/hub/audit           管理员：最近审计流水
 *   GET    /api/hub/runtime         登录用户：自己所属工作方式（shared / isolated）
 *
 * 鉴权：`Authorization: Bearer <token>` 或 Cookie `harness_hub=<token>`；Cookie 身份的非 GET 请求必须带
 *   `x-hub-requested-with: harness-hub`（最小 CSRF 防护）。令牌只在创建时返回一次，落盘只有 sha256。
 * ⛔ 不提供跨用户数据读取接口：团队模式下数据边界靠「每用户独立运行时目录 + 进程」与 fs 边界断言保证。
 */
import { adminDeniedReason, normalizeUsername, publicUser } from "../../src/lib/hub-auth.mjs";
import type { PublicHubUser } from "../../src/lib/hub-auth.mjs";
import {
  appendAudit,
  bootstrapAdmin,
  createUser,
  deleteUserRecord,
  listUsers,
  login,
  publicUsers,
  readAudit,
  readHubConfig,
  readSession,
  revokeSessionToken,
  saveHubConfig,
  updateUserRecord,
} from "./store";

export type HubHttpRequest = {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body?: string;
};

export type HubHttpResponse = { status: number; headers: Record<string, string>; body: string };

const MAX_BODY_BYTES = 64 * 1024;
const COOKIE_NAME = "harness_hub";

function json(status: number, payload: unknown, extraHeaders: Record<string, string> = {}): HubHttpResponse {
  return {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
    body: JSON.stringify(payload),
  };
}

function headerValue(headers: HubHttpRequest["headers"], name: string): string {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return String(raw[0] ?? "");
  return String(raw ?? "");
}

function cookieToken(headers: HubHttpRequest["headers"]): string {
  const cookie = headerValue(headers, "cookie");
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === COOKIE_NAME) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return "";
}

function bearerToken(headers: HubHttpRequest["headers"]): string {
  const auth = headerValue(headers, "authorization").trim();
  const hit = /^Bearer\s+(.+)$/i.exec(auth);
  return hit ? hit[1].trim() : "";
}

function parseBody(body: string | undefined): Record<string, unknown> | null {
  const text = String(body ?? "").trim();
  if (!text) return {};
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type AuthContext = { ok: true; token: string; user: PublicHubUser; via: "bearer" | "cookie" } | { ok: false; response: HubHttpResponse };

function authenticate(req: HubHttpRequest): AuthContext {
  const bearer = bearerToken(req.headers);
  const cookie = bearer ? "" : cookieToken(req.headers);
  const token = bearer || cookie;
  if (!token) return { ok: false, response: json(401, { ok: false, error: "未登录或令牌缺失" }) };
  const session = readSession(token);
  if (!session) return { ok: false, response: json(401, { ok: false, error: "登录已失效，请重新登录" }) };
  const method = String(req.method || "GET").toUpperCase();
  if (!bearer && method !== "GET" && headerValue(req.headers, "x-hub-requested-with") !== "harness-hub") {
    return { ok: false, response: json(403, { ok: false, error: "Cookie 鉴权的写请求需要携带 x-hub-requested-with: harness-hub" }) };
  }
  const pub = publicUser(session.user);
  return { ok: true, token, via: bearer ? "bearer" : "cookie", user: { ...pub, role: pub.role, enabled: pub.enabled } };
}

/** 供项目协同 HTTP 路由复用同一套会话鉴权（Bearer / Cookie + CSRF 校验；⛔ 不另写一份）。 */
export function authenticateHubRequest(req: HubHttpRequest): { ok: true; user: PublicHubUser } | { ok: false; response: HubHttpResponse } {
  const ctx = authenticate(req);
  return ctx.ok ? { ok: true, user: ctx.user } : { ok: false, response: ctx.response };
}

function requireAdmin(ctx: AuthContext): HubHttpResponse | null {
  if (!ctx.ok) return ctx.response;
  const denied = adminDeniedReason(ctx.user);
  if (denied) return json(403, { ok: false, error: denied });
  return null;
}

/** 处理一次 Hub 控制面 HTTP 请求（纯输入输出；无副作用的外部 I/O 只有 store 里的落盘）。 */
export function handleHubRequest(req: HubHttpRequest): HubHttpResponse {
  const method = String(req.method || "GET").toUpperCase();
  const pathname = String(req.path || "/").split("?")[0].replace(/\/+$/, "") || "/";
  const config = readHubConfig();

  if (pathname === "/api/hub/status" && method === "GET") {
    const token = bearerToken(req.headers) || cookieToken(req.headers);
    const session = token ? readSession(token) : null;
    return json(200, {
      ok: true,
      mode: config.mode,
      teamMode: config.teamMode,
      bootstrapped: listUsers().length > 0,
      authenticated: Boolean(session),
      user: session ? publicUser(session.user) : null,
    });
  }

  if (pathname === "/api/hub/setup" && method === "POST") {
    if (config.mode !== "team") return json(409, { ok: false, error: "当前是个人模式，无需初始化团队账户" });
    const body = parseBody(req.body);
    if (!body) return json(400, { ok: false, error: "请求体必须是 JSON 对象（≤64KB）" });
    const created = bootstrapAdmin({ username: String(body.username ?? ""), password: String(body.password ?? ""), displayName: String(body.displayName ?? "") });
    if (!created.ok || !created.user) return json(409, { ok: false, error: created.error ?? "初始化失败" });
    const logged = login(String(body.username ?? ""), String(body.password ?? ""));
    appendAudit("setup-admin", `初始化管理员 ${created.user.username}`, created.user.username);
    if (!logged.ok || !logged.token) return json(200, { ok: true, user: created.user });
    return json(200, { ok: true, token: logged.token, user: logged.user }, { "set-cookie": `${COOKIE_NAME}=${encodeURIComponent(logged.token)}; HttpOnly; Path=/; SameSite=Lax` });
  }

  if (pathname === "/api/hub/login" && method === "POST") {
    const body = parseBody(req.body);
    if (!body) return json(400, { ok: false, error: "请求体必须是 JSON 对象" });
    const result = login(String(body.username ?? ""), String(body.password ?? ""));
    if (!result.ok || !result.token) {
      appendAudit("login-failed", `用户名 ${normalizeUsername(body.username) || "(非法)"} 登录失败`, "anonymous");
      return json(result.retryAfterMs ? 429 : 401, { ok: false, error: result.error ?? "登录失败", retryAfterMs: result.retryAfterMs });
    }
    appendAudit("login", "密码登录成功", result.user?.username ?? "");
    return json(200, { ok: true, token: result.token, user: result.user }, { "set-cookie": `${COOKIE_NAME}=${encodeURIComponent(result.token)}; HttpOnly; Path=/; SameSite=Lax` });
  }

  if (pathname === "/api/hub/logout" && method === "POST") {
    const ctx = authenticate(req);
    if (!ctx.ok) return ctx.response;
    revokeSessionToken(ctx.token);
    appendAudit("logout", "退出登录", ctx.user.username);
    return json(200, { ok: true }, { "set-cookie": `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0` });
  }

  if (pathname === "/api/hub/me" && method === "GET") {
    const ctx = authenticate(req);
    if (!ctx.ok) return ctx.response;
    return json(200, { ok: true, user: ctx.user });
  }

  if (pathname === "/api/hub/runtime" && method === "GET") {
    const ctx = authenticate(req);
    if (!ctx.ok) return ctx.response;
    const teamMode = config.teamMode;
    return json(200, {
      ok: true,
      runtime: {
        kind: teamMode === "isolated" ? "isolated" : "shared",
        label: teamMode === "isolated" ? `独立数据目录（${ctx.user.username}）` : "共享工作区（全员共用同一套智能体配置与数据）",
      },
    });
  }

  if (pathname === "/api/hub/users" && method === "GET") {
    const ctx = authenticate(req);
    const denied = requireAdmin(ctx);
    if (denied) return denied;
    return json(200, { ok: true, users: publicUsers() });
  }

  if (pathname === "/api/hub/users" && method === "POST") {
    const ctx = authenticate(req);
    const denied = requireAdmin(ctx);
    if (denied) return denied;
    const body = parseBody(req.body);
    if (!body) return json(400, { ok: false, error: "请求体必须是 JSON 对象" });
    const created = createUser({
      username: String(body.username ?? ""),
      password: String(body.password ?? ""),
      displayName: String(body.displayName ?? ""),
      role: body.role === "admin" ? "admin" : "user",
    });
    if (!created.ok || !created.user) return json(400, { ok: false, error: created.error ?? "创建失败" });
    appendAudit("user-create", `创建用户 ${created.user.username}（${created.user.role}）`, ctx.ok ? ctx.user.username : "");
    return json(200, { ok: true, user: created.user });
  }

  const userMatch = /^\/api\/hub\/users\/([^/]+)$/.exec(pathname);
  if (userMatch && method === "PATCH") {
    const ctx = authenticate(req);
    const denied = requireAdmin(ctx);
    if (denied) return denied;
    const body = parseBody(req.body);
    if (!body) return json(400, { ok: false, error: "请求体必须是 JSON 对象" });
    const hasPolicy = body.policy !== undefined;
    if (hasPolicy && readHubConfig().accountControl.enabled === false) {
      return json(400, { ok: false, error: "管理员管理普通账号的权限与功能展示已关闭：请先打开团队模式里的开关" });
    }
    const updated = updateUserRecord(ctx.ok ? ctx.user.id : "", decodeURIComponent(userMatch[1]), {
      role: body.role === undefined ? undefined : String(body.role),
      enabled: body.enabled === undefined ? undefined : body.enabled !== false,
      displayName: body.displayName === undefined ? undefined : String(body.displayName),
      password: body.password === undefined ? undefined : String(body.password),
      ...(hasPolicy ? { policy: body.policy } : {}),
    });
    if (!updated.ok) return json(400, { ok: false, error: updated.error ?? "更新失败" });
    appendAudit("user-update", `更新用户 ${updated.user?.username ?? userMatch[1]}${hasPolicy ? "（权限与功能展示）" : ""}`, ctx.ok ? ctx.user.username : "");
    return json(200, { ok: true, user: updated.user });
  }

  if (pathname === "/api/hub/account-control" && method === "POST") {
    const ctx = authenticate(req);
    const denied = requireAdmin(ctx);
    if (denied) return denied;
    const body = parseBody(req.body);
    if (!body) return json(400, { ok: false, error: "请求体必须是 JSON 对象" });
    const next = saveHubConfig({ accountControl: { enabled: body.enabled !== false } });
    appendAudit("account-control", `管理员管理普通账号的权限与功能展示：${next.accountControl.enabled ? "开启" : "关闭"}`, ctx.ok ? ctx.user.username : "");
    return json(200, { ok: true, accountControl: { enabled: next.accountControl.enabled } });
  }

  if (userMatch && method === "DELETE") {
    const ctx = authenticate(req);
    const denied = requireAdmin(ctx);
    if (denied) return denied;
    const targetId = decodeURIComponent(userMatch[1]);
    const removed = deleteUserRecord(ctx.ok ? ctx.user.id : "", targetId);
    if (!removed.ok) return json(400, { ok: false, error: removed.error ?? "删除失败" });
    appendAudit("user-delete", `删除用户 ${targetId}`, ctx.ok ? ctx.user.username : "");
    return json(200, { ok: true });
  }

  if (pathname === "/api/hub/audit" && method === "GET") {
    const ctx = authenticate(req);
    const denied = requireAdmin(ctx);
    if (denied) return denied;
    return json(200, { ok: true, audit: readAudit(100) });
  }

  const known = ["/api/hub/status", "/api/hub/setup", "/api/hub/login", "/api/hub/logout", "/api/hub/me", "/api/hub/users", "/api/hub/runtime", "/api/hub/audit"];
  if (known.includes(pathname) || userMatch) return json(405, { ok: false, error: "不支持的请求方法" });
  return json(404, { ok: false, error: "接口不存在" });
}
