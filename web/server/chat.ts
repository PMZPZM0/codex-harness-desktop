/**
 * 网页版 · 智能体会话（第二批 MVP）。
 *
 * 提供：
 *   GET    /api/web/chat/info                 当前引擎信息（演示引擎 / Codex 引擎、模型、是否就绪）
 *   GET    /api/web/chat/sessions             当前用户会话列表（不含消息正文）
 *   POST   /api/web/chat/sessions             新建会话
 *   GET    /api/web/chat/sessions/<id>        会话详情（含消息）
 *   PATCH  /api/web/chat/sessions/<id>        重命名
 *   DELETE /api/web/chat/sessions/<id>        删除
 *   POST   /api/web/chat/sessions/<id>/messages  发送消息（SSE 流：delta/thinking/step/done/error）
 *   POST   /api/web/chat/sessions/<id>/stop   停止当前回合
 *
 * 数据按登录用户隔离：<hubDir>/web-chat/<userId>.json（仅本人可读写）。
 * 引擎可插拔：
 *   · mock（默认，无需凭据）：流式返回演示文本，界面明显标注「演示引擎」；
 *   · codex（配置 WEB_CHAT_ENGINE=codex 且容器内可用 @openai/codex 时启用）：
 *     子进程 `codex app-server --listen stdio://`，走 initialize → thread/start → turn/start，
 *     复用桌面端同一套事件名（item/agentMessage/delta、item/started、turn/completed…）。
 * ⛔ 网页版 MVP 不处理引擎发起的审批/询问（收到即拒绝并提示），也不注入桌面端 dynamicTools。
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type http from "node:http";
import type { HubHttpRequest, HubHttpResponse } from "../../electron/hub/http-api";
import { authenticateHubRequest } from "../../electron/hub/http-api";
import { hubControlRoot } from "../../electron/hub/paths";

type ChatRole = "user" | "assistant";
type ChatMessage = {
  id: string;
  role: ChatRole;
  text: string;
  thinking?: string;
  steps?: string[];
  status?: "streaming" | "done" | "stopped" | "error";
  error?: string;
  createdAt: number;
};
type ChatSession = {
  id: string;
  userId: string;
  title: string;
  threadId?: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
};
type EngineEvent =
  | { type: "delta"; text: string }
  | { type: "thinking"; text: string }
  | { type: "step"; text: string }
  | { type: "done" }
  | { type: "error"; error: string };
type EngineInfo = { kind: "mock" | "codex"; label: string; model: string; demo: boolean; note: string };

const MAX_BODY_BYTES = 64 * 1024;

/* ── 存储（按用户一文件；原子写） ── */

function chatDir(): string {
  return path.join(hubControlRoot(), "web-chat");
}

function sanitizeId(value: string): string {
  return String(value ?? "").replace(/[^A-Za-z0-9_-]/g, "_");
}

function userFile(userId: string): string {
  return path.join(chatDir(), `${sanitizeId(userId)}.json`);
}

function readSessions(userId: string): ChatSession[] {
  try {
    const raw = JSON.parse(fs.readFileSync(userFile(userId), "utf8")) as { sessions?: unknown };
    return Array.isArray(raw?.sessions) ? (raw.sessions as ChatSession[]).filter((s) => s && typeof s.id === "string") : [];
  } catch {
    return [];
  }
}

function writeSessions(userId: string, sessions: ChatSession[]): void {
  const file = userFile(userId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ sessions }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

function ownSession(userId: string, sessionId: string): { sessions: ChatSession[]; session: ChatSession | null } {
  const sessions = readSessions(userId);
  return { sessions, session: sessions.find((s) => s.id === sessionId) ?? null };
}

/* ── 引擎：演示（mock） ── */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function demoReply(prompt: string): string {
  const trimmed = prompt.trim();
  const quoted = trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed;
  return [
    `**演示引擎回复**（尚未配置模型凭据）`,
    "",
    `已收到你的需求：「${quoted}」`,
    "",
    "当前网页版运行在**演示模式**：界面的流式输出、步骤展示、停止与历史会话都可以完整验证，但回复是本地生成的示例文本，不是真实模型回答。",
    "",
    "要接入真实智能体，请管理员在服务器配置：",
    "```bash",
    "# web/.env 追加以下变量后重启容器",
    "WEB_CHAT_ENGINE=codex",
    "WEB_CHAT_MODEL=<模型名，可选>",
    "OPENAI_API_KEY=<你的 API Key 或中转站 Key>",
    "```",
    "并在构建镜像时带上 Codex CLI（`INSTALL_CODEX=1`），详见 `web/README.md` 的「网页会话」一节。",
  ].join("\n");
}

async function mockStream(prompt: string, signal: AbortSignal, onEvent: (ev: EngineEvent) => void): Promise<void> {
  onEvent({ type: "step", text: "解析任务描述" });
  await sleep(260);
  if (signal.aborted) return;
  onEvent({ type: "step", text: "整理回复结构（演示引擎）" });
  await sleep(220);
  if (signal.aborted) return;
  onEvent({ type: "thinking", text: "演示引擎不调用模型，仅模拟思考与流式输出过程。" });
  const text = demoReply(prompt);
  /* 按小块流式吐出，模拟真实模型逐字返回。 */
  for (let i = 0; i < text.length; i += 14) {
    if (signal.aborted) return;
    onEvent({ type: "delta", text: text.slice(i, i + 14) });
    await sleep(18);
  }
  if (!signal.aborted) onEvent({ type: "done" });
}

/* ── 引擎：Codex app-server ── */

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
type TurnListener = (method: string, params: Record<string, unknown>) => void;

class CodexEngine {
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Map<string, TurnListener>();
  private turns = new Map<string, { threadId: string; turnId: string }>();

  info(): EngineInfo {
    const model = String(process.env.WEB_CHAT_MODEL ?? "").trim();
    return {
      kind: "codex",
      label: "Codex 引擎",
      model,
      demo: false,
      note: "通过服务器上的 codex app-server 运行；审批/询问卡在网页版 MVP 中暂不支持（引擎请求会被拒绝）。",
    };
  }

  private binary(): string {
    return String(process.env.WEB_CODEX_BIN ?? "").trim() || "codex";
  }

  private async ensure(): Promise<void> {
    if (this.child && this.child.exitCode === null) return;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const args = ["app-server", "--listen", "stdio://"];
      const child = spawn(this.binary(), args, {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env },
        windowsHide: true,
      });
      this.child = child;
      child.on("error", (error) => this.failAll(new Error(`无法启动 Codex 引擎（${this.binary()}）：${error.message}`)));
      child.on("exit", (code) => this.failAll(new Error(`Codex 引擎已退出（code=${code ?? "unknown"}）`)));
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (process.env.WEB_CHAT_DEBUG === "1") console.error("[codex-stderr]", String(chunk).trim().slice(0, 400));
      });
      const rl = readline.createInterface({ input: child.stdout });
      rl.on("line", (line: string) => this.onLine(line));
      await this.request("initialize", {
        clientInfo: { name: "codex_harness_web", title: "Codex Harness Web", version: "0.1.0" },
        capabilities: { experimentalApi: true },
      });
      this.write({ method: "initialized", params: {} });
    })();
    try { await this.starting; } finally { this.starting = null; }
  }

  private failAll(error: Error): void {
    for (const [, p] of this.pending) p.reject(error);
    this.pending.clear();
    for (const [threadId, listener] of this.listeners) listener("turn/failed", { threadId, turn: { error: { message: error.message } } });
    this.child = null;
  }

  private write(payload: unknown): void {
    if (!this.child?.stdin?.writable) throw new Error("Codex 引擎不可用（stdin 已关闭）");
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.write({ id, method, params }); } catch (error) { this.pending.delete(id); reject(error as Error); }
    });
  }

  private onLine(line: string): void {
    let msg: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && msg.method && (msg.result === undefined && msg.error === undefined)) {
      /* 引擎发起的服务端请求（审批/询问等）：网页版 MVP 一律拒绝，避免回合挂死。 */
      try { this.write({ id: msg.id, error: { code: -32001, message: "网页版 MVP 暂不支持交互式审批，请改用可自动执行的只读/工作区操作" } }); } catch { /* 忽略 */ }
      return;
    }
    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(typeof msg.error === "object" && msg.error ? String((msg.error as { message?: unknown }).message ?? "引擎请求失败") : String(msg.error)));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method) {
      const params = (msg.params ?? {}) as Record<string, unknown>;
      const threadId = String(params.threadId ?? "");
      if (!threadId) return;
      const listener = this.listeners.get(threadId);
      if (listener) listener(msg.method, params);
    }
  }

  /** 跑一个回合：把引擎通知归一成 delta/thinking/step/done/error 回调。 */
  async stream(args: {
    session: ChatSession;
    prompt: string;
    cwd: string;
    signal: AbortSignal;
    onEvent: (ev: EngineEvent) => void;
    setThreadId: (threadId: string) => void;
  }): Promise<void> {
    const { session, prompt, cwd, signal, onEvent, setThreadId } = args;
    await this.ensure();
    const model = String(process.env.WEB_CHAT_MODEL ?? "").trim();
    let threadId = String(session.threadId ?? "").trim();
    if (!threadId) {
      fs.mkdirSync(cwd, { recursive: true });
      const started = await this.request("thread/start", {
        ...(model ? { model } : {}),
        cwd,
        approvalPolicy: String(process.env.WEB_CODEX_APPROVAL ?? "never"),
        sandbox: String(process.env.WEB_CODEX_SANDBOX ?? "workspace-write"),
      }) as { thread?: { id?: unknown }; threadId?: unknown };
      threadId = String(started?.thread?.id ?? started?.threadId ?? "");
      if (!threadId) throw new Error("Codex 引擎未返回 threadId");
      setThreadId(threadId);
      session.threadId = threadId;
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      const sentByItem = new Map<string, number>();
      let commandOpen = false;
      const finish = (ev?: EngineEvent) => {
        if (settled) return;
        settled = true;
        this.listeners.delete(threadId);
        if (ev) onEvent(ev);
        resolve();
      };
      const listener: TurnListener = (method, p) => {
        if (settled) return;
        if (method === "item/agentMessage/delta") {
          const delta = String(p.delta ?? "");
          if (!delta) return;
          const itemId = String(p.itemId ?? "");
          sentByItem.set(itemId, (sentByItem.get(itemId) ?? 0) + delta.length);
          onEvent({ type: "delta", text: delta });
          return;
        }
        if (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") {
          const delta = String(p.delta ?? "");
          if (delta) onEvent({ type: "thinking", text: delta });
          return;
        }
        if (method === "item/started") {
          const item = (p.item ?? {}) as Record<string, unknown>;
          const type = String(item.type ?? "");
          if (type === "commandExecution") {
            commandOpen = true;
            onEvent({ type: "step", text: `执行命令：${String(item.command ?? "").slice(0, 160)}` });
          } else if (type === "mcpToolCall" || type === "dynamicToolCall") {
            onEvent({ type: "step", text: `工具调用：${String(item.tool ?? item.server ?? "tool").slice(0, 120)}` });
          } else if (type === "fileChange") {
            onEvent({ type: "step", text: `修改文件：${String(item.path ?? item.relPath ?? "").slice(0, 160)}` });
          } else if (type === "webSearch") {
            onEvent({ type: "step", text: `搜索：${String(item.query ?? "").slice(0, 120)}` });
          }
          return;
        }
        if (method === "item/commandExecution/outputDelta") {
          if (!commandOpen) return;
          const delta = String(p.delta ?? "");
          if (delta && delta.trim()) onEvent({ type: "step", text: delta.trim().slice(0, 200) });
          return;
        }
        if (method === "item/completed") {
          const item = (p.item ?? {}) as Record<string, unknown>;
          if (item.type === "commandExecution") commandOpen = false;
          if (item.type === "agentMessage" && typeof item.text === "string") {
            const id = String(item.id ?? "");
            const sent = sentByItem.get(id) ?? 0;
            if (item.text.length > sent) {
              sentByItem.set(id, item.text.length);
              onEvent({ type: "delta", text: item.text.slice(sent) });
            }
          }
          return;
        }
        if (method === "turn/completed") { finish({ type: "done" }); return; }
        if (method === "turn/failed" || method === "turn/interrupted" || method === "turn/aborted") {
          const reason = String((p.turn as { error?: { message?: unknown } } | undefined)?.error?.message ?? "");
          if (method === "turn/interrupted" || method === "turn/aborted") finish({ type: "done" });
          else finish({ type: "error", error: reason || `回合异常结束（${method}）` });
        }
      };
      this.listeners.set(threadId, listener);
      const onAbort = () => {
        const active = this.turns.get(session.id);
        if (active?.turnId) {
          this.request("turn/interrupt", { threadId: active.threadId, turnId: active.turnId }).catch(() => undefined);
        }
        /* 等引擎收尾最多 1.5s，超时直接结束（listen 解绑，后续事件丢弃）。 */
        setTimeout(() => finish({ type: "done" }), 1500).unref?.();
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.request("turn/start", {
        threadId,
        input: [{ type: "text", text: prompt, text_elements: [] }],
        ...(model ? { model } : {}),
      }).then((res) => {
        const started = (res ?? {}) as { turn?: { id?: unknown }; turnId?: unknown };
        this.turns.set(session.id, { threadId, turnId: String(started.turn?.id ?? started.turnId ?? "") });
      }).catch((error: unknown) => finish({ type: "error", error: error instanceof Error ? error.message : String(error) }));
    });
  }
}

let codexEngine: CodexEngine | null = null;

function activeEngine(): { kind: "mock" | "codex"; info: EngineInfo } {
  const kind = String(process.env.WEB_CHAT_ENGINE ?? "mock").trim().toLowerCase() === "codex" ? "codex" : "mock";
  if (kind === "codex") {
    if (!codexEngine) codexEngine = new CodexEngine();
    return { kind, info: codexEngine.info() };
  }
  const model = String(process.env.WEB_CHAT_MODEL ?? "").trim();
  return {
    kind: "mock",
    info: {
      kind: "mock",
      label: "演示引擎",
      model,
      demo: true,
      note: "尚未配置模型凭据：回复是本地演示文本。管理员按 web/README.md「网页会话」配置 WEB_CHAT_ENGINE=codex 与模型 Key 后重启容器即可切换真实引擎。",
    },
  };
}

/* ── HTTP 处理 ── */

const activeStreams = new Map<string, AbortController>();

function json(status: number, payload: unknown): HubHttpResponse {
  return { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, body: JSON.stringify(payload) };
}

function sendHub(res: http.ServerResponse, out: HubHttpResponse): void {
  res.writeHead(out.status, { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", ...out.headers });
  res.end(out.body);
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let rejected = false;
    req.on("data", (chunk: Buffer) => {
      if (rejected) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { rejected = true; resolve(null); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (rejected) return;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text);
        resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null);
      } catch { resolve(null); }
    });
    req.on("error", () => { if (!rejected) resolve(null); });
  });
}

function summaryOf(session: ChatSession) {
  const last = session.messages[session.messages.length - 1];
  return {
    id: session.id,
    title: session.title,
    updatedAt: session.updatedAt,
    createdAt: session.createdAt,
    messageCount: session.messages.length,
    preview: last ? String(last.text ?? "").slice(0, 80) : "",
  };
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** 处理 `/api/web/chat*`；非本前缀返回 false。 */
export async function handleChatHttp(req: http.IncomingMessage, reqUrl: string, res: http.ServerResponse): Promise<boolean> {
  const url = new URL(reqUrl, "http://localhost");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (pathname !== "/api/web/chat" && !pathname.startsWith("/api/web/chat/")) return false;
  const method = String(req.method || "GET").toUpperCase();
  const hubReq: HubHttpRequest = { method, path: pathname, headers: req.headers, body: "" };
  const auth = authenticateHubRequest(hubReq);
  if (!auth.ok) { sendHub(res, auth.response); return true; }
  const userId = String(auth.user.id ?? "");
  if (!userId) { sendJson(res, 401, { ok: false, error: "未登录" }); return true; }

  if (pathname === "/api/web/chat/info" && method === "GET") {
    const { info } = activeEngine();
    sendJson(res, 200, { ok: true, engine: info });
    return true;
  }

  if (pathname === "/api/web/chat/sessions") {
    if (method === "GET") {
      const sessions = readSessions(userId).sort((a, b) => b.updatedAt - a.updatedAt).map(summaryOf);
      sendJson(res, 200, { ok: true, sessions });
      return true;
    }
    if (method === "POST") {
      const body = await readJsonBody(req) ?? {};
      const now = Date.now();
      const session: ChatSession = {
        id: newId("chat"), userId,
        title: String(body.title ?? "").trim().slice(0, 60) || "新对话",
        createdAt: now, updatedAt: now, messages: [],
      };
      const sessions = readSessions(userId);
      sessions.push(session);
      writeSessions(userId, sessions);
      sendJson(res, 200, { ok: true, session });
      return true;
    }
  }

  const match = /^\/api\/web\/chat\/sessions\/([^/]+)(?:\/(messages|stop))?$/.exec(pathname);
  if (!match) { sendJson(res, 404, { ok: false, error: "接口不存在" }); return true; }
  const sessionId = decodeURIComponent(match[1]);
  const sub = match[2] ?? "";
  const { sessions, session } = ownSession(userId, sessionId);
  if (!session) { sendJson(res, 404, { ok: false, error: "会话不存在或已删除" }); return true; }

  if (!sub && method === "GET") { sendJson(res, 200, { ok: true, session }); return true; }
  if (!sub && method === "PATCH") {
    const body = await readJsonBody(req);
    if (!body) { sendJson(res, 400, { ok: false, error: "请求体必须是 JSON 对象" }); return true; }
    const title = String(body.title ?? "").trim().slice(0, 60);
    if (title) { session.title = title; session.updatedAt = Date.now(); writeSessions(userId, sessions); }
    sendJson(res, 200, { ok: true, session });
    return true;
  }
  if (!sub && method === "DELETE") {
    activeStreams.get(sessionId)?.abort();
    writeSessions(userId, sessions.filter((s) => s.id !== sessionId));
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (sub === "stop" && method === "POST") {
    activeStreams.get(sessionId)?.abort();
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (sub === "messages" && method === "POST") {
    const body = await readJsonBody(req);
    if (!body) { sendJson(res, 400, { ok: false, error: "请求体必须是 JSON 对象" }); return true; }
    const text = String(body.text ?? "").trim();
    if (!text) { sendJson(res, 400, { ok: false, error: "消息内容不能为空" }); return true; }
    if (text.length > 20000) { sendJson(res, 400, { ok: false, error: "消息过长（上限 20000 字）" }); return true; }
    if (activeStreams.has(sessionId)) { sendJson(res, 409, { ok: false, error: "当前会话正在回复中，请先停止或等待完成" }); return true; }

    const now = Date.now();
    const userMsg: ChatMessage = { id: newId("msg"), role: "user", text, createdAt: now };
    const assistantMsg: ChatMessage = { id: newId("msg"), role: "assistant", text: "", thinking: "", steps: [], status: "streaming", createdAt: now + 1 };
    session.messages.push(userMsg, assistantMsg);
    if (session.messages.filter((m) => m.role === "user").length === 1 && session.title === "新对话") {
      session.title = text.replace(/\s+/g, " ").slice(0, 24);
    }
    session.updatedAt = now;
    writeSessions(userId, sessions);

    /* SSE 流式响应 */
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    });
    res.flushHeaders?.();
    const send = (payload: unknown) => { try { res.write(`data: ${JSON.stringify(payload)}\n\n`); } catch { /* 客户端已断开 */ } };

    const controller = new AbortController();
    activeStreams.set(sessionId, controller);
    let clientGone = false;
    res.on("close", () => { if (!res.writableEnded) { clientGone = true; controller.abort(); } });

    const { kind, info } = activeEngine();
    let stopped = false;
    const onEvent = (ev: EngineEvent) => {
      if (ev.type === "delta") { assistantMsg.text += ev.text; send({ type: "delta", text: ev.text }); return; }
      if (ev.type === "thinking") { assistantMsg.thinking = `${assistantMsg.thinking ?? ""}${ev.text}`; send({ type: "thinking", text: ev.text }); return; }
      if (ev.type === "step") { assistantMsg.steps = [...(assistantMsg.steps ?? []), ev.text]; send({ type: "step", text: ev.text }); return; }
      if (ev.type === "error") { assistantMsg.status = "error"; assistantMsg.error = ev.error; send({ type: "error", error: ev.error }); }
    };

    try {
      if (kind === "codex") {
        await codexEngine!.stream({
          session, prompt: text, cwd: path.join(chatDir(), "workspaces", sanitizeId(userId), sanitizeId(sessionId)),
          signal: controller.signal, onEvent,
          setThreadId: (threadId) => { session.threadId = threadId; writeSessions(userId, readSessions(userId).map((s) => (s.id === sessionId ? session : s))); },
        });
      } else {
        await mockStream(text, controller.signal, onEvent);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      assistantMsg.status = "error";
      assistantMsg.error = message;
      send({ type: "error", error: message });
    } finally {
      activeStreams.delete(sessionId);
      if (controller.signal.aborted) stopped = true;
      if (assistantMsg.status === "streaming") assistantMsg.status = stopped ? "stopped" : "done";
      if (assistantMsg.status === "error" && !assistantMsg.text.trim() && !stopped) assistantMsg.text = assistantMsg.text || "（没有收到回复）";
      session.updatedAt = Date.now();
      /* 重新读盘再合并，避免覆盖并发修改（列表/重命名等）。 */
      const latest = readSessions(userId);
      const next = latest.map((s) => (s.id === sessionId ? session : s));
      if (!next.some((s) => s.id === sessionId)) next.push(session);
      try { writeSessions(userId, next); } catch { /* 写盘失败不阻断响应收尾 */ }
      send({ type: "done", message: assistantMsg, engine: info.kind });
      try { if (!res.writableEnded) res.end(); } catch { /* 已断开 */ }
    }
    return true;
  }

  sendJson(res, 405, { ok: false, error: "不支持的请求方法" });
  return true;
}
