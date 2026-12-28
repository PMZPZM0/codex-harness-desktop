/**
 * 协议桥上游代理（12-28 用户令：模型配置界面加「使用网络代理」开关）。
 *
 * 协议桥用 node http/https 直连上游，**不读系统代理**（Node 原生 http 没有 WinINET/SystemConfiguration 概念）。
 * 开关打开后，上游请求改走 HTTP 代理：先 `CONNECT host:port` 打隧道，HTTPS 再在隧道上包 TLS。
 * ⛔ 只支持 HTTP/HTTPS 代理（含可选的 user:pass 认证）；socks5 不做（浏览器探测那条路走 Electron 网络栈，
 *    由 network-proxy 的 session.setProxy 负责，可识别 socks；主对话上游统一要求 HTTP 代理端口）。
 * ⛔ 不关 TLS 校验（rejectUnauthorized 保持默认 true），不给中间人留口子。
 */
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { normalizeNetworkProxyUrl } from "../src/lib/network-proxy.mjs";

/** 规范化后的代理 URL（非法 / socks 返回 null）。 */
export function parseHttpProxy(raw: unknown): URL | null {
  const normalized = normalizeNetworkProxyUrl(raw);
  if (!normalized) return null;
  try {
    return new URL(normalized);
  } catch {
    return null;
  }
}

function proxyAuthHeader(proxy: URL): string {
  if (!proxy.username && !proxy.password) return "";
  const user = decodeURIComponent(proxy.username || "");
  const pass = decodeURIComponent(proxy.password || "");
  return `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
}

/** 通过 HTTP 代理向 targetHost:targetPort 建 CONNECT 隧道；成功 resolve 一个已连通的裸 socket。 */
export function connectThroughHttpProxy(proxy: URL, targetHost: string, targetPort: number, timeoutMs = 20_000): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.hostname, port: Number(proxy.port || 80) });
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(timeoutMs, () => fail(new Error("代理连接超时")));
    socket.once("error", fail);
    socket.once("connect", () => {
      const auth = proxyAuthHeader(proxy);
      const lines = [
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
        `Host: ${targetHost}:${targetPort}`,
        "Proxy-Connection: keep-alive",
      ];
      if (auth) lines.push(`Proxy-Authorization: ${auth}`);
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    });
    let header = "";
    const onData = (chunk: Buffer) => {
      header += chunk.toString("latin1");
      const idx = header.indexOf("\r\n\r\n");
      if (idx < 0) return;
      socket.off("data", onData);
      socket.removeListener("error", fail);
      if (!/^HTTP\/1\.[01] 2\d\d/.test(header)) {
        fail(new Error(`代理 CONNECT 失败：${header.split("\r\n")[0]}`));
        return;
      }
      if (settled) return;
      settled = true;
      socket.setTimeout(0);
      /* 响应头之后可能粘着隧道首包（部分代理把 200 与后续数据一起吐）：回填，免得丢字节。 */
      const rest = header.slice(idx + 4);
      if (rest) socket.unshift(Buffer.from(rest, "latin1"));
      resolve(socket);
    };
    socket.on("data", onData);
  });
}

/** 让 node http/https 请求走 HTTP 代理隧道的 Agent（每次请求新建；不复用连接，避免目标变了串线）。 */
export function createProxyTunnelAgent(proxy: URL, secure: boolean): http.Agent {
  const agent = secure ? new https.Agent({ keepAlive: false }) : new http.Agent({ keepAlive: false });
  agent.createConnection = ((options: { host?: string; hostname?: string; port?: number | string }, callback?: (error: Error | null, socket?: net.Socket) => void) => {
    const rawHost = String(options?.host ?? options?.hostname ?? "");
    const host = rawHost.replace(/^\[|\]$/g, "");
    const port = Number(options?.port ?? (secure ? 443 : 80));
    let called = false;
    const done = (error: Error | null, socket?: net.Socket) => {
      if (called) return;
      called = true;
      if (typeof callback === "function") callback(error, socket);
    };
    void (async () => {
      try {
        const socket = await connectThroughHttpProxy(proxy, host, port);
        if (!secure) {
          done(null, socket);
          return;
        }
        const tlsSocket = tls.connect({ socket, servername: host, ALPNProtocols: ["http/1.1"] }, () => done(null, tlsSocket));
        tlsSocket.once("error", (error) => done(error as Error));
      } catch (error) {
        done(error instanceof Error ? error : new Error(String(error)));
      }
    })();
    return undefined as unknown as net.Socket;
  }) as typeof agent.createConnection;
  return agent;
}
