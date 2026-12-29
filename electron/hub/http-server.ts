/**
 * Hub 控制面 HTTP 服务生命周期（12-28）—— 面向服务器部署 / 外部客户端的鉴权与管理接口。
 *
 * · 仅在「团队模式 + 配置 server.enabled=true」时监听；
 * · 默认只允许回环地址（127.0.0.1 / localhost / ::1）；对局域网/公网监听必须显式
 *   `CODEX_HARNESS_HUB_ALLOW_PUBLIC=1`（并应放在 HTTPS 反向代理之后）—— 未设置即拒绝监听并写审计；
 * · 请求处理全在 http-api.ts 的纯函数 handleHubRequest；本文件只做端口绑定 / 请求体读取 / 错误兜底。
 */
import http from "node:http";
import { handleHubRequest } from "./http-api";
import { handleProjectHubHttpRequest } from "./project-http";
import { appendAudit, readHubConfig } from "./store";

const MAX_BODY_BYTES = 64 * 1024;
let server: http.Server | null = null;
let boundHost = "";
let boundPort = 0;
let lastError = "";

function isLoopbackHost(host: string): boolean {
  const normalized = String(host ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

/** 控制面 HTTP 服务当前状态（设置页展示 / IPC status 用）。 */
export function hubHttpStatus(): { running: boolean; host: string; port: number; error: string } {
  return { running: Boolean(server), host: boundHost, port: boundPort, error: lastError };
}

/** 停掉控制面 HTTP 服务（重启前 / 关闭开关 / 应用退出时调用；幂等）。 */
export async function stopHubHttpServer(): Promise<void> {
  if (!server) return;
  const current = server;
  server = null;
  await new Promise<void>((resolve) => {
    try {
      current.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

/** 按当前配置启动 / 重启控制面 HTTP 服务（非团队模式或未启用时保持停止；返回最新状态）。 */
export async function startHubHttpServer(): Promise<{ running: boolean; host: string; port: number; error: string }> {
  await stopHubHttpServer();
  lastError = "";
  boundHost = "";
  boundPort = 0;
  const config = readHubConfig();
  if (config.mode !== "team" || !config.server.enabled) return hubHttpStatus();
  const host = config.server.host || "127.0.0.1";
  if (!isLoopbackHost(host) && process.env.CODEX_HARNESS_HUB_ALLOW_PUBLIC !== "1") {
    lastError = "拒绝监听非回环地址：如确需对外提供，请设置环境变量 CODEX_HARNESS_HUB_ALLOW_PUBLIC=1，并放在 HTTPS 反向代理之后";
    appendAudit("server-refused", lastError, "system");
    return hubHttpStatus();
  }
  const srv = http.createServer((req, res) => {
    const isProjectHub = String(req.url ?? "").startsWith("/api/project-hub");
    /* 项目协同提交正文可能较长（≤512KB）；身份/管理接口仍限 64KB。 */
    const bodyLimit = isProjectHub ? 512 * 1024 : MAX_BODY_BYTES;
    const chunks: Buffer[] = [];
    let size = 0;
    let rejected = false;
    req.on("data", (chunk: Buffer) => {
      if (rejected) return;
      size += chunk.length;
      if (size > bodyLimit) {
        rejected = true;
        res.writeHead(413, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: `请求体过大（上限 ${isProjectHub ? "512KB" : "64KB"}）` }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (rejected) return;
      const input = {
        method: req.method ?? "GET",
        path: req.url ?? "/",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      try {
        if (isProjectHub) {
          void handleProjectHubHttpRequest(input).then((out) => {
            const finalOut = out ?? { status: 404, headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ ok: false, error: "not found" }) };
            res.writeHead(finalOut.status, finalOut.headers);
            res.end(finalOut.body);
          }).catch(() => {
            res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "项目协同接口内部错误" }));
          });
          return;
        }
        const out = handleHubRequest(input);
        res.writeHead(out.status, out.headers);
        res.end(out.body);
      } catch {
        res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "控制面内部错误" }));
      }
    });
    req.on("error", () => undefined);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      srv.once("error", reject);
      srv.listen(config.server.port, host, () => {
        srv.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    lastError = `控制面 HTTP 服务启动失败：${error instanceof Error ? error.message : String(error)}`;
    appendAudit("server-error", lastError, "system");
    try { srv.close(); } catch { /* 未监听成功 */ }
    return hubHttpStatus();
  }
  server = srv;
  const address = srv.address();
  boundHost = host;
  boundPort = typeof address === "object" && address ? address.port : config.server.port;
  appendAudit("server-start", `控制面 HTTP 服务监听 http://${host}:${boundPort}`, "system");
  return hubHttpStatus();
}
