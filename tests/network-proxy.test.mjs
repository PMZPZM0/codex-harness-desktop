/**
 * 网络代理（12-28）：纯函数真值表 + HTTP CONNECT 隧道 + 协议桥上游走代理的端到端验证。
 *   · normalizeNetworkProxyUrl / isProxyBypassHost / networkProxyEnvOf 在 src/lib/network-proxy.mjs；
 *   · CONNECT 隧道与 createProxyTunnelAgent 在编译产物 dist-electron/bridge-proxy.js；
 *   · 协议桥上游走代理：dist-electron/responses-bridge.js 的 setUpstreamProxyUrl（没有产物则跳过）。
 * 测试代理会把任意 CONNECT 目标转发到本地 upstream（不依赖外网 / 不要求在代理侧解析假域名）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { NETWORK_PROXY_NO_PROXY, isProxyBypassHost, networkProxyEnvOf, normalizeNetworkProxyUrl } from "../src/lib/network-proxy.mjs";

const bridgeProxyCompiled = join(process.cwd(), "dist-electron", "bridge-proxy.js");
const responsesBridgeCompiled = join(process.cwd(), "dist-electron", "responses-bridge.js");
const enabled = existsSync(bridgeProxyCompiled) && existsSync(responsesBridgeCompiled);

test("网络代理纯函数：规范化 / 放行本机与局域网 / 子进程 env", () => {
  assert.equal(normalizeNetworkProxyUrl("127.0.0.1:7890"), "http://127.0.0.1:7890", "没写协议头补 http://");
  assert.equal(normalizeNetworkProxyUrl(" http://127.0.0.1:7890/ "), "http://127.0.0.1:7890");
  assert.equal(normalizeNetworkProxyUrl("https://proxy.local:8443"), "https://proxy.local:8443");
  assert.equal(normalizeNetworkProxyUrl("http://u:p@127.0.0.1:7890/"), "http://u:p@127.0.0.1:7890", "保留代理认证");
  assert.equal(normalizeNetworkProxyUrl("socks5://127.0.0.1:1080"), "", "不支持 socks（协议桥只走 HTTP CONNECT）");
  assert.equal(normalizeNetworkProxyUrl("http://127.0.0.1:7890/some/path"), "", "带路径的不是合法代理地址");
  assert.equal(normalizeNetworkProxyUrl(""), "");
  assert.equal(normalizeNetworkProxyUrl(null), "");

  assert.equal(isProxyBypassHost("localhost"), true);
  assert.equal(isProxyBypassHost("127.0.0.1"), true);
  assert.equal(isProxyBypassHost("192.168.1.20"), true);
  assert.equal(isProxyBypassHost("10.0.0.5"), true);
  assert.equal(isProxyBypassHost("[::1]"), true);
  assert.equal(isProxyBypassHost("my-host.local"), true);
  assert.equal(isProxyBypassHost("api.openai.com"), false);
  assert.equal(isProxyBypassHost("172.32.0.1"), false);

  const env = networkProxyEnvOf("http://127.0.0.1:7890");
  assert.equal(env.HTTPS_PROXY, "http://127.0.0.1:7890");
  assert.equal(env.https_proxy, "http://127.0.0.1:7890");
  assert.equal(env.ALL_PROXY, "http://127.0.0.1:7890");
  assert.equal(env.NO_PROXY, NETWORK_PROXY_NO_PROXY);
  assert.match(env.NO_PROXY, /127\.0\.0\.1/);
  assert.deepEqual(networkProxyEnvOf(""), {}, "空地址不产出 env（不会把空值注进子进程）");
});

/** 最小 HTTP CONNECT 代理：校验认证头；把任何目标都接到 localTarget（测试专用）。 */
async function startConnectProxy(localTarget, opts = {}) {
  const seen = [];
  const server = net.createServer((client) => {
    let buf = "";
    const onData = (chunk) => {
      buf += chunk.toString("latin1");
      const idx = buf.indexOf("\r\n\r\n");
      if (idx < 0) return;
      client.off("data", onData);
      const header = buf.slice(0, idx);
      seen.push(header);
      const target = /^CONNECT (\S+):(\d+)/.exec(header);
      if (!target) { client.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return; }
      if (opts.requireAuth && !/Proxy-Authorization:\s*Basic\s+\S+/i.test(header)) {
        client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        return;
      }
      const upstream = net.connect(localTarget.port, localTarget.host, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        const rest = buf.slice(idx + 4);
        if (rest) upstream.write(Buffer.from(rest, "latin1"));
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.on("error", () => client.destroy());
    };
    client.on("data", onData);
    client.on("error", () => undefined);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    port: server.address().port,
    seen,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test("CONNECT 隧道：目标来自 CONNECT、代理认证头透传、响应体完整", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  const { createProxyTunnelAgent } = require(bridgeProxyCompiled);
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, path: req.url, host: req.headers.host }));
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;
  const proxy = await startConnectProxy({ host: "127.0.0.1", port: upstreamPort }, { requireAuth: true });
  try {
    const agent = createProxyTunnelAgent(new URL(`http://user:pass@127.0.0.1:${proxy.port}`), false);
    const body = await new Promise((resolve, reject) => {
      const req = http.get({ host: "api.example.test", port: 80, path: "/hello", agent }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
    });
    assert.equal(body.status, 200);
    assert.equal(JSON.parse(body.text).path, "/hello");
    assert.equal(proxy.seen.length, 1, "上游请求必须经 CONNECT 隧道发出");
    assert.match(proxy.seen[0], /^CONNECT api\.example\.test:80 HTTP\/1\.1/);
    assert.match(proxy.seen[0], /Proxy-Authorization:\s*Basic\s+\S+/i, "代理账号密码要变成 Proxy-Authorization");
  } finally {
    await proxy.close();
    await new Promise((resolve) => upstream.close(() => resolve()));
  }
});

test("协议桥上游走网络代理：setUpstreamProxyUrl 后请求经 CONNECT 转发；本机目标不绕代理", { skip: !enabled, timeout: 30_000 }, async () => {
  const require = createRequire(import.meta.url);
  const { ResponsesBridge, setUpstreamProxyUrl } = require(responsesBridgeCompiled);
  let upstreamHits = 0;
  const upstream = http.createServer((req, res) => {
    upstreamHits += 1;
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, path: req.url }));
    });
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;
  const proxy = await startConnectProxy({ host: "127.0.0.1", port: upstreamPort });
  const bridge = new ResponsesBridge({ log: () => {} });
  const port = await bridge.start();
  /* 上游域名是不可解析的假域名：只有走代理隧道（代理把我们引到本地 upstream）才能通。 */
  bridge.register("net", { baseUrl: "http://api.example.test", mode: "responses", label: "net" });
  try {
    setUpstreamProxyUrl(proxy.url);
    const res = await fetch(`http://127.0.0.1:${port}/p/net/models`, { method: "GET", signal: AbortSignal.timeout(15_000) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.ok(upstreamHits >= 1, "请求经代理到达了上游");
    assert.ok(proxy.seen.some((line) => /^CONNECT api\.example\.test:80/.test(line)), "桥的上游请求走了 CONNECT 隧道");

    /* 本机回环目标必须绕过代理（否则本地服务 / 本地供应商会自己绕回自己） */
    const before = proxy.seen.length;
    bridge.register("local", { baseUrl: `http://127.0.0.1:${upstreamPort}`, mode: "responses", label: "local" });
    const local = await fetch(`http://127.0.0.1:${port}/p/local/models`, { method: "GET", signal: AbortSignal.timeout(15_000) });
    assert.equal(local.status, 200);
    assert.equal(proxy.seen.length, before, "127.0.0.1 不走代理");
  } finally {
    setUpstreamProxyUrl("");
    await bridge.stop();
    await proxy.close();
    await new Promise((resolve) => upstream.close(() => resolve()));
  }
});
