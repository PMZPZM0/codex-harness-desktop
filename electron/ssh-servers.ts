import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client, type ClientChannel, type ConnectConfig } from "ssh2";

/**
 * SSH 服务器连接管理（harness 自持，不入 config.toml）。
 * 持久化在 userData/ssh-servers.json，跟随 app-settings.json 的既有模式。
 *
 * - 服务器列表 CRUD + 启用开关：enabled=false 只是不参与自动连接/展示为停用，配置保留。
 * - testSshConnection：真实 TCP+SSH 握手 + 采集主机指纹与远端系统信息，返回延迟与错误信息。
 * - execSshCommand：一次性命令执行（设置页「运行命令」）。
 * - SshSessionManager：交互式 shell 会话（跳板机/初始目录/登录后命令/窗口尺寸），供设置页内置终端使用。
 * - 凭据（密码/私钥/口令）明文存本机配置目录——桌面应用本地文件的安全边界与浏览器保存密码一致。
 */

/** 跳板机（ProxyJump）：先连到跳板机，再由它 forwardOut 到目标主机。 */
export type SshJumpHost = {
  host: string;
  port?: number;
  username: string;
  authType?: "password" | "key";
  password?: string;
  privateKey?: string;
  keyPath?: string;
  passphrase?: string;
};

export type SshServer = {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: "password" | "key";
  password?: string;
  privateKey?: string;
  keyPath?: string;
  passphrase?: string;
  enabled: boolean;
  createdAt: string;
  /** 分组（如：生产 / 测试 / 客户） */
  group?: string;
  tags?: string[];
  notes?: string;
  favorite?: boolean;
  /** 登录后自动执行的命令（如 tmux a 或 export FOO=1） */
  startupCommand?: string;
  /** 初始工作目录（连接后先 cd 过去） */
  remotePath?: string;
  /** 心跳间隔（秒），0 或留空表示不发送 */
  keepaliveInterval?: number;
  /** 连接超时（秒） */
  connectTimeout?: number;
  /** 终端类型，默认 xterm-256color */
  termType?: string;
  jumpHost?: SshJumpHost | null;
  lastConnectedAt?: string;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestError?: string;
  lastTestLatencyMs?: number;
  lastFingerprint?: string;
  lastServerInfo?: SshServerInfo;
  /** 自动发现标记：true = 从本机 ~/.ssh/config 或 known_hosts 自动识别进来的（可编辑；删除后不再被扫回） */
  autoDiscovered?: boolean;
};

export type SshServerInfo = { hostname?: string; uname?: string; user?: string; uptime?: string; os?: string };

export type SshTestResult = {
  ok: boolean;
  latencyMs?: number;
  error?: string;
  /** 主机密钥指纹，形如 SHA256:xxxx（base64） */
  fingerprint?: string;
  serverInfo?: SshServerInfo;
  /** 认证失败时服务端允许的认证方式 */
  authMethods?: string[];
};

export type SshExecResult = { ok: boolean; stdout?: string; stderr?: string; code?: number; latencyMs?: number; error?: string };

function serversFile(userData: string) {
  return path.join(userData, "ssh-servers.json");
}

/** 读盘时归一化，保证老配置（无 tags/group 等字段）也能安全用于新 UI */
function normalize(server: SshServer): SshServer {
  const tags = Array.isArray(server.tags)
    ? server.tags.filter((tag) => typeof tag === "string" && tag.trim()).map((tag) => tag.trim())
    : [];
  return {
    ...server,
    port: Number(server.port) || 22,
    authType: server.authType === "key" ? "key" : "password",
    tags,
    enabled: server.enabled !== false,
    jumpHost: server.jumpHost && server.jumpHost.host ? server.jumpHost : null,
    autoDiscovered: server.autoDiscovered === true,
  };
}

/** 读 SSH 服务器档案并逐条归一化；文件不存在或坏了返回空数组。 */
export async function readSshServers(userData: string): Promise<SshServer[]> {
  try {
    const raw = await fs.readFile(serversFile(userData), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SshServer[]).map(normalize) : [];
  } catch {
    return [];
  }
}

/** 整份写回 SSH 服务器档案（先建目录，保持缩进）。 */
export async function writeSshServers(userData: string, servers: SshServer[]): Promise<void> {
  await fs.mkdir(userData, { recursive: true });
  await fs.writeFile(serversFile(userData), JSON.stringify(servers, null, 2), "utf8");
}

/** 保存（新增或按 id 覆盖）并返回落盘后的完整列表 */
export async function saveSshServer(userData: string, input: SshServer): Promise<SshServer[]> {
  const servers = await readSshServers(userData);
  const index = servers.findIndex((server) => server.id === input.id);
  if (index >= 0) servers[index] = normalize({ ...servers[index], ...input });
  else servers.push(normalize(input));
  await writeSshServers(userData, servers);
  return servers;
}

/** 按 id 列表删除 SSH 服务器，返回删除后的列表（⛔ 只认显式 id）。自动发现的条目删除后记入忽略表，避免下次扫描又冒出来。 */
export async function deleteSshServer(userData: string, ids: string[]): Promise<SshServer[]> {
  const set = new Set(ids);
  const current = await readSshServers(userData);
  const dismissedKeys = current.filter((server) => set.has(server.id) && server.autoDiscovered).map((server) => discoveredKeyOf(server.host, server.port));
  const servers = current.filter((server) => !set.has(server.id));
  await writeSshServers(userData, servers);
  if (dismissedKeys.length) await rememberSshDismissed(userData, dismissedKeys);
  return servers;
}

/** 批量启用/停用 SSH 服务器，返回更新后的列表。 */
export async function setSshServerEnabled(userData: string, ids: string[], enabled: boolean): Promise<SshServer[]> {
  const set = new Set(ids);
  const servers = await readSshServers(userData);
  for (const server of servers) if (set.has(server.id)) server.enabled = enabled;
  await writeSshServers(userData, servers);
  return servers;
}

/* ── 本机 SSH 自动发现（12-20）：读 ~/.ssh/config 与 known_hosts，把未保存过的主机自动加入列表 ── */

/** 一个从本机 SSH 配置里解析出来的候选服务器（尚未落盘）。 */
export type SshDiscoveredCandidate = {
  name: string;
  host: string;
  port: number;
  username: string;
  keyPath?: string;
  source: "config" | "known_hosts";
};

/** 主机去重键：`host:port` 小写（已有条目 / 忽略表 / 扫描结果共用同一口径）。 */
function discoveredKeyOf(host: string, port: number): string {
  return `${String(host || "").trim().toLowerCase()}:${Number(port) || 22}`;
}

function dismissedFile(userData: string) {
  return path.join(userData, "ssh-discovered-dismissed.json");
}

/** 读「已删除的自动发现主机」忽略表；文件缺失或损坏返回空数组。 */
async function readSshDismissed(userData: string): Promise<string[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(dismissedFile(userData), "utf8"));
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** 把主机键记入忽略表（用户删掉的自动发现条目不再被扫描加回来）。 */
async function rememberSshDismissed(userData: string, keys: string[]): Promise<void> {
  if (!keys.length) return;
  const merged = new Set((await readSshDismissed(userData)).map((key) => key.toLowerCase()));
  for (const key of keys) merged.add(key.toLowerCase());
  await fs.mkdir(userData, { recursive: true });
  await fs.writeFile(dismissedFile(userData), JSON.stringify([...merged], null, 2), "utf8");
}

function expandHome(value: string, home: string): string {
  const v = value.trim();
  if (v === "~") return home;
  if (v.startsWith("~/") || v.startsWith("~\\")) return path.join(home, v.slice(2));
  return v;
}

/**
 * 解析 ~/.ssh/config 文本 → 候选服务器。
 * 只取具体 Host 别名（`*` / `?` / `!` 通配块跳过）；HostName 缺省时用别名当主机；
 * User 缺省用当前系统用户名兜底；IdentityFile 取块内第一条并展开 `~`。
 */
export function parseSshConfigText(text: string, homeDir: string, fallbackUser: string): SshDiscoveredCandidate[] {
  const out: SshDiscoveredCandidate[] = [];
  let block: { aliases: string[]; hostName?: string; user?: string; port?: number; identity?: string } | null = null;
  const flush = () => {
    if (!block) return;
    for (const alias of block.aliases) {
      if (!alias || /[*?!]/.test(alias)) continue;
      out.push({
        name: alias,
        host: block.hostName || alias,
        port: block.port || 22,
        username: block.user || fallbackUser,
        keyPath: block.identity ? expandHome(block.identity, homeDir) : undefined,
        source: "config",
      });
    }
    block = null;
  };
  for (const raw of String(text ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim().replace(/^"(.*)"$/, "$1");
    if (key === "host") {
      flush();
      block = { aliases: value.split(/\s+/).filter(Boolean) };
    } else if (!block) {
      continue; // Host 块之前的全局选项
    } else if (key === "hostname") block.hostName = value;
    else if (key === "user") block.user = value;
    else if (key === "port") {
      const port = parseInt(value, 10);
      if (port > 0 && port < 65536) block.port = port;
    } else if (key === "identityfile" && !block.identity) block.identity = value;
  }
  flush();
  return out;
}

/**
 * 解析 ~/.ssh/known_hosts 文本 → 候选服务器。
 * 跳过哈希主机名（`|1|…` 无法反解）与 `@cert-authority` / `@revoked` 行；`[host]:port` 拆出端口；
 * 同一 host:port 只出一条。
 */
export function parseKnownHostsText(text: string, fallbackUser: string): SshDiscoveredCandidate[] {
  const out: SshDiscoveredCandidate[] = [];
  const seen = new Set<string>();
  for (const raw of String(text ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("@")) continue;
    const hostField = line.split(/\s+/)[0];
    if (!hostField) continue;
    for (const token of hostField.split(",")) {
      const t = token.trim();
      if (!t || t.startsWith("|") || /[*?!]/.test(t)) continue;
      let host = t;
      let port = 22;
      const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(t);
      if (bracketed) {
        host = bracketed[1];
        port = Number(bracketed[2]) || 22;
      }
      if (!host) continue;
      const key = discoveredKeyOf(host, port);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name: host, host, port, username: fallbackUser, source: "known_hosts" });
    }
  }
  return out;
}

/**
 * 合并本机发现候选与已保存列表：同 host:port 已有条目跳过（不覆盖用户改动）、忽略表里的跳过；
 * 其余作为 autoDiscovered 条目追加。纯函数，便于预检测试。
 */
export function mergeDiscoveredServers(
  existing: SshServer[],
  candidates: SshDiscoveredCandidate[],
  dismissed: string[],
  now = new Date().toISOString(),
): { servers: SshServer[]; added: number } {
  const known = new Set(existing.map((server) => discoveredKeyOf(server.host, server.port)));
  const skip = new Set(dismissed.map((key) => key.toLowerCase()));
  const servers = [...existing];
  let added = 0;
  for (const candidate of candidates) {
    const key = discoveredKeyOf(candidate.host, candidate.port);
    if (known.has(key) || skip.has(key)) continue;
    known.add(key);
    added += 1;
    servers.push({
      id: crypto.randomUUID(),
      name: candidate.name || candidate.host,
      host: candidate.host,
      port: candidate.port || 22,
      username: candidate.username || "",
      authType: candidate.keyPath ? "key" : "password",
      password: "",
      keyPath: candidate.keyPath || "",
      enabled: true,
      createdAt: now,
      autoDiscovered: true,
      notes: candidate.source === "config" ? "自动发现自本机 ~/.ssh/config" : "自动发现自本机 ~/.ssh/known_hosts",
    });
  }
  return { servers, added };
}

async function defaultSshKey(homeDir: string): Promise<string> {
  for (const name of ["id_ed25519", "id_rsa", "id_ecdsa"]) {
    const candidate = path.join(homeDir, ".ssh", name);
    try { await fs.access(candidate); return candidate; } catch { /* 试下一个 */ }
  }
  return "";
}

/**
 * 扫描本机 ~/.ssh/config 与 ~/.ssh/known_hosts，把尚未保存过的主机自动加入列表并落盘。
 * 已有条目（同 host:port）与用户删过的忽略项不动；返回合并后的完整列表与新增数。
 */
export async function discoverLocalSshServers(userData: string, homeDir = os.homedir()): Promise<{ servers: SshServer[]; added: number }> {
  const existing = await readSshServers(userData);
  let configText = "";
  let knownText = "";
  try { configText = await fs.readFile(path.join(homeDir, ".ssh", "config"), "utf8"); } catch { /* 没有配置文件 */ }
  try { knownText = await fs.readFile(path.join(homeDir, ".ssh", "known_hosts"), "utf8"); } catch { /* 没有 known_hosts */ }
  let fallbackUser = "root";
  try { fallbackUser = os.userInfo().username || "root"; } catch { /* 取不到就用 root 兜底 */ }
  const candidates = [...parseSshConfigText(configText, homeDir, fallbackUser), ...parseKnownHostsText(knownText, fallbackUser)];
  if (!candidates.length) return { servers: existing, added: 0 };
  const fallbackKey = await defaultSshKey(homeDir);
  if (fallbackKey) for (const candidate of candidates) if (!candidate.keyPath) candidate.keyPath = fallbackKey;
  const merged = mergeDiscoveredServers(existing, candidates, await readSshDismissed(userData));
  if (merged.added > 0) await writeSshServers(userData, merged.servers);
  return merged;
}

/** 导出连接配置。includeSecrets=false 时剔除密码/私钥/口令，便于安全分享。 */
export function exportSshServers(servers: SshServer[], includeSecrets: boolean): string {
  const payload = servers.map((server) => {
    if (includeSecrets) return server;
    const { password, privateKey, passphrase, jumpHost, ...rest } = server;
    return {
      ...rest,
      jumpHost: jumpHost ? { host: jumpHost.host, port: jumpHost.port, username: jumpHost.username, authType: jumpHost.authType } : null,
    };
  });
  return JSON.stringify({ kind: "codex-harness-ssh", version: 1, exportedAt: new Date().toISOString(), servers: payload }, null, 2);
}

/** 导入：兼容「裸数组」与 {servers:[]} 两种形态；不信任外部 id，导入时一律新建 */
export function parseSshImport(raw: string): SshServer[] {
  const parsed = JSON.parse(raw);
  const list: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.servers) ? parsed.servers : [];
  const now = new Date().toISOString();
  return list
    .map((entry) => {
      const server = entry as Partial<SshServer>;
      return normalize({
        id: "",
        name: String(server.name ?? "").trim(),
        host: String(server.host ?? "").trim(),
        port: Number(server.port) || 22,
        username: String(server.username ?? "").trim(),
        authType: server.authType === "key" ? "key" : "password",
        password: server.password ?? "",
        privateKey: server.privateKey ?? "",
        keyPath: server.keyPath ?? "",
        passphrase: server.passphrase ?? "",
        enabled: server.enabled !== false,
        createdAt: server.createdAt || now,
        group: server.group ?? "",
        tags: server.tags ?? [],
        notes: server.notes ?? "",
        favorite: server.favorite === true,
        startupCommand: server.startupCommand ?? "",
        remotePath: server.remotePath ?? "",
        keepaliveInterval: server.keepaliveInterval,
        connectTimeout: server.connectTimeout,
        termType: server.termType ?? "",
        jumpHost: server.jumpHost ?? null,
      });
    })
    .filter((server) => server.name && server.host && server.username);
}

async function readKeyText(keyPath: string, label: string): Promise<string> {
  try {
    return await fs.readFile(keyPath, "utf8");
  } catch (error: any) {
    throw new Error(`${label}无法读取 ${keyPath}：${error.message}`);
  }
}

/** 构造认证配置；粘贴的私钥内容优先于 keyPath */
async function authConfig(input: {
  username: string;
  authType: "password" | "key";
  password?: string;
  privateKey?: string;
  keyPath?: string;
  passphrase?: string;
}) {
  if (input.authType === "password") return { username: input.username, password: input.password ?? "" };
  let key = (input.privateKey ?? "").trim();
  if (!key && input.keyPath?.trim()) key = (await readKeyText(input.keyPath.trim(), "私钥文件")).trim();
  if (!key) throw new Error("未配置私钥：请粘贴私钥内容或填写私钥文件路径");
  return { username: input.username, privateKey: key, passphrase: input.passphrase || undefined };
}

/**
 * 换算成 ssh2 connect 配置。
 * - 支持跳板机：先连跳板机再 forwardOut 到目标主机，拿到的 socket 作为 sock 传入。
 * - hostHash + hostVerifier 用于采集主机指纹（不阻断连接，等同「首次信任并记录」）。
 */
async function buildConnectConfig(
  server: SshServer,
  options: { timeoutMs: number; keepaliveMs?: number; onFingerprint?: (fingerprint: string) => void },
): Promise<{ config: ConnectConfig & Record<string, unknown>; jumpConn?: Client }> {
  const auth = await authConfig(server);
  const config: ConnectConfig & Record<string, unknown> = {
    host: server.host,
    port: Number(server.port) || 22,
    readyTimeout: options.timeoutMs,
    ...(options.keepaliveMs ? { keepaliveInterval: options.keepaliveMs, keepaliveCountMax: 3 } : {}),
    hostHash: "sha256",
    hostVerifier: (hashedKey: Buffer) => {
      const key = typeof hashedKey === "string" ? Buffer.from(hashedKey, "hex") : hashedKey;
      options.onFingerprint?.(`SHA256:${key.toString("base64").replace(/=+$/, "")}`);
      return true;
    },
  };

  let jumpConn: Client | undefined;
  const jump = server.jumpHost;
  if (jump?.host?.trim()) {
    const jumpAuth = await authConfig({
      username: jump.username,
      authType: jump.authType ?? "password",
      password: jump.password,
      privateKey: jump.privateKey,
      keyPath: jump.keyPath,
      passphrase: jump.passphrase,
    });
    jumpConn = new Client();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`跳板机 ${jump.host} 连接超时`)), options.timeoutMs + 2000);
      const done = (error?: Error) => { clearTimeout(timer); if (error) reject(error); else resolve(); };
      jumpConn!.on("ready", () => done());
      jumpConn!.on("error", (error: Error) => done(error));
      try {
        jumpConn!.connect({ host: jump.host.trim(), port: Number(jump.port) || 22, readyTimeout: options.timeoutMs, ...jumpAuth } as ConnectConfig);
      } catch (error: any) { done(error); }
    });
    const sock = await new Promise<net.Socket>((resolve, reject) => {
      jumpConn!.forwardOut("127.0.0.1", 0, server.host, Number(server.port) || 22, (error, stream) => (error ? reject(error) : resolve(stream as unknown as net.Socket)));
    });
    config.sock = sock;
  }
  return { config: { ...config, ...auth } as ConnectConfig & Record<string, unknown>, jumpConn };
}

function closeQuietly(target?: { end?: () => void } | null) {
  try { target?.end?.(); } catch { /* ignore */ }
}

function parseServerInfo(raw: string): SshServerInfo {
  const info: SshServerInfo = {};
  for (const line of raw.split("\n")) {
    const [key, ...rest] = line.split("=");
    const value = rest.join("=").trim();
    if (!value) continue;
    if (key === "hostname") info.hostname = value;
    else if (key === "uname") info.uname = value;
    else if (key === "user") info.user = value;
    else if (key === "os") info.os = value;
    else if (key === "uptime") info.uptime = value.replace(/^up\s+/, "");
  }
  return info;
}

const PROBE_COMMAND = "echo hostname=$(hostname 2>/dev/null);echo uname=$(uname -srm 2>/dev/null);echo user=$(whoami 2>/dev/null);echo os=$(cat /etc/os-release 2>/dev/null | grep '^PRETTY_NAME=' | cut -d= -f2 | tr -d '\"');echo uptime=$(uptime -p 2>/dev/null)";

/** 真实连接测试：握手 → 采集主机指纹与远端系统信息。任何一步失败都返回结构化错误，不抛异常。 */
export async function testSshConnection(server: SshServer, timeoutMs = 10000): Promise<SshTestResult> {
  if (!server.host?.trim()) return { ok: false, error: "主机地址不能为空" };
  if (!server.username?.trim()) return { ok: false, error: "用户名不能为空" };
  const started = Date.now();
  let fingerprint: string | undefined;
  let authMethods: string[] | undefined;
  let jumpConn: Client | undefined;
  let config: ConnectConfig & Record<string, unknown>;
  try {
    const built = await buildConnectConfig(server, {
      timeoutMs,
      keepaliveMs: (server.keepaliveInterval ?? 0) > 0 ? (server.keepaliveInterval as number) * 1000 : undefined,
      onFingerprint: (value) => { fingerprint = value; },
    });
    config = built.config;
    jumpConn = built.jumpConn;
  } catch (error: any) {
    return { ok: false, error: error.message };
  }
  const conn = new Client();
  /* 用 authHandler 记录服务端允许的认证方式，认证失败时给出可读提示。
     ⛔ 必须带「只试一次」的闸：ssh2 首轮 methodsLeft 就是 null（此时还不知道服务端支持什么），
        失败后若继续回调 null 会变成 nextTick 死循环 —— 主进程事件循环被占满，整个应用「未响应」（12-20 实测）。
        无方法可试时回调 false → ssh2 抛 "All configured authentication methods failed" → 下面翻成「认证失败」。 */
  let triedAuth = false;
  (config as Record<string, unknown>).authHandler = (methodsLeft: string[] | null, _partial: boolean, callback: (next: unknown) => void) => {
    if (methodsLeft) authMethods = [...methodsLeft];
    if (triedAuth) return callback(false);
    if (server.authType === "password") {
      if (!methodsLeft || methodsLeft.includes("password")) {
        triedAuth = true;
        return callback({ type: "password", username: server.username, password: server.password ?? "" });
      }
      return callback(false);
    }
    if (!methodsLeft || methodsLeft.includes("publickey")) {
      triedAuth = true;
      return callback({ type: "publickey", username: server.username, key: (config as Record<string, unknown>).privateKey, passphrase: server.passphrase || undefined });
    }
    return callback(false);
  };
  return new Promise<SshTestResult>((resolve) => {
    let settled = false;
    const finish = (result: SshTestResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeQuietly(conn);
      closeQuietly(jumpConn);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: `连接超时（${Math.round(timeoutMs / 1000)} 秒无响应）`, fingerprint }), timeoutMs + 3000);
    conn.on("ready", () => {
      conn.exec(PROBE_COMMAND, (error, stream) => {
        if (error) { finish({ ok: false, error: `通道建立失败：${error.message}`, fingerprint }); return; }
        let output = "";
        stream.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        stream.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        stream.on("close", () => finish({ ok: true, latencyMs: Date.now() - started, fingerprint, serverInfo: parseServerInfo(output) }));
      });
    });
    conn.on("error", (error: Error) => {
      const message = /authentication methods failed/i.test(error.message)
        ? `认证失败${authMethods?.length ? `（服务端允许：${authMethods.join(", ")}）` : ""}`
        : error.message;
      finish({ ok: false, error: message, fingerprint, authMethods });
    });
    try { conn.connect(config as ConnectConfig); } catch (error: any) { finish({ ok: false, error: error.message }); }
  });
}

/** 一次性命令执行：设置页「运行命令」，带超时，聚合 stdout/stderr 与退出码 */
export async function execSshCommand(server: SshServer, command: string, timeoutMs = 30000): Promise<SshExecResult> {
  if (!command.trim()) return { ok: false, error: "命令不能为空" };
  const started = Date.now();
  let jumpConn: Client | undefined;
  let config: ConnectConfig & Record<string, unknown>;
  try {
    const built = await buildConnectConfig(server, { timeoutMs: Math.min(timeoutMs, 15000) });
    config = built.config;
    jumpConn = built.jumpConn;
  } catch (error: any) {
    return { ok: false, error: error.message };
  }
  const conn = new Client();
  return new Promise<SshExecResult>((resolve) => {
    let settled = false;
    const finish = (result: SshExecResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeQuietly(conn);
      closeQuietly(jumpConn);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, error: `执行超时（${Math.round(timeoutMs / 1000)} 秒）` }), timeoutMs + 2000);
    conn.on("ready", () => {
      conn.exec(command, (error, stream) => {
        if (error) { finish({ ok: false, error: error.message }); return; }
        let stdout = "";
        let stderr = "";
        stream.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
        stream.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
        stream.on("close", (code: number) => finish({ ok: (code ?? 0) === 0, code: code ?? 0, stdout, stderr, latencyMs: Date.now() - started }));
      });
    });
    conn.on("error", (error: Error) => finish({ ok: false, error: error.message }));
    try { conn.connect(config as ConnectConfig); } catch (error: any) { finish({ ok: false, error: error.message }); }
  });
}

type ShellOptions = {
  cols: number;
  rows: number;
  onData: (data: string) => void;
  onExit: (info: { code?: number; signal?: string; error?: string }) => void;
};

class SshSession {
  private jump?: Client;
  private stream?: ClientChannel;
  alive = false;

  constructor(private conn: Client, jump?: Client) {
    this.jump = jump;
  }

  attach(stream: ClientChannel) {
    this.stream = stream;
    this.alive = true;
  }

  write(data: string) {
    try { this.stream?.write(data); } catch { /* 已断开 */ }
  }

  resize(cols: number, rows: number) {
    // 像素尺寸传 0：ssh2 只用它做窗口变更通知，字符行列才是终端真正关心的
    try { this.stream?.setWindow(rows, cols, 0, 0); } catch { /* 已断开 */ }
  }

  close() {
    this.alive = false;
    closeQuietly(this.stream as unknown as { end?: () => void } | undefined);
    closeQuietly(this.conn as unknown as { end?: () => void });
    closeQuietly(this.jump as unknown as { end?: () => void } | undefined);
  }
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * 交互式 shell 会话管理。每个会话一个 id，数据通过回调推送（main.ts 里转 sendToWindow）。
 * 会话生命周期由调用方控制：关闭终端或退出应用时必须 closeAll()，否则 ssh2 连接会挂住进程。
 */
export class SshSessionManager {
  private sessions = new Map<string, SshSession>();

  async open(server: SshServer, options: ShellOptions): Promise<{ sessionId: string }> {
    const sessionId = `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timeoutMs = (server.connectTimeout && server.connectTimeout > 0 ? server.connectTimeout : 15) * 1000;
    const { config, jumpConn } = await buildConnectConfig(server, {
      timeoutMs,
      keepaliveMs: (server.keepaliveInterval ?? 0) > 0 ? (server.keepaliveInterval as number) * 1000 : 30000,
    });
    const conn = new Client();
    const session = new SshSession(conn, jumpConn);
    this.sessions.set(sessionId, session);

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`连接超时（${Math.round(timeoutMs / 1000)} 秒无响应）`)), timeoutMs + 3000);
        conn.on("ready", () => { clearTimeout(timer); resolve(); });
        conn.on("error", (error: Error) => { clearTimeout(timer); reject(error); });
        try { conn.connect(config as ConnectConfig); } catch (error: any) { clearTimeout(timer); reject(error); }
      });
      const shellCommand = [server.remotePath?.trim() ? `cd ${shellQuote(server.remotePath.trim())}` : "", server.startupCommand?.trim() || ""]
        .filter(Boolean)
        .join(" && ");
      await new Promise<void>((resolve, reject) => {
        conn.shell({ term: server.termType?.trim() || "xterm-256color", cols: options.cols, rows: options.rows }, (error, stream) => {
          if (error) { reject(error); return; }
          session.attach(stream);
          stream.on("data", (chunk: Buffer) => options.onData(chunk.toString()));
          stream.stderr?.on("data", (chunk: Buffer) => options.onData(chunk.toString()));
          stream.on("close", () => {
            session.alive = false;
            this.sessions.delete(sessionId);
            options.onExit({ code: 0 });
          });
          if (shellCommand) setTimeout(() => session.write(`${shellCommand}\n`), 120);
          resolve();
        });
      });
    } catch (error) {
      session.close();
      this.sessions.delete(sessionId);
      throw error;
    }
    return { sessionId };
  }

  write(sessionId: string, data: string) {
    this.sessions.get(sessionId)?.write(data);
  }

  resize(sessionId: string, cols: number, rows: number) {
    this.sessions.get(sessionId)?.resize(cols, rows);
  }

  close(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.close();
    this.sessions.delete(sessionId);
  }

  closeAll() {
    for (const session of this.sessions.values()) session.close();
    this.sessions.clear();
  }

  get size() {
    return this.sessions.size;
  }
}
