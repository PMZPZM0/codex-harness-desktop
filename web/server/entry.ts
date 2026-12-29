/**
 * Codex Harness 网页版服务端入口（Node，无 Electron 依赖）。
 *
 * 提供三件事：
 *   1. 静态托管前端产物（web/dist，SPA 回退 index.html）；
 *   2. `/api/hub/*`：复用桌面端 `electron/hub/http-api.ts`（登录 / 首次初始化管理员 / 用户管理 / 审计 / 账号功能开关口径）；
 *   3. `/api/project-hub/*`：复用桌面端项目协同 ops（见 project-routes.ts，29 个操作全开放）。
 * 数据目录：`CODEX_HARNESS_HUB_DIR`（默认 `<appData>/Codex Harness Desktop/hub`）；团队主档落 `<hubDir>/project-hub/`。
 * 启动自检：配置文件缺失或不是团队模式时自动写成团队模式（可用 WEB_KEEP_MODE=1 禁止自动改写）。
 * 环境变量：PORT（默认 8790）· HOST（默认 0.0.0.0）· WEB_PUBLIC_DIR · WEB_TEAM_MODE=isolated|shared。
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleHubRequest, authenticateHubRequest, type HubHttpRequest, type HubHttpResponse } from "../../electron/hub/http-api";
import { hubConfigFile, hubControlRoot } from "../../electron/hub/paths";
import { appendAudit, readHubConfig, saveHubConfig } from "../../electron/hub/store";
import { HUB_ACCOUNT_FEATURES, HUB_ACCOUNT_PERMISSIONS, adminDeniedReason } from "../../src/lib/hub-auth.mjs";
import { handleWebProjectHubRequest } from "./project-routes";
import { handleChatHttp } from "./chat";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || process.env.WEB_PORT || 8790);
const HOST = String(process.env.HOST || "0.0.0.0");
const PUBLIC_DIR = path.resolve(process.env.WEB_PUBLIC_DIR || path.join(HERE, "..", "dist"));
const HUB_API_LIMIT = 64 * 1024;
const PROJECT_API_LIMIT = 512 * 1024;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/** 首次启动自检：无配置文件或不是团队模式 ⇒ 写成团队模式（网页版只支持团队登录）。 */
function ensureTeamConfig(): void {
  const file = hubConfigFile();
  const current = readHubConfig();
  if (!fs.existsSync(file)) {
    saveHubConfig({ mode: "team", teamMode: process.env.WEB_TEAM_MODE === "shared" ? "shared" : "isolated" });
    console.log(`[web] 初始化 hub 配置：团队模式（${process.env.WEB_TEAM_MODE === "shared" ? "共享智能体" : "用户名独立文件"}）`);
    return;
  }
  if (current.mode !== "team" && process.env.WEB_KEEP_MODE !== "1") {
    saveHubConfig({ mode: "team" });
    console.log("[web] 检测到个人模式配置：网页版需要团队登录，已自动切换为团队模式（WEB_KEEP_MODE=1 可禁止）");
    appendAudit("web-mode-auto", "网页版启动自动切为团队模式", "web-server");
  }
}

/** 读取请求体；超过上限返回 null（调用方回 413）。 */
function readBody(req: http.IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let rejected = false;
    req.on("data", (chunk: Buffer) => {
      if (rejected) return;
      size += chunk.length;
      if (size > limit) { rejected = true; resolve(null); return; }
      chunks.push(chunk);
    });
    req.on("end", () => { if (!rejected) resolve(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", () => { if (!rejected) resolve(""); });
  });
}

/** 发送 HubHttpResponse。 */
function sendHub(res: http.ServerResponse, out: HubHttpResponse): void {
  const headers: Record<string, string | string[]> = { "x-content-type-options": "nosniff", ...out.headers };
  res.writeHead(out.status, headers);
  res.end(out.body);
}

/** 发送 JSON。 */
function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(payload));
}

/** 静态文件 / SPA 回退。 */
function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
  const method = String(req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return sendJson(res, 405, { ok: false, error: "不支持的请求方法" });
  let rel = "";
  try { rel = decodeURIComponent(pathname); } catch { return sendJson(res, 400, { ok: false, error: "路径非法" }); }
  let target = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!target.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { ok: false, error: "禁止访问" });
  let stat: fs.Stats | null = null;
  try { stat = fs.statSync(target); } catch { stat = null; }
  if (!stat || stat.isDirectory()) {
    /* 带扩展名的文件缺失 → 404；其余路径回退 index.html（前端路由）。 */
    if (path.extname(rel) && rel !== "/") return sendJson(res, 404, { ok: false, error: "文件不存在" });
    target = path.join(PUBLIC_DIR, "index.html");
    try { stat = fs.statSync(target); } catch { return sendJson(res, 503, { ok: false, error: "前端产物缺失：请先执行 npm run build（web/dist）" }); }
  }
  const ext = path.extname(target).toLowerCase();
  const isAsset = rel.startsWith("/assets/");
  const headers: Record<string, string> = {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "content-length": String(stat.size),
    "cache-control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "SAMEORIGIN",
  };
  res.writeHead(200, headers);
  if (method === "HEAD") { res.end(); return; }
  fs.createReadStream(target).on("error", () => { try { res.destroy(); } catch { /* 忽略 */ } }).pipe(res);
}

/** 网页版自有管理接口（账号权限总开关等桌面端没有走 HTTP 的部分）。 */
async function handleWebApi(req: http.IncomingMessage, reqUrl: string, res: http.ServerResponse): Promise<boolean> {
  const pathname = new URL(reqUrl, "http://localhost").pathname.replace(/\/+$/, "") || "/";
  if (!pathname.startsWith("/api/web/")) return false;
  const method = String(req.method || "GET").toUpperCase();
  if (pathname === "/api/web/health") { sendJson(res, 200, { ok: true, name: "codex-harness-web", time: Date.now() }); return true; }
  const hubReq: HubHttpRequest = { method, path: pathname, headers: req.headers, body: "" };
  const auth = authenticateHubRequest(hubReq);
  if (!auth.ok) { sendHub(res, auth.response); return true; }
  const denied = adminDeniedReason(auth.user);
  if (denied) { sendJson(res, 403, { ok: false, error: denied }); return true; }
  if (pathname === "/api/web/meta" && method === "GET") {
    const config = readHubConfig();
    sendJson(res, 200, {
      ok: true,
      hubDir: hubControlRoot(),
      mode: config.mode,
      teamMode: config.teamMode,
      accountControl: { enabled: config.accountControl.enabled },
      features: HUB_ACCOUNT_FEATURES,
      permissions: HUB_ACCOUNT_PERMISSIONS,
    });
    return true;
  }
  if (pathname === "/api/web/account-control" && method === "POST") {
    const text = await readBody(req, 4096);
    let body: { enabled?: unknown } = {};
    try { body = text ? JSON.parse(text) as { enabled?: unknown } : {}; } catch { sendJson(res, 400, { ok: false, error: "请求体必须是 JSON" }); return true; }
    const next = saveHubConfig({ accountControl: { enabled: body.enabled !== false } });
    appendAudit("account-control", `管理员管理普通账号的权限与功能展示：${next.accountControl.enabled ? "开启" : "关闭"}（网页版）`, auth.user.username);
    sendJson(res, 200, { ok: true, accountControl: { enabled: next.accountControl.enabled } });
    return true;
  }
  sendJson(res, 404, { ok: false, error: "接口不存在" });
  return true;
}

ensureTeamConfig();

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = String(req.url || "/");
    const pathname = new URL(reqUrl, "http://localhost").pathname;

    if (await handleChatHttp(req, reqUrl, res)) return;
    if (await handleWebApi(req, reqUrl, res)) return;

    if (pathname === "/api/hub" || pathname.startsWith("/api/hub/")) {
      const body = await readBody(req, HUB_API_LIMIT);
      if (body === null) return sendJson(res, 413, { ok: false, error: "请求体过大（上限 64KB）" });
      const out = handleHubRequest({ method: req.method || "GET", path: reqUrl, headers: req.headers, body });
      return sendHub(res, out);
    }
    if (pathname === "/api/project-hub" || pathname.startsWith("/api/project-hub/")) {
      const body = await readBody(req, PROJECT_API_LIMIT);
      if (body === null) return sendJson(res, 413, { ok: false, error: "请求体过大（上限 512KB）" });
      const out = await handleWebProjectHubRequest({ method: req.method || "GET", path: reqUrl, headers: req.headers, body });
      if (out) return sendHub(res, out);
    }
    if (pathname.startsWith("/api/")) return sendJson(res, 404, { ok: false, error: "接口不存在" });

    return serveStatic(req, res, pathname);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[web] 请求处理失败：", message);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: "服务端内部错误" });
    else { try { res.end(); } catch { /* 忽略 */ } }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[web] Codex Harness 网页版已启动：http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`[web] 数据目录：${hubControlRoot()}`);
  console.log(`[web] 静态目录：${PUBLIC_DIR}`);
});

/** 优雅退出（容器 / systemd 停止时）。 */
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
}
