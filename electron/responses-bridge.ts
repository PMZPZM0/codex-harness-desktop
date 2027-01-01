/**
 * responses-bridge —— 保留未分出的部分（09-22 结构改造）。
 * ⛔ 顺序即契约（若含 hook / 副作用注册，调用顺序 == 原文件顺序）⇒ 只能按文件名前缀顺序 import。
 */
import * as http from "node:http";
import * as https from "node:https";
import { URL } from "node:url";
import { SseParser, customToolNames } from "./responses-bridge/01-sse-items";
import { toChatRequest, lastRepair, ChatStreamTranslator, chatJsonToResponses } from "./responses-bridge/02-chat-convert";
import { anthropicMessagesUrl, toAnthropicRequest, AnthropicStreamTranslator, anthropicJsonToResponses } from "./responses-bridge/03-anthropic-convert";
import {
  ChatToAnthropicStream,
  anthropicErrorBody,
  anthropicMessageToSse,
  anthropicToChatRequest,
  chatCompletionsUrl,
  chatJsonToAnthropic,
  contextBucketOfAnthropicUsage,
} from "../src/lib/claude-local-proxy.mjs";
import { claudeSessionIdOfRequest, recordClaudeCallUsage } from "../src/lib/claude-call-usage.mjs";
import { createProxyTunnelAgent, parseHttpProxy } from "./bridge-proxy";
import { isProxyBypassHost } from "../src/lib/network-proxy.mjs";
export { SseParser, toChatRequest, ChatStreamTranslator, chatJsonToResponses, anthropicMessagesUrl, toAnthropicRequest, AnthropicStreamTranslator, anthropicJsonToResponses };

/* 12-28：上游网络代理（模型配置界面「使用网络代理」开关 → electron/network-proxy.ts 写入）。
   ⛔ 空串 = 直连（默认，行为与旧版完全一致）；本机 / 局域网目标始终直连，不绕代理。 */
let upstreamProxyUrl = "";
/** 设置 / 清除协议桥上游代理地址（传空串恢复直连；非法地址按空串处理）。 */
export function setUpstreamProxyUrl(raw: string): void {
  upstreamProxyUrl = parseHttpProxy(raw) ? String(raw ?? "").trim() : "";
}


export type BridgeMode = "auto" | "responses" | "chat" | "anthropic";

/* ⛔⛔ 上游**空闲看门狗**（10-17 实测事故定的值；11-08 用户口径再放宽）：
   旧会话（56 次工具调用 / 约 6.7 万 tokens）发给网关后，**59 秒零字节**，界面只有"生成中"，
   桥没有任何日志、引擎也收不到错误 —— 因为流是"正常结束但无内容"。
   ⇒ ① 超时必须**主动报错**（SSE error 事件），别让用户干等；
      ② 阈值给到 300s：与引擎自己的 stream_idle_timeout（默认 5 分钟）对齐 ——
         **应用侧永远不做第一个掐流的人**（11-08 用户令：「不管多大请求，应用侧都不能有断流」）；
      ③ 可用 `HARNESS_BRIDGE_IDLE_MS` 覆盖（调试用）。 */
const BRIDGE_IDLE_MS = Math.max(30_000, Number(process.env.HARNESS_BRIDGE_IDLE_MS) || 300_000);
/* auto 探活等待第一段数据的时间：超时 = 上游吊着不吐字 ⇒ 改走 chat 重放。
   ⛔ 小请求（模型检测 ~200B）保持 18s：要短于模型探活的 35s（否则用户点「检测」先被外层超时打断，
      看不到 chat 兜底结果）。大请求（真实对话，>64KB）用 BRIDGE_CONNECT_MS 同档 —— 见 probeResponses。 */
const BRIDGE_PROBE_IDLE_MS = Math.max(5_000, Number(process.env.HARNESS_BRIDGE_PROBE_IDLE_MS) || 18_000);
/* 连上游后**连响应头都没有**的超时：10-21 实测 grok-4.7 就是这种（0 字节、无状态行）。
   ⛔⛔ 11-08 用户实测（bridge.log 实证）：1.8MB 的长会话请求，上游要 **54~69 秒**才回响应头，
      旧值 30s 会把**还在正常处理**的请求直接掐掉 ⇒ 引擎判流断开 ⇒ 自动重连 1/5
      （日志时间戳毫秒级对上）。30s → 180s：大请求（含大工具输出）也在窗口内。
   ⛔ 旧看门狗只在 response 事件之后才启动，这种情况一个都不会触发。 */
const BRIDGE_CONNECT_MS = Math.max(15_000, Number(process.env.HARNESS_BRIDGE_CONNECT_MS) || 180_000);

/** 对外暴露当前生效的超时（守卫 / 单测按它断言；改值必须同步改断言）。 */
export const BRIDGE_TIMEOUTS = {
  connectMs: BRIDGE_CONNECT_MS,
  idleMs: BRIDGE_IDLE_MS,
  probeSmallMs: BRIDGE_PROBE_IDLE_MS,
} as const;

/** Responses 流的错误事件（引擎侧会把它当成本轮失败并显示原因，而不是静默空回复）。 */
function sseError(message: string): string {
  return `event: error\ndata: ${JSON.stringify({ type: "error", code: "upstream_error", message })}\n\n`;
}

/* apiKey / model 只给「Claude Code 本地代理」那类 target 用（占位令牌换真 Key、模型对齐当前模型）；
   老调用方不传 ⇒ 行为与旧版完全一致（沿用进入请求的 auth 头）。 */
export type BridgeTarget = { baseUrl: string; mode: BridgeMode; label?: string; apiKey?: string; model?: string };

/** 从进入请求里取凭据（x-api-key 优先；没有则 Bearer）。 */
function incomingApiKey(req: http.IncomingMessage): string {
  const x = String(req.headers["x-api-key"] ?? "").trim();
  if (x) return x;
  const authorization = String(req.headers.authorization ?? "");
  return authorization.toLowerCase().startsWith("bearer ") ? authorization.slice(7).trim() : "";
}

/** Anthropic 官方要求的版本头（不带会被拒；中转站普遍也认这个值）。 */
const ANTHROPIC_VERSION = "2023-06-01";

const HOP_BY_HOP = new Set([
  "host", "connection", "content-length", "keep-alive", "transfer-encoding",
  "upgrade", "proxy-connection", "te", "trailer",
  // 转换模式下要按行解析 SSE，不能拿到压缩流；统一去掉，让上游给明文
  "accept-encoding",
]);

/** 本机云账号的代理令牌（10-20 云端记忆身份的第二凭据）。
 *  ⛔ 懒加载 + 结构化类型：本文件会被 Node 守卫直接 require，顶层 import cloud-token 会连带加载 electron。
 *  ⛔ 主仓（桌面版）恒有 cloud-token，这是唯一读取源；⛔ 不做「limited-benefit 回退」——
 *     那是云助手副仓（AS）的模块，主仓不存在，写了就是 require 断链（【96】抓到的正是这个：
 *     af31c7e 从 AS 带回来的分支，tsc 不查 require 字面量，运行时才吞成空串）。
 *     两处都没有就返回空串（服务器会按 identity-incomplete 拒绝，不会误归属）。 */
function readCloudProxyToken(): string {
  try {
    const mod = require("./cloud-token") as { readProxyToken?: () => string };
    if (typeof mod.readProxyToken === "function") return mod.readProxyToken();
  } catch { /* 早期加载等异常：返回空串，服务器按 identity-incomplete 拒绝 */ }
  return "";
}

/** 「上游不认这个端点」的措辞特征（用于 400 的歧义判定，见 probeResponses）。
 *  ⛔ 只在 400 且**响应体明确是这个意思**时才切 chat —— 宁可漏切（用户可手动指定
 *  「强制 chat」），也不能把「参数错误」误判成「端点不存在」而把本来能用的网关改坏。 */
const UNSUPPORTED_ENDPOINT_HINT = /not\s*found|unknown\s+(endpoint|route|path|url|method)|unsupported|not\s+implemented|no\s+such|invalid\s+(url|endpoint|path)|does\s*not\s*exist|无法找到|不支持|未知(的)?(端点|路径|接口)/i;

export type BridgeStatus = { running: boolean; port: number; targets: number; requests: number; converted: number; forwarded: number; failures: number };

export class ResponsesBridge {
  private server: http.Server | null = null;
  private port = 0;
  private targets = new Map<string, BridgeTarget>();
  private resolved = new Map<string, "responses" | "chat">();
  private counters = { requests: 0, converted: 0, forwarded: 0, failures: 0 };
  private log: (line: string) => void;
  private emitReasoning: boolean;

  constructor(private options: { preferredPort?: number; log?: (line: string) => void; emitReasoning?: boolean } = {}) {
    this.log = options.log ?? (() => {});
    // 推理内容是否转成 Responses 的 summary 事件：默认开（实证见 scripts/probe-bridge.cjs
    // —— 引擎容忍该事件，能拿到就展示，拿不到时上游本来也没有可展示的推理）
    this.emitReasoning = options.emitReasoning !== false;
  }

  /** 登记路由目标：`/p/<id>/…` → 该 id 的上游。每次下发配置前调用，保证目标最新。
   *
   *  ⛔ 目标**变了就必须丢掉已解析的协议**（09-19 加「上游协议」手动开关时补）：
   *     · mode 变了：用户从「自动」改成「强制 chat」后，桥若还按老的 `resolved` 走，
   *       表现为**改了设置不生效**（查半天查不出原因）；
   *     · base_url 变了：换了一家网关，能力可能完全不同，旧判定同样不能信。 */
  register(id: string, target: BridgeTarget) {
    const previous = this.targets.get(id);
    this.targets.set(id, target);
    if (previous && (previous.mode !== target.mode || previous.baseUrl !== target.baseUrl)) {
      this.resolved.delete(id);
    }
  }

  /** 注销某条路由目标（本机 Claude 代理关闭时调用；避免僵死目标继续接请求）。 */
  unregister(id: string) {
    this.targets.delete(id);
    this.resolved.delete(id);
  }

  /** 该 id 当前是否已有确定的上游协议（供状态展示） */
  modeOf(id: string): "responses" | "chat" | "unknown" {
    return this.resolved.get(id) ?? "unknown";
  }

  /** 已解析出的协议快照（供设置页展示「这个网关实际走的是什么」） */
  modesSnapshot(): Record<string, "responses" | "chat"> {
    return Object.fromEntries(this.resolved.entries());
  }

  /** 各供应商**配置**的上游协议（register 进来的，不是探测结果）。
   *
   *  ⛔ 与 modesSnapshot 的区别：那个是「实际跑了什么」，这个是「用户配了什么」。
   *    排查「我改了设置但没生效」时，必须看**这个** —— 它为空/是旧值就说明配置没传到桥
   *    （链路断在注册那一步），而不是桥转发错了。09-19 加手动开关时补的。 */
  configuredModes(): Record<string, BridgeMode> {
    return Object.fromEntries([...this.targets.entries()].map(([id, target]) => [id, target.mode]));
  }

  getPort(): number { return this.port; }

  status(): BridgeStatus {
    return { running: Boolean(this.server), port: this.port, targets: this.targets.size, ...this.counters };
  }

  /** 把某个 id 的 base_url 换成本桥地址（未启动时返回 null，调用方降级为直连）。 */
  urlFor(id: string): string | null {
    return this.server && this.port ? `http://127.0.0.1:${this.port}/p/${encodeURIComponent(id)}` : null;
  }

  async start(): Promise<number> {
    if (this.server) return this.port;
    const server = http.createServer((req, res) => { void this.handle(req, res); });
    const preferred = this.options.preferredPort ?? 0;
    try {
      this.port = await this.listen(server, preferred);
    } catch (error) {
      // 端口被占（另一个实例/其它软件）→ 退回随机端口，功能不受影响
      this.log(`[bridge] 端口 ${preferred} 不可用（${(error as Error).message}），改用随机端口`);
      this.port = await this.listen(server, 0);
    }
    this.server = server;
    this.log(`[bridge] 协议桥已启动 http://127.0.0.1:${this.port}`);
    return this.port;
  }

  private listen(server: http.Server, port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once("error", onError);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", onError);
        resolve((server.address() as any).port);
      });
    });
  }

  async stop() {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const match = /^\/p\/([^/]+)(\/.*)?$/.exec(url.pathname);
    if (!match) { res.writeHead(404, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "not a bridge route" } })); }
    const id = decodeURIComponent(match[1]);
    const rest = match[2] ?? "";
    const target = this.targets.get(id);
    if (!target) {
      this.counters.failures += 1;
      res.writeHead(502, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: `协议桥未登记供应商 ${id}` } }));
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    this.counters.requests += 1;

    const isResponses = rest === "/responses" || rest.endsWith("/responses");
    /* 12-26：Claude Code 本地代理入口（Anthropic Messages，/v1/messages 及其 count_tokens）；
       只认这两条路径结尾，别把其它端点吞进来。 */
    const isMessages = /(?:^|\/)(?:messages|messages\/count_tokens)$/.test(rest);
    if (isMessages) return void this.convertMessages(req, res, target, rest, raw);
    // 非 responses 端点（如 /models）：与协议无关，直接透传
    if (!isResponses) return void this.forward(req, res, target, rest, raw);

    const known = target.mode === "auto" ? this.resolved.get(id) : target.mode;
    if (known === "chat") return void this.convert(req, res, target, rest, raw);
    if (known === "anthropic") return void this.convertAnthropic(req, res, target, rest, raw);
    if (known === "responses") return void this.forward(req, res, target, rest, raw);

    // auto 且尚不确定：先按 responses 试一次；只有「上游根本不认这个端点」才**记住**降级 chat。
    // ⛔ 12-18：超时/断连（transient）只算本次偶发 ⇒ 本次可回落 chat 兜底，⛔ 不写 resolved ——
    //    否则一次探活抖动（18s 无数据 / socket hang up）会把整个运行期锁死在 chat 转换，
    //    上游本来是原生 Responses 协议却一直在多转一层（用户实测）。
    const verdict = await this.probeResponses(req, res, target, rest, raw);
    if (verdict === "handled") return;
    if (verdict === "unsupported") {
      this.log(`[bridge] ${id} 上游不接受 responses，改用 chat 转换`);
      this.resolved.set(id, "chat");
    }
    return void this.convert(req, res, target, rest, raw);
  }

  /** auto 模式的第一跳：先等上游**真吐第一段数据**再决定。
      200 + 无数据 ≠ 支持 responses（10-21 实测 grok-4.7：/models 有、/responses 30s 零字节），
      旧实现直接 pipe ⇒ 引擎永远停在“生成中”。超时/非 SSE 一律判 unsupported，交给 chat 重放。 */
  private probeResponses(
    req: http.IncomingMessage, res: http.ServerResponse, target: BridgeTarget, rest: string, raw: Buffer,
  ): Promise<"unsupported" | "handled" | "transient"> {
    return new Promise((resolve) => {
      const upstream = this.upstreamRequest(req, target, rest, raw);
      let settled = false;
      let probeTimer: ReturnType<typeof setTimeout> | null = null;
      let streamStarted = false;
      /* unsupported = 上游**明确不认** responses 端点（404/405/501、400 带提示、200 非 SSE）→ 可缓存降级；
         transient = 超时/断连等瞬时失败 → 本次回落 chat 重放，但不写 resolved（下次仍先试 responses）。 */
      const finish = (verdict: "unsupported" | "handled" | "transient") => {
        if (settled) return;
        settled = true;
        if (probeTimer) { clearTimeout(probeTimer); probeTimer = null; }
        resolve(verdict);
      };
      /* ⛔ 11-08：大请求（真实对话，>64KB）与连接超时同档（180s）——
         长会话请求体到 MB 级时上游本来就要 50~70 秒才吐第一段，18/30s 会把正常请求误判成
         「不支持 responses」并改走 chat（既多打一路请求、又永久降级）。
         小请求（模型检测 ~200B）保持 18s，见 BRIDGE_PROBE_IDLE_MS 注释。 */
      const idleMs = raw.byteLength < 64_000 ? BRIDGE_PROBE_IDLE_MS : Math.max(BRIDGE_PROBE_IDLE_MS, BRIDGE_CONNECT_MS);
      upstream.once("response", (up) => {
        const status = up.statusCode ?? 502;
        if (status === 404 || status === 405 || status === 501) {
          up.resume();
          return finish("unsupported");
        }
        if (status === 400) {
          const chunks: Buffer[] = [];
          let buffered = 0;
          let done = false;
          const verdictOf = () => (UNSUPPORTED_ENDPOINT_HINT.test(Buffer.concat(chunks).toString("utf8")) ? "unsupported" : "handled");
          const settle = (verdict: "unsupported" | "handled") => {
            if (done) return;
            done = true;
            if (verdict === "handled" && !res.headersSent) {
              this.counters.forwarded += 1;
              res.writeHead(status, this.responseHeaders(up.headers));
              res.end(Buffer.concat(chunks));
            }
            up.resume();
            finish(verdict);
          };
          up.on("data", (chunk: Buffer) => {
            if (done) return;
            chunks.push(chunk);
            buffered += chunk.length;
            if (buffered > 8192) settle(verdictOf());
          });
          up.once("end", () => settle(verdictOf()));
          up.once("error", () => settle("handled"));
          return;
        }
        const contentType = String(up.headers["content-type"] ?? "");
        if (status >= 200 && status < 300 && !/event-stream/i.test(contentType)) {
          this.log(`[bridge] ${target.label ?? ""} /responses 返回 ${status} ${contentType || "无 content-type"}，不是 SSE，改用 chat 转换`);
          up.resume();
          return finish("unsupported");
        }
        const start = (first: Buffer) => {
          if (streamStarted || settled) return;
          streamStarted = true;
          if (probeTimer) { clearTimeout(probeTimer); probeTimer = null; }
          this.counters.forwarded += 1;
          res.writeHead(status, this.responseHeaders(up.headers));
          if (first.length) res.write(first);
          up.pipe(res);
          this.watchForwardIdle(res, up, target.label ?? "");
          finish("handled");
        };
        up.on("data", (chunk: Buffer) => {
          if (!streamStarted) start(chunk);
        });
        up.once("end", () => { if (!streamStarted) finish("transient"); });
        up.once("error", (error: Error) => {
          if (!streamStarted) return finish("transient");
          /* ⛔ 12-18：流开始后上游断连（ECONNRESET / aborted 等）原先在这里被静默吞掉，
             而 watchForwardIdle 的 up.once("error", clear) 又清了空闲看门狗 ⇒ res 永不结束、
             引擎一个字节也收不到，只能干等 5 分钟 SSE 空闲超时（用户实测「上游 5 秒内响应，
             却几分钟没反应」）。现在立刻记日志并 end 响应：引擎按 stream closed 当场重试。 */
          this.counters.failures += 1;
          this.log(`[bridge] ${target.label ?? ""} 上游流中途断开（${error?.message ?? error}）· 已结束响应让引擎立即重试`);
          try { if (!res.writableEnded) res.end(); } catch { /* ignore */ }
        });
      });
      upstream.once("error", (error) => {
        this.counters.failures += 1;
        if (!res.headersSent) {
          this.log(`[bridge] 探测连接失败（${error.message}），本次改用 chat 转换重试（不缓存降级）`);
        }
        finish("transient");
      });
      res.once("close", () => {
        if (!settled) { try { upstream.destroy(); } catch { /* ignore */ } finish("handled"); }
      });
      /* ⛔ 计时必须从**请求发出**开始，不能等 response 事件：
         10-21 实测 grok-4.7 的 /responses 连响应头都不回，旧实现永远卡在 upstream.once("response")。 */
      probeTimer = setTimeout(() => {
        if (streamStarted || settled) return;
        this.log(`[bridge] ${target.label ?? ""} /responses 探活 ${Math.round(idleMs / 1000)}s 无响应/无数据，改用 chat 转换`);
        try { upstream.destroy(); } catch { /* ignore */ }
        finish("transient");
      }, idleMs);
      upstream.end(raw);
    });
  }

  /** 透传流空闲看门狗：上游连上后一个字节都不发时，主动断流并如实报错。
      ⛔ 不能只给 chat 转换路径加 —— 显式 responses 模式同样会永远停在“生成中”。 */
  private watchForwardIdle(res: http.ServerResponse, up: http.IncomingMessage, label: string, anthropic = false) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const fire = () => {
      if (res.writableEnded) return;
      this.counters.failures += 1;
      this.log(`[bridge] ${label} 上游 ${Math.round(BRIDGE_IDLE_MS / 1000)}s 无任何数据（响应流空闲超时）`);
      try { up.destroy(); } catch { /* ignore */ }
      try {
        const ctype = String(res.getHeader("content-type") ?? "");
        if (/event-stream/i.test(ctype)) {
          const message = `上游 ${Math.round(BRIDGE_IDLE_MS / 1000)} 秒未返回任何数据（响应流空闲超时）`;
          res.write(anthropic ? `event: error\ndata: ${JSON.stringify(anthropicErrorBody(message))}\n\n` : sseError(message));
        }
        res.end();
      } catch { /* ignore */ }
    };
    const arm = () => { clear(); timer = setTimeout(fire, BRIDGE_IDLE_MS); };
    arm();
    up.on("data", arm);
    up.once("end", clear);
    up.once("error", clear);
    res.once("close", clear);
  }

  /** 透传：体与流都不改写（上游支持 responses 时走这里，行为与直连一致）。
   *  `overrides` 供 Anthropic Messages 透传改端点 / 认证头（模型对齐后重编码的 payload 走这里）。 */
  private forward(
    req: http.IncomingMessage, res: http.ServerResponse, target: BridgeTarget, rest: string, raw: Buffer,
    overrides?: { url?: string; headers?: Record<string, string>; omit?: string[]; anthropic?: boolean },
  ) {
    const upstream = this.upstreamRequest(req, target, rest, raw, overrides ? { url: overrides.url, headers: overrides.headers, omit: overrides.omit } : undefined);
    let connectTimer: ReturnType<typeof setTimeout> | null = null;
    const clearConnect = () => { if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; } };
    connectTimer = setTimeout(() => {
      if (res.headersSent || res.writableEnded) return;
      this.counters.failures += 1;
      this.log(`[bridge] ${target.label ?? ""} 上游 ${Math.round(BRIDGE_CONNECT_MS / 1000)}s 无响应头（连接超时）`);
      try { upstream.destroy(); } catch { /* ignore */ }
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: `上游 ${Math.round(BRIDGE_CONNECT_MS / 1000)} 秒未返回响应头：${target.baseUrl}` } }));
    }, BRIDGE_CONNECT_MS);
    upstream.once("response", (up) => {
      clearConnect();
      this.counters.forwarded += 1;
      const status = up.statusCode ?? 502;
      /* 11-08：透传路径过去**不记非 2xx** ⇒ 客户报「402 Insufficient Balance」时 bridge.log 一行证据都没有
         （只能靠界面截图猜）。这里对 >=400 收集最多 2KB 正文，收尾时落一行日志（⛔ 不打 Authorization）。 */
      if (status >= 400) {
        const parts: Buffer[] = [];
        let size = 0;
        up.on("data", (chunk: Buffer) => { if (size < 2048) { parts.push(chunk); size += chunk.length; } });
        up.once("end", () => {
          this.counters.failures += 1;
          this.log(`[bridge] ${target.label ?? ""} 上游 ${status} · 透传 ${rest} · 请求体 ${raw.byteLength}B · ${Buffer.concat(parts).toString("utf8").slice(0, 300).replace(/\s+/g, " ")}`);
        });
      }
      res.writeHead(status, this.responseHeaders(up.headers));
      up.pipe(res);
      if (rest.endsWith("/responses") || rest.endsWith("/messages")) this.watchForwardIdle(res, up, target.label ?? "", Boolean(overrides?.anthropic));
      /* ⛔ 12-18：上游流中途断开挂在 up（IncomingMessage）上，不是 upstream（ClientRequest）——
         原先没有任何 'error' 监听：① 未处理错误直冲 uncaughtException（只留 voice-crash 一行）；
         ② res 永不结束，引擎干等 5 分钟 SSE 空闲超时才报错。补上：立刻记日志并结束响应。 */
      up.once("error", (error: Error) => {
        this.counters.failures += 1;
        this.log(`[bridge] ${target.label ?? ""} 上游流中途断开（${error?.message ?? error}）· 透传 ${rest} · 已结束响应`);
        try { if (!res.writableEnded) res.end(); } catch { /* ignore */ }
      });
    });
    upstream.once("error", (error) => {
      clearConnect();
      this.counters.failures += 1;
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `协议桥无法连接上游：${error.message}` } }));
      } else res.end();
    });
    res.once("close", clearConnect);
    upstream.end(raw);
  }

  /**
   * Claude Code 本地代理入口：Anthropic Messages（POST …/v1/messages）→ 当前主会话供应商。
   *   · 上游 Anthropic 协议 ⇒ 透传 /v1/messages（占位令牌换真 Key、模型对齐当前模型）；
   *   · 其它（OpenAI 兼容）⇒ Anthropic 请求翻成 Chat Completions，响应/SSE 再翻回 Anthropic。
   * ⛔ 认证只从 target.apiKey（本机代理 target）取；没有就沿用进入请求里的凭据。
   */
  private async convertMessages(req: http.IncomingMessage, res: http.ServerResponse, target: BridgeTarget, rest: string, raw: Buffer) {
    let body: any;
    try { body = JSON.parse(raw.toString("utf8")); }
    catch {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify(anthropicErrorBody("本机代理：请求体不是 JSON")));
    }
    const model = String(target.model ?? "").trim() || String(body?.model ?? "").trim();
    /* /v1/messages/count_tokens：Claude Code 用它估上下文 token —— 本地按字符数粗估，别让它撞 404
       （真实计数依赖模型 tokenizer，这里给个稳定近似值就足够界面显示用量）。 */
    if (/\/messages\/count_tokens$/.test(rest)) {
      const estimate = Math.max(1, Math.ceil(Buffer.byteLength(JSON.stringify({ system: body?.system ?? "", messages: body?.messages ?? [], tools: body?.tools ?? [] }), "utf8") / 4));
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ input_tokens: estimate }));
    }
    const apiKey = String(target.apiKey ?? "").trim() || incomingApiKey(req);
    /* 01-01：Claude Code 的会话 id（metadata.user_id 里 `session_<uuid>` 或请求头）——
       响应结束时按它记「这次请求的上下文规模」（result.usage 是整轮累计，不能当当前上下文）。 */
    const claudeSessionId = claudeSessionIdOfRequest(req.headers as Record<string, unknown>, body);

    if (target.mode === "anthropic") {
      this.counters.converted += 1;
      const payload = Buffer.from(JSON.stringify({
        ...(body && typeof body === "object" ? body : {}),
        ...(model ? { model } : {}),
      }), "utf8");
      const headers: Record<string, string> = {
        "anthropic-version": String(req.headers["anthropic-version"] ?? ANTHROPIC_VERSION),
      };
      if (apiKey) {
        headers["x-api-key"] = apiKey;
        headers["authorization"] = `Bearer ${apiKey}`;
      }
      /* ⛔ 进入请求的 x-api-key / authorization 是 Claude 侧的占位令牌（或没有 Key 时的旧值）——
         一律先删掉再按 target.apiKey 重写，别把占位令牌发给上游。 */
      return void this.forward(req, res, target, rest, payload, {
        url: anthropicMessagesUrl(target.baseUrl), headers, omit: ["authorization", "x-api-key"], anthropic: true,
      });
    }

    this.counters.converted += 1;
    const startedAt = Date.now();
    const wantStream = body?.stream !== false;
    const chatBody = anthropicToChatRequest(body, { model, stream: wantStream });
    const payload = Buffer.from(JSON.stringify(chatBody), "utf8");
    const headers: Record<string, string> = {};
    if (apiKey) headers["authorization"] = `Bearer ${apiKey}`;
    const upstream = this.upstreamRequest(req, target, rest, payload, {
      url: chatCompletionsUrl(target.baseUrl),
      headers,
      omit: ["x-api-key", "anthropic-version", "anthropic-beta", "authorization"],
    });

    let connectTimer: ReturnType<typeof setTimeout> | null = null;
    const clearConnect = () => { if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; } };
    connectTimer = setTimeout(() => {
      if (res.headersSent || res.writableEnded) return;
      this.counters.failures += 1;
      this.log(`[bridge] ${target.label ?? ""} 上游 ${Math.round(BRIDGE_CONNECT_MS / 1000)}s 无响应头（连接超时）`);
      try { upstream.destroy(); } catch { /* ignore */ }
      res.writeHead(504, { "content-type": "application/json" });
      res.end(JSON.stringify(anthropicErrorBody(`本机代理：上游 ${Math.round(BRIDGE_CONNECT_MS / 1000)} 秒未返回响应头`)));
    }, BRIDGE_CONNECT_MS);
    res.once("close", clearConnect);

    upstream.once("response", (up) => {
      clearConnect();
      const status = up.statusCode ?? 502;
      const contentType = String(up.headers["content-type"] ?? "");
      if (status >= 400) {
        const parts: Buffer[] = [];
        up.on("data", (chunk) => parts.push(chunk as Buffer));
        up.once("end", () => {
          const text = Buffer.concat(parts).toString("utf8");
          this.counters.failures += 1;
          this.log(`[bridge] ${target.label ?? ""} 上游 ${status} · 握手 ${Date.now() - startedAt}ms · 请求体 ${payload.byteLength}B · ${text.slice(0, 240).replace(/\s+/g, " ")}`);
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(anthropicErrorBody(`上游 ${status}：${text.slice(0, 600) || "请求失败"}`)));
        });
        return;
      }
      if (/event-stream/i.test(contentType) && wantStream) {
        const translator = new ChatToAnthropicStream({ model });
        const parser = new SseParser();
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(translator.begin());
        up.setEncoding("utf8");
        let finished = false;
        let idleTimer: ReturnType<typeof setTimeout> | null = null;
        const disarm = () => { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } };
        const arm = () => {
          if (finished) return;
          disarm();
          idleTimer = setTimeout(() => {
            if (finished) return;
            finished = true;
            this.counters.failures += 1;
            this.log(`[bridge] ${target.label ?? ""} 上游 ${Math.round(BRIDGE_IDLE_MS / 1000)}s 无任何数据（Anthropic 入口首字超时）`);
            try { up.destroy(); } catch { /* ignore */ }
            try { res.write(translator.fail(`上游 ${Math.round(BRIDGE_IDLE_MS / 1000)} 秒未返回任何数据（首字超时）`)); } catch { /* ignore */ }
            try { res.end(); } catch { /* ignore */ }
          }, BRIDGE_IDLE_MS);
        };
        arm();
        up.on("data", (chunk: string) => {
          arm();
          for (const data of parser.push(chunk)) {
            if (data === "[DONE]") continue;
            let parsed: any = null;
            try { parsed = JSON.parse(data); } catch { continue; }
            const out = translator.push(parsed);
            if (out) res.write(out);
          }
        });
        up.once("end", () => {
          if (finished) return;
          finished = true; disarm();
          this.log(`[bridge] ${target.label ?? ""} 完成 ${Date.now() - startedAt}ms（Anthropic 入口）`);
          /* 01-01：记下这一次请求的真实上下文规模（含缓存命中）—— CLI 会话据此显示「已用」（不走 result 累计）。 */
          recordClaudeCallUsage(claudeSessionId, contextBucketOfAnthropicUsage(translator.usageSnapshot()));
          try { res.write(translator.finish()); res.end(); } catch { /* ignore */ }
        });
        up.once("error", (error: Error) => {
          if (finished) return;
          finished = true; disarm();
          this.counters.failures += 1;
          this.log(`[bridge] ${target.label ?? ""} Anthropic 入口上游流中断：${error.message}`);
          try { res.write(translator.fail(`上游流中断：${error.message}`)); res.end(); } catch { /* ignore */ }
        });
        return;
      }
      /* 上游忽略 stream=true 回了普通 JSON（或本来非流式）：收齐后转成 Anthropic message；
         请求要流式时再包成 SSE 事件序列，Claude Code 只认 SSE。 */
      const parts: Buffer[] = [];
      up.on("data", (chunk) => parts.push(chunk as Buffer));
      up.once("end", () => {
        const text = Buffer.concat(parts).toString("utf8");
        let json: any = null;
        try { json = JSON.parse(text); } catch { json = null; }
        if (!json) {
          this.counters.failures += 1;
          res.writeHead(502, { "content-type": "application/json" });
          return res.end(JSON.stringify(anthropicErrorBody(`本机代理：上游返回无法解析的响应（${text.slice(0, 200)}）`)));
        }
        const message = chatJsonToAnthropic(json, model);
        recordClaudeCallUsage(claudeSessionId, contextBucketOfAnthropicUsage(message.usage));
        if (wantStream) {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
          res.end(anthropicMessageToSse(message));
        } else {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(message));
        }
      });
    });
    upstream.once("error", (error) => {
      clearConnect();
      this.counters.failures += 1;
      this.log(`[bridge] ${target.label ?? target.baseUrl} 上游连接失败：${error.message}`);
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify(anthropicErrorBody(`本机代理无法连接上游：${error.message}`)));
      } else { try { res.end(); } catch { /* ignore */ } }
    });
    upstream.end(payload);
  }

  /** 转换路径：Responses 请求 → Chat 请求；Chat 响应/SSE → Responses 响应/SSE。 */
  private async convert(req: http.IncomingMessage, res: http.ServerResponse, target: BridgeTarget, rest: string, raw: Buffer) {
    let body: any;
    try { body = JSON.parse(raw.toString("utf8")); }
    catch { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "协议桥：请求体不是 JSON" } })); }
    this.counters.converted += 1;
    const chatBody = toChatRequest(body);
    const payload = Buffer.from(JSON.stringify(chatBody), "utf8");
    /* ⛔⛔ 分段计时（10-17 用户口径「能回复，就是太慢了」）：
       必须能量出**握手 / 首字 / 完成**各花多久，否则永远在猜"是网关慢还是我们慢"。
       只在 bridge.log 里落一行，用户复现一次就有数据（⛔ 不打 Authorization/正文）。 */
    const t0 = Date.now();
    const chatItems = Array.isArray(chatBody?.messages) ? chatBody.messages.length : 0;
    const toolCount = Array.isArray(chatBody?.tools) ? chatBody.tools.length : 0;
    const upstream = this.upstreamRequest(req, target, rest.replace(/\/responses$/, "/chat/completions"), payload);
    let connectTimer: ReturnType<typeof setTimeout> | null = null;
    const clearConnect = () => { if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; } };
    connectTimer = setTimeout(() => {
      if (res.headersSent || res.writableEnded) return;
      this.counters.failures += 1;
      this.log(`[bridge] ${target.label ?? ""} 上游 ${Math.round(BRIDGE_CONNECT_MS / 1000)}s 无响应头（连接超时）`);
      try { upstream.destroy(); } catch { /* ignore */ }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.end(sseError(`上游 ${Math.round(BRIDGE_CONNECT_MS / 1000)} 秒未返回响应头：${target.baseUrl}`));
    }, BRIDGE_CONNECT_MS);
    res.once("close", clearConnect);

    upstream.once("response", (up) => {
      clearConnect();
      const status = up.statusCode ?? 502;
      const contentType = String(up.headers["content-type"] ?? "");
      if (status >= 400 || !/event-stream/.test(contentType)) {
        // 上游报错或给的是普通 JSON：整体缓冲后按需转换（错误体原样透传，让引擎看到上游原话）
        const parts: Buffer[] = [];
        up.on("data", (chunk) => parts.push(chunk as Buffer));
        up.once("end", () => {
          const text = Buffer.concat(parts).toString("utf8");
          if (status >= 400) {
            this.counters.failures += 1;
            this.log(`[bridge] ${target.label ?? ""} 上游 ${status} · 握手 ${Date.now() - t0}ms · 请求体 ${payload.byteLength}B · messages=${chatItems} tools=${toolCount} · ${text.slice(0, 240).replace(/\s+/g, " ")}`);
            res.writeHead(status, { "content-type": contentType || "application/json" });
            return res.end(text);
          }
          let json: any = null;
          try { json = JSON.parse(text); } catch { json = null; }
          if (!json) {
            res.writeHead(502, { "content-type": "application/json" });
            return res.end(JSON.stringify({ error: { message: `协议桥：上游返回无法解析的响应（${text.slice(0, 200)}）` } }));
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(chatJsonToResponses(json, body?.model ?? "", customToolNames(body))));
        });
        return;
      }

      // 流式：逐块把 Chat SSE 翻成 Responses SSE
      const translator = new ChatStreamTranslator(body?.model ?? "", { emitReasoning: this.emitReasoning, customTools: customToolNames(body) });
      const parser = new SseParser();
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(translator.begin());
      up.setEncoding("utf8");
      let ttftMs: number | null = null;
      /* ⛔ 空闲看门狗：上游连上了但一个字节都不发时，主动超时 + 如实报错（见文件头 BRIDGE_IDLE_MS） */
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      let finished = false;
      const disarm = () => { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } };
      const arm = () => {
        if (finished) return;
        disarm();
        idleTimer = setTimeout(() => {
          if (finished) return;
          finished = true;
          this.counters.failures += 1;
          this.log(`[bridge] ${target.label ?? ""} 上游 ${Math.round(BRIDGE_IDLE_MS / 1000)}s 无任何数据（首字超时）· 请求体 ${payload.byteLength} 字节 · 上游 ${target.baseUrl}`);
          try { up.destroy(); } catch { /* ignore */ }
          try { res.write(sseError(`上游 ${Math.round(BRIDGE_IDLE_MS / 1000)} 秒未返回任何数据（首字超时）：${target.baseUrl}`)); } catch { /* ignore */ }
          try { res.end(); } catch { /* ignore */ }
        }, BRIDGE_IDLE_MS);
      };
      arm();
      up.on("data", (chunk: string) => {
        arm();
        /* ⛔ 首字耗时：这是"太慢"最关键的指标（握手 vs 首字 vs 生成，三者要能分开看） */
        if (ttftMs === null) {
          ttftMs = Date.now() - t0;
          this.log(`[bridge] ${target.label ?? ""} 首字 ${ttftMs}ms · 配对修复 call=${lastRepair.droppedCalls} result=${lastRepair.droppedResults} · 请求体 ${payload.byteLength}B · messages=${chatItems} tools=${toolCount} · 上游 ${target.baseUrl}`);
        }
        for (const data of parser.push(chunk)) {
          if (data === "[DONE]") continue;
          let parsed: any = null;
          try { parsed = JSON.parse(data); } catch { continue; }
          const out = translator.push(parsed);
          if (out) res.write(out);
        }
      });
      up.once("end", () => {
        if (finished) return;
        finished = true; disarm();
        this.log(`[bridge] ${target.label ?? ""} 完成 ${Date.now() - t0}ms · 首字 ${ttftMs ?? -1}ms`);
        res.write(translator.finish()); res.end();
      });
      up.once("error", (error) => {
        if (finished) return;
        finished = true; disarm();
        this.counters.failures += 1;
        this.log(`[bridge] ${target.label ?? ""} 上游流中断：${error.message} · 请求体 ${payload.byteLength} 字节`);
        /* ⛔ 必须发 error 事件：只 write(finish()) 的话引擎拿到的是"正常结束但无内容" ⇒
           不报错、不重试、界面一直"生成中"（这正是 10-17 追了整轮的那个现象）。 */
        try { res.write(sseError(`上游流中断：${error.message}`)); } catch { /* ignore */ }
        res.end();
      });
    });
    upstream.once("error", (error) => {
      clearConnect();
      this.counters.failures += 1;
      this.log(`[bridge] ${target.label ?? target.baseUrl} 上游连接失败：${error.message}`);
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `协议桥无法连接上游：${error.message}` } }));
      } else { res.end(); }
    });
    upstream.end(payload);
  }

  /**
   * Anthropic 转换路径：Responses 请求 → Messages 请求；Messages 响应/SSE → Responses 响应/SSE。
   *
   * ⛔ 两处与 chat 路径不同的硬要求：
   *   ① **认证头**：引擎按 env_key 注入的是 `Authorization: Bearer <key>`，而 Anthropic 官方
   *      要 `x-api-key`。这里从 Bearer 里把 key 取出来**同时**放到 x-api-key（两种都带 ——
   *      官方与中转站各认一种，带两个不会冲突），并强制加 `anthropic-version`
   *      （缺它官方直接 400）。Authorization 本身保留在透传头里。
   *   ② **端点**：由 base 推出 `/v1/messages`（见 anthropicMessagesUrl），不是 `/chat/completions`。
   */
  private async convertAnthropic(req: http.IncomingMessage, res: http.ServerResponse, target: BridgeTarget, rest: string, raw: Buffer) {
    let body: any;
    try { body = JSON.parse(raw.toString("utf8")); }
    catch { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "协议桥：请求体不是 JSON" } })); }
    this.counters.converted += 1;
    const payload = Buffer.from(JSON.stringify(toAnthropicRequest(body)), "utf8");

    const authorization = String(req.headers.authorization ?? "");
    const apiKey = authorization.toLowerCase().startsWith("bearer ") ? authorization.slice(7).trim() : "";
    const extraHeaders: Record<string, string> = { "anthropic-version": ANTHROPIC_VERSION };
    if (apiKey) extraHeaders["x-api-key"] = apiKey;

    const upstream = this.upstreamRequest(req, target, rest, payload, {
      url: anthropicMessagesUrl(target.baseUrl),
      headers: extraHeaders,
    });

    upstream.once("response", (up) => {
      const status = up.statusCode ?? 502;
      const contentType = String(up.headers["content-type"] ?? "");
      if (status >= 400 || !/event-stream/.test(contentType)) {
        // 上游报错或给的是普通 JSON：整体缓冲后按需转换（错误体原样透传，让引擎看到上游原话）
        const parts: Buffer[] = [];
        up.on("data", (chunk) => parts.push(chunk as Buffer));
        up.once("end", () => {
          const text = Buffer.concat(parts).toString("utf8");
          if (status >= 400) {
            this.counters.failures += 1;
            res.writeHead(status, { "content-type": contentType || "application/json" });
            return res.end(text);
          }
          let json: any = null;
          try { json = JSON.parse(text); } catch { json = null; }
          if (!json) {
            res.writeHead(502, { "content-type": "application/json" });
            return res.end(JSON.stringify({ error: { message: `协议桥：上游返回无法解析的响应（${text.slice(0, 200)}）` } }));
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(anthropicJsonToResponses(json, body?.model ?? "", customToolNames(body))));
        });
        return;
      }

      const translator = new AnthropicStreamTranslator(body?.model ?? "", { emitReasoning: this.emitReasoning, customTools: customToolNames(body) });
      const parser = new SseParser();
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write(translator.begin());
      up.setEncoding("utf8");
      up.on("data", (chunk: string) => {
        // Anthropic 的 SSE 负载**已经是事件对象本身**（带 type 字段），不像 Chat 那样是
        // 「OpenAI chunk 形状」—— 所以直接交给翻译器，不需要额外解包。
        for (const data of parser.push(chunk)) {
          let parsed: any = null;
          try { parsed = JSON.parse(data); } catch { continue; }
          const out = translator.push(parsed);
          if (out) res.write(out);
        }
      });
      up.once("end", () => { res.write(translator.finish()); res.end(); });
      up.once("error", (error) => {
        this.counters.failures += 1;
        this.log(`[bridge] ${target.label ?? ""} anthropic 上游流中断：${error.message}`);
        res.write(translator.finish());
        res.end();
      });
    });
    upstream.once("error", (error) => {
      this.counters.failures += 1;
      this.log(`[bridge] ${target.label ?? target.baseUrl} anthropic 上游连接失败：${error.message}`);
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `协议桥无法连接上游：${error.message}` } }));
      } else { res.end(); }
    });
    upstream.end(payload);
  }

  /** 组装并发出上游请求（协议由上游 URL 决定；头以引擎发来的为准，凭据原样透传）。
   *  `overrides` 供 anthropic 路径改端点与补认证头（见 convertAnthropic）。 */
  private upstreamRequest(
    req: http.IncomingMessage, target: BridgeTarget, rest: string, payload: Buffer,
    overrides?: { url?: string; headers?: Record<string, string>; omit?: string[] },
  ) {
    const base = target.baseUrl.replace(/\/+$/, "");
    const url = overrides?.url
      ? new URL(overrides.url)
      : new URL(base + (rest.startsWith("/") ? rest : `/${rest}`));
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (HOP_BY_HOP.has(key.toLowerCase())) continue;
      if (typeof value === "string") headers[key] = value;
      else if (Array.isArray(value)) headers[key] = value.join(", ");
    }
    /* 12-26：Anthropic→Chat 转换时要丢掉 Anthropic 专属头（x-api-key / anthropic-version / anthropic-beta），
       否则有些 OpenAI 兼容网关会把它们当不认识的请求形态。 */
    for (const key of overrides?.omit ?? []) {
      const lower = key.toLowerCase();
      for (const existing of Object.keys(headers)) if (existing.toLowerCase() === lower) delete headers[existing];
    }
    headers["content-type"] = "application/json";
    headers["content-length"] = String(payload.length);
    /* 10-20 云端记忆 = 内部网关上行的身份凭据：
       引擎对记忆端点只发 `Authorization: Bearer sk-mem-…`，而 MEMHUB 向模型代理转发时会用
       内部服务账号的钥匙覆盖 Authorization，并把 `X-Tdai-User-Key` **原样透传**。
       这里把记忆 key 同步到这个头，账号服务才能把模型请求归到真实用户（否则按内部账号
       PPZ11 的可用模型鉴权 —— 用户勾了 4 个却只有 PPZ11 也有的 deepseek 能用）。
       ⛔ 只对 sk-mem- 记忆 key 生效，普通供应商不着这个头。
       ⛔⛔ 不能只信这个头：MEMHUB 会原样转发客户端给的 X-Tdai-User-Key ⇒ 只靠它等于
          「客户端自报身份」。再带一枚本机账号的代理令牌，账号服务要求两者指向同一用户；
          任一不匹配就拒绝（见账号服务 proxy 处的 identity-mismatch）。
       ⛔ 头一律从本机真相源覆盖，不信引擎/插件传入的同名头。 */
    if (/^bearer\s+sk-mem-/i.test(String(headers.authorization || ""))) {
      headers["x-tdai-user-key"] = String(headers.authorization).replace(/^bearer\s+/i, "").trim();
      const proxyToken = readCloudProxyToken();
      if (proxyToken) headers["x-harness-proxy-token"] = proxyToken;
    }
    // 协议特有的头（如 anthropic-version / x-api-key）在透传头之后覆盖
    if (overrides?.headers) Object.assign(headers, overrides.headers);
    /* 10-20 云端记忆：memory-proxy 的注入门是 `injectedSkipped = !conversationId`，
       而它只认 x-parent-conversation-id / x-conversation-id / x-session-id /
       x-claude-code-session-id / x-deepseek-harness-session-id / x-chat-id / x-thread-id。
       Codex 引擎一个都不发 ⇒ conversationId 恒为 null ⇒ 记忆永远不注入（连检索都不发起）。
       这里统一补一个：**优先沿用客户端自带的会话头**，没有就退到固定账号级值。
       ⛔ 固定值 = 账号级共享记忆（同账号所有会话共用一个记忆空间）；
          要按会话隔离得让引擎侧把会话 id 送进来，本层做不到（app-server 是单例）。
       ⛔ 只在该头缺席时补，绝不覆盖客户端显式传的值。 */
    if (!headers["x-conversation-id"]) {
      const conv = req.headers["x-conversation-id"] ?? req.headers["x-session-id"]
        ?? req.headers["x-claude-code-session-id"] ?? req.headers["x-chat-id"] ?? req.headers["x-thread-id"];
      headers["x-conversation-id"] = typeof conv === "string" && conv.length > 0 ? conv : "codex-harness-account";
    }
    const transport = url.protocol === "https:" ? https : http;
    const requestOptions: https.RequestOptions = {
      protocol: url.protocol, hostname: url.hostname, port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: url.pathname + url.search, method: req.method ?? "POST", headers,
    };
    /* 12-28：开了「使用网络代理」⇒ 上游请求走 HTTP 代理隧道（本机 / 局域网目标不绕）。 */
    const proxy = parseHttpProxy(upstreamProxyUrl);
    if (proxy && !isProxyBypassHost(url.hostname)) {
      requestOptions.agent = createProxyTunnelAgent(proxy, url.protocol === "https:");
    }
    return transport.request(requestOptions);
  }

  private responseHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (HOP_BY_HOP.has(key.toLowerCase())) continue;
      if (typeof value === "string") out[key] = value;
      else if (Array.isArray(value)) out[key] = value.join(", ");
    }
    return out;
  }
}
