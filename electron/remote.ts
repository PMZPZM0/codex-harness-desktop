// Remote mobile control: local HTTP/WebSocket pairing server + Cloudflare quick tunnel.
// 二维码指向 https 隧道域名（微信/相机可直接打开）；隧道不可用时回退本机 IPv6/局域网地址。
import http from "node:http";
import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { desktopCapturer, net, screen } from "electron";
import { existingToolPath, toolsRoot } from "./toolchain";
import { mirrorCandidates } from "./gh-mirror";
import { buildRemotePageHtml } from "./remote/web-page";
import { RelayTunnel, type RelayStatus } from "./relay-tunnel";
import { isAllowedRemoteRpc } from "./remote-rpc-types";
import { createEventBuffer } from "./remote-event-buffer";
import { createScreenLease } from "./remote-screen-lease";
import { clickRemoteScreen, editRemoteText, pressRemoteKey, scrollRemoteScreen, type RemoteKey, type ScreenBounds } from "./remote-input";
import { signPairBody } from "./relay-pair-sign";
import { isPairingLocked, onPairingLockChange } from "./remote-pairing-lock";
/* 11-30：手机端「现在在干什么」——阶段推断（纯函数，见 remote-phase.ts 头注）。 */
import { PhaseTracker } from "./remote/remote-phase";

/** 手机安装包所在的 Release tag（⛔ 不是桌面版安装包的 v* 发布，别混用） */
const REMOTE_APK_RELEASE = "mobile-remote-v0.1.18";

/* ⛔ 11-08 审查：手机端的档位白名单不能写死四档 —— 模型规格表已有 minimal/low/medium/high/xhigh/ultra/max，
   写死会把手机选的 max/ultra 直接丢掉（引擎本来会按模型自己夹）。这里只挡未知值。 */
const REMOTE_EFFORTS = new Set(["minimal", "low", "medium", "high", "xhigh", "ultra", "max"]);
const remoteEffortOf = (value: unknown): string | undefined => {
  const effort = String(value ?? "");
  return REMOTE_EFFORTS.has(effort) ? effort : undefined;
};

/** 安装包校验和（GitHub 资产自带的 digest）：镜像层可能被篡改，对不上就不落盘 —— 与 updates.ts 同口径。
 *  ⛔ 重新发布同名资产时必须同步改这里，否则手机端会一直报「校验和不匹配」。 */
const REMOTE_APK_SHA256: Record<string, string> = {
  "CodexRemote-0.1.18.apk": "f280085e6b405e91af58c7843b69beb9393998aa70038f7ae9d13e77ba4fa733",
  "PPcodeRemote-0.1.18.apk": "0025af9ae4264fcfdc51fc19b123da116ce97b81e27cc4cf12bb3d7d160649d2",
};

/** cloudflared 可执行文件（手机配对的公网隧道）。
 *  ⛔ mac 适配（09-17 审计）：旧实现写死 `path.join(process.cwd(), "resources", "tools", "cloudflared.exe")` ——
 *  ① 用**进程当前目录**而不是应用资源目录：打包后能不能命中全靠「启动目录碰巧是安装目录」，
 *     mac 上（cwd 通常是 .app/Contents/MacOS）必然落空；
 *  ② 名字带 .exe：darwin 侧随包的是无后缀单文件二进制（prepare-mac-tools 下载
 *     cloudflared-darwin-<arch>.tgz）⇒ mac 上公网隧道从不启动，扫码只能局域网。
 *  按平台 + 内置工具目录统一解析，找不到返回空串（调用方已按「隧道不可用」降级到局域网）。 */
function resolveCloudflaredBin(): string {
  const isWin = process.platform === "win32";
  const candidates = [
    existingToolPath(...(isWin ? ["cloudflared.exe"] : ["cloudflared", "cloudflared"])),
    // mac 上用户自己 brew 装的那份也认（随包缺失时的兜底）
    ...(isWin ? [] : ["/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared"]),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try { if (fs.existsSync(candidate)) return candidate; } catch { /* 继续下一个 */ }
  }
  return "";
}

type RemoteEvents = {
  getStatus?: () => string;
  sendCommand?: (cmd: string) => void;
  onDeviceConnected?: (device: { id: string; name: string }) => void;
  onCommand?: (command: string, device: { id: string; name: string }) => void;
  /** 手机端对话 UI 需要的引擎桥：会话列表 / 读取某会话消息 / 新建会话 / 向某会话发消息 */
  listThreads?: () => Promise<{ id: string; name: string; preview: string; updatedAt: number }[]>;
  getThreadMessages?: (threadId: string) => Promise<{ role: "user" | "assistant" | "system" | "think" | "step"; text: string }[]>;
  /** boss=true ⇒ 建**中枢会话**（cwd = boss-home、登记中枢身份）；手机中枢首页发消息走它 */
  newThread?: (boss?: boolean) => Promise<{ id: string }>;
  /** 群快照（手机中枢首页的群卡 / 群详情）：与桌面群列表同一份映射 */
  listBossGroups?: () => Promise<any[]>;
  /** images = 本机绝对路径（只接受 /api/upload 刚落盘的 remote-uploads 内的文件）；effort ∈ low/medium/high/xhigh */
  sendMessage?: (threadId: string, text: string, images?: string[], effort?: string, mentions?: { kind: string; name: string; key?: string }[]) => Promise<void>;
  /** 手机端能力目录：可执行指令 + 技能清单（# 引用用） */
  catalog?: () => Promise<{ commands: { id: string; label: string }[]; skills: { name: string; description?: string }[] }>;
  /** 11-08 审查：手机端思考档位跟模型规格联动（当前模型支持的档位；空数组 ⇒ 手机回退四档） */
  getEfforts?: () => Promise<string[]>;
  interruptThread?: (threadId: string) => Promise<void>;
  compactThread?: (threadId: string) => Promise<void>;
  /** 列当前会话工作区文件（相对路径，最多两层） */
  listFiles?: (threadId: string) => Promise<{ path: string; dir: boolean; size: number }[]>;
  /** 读一个工作区文件（手机只读；越界/超大/二进制会被拒） */
  readFile?: (threadId: string, relPath: string) => Promise<{ kind: string; text?: string; dataUrl?: string; error?: string }>;
  archiveThread?: (threadId: string) => Promise<void>;
  setGoal?: (threadId: string, objective: string) => Promise<void>;
  /** 任务清单（与桌面「步骤 N/M」胶囊同源） */
  listTasks?: () => Promise<{ tasks: { id: string; title: string; state: string }[] }>;
  /** 本轮文件改动清单（来自宿主追踪器落盘报告） */
  turnFiles?: (threadId: string) => Promise<{ files: { path: string; status: string; added: number; deleted: number }[] }>;
  /** 单文件 diff（同一份落盘报告里的 unified diff） */
  fileDiff?: (threadId: string, relPath: string) => Promise<{ path?: string; diff?: string; error?: string }>;
  /** 当前目标（引擎 thread/goal/get） */
  goalGet?: (threadId: string) => Promise<{ objective?: string; status?: string }>;
  /** 排队消息（11-06）：手机在运行中也能发 —— 列表 / 入队 / 立即（插队）/ 撤回。
   *  ⛔ 立即与撤回都**转给桌面渲染层**执行（pending-steer 那套语义只该有一份实现）。 */
  queueList?: (threadId: string) => Promise<{ id: string; text: string; createdAt?: number }[]>;
  queueAdd?: (threadId: string, text: string, images?: string[], effort?: string) => Promise<void>;
  queueStart?: (threadId: string, id: string) => Promise<{ mode?: string }>;
  queueDelete?: (threadId: string, id: string) => Promise<void>;
  /** 手机看屏（11-06 P1；11-27 可点击）：状态变化 ⇒ 桌面挂/收「正在被查看并操作」提示 */
  onScreenView?: (state: { active: boolean }) => void;
  /** 手机端回答询问 / 审批（引擎原生请求走 server.respond；agent_ask 转给渲染层 resolve） */
  answer?: (payload: { kind: string; requestId?: string; questionId?: string; choice: string; threadId?: string }) => Promise<void>;
  /** 本产品在 GitHub Release 上的 APK 资产文件名（按品牌不同由 main 传入） */
  apkFile?: string;
  /** 内置中转隧道的状态变化（界面显示「中转在线/离线 + 原因」） */
  onRelayStatus?: (status: RelayStatus) => void;
  /** 手机页品牌名（⛔ 各仓自有：Codex Harness / PPcode），首页与标题用它 */
  brandName?: string;
  /** 手机首页图标（data URI，来自本仓自己的应用图标；⛔ 各仓不许互相拷贝图标文件） */
  brandIcon?: string;
  /** 引擎流式事件转发给已连接手机（turn 增量） */
  onThreadEvent?: (listener: (event: { threadId: string; kind: string; text: string; data?: any }) => void) => () => void;
  /** 设备会话记忆持久化文件（userData/remote-sessions.json）；不传则不持久化 */
  storageFile?: string;
  /** 09-13 二次加固：手机首次配对需要「6 位配对码 + 电脑端审批」。
      新设备提交正确配对码后不直接放行，而是挂起等电脑端点「允许」。 */
  onPairRequest?: (request: { rid: string; deviceId: string; name: string }) => void;
};

type Device = {
  id: string;
  name: string;
  code: string;
  connectedAt: number;
  lastSeen: number;
  socket: any;
};

/** 待审批的配对请求（手机提交正确配对码后创建，电脑端点允许/拒绝后消解） */
type PairRequest = {
  rid: string;
  deviceId: string;
  name: string;
  /** 手机侧稳定指纹（UA/语言/时区/分辨率）—— 手机清本地存储后 deviceId 会变，指纹不变。
   *  审批通过时用它在已批准表里**清掉同一台手机的旧记录**（用户：一个手机反复连接、旧的没删）。 */
  fingerprint?: string;
  status: "pending" | "approved" | "denied" | "expired";
  createdAt: number;
  /** 09-24：审批通过时生成的设备秘密明文 —— 只在 /api/pair-status 那一次响应里交付，
   *  随后随请求记录一起删除（服务端只留 sha256）。 */
  secret?: string;
};

/** 已批准设备（持久化，之后凭 cookie 直接进，不再重复审批）。
 *  ⛔ 09-24 安全修复：新增 `secretHash` = 设备侧持有秘密的 sha256。
 *  背景：`/api/pair` 的「老朋友免输码」快路原先**只认 deviceId 在不在已批准表**就下发全套凭据。
 *  而 `accessToken` 每次启动重新生成、`deviceId` 却**永久持久化且无过期** ⇒ 该快路会用长期不变
 *  的 deviceId 现场重铸一枚全新有效 token ⇒ **deviceId 泄露一次 = 永久访问权**；而 deviceId 是
 *  客户端自造的非秘密（`dev-` + Math.random + Date.now），局域网 http 回退时还会明文过网。
 *  拿到凭据即可 new-thread + send-message，而手机新建的会话固定是
 *  `approvalPolicy: "never"` + `sandbox: "danger-full-access"`（见 main.ts 的 newThread）
 *  ⇒ 等于把宿主机任意命令执行权交出去。现在快路必须**同时**持有配当时下发的秘密。
 *  历史记录没有该字段 ⇒ 不认快路，自动回落完整配对流程（重新下发秘密）。 */
type ApprovedDevice = { name: string; approvedAt: number; lastSeen: number; secretHash?: string; fingerprint?: string };

/** 秘密摘要（用于常量时间比对；长度恒为 64 个十六进制字符）。 */
const sha256Hex = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

/** 6 位配对码：5 分钟有效，错 10 次作废并轮换（挡暴力试码） */
const PAIR_CODE_TTL = 30 * 60_000;   // 30 分钟：用户在两台电脑/两个应用之间来回看码时，5 分钟太容易过期
const PAIR_CODE_MAX_TRIES = 10;
/** 审批请求 2 分钟没人理就作废（手机端轮询到 expired） */
const PAIR_REQUEST_TTL = 2 * 60_000;
/** 已配对设备的保留期：超过 30 天没连过就自动清理（手机换机 / 卸载后留下的僵尸条目） */
const DEVICE_TTL_MS = 30 * 24 * 60 * 60_000;

/** 内置中转站的默认根地址（手机远控「装完即用」的线上网关）。
 *  ⛔ 换域名只改这一处 + 各仓的 APK 内置地址；运行时可用 HARNESS_RELAY_URL / relay-url.txt 覆盖。 */
const RELAY_DEFAULT_BASE = "https://remote.ppz123.asia";

/** 手机远控的固定本地端口：自建中转（frp）要把它转发出去，⛔ 别改回随机端口 ——
 *  端口每次启动都变，服务端的转发配置就永远对不上（安卓 App / 固定域名场景直接连不上）。 */
export const REMOTE_PORT = 17891;

/** 机器人绑定会话：扫码 → 手机确认 → 应用侧标记已绑定 */
type BindSession = {
  botId: string;
  code: string;
  status: "waiting" | "confirmed" | "expired";
  createdAt: number;
  deviceName?: string;
};

export class RemoteControlService {
  private server: http.Server | null = null;
  private port = 0;
  /** 内置隧道（10-29）：装完即用，不再依赖人工装 frpc */
  private relay: RelayTunnel | null = null;
  private devices = new Map<string, Device>();
  private bindSessions = new Map<string, BindSession>();
  private tunnelProc: ChildProcess | null = null;
  private tunnelUrl = "";
  private events: RemoteEvents;
  private storageFile: string;
  private apkFile: string;
  /** 设备（手机端 localStorage 生成的 deviceId）→ 上次使用的会话 threadId */
  private deviceThreads = new Map<string, string>();
  /** 6 位配对码（首次配对的第二道关：光拿到链接还不够，还得看得见电脑屏幕上这串数字） */
  private pairing = { code: "", expiresAt: 0, tries: 0, previousCode: "", previousUntil: 0 };
  /** 待审批队列 rid → 请求（手机提交配对码后挂起，等电脑端点允许） */
  private pairRequests = new Map<string, PairRequest>();
  /** 已批准设备 deviceId → 记录（持久化到 userData/remote-devices.json） */
  private approved = new Map<string, ApprovedDevice>();
  /** 已批准设备的持久化文件（与 storageFile 同目录） */
  private approvedFile = "";

  constructor(opts: RemoteEvents) {
    this.events = opts;
    this.storageFile = opts.storageFile ?? "";
    this.apkFile = opts.apkFile ?? "";
    this.approvedFile = this.storageFile ? path.join(path.dirname(this.storageFile), "remote-devices.json") : "";
    this.loadDeviceThreads();
    this.loadApproved();
    /* 启动即清一次过期设备（30 天未连接）—— 已配对列表不再无限增长 */
    this.pruneApproved();
    /* 「禁止新设备配对」切换：锁定瞬间作废在途请求；开/关都换一个新码
       （旧码截图/旧链接立即失效，解锁后交给用户的是新码）。 */
    onPairingLockChange(() => {
      this.cancelPendingPairs();
      this.rotatePairingCode("start");
    });
  }

  private loadApproved() {
    if (!this.approvedFile) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.approvedFile, "utf8"));
      for (const [key, value] of Object.entries<any>(data ?? {})) {
        /* ⛔ 必须带回 secretHash：丢掉它 = 重启后「设备秘密快路」失效，手机会被迫重新输码（审查发现） */
        if (value && typeof value.name === "string") this.approved.set(key, { name: value.name, approvedAt: Number(value.approvedAt ?? 0), lastSeen: Number(value.lastSeen ?? 0), secretHash: typeof value.secretHash === "string" ? value.secretHash : undefined, fingerprint: typeof value.fingerprint === "string" ? value.fingerprint : undefined });
      }
    } catch { /* 首次运行无文件 */ }
    /* 升级后第一次读盘就合并历史重复条目（用户截图：同一台手机两条记录） */
    this.dedupeApproved();
  }

  private saveApproved() {
    if (!this.approvedFile) return;
    try {
      fs.mkdirSync(path.dirname(this.approvedFile), { recursive: true });
      fs.writeFileSync(this.approvedFile, JSON.stringify(Object.fromEntries(this.approved), null, 2), "utf8");
    } catch { /* 写盘失败忽略 */ }
  }

  private loadDeviceThreads() {
    if (!this.storageFile) return;
    try {
      const raw = fs.readFileSync(this.storageFile, "utf8");
      const data = JSON.parse(raw);
      if (data && typeof data === "object") {
        for (const [key, value] of Object.entries(data)) {
          if (typeof value === "string") this.deviceThreads.set(key, value);
        }
      }
    } catch { /* 首次运行无文件 */ }
  }

  private saveDeviceThreads() {
    if (!this.storageFile) return;
    try {
      fs.mkdirSync(path.dirname(this.storageFile), { recursive: true });
      fs.writeFileSync(this.storageFile, JSON.stringify(Object.fromEntries(this.deviceThreads), null, 2), "utf8");
    } catch { /* 写盘失败忽略 */ }
  }

  /**
   * 控制面凭据（accessToken）**必须跨重启持久化**。
   *
   * ⛔⛔ 10-30 用户实测「同一个手机每次重开都要重新配对」的根因：旧实现每次 start 都随机生成新 token，
   *    手机上的 cookie 立刻全废；再叠加手机页 localStorage 键按 URL 前缀分桶（根地址 / /t/<id> 两套），
   *    设备秘密经常读不到 ⇒ 只能重新输码 + 电脑端再点一次允许。
   *    ⇒ token 与设备秘密同目录落盘（`remote-auth.json`，0600）；只有用户手动删文件/清数据才会换新。
   *    ⛔ 不要把 token 塞进二维码/URL：能力式 URL 会随截图与日志外泄（09-13 已定的加固口径不变）。
   */
  private loadAccessToken(): string {
    const file = this.storageFile ? path.join(path.dirname(this.storageFile), "remote-auth.json") : "";
    if (file) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, "utf8"));
        const token = String(raw?.token ?? "");
        if (/^[a-f0-9]{32}$/.test(token)) return token;
      } catch { /* 没有 / 损坏：重建 */ }
    }
    const token = crypto.randomBytes(16).toString("hex");
    if (file) {
      try { fs.writeFileSync(file, JSON.stringify({ version: 1, token }, null, 2), { mode: 0o600 }); } catch { /* 写不了就本次内存 */ }
    }
    return token;
  }

  async start(port = this.resolvedPort()) {
    if (this.server) return this.port;
    // ★ 控制面凭据（09-13 审计 P0：此前 remote 全文件**没有任何鉴权代码**…）。
    //   09-13 二次加固：**accessToken 不再出现在二维码/配对链接里**（能力式 URL 会随
    //   链接、截图、浏览器历史、隧道日志外泄）。现在手机要连上必须过两道关：
    //     ① 6 位配对码（显示在电脑端，5 分钟有效，错 10 次作废）；
    //     ② 电脑端审批（手机提交正确码后挂起，等用户在应用里点「允许」）。
    //   两关都过才种 HttpOnly cookie（accessToken + deviceId），之后手机页面的
    //   fetch 与 WebSocket 自动携带 —— **不需要改手机页面**。
    this.accessToken = this.loadAccessToken();
    this.rotatePairingCode("start");
    this.port = port;
    /* 双栈监听 [::]（同时接受 IPv4 映射连接）：本机有公网 IPv6 时手机蜂窝网络可直连，
       没有时退化为同一 Wi-Fi 内 IPv4 访问 —— 两种场景都覆盖。
       ⛔ 10-31 实测：机器上残留的进程（一个跑了一夜的守卫脚本）占着 17891，手机远控直接起不来，
         用户看到的是「配对码过期」其实压根没连上。内建中转的隧道是**按实际端口**转发的，
         所以端口被占不必硬失败：先试固定端口，冲突就退到系统分配的端口（日志与界面都写清楚）。 */
    const listenOn = (server: http.Server, portToUse: number) => new Promise<number>((resolve, reject) => {
      const onError = (error: any) => { server.removeListener("listening", onListening); reject(error); };
      const onListening = () => { server.removeListener("error", onError); resolve((server.address() as any).port); };
      server.once("error", onError);
      server.once("listening", onListening);
      /* 默认只绑回环：所有外部访问都走内置 HTTPS 中转（电脑端主动连出）。
         ⛔ 不要默认监听 ::：有公网 IPv6 时会把配对页和 HTTP cookie 直接暴露到公网。 */
      server.listen(portToUse, this.allowLan() ? "::" : "127.0.0.1");
    });
    this.server = http.createServer((req, res) => this.route(req, res));
    try {
      this.port = await listenOn(this.server, this.port);
    } catch (error: any) {
      const busy = String(error?.code ?? "") === "EADDRINUSE";
      try { this.server.close(); } catch { /* 未监听 */ }
      if (!busy) {
        this.server = null;
        throw new Error(`手机远控端口 ${port} 监听失败：${error?.message ?? error}`);
      }
      this.server = http.createServer((req, res) => this.route(req, res));
      this.port = await listenOn(this.server, 0);
      console.warn(`[remote] 端口 ${port} 被占用，已改用 ${this.port}（内建中转按实际端口转发，不影响手机连接）`);
    }
    console.log(`[remote] listening on [::]:${this.port} (dual stack)`);
    // ⛔ 不再自动添加防火墙放行规则（09-13 审计：静默改动系统网络策略，是这次"零鉴权暴露在
    // 局域网上"的一环）。规则已存在则续用；不存在只记日志 + 在页面给出提示，由用户显式放行。
    this.reportFirewallState();
    this.startRelayTunnel();
    this.startTunnel();
    // 订阅引擎流式事件 → 推给手机对话页（含轮询缓冲）
    this.events.onThreadEvent?.((event) => this.broadcastThreadEvent(event));
    return this.port;
  }

  /** Cloudflare 快速隧道（零注册）：给配对服务一个 https://xxx.trycloudflare.com 公网域名，
   * 微信/相机扫码可直接打开。失败静默回退本机地址。 */
  /** 内置中转（10-29）：App 主动连网关，按设备 ID 路由 —— 用户装完即用，不必装 frpc。 */
  private startRelayTunnel() {
    if (this.relay || !this.storageFile) return;
    this.relay = new RelayTunnel({
      userData: path.dirname(this.storageFile),
      localPort: () => this.port,
      relayBase: () => this.relayBaseUrl(),
      onStatus: (status) => { try { this.events.onRelayStatus?.(status); } catch { /* 忽略 */ } },
    });
    /* 配对码在 start() 里先于隧道生成（见调用顺序）：这里把当前码补报给网关，
       之后每次轮换再同步（rotatePairingCode）。网关据此**只问码匹配的那台**，不再广播。 */
    this.relay.setPairCode(this.pairing.code, this.pairing.previousCode, this.pairing.previousUntil);
    this.relay.start();
  }

  /** 中转站根地址：环境变量 → 数据目录 relay-url.txt → 内置默认（线上网关） */
  private relayBaseUrl() {
    const fromEnv = String(process.env.HARNESS_RELAY_URL ?? "").trim();
    if (/^https?:\/\//i.test(fromEnv)) return fromEnv.replace(/\/+$/, "");
    try {
      if (this.storageFile) {
        const file = path.join(path.dirname(this.storageFile), "relay-url.txt");
        if (fs.existsSync(file)) {
          const value = String((fs.readFileSync(file, "utf8").split(/\r?\n/)[0] ?? "")).trim();
          if (/^https?:\/\//i.test(value)) return value.replace(/\/+$/, "");
        }
      }
    } catch { /* 忽略 */ }
    return RELAY_DEFAULT_BASE;
  }

  /** 中转状态快照（界面 / 二维码状态用） */
  relayStatus(): RelayStatus {
    return this.relay?.getStatus()
      ?? { state: "offline", id: "", base: this.relayBaseUrl(), publicBase: "", error: "未启动", since: Date.now() };
  }

  private startTunnel() {
    const fixed = this.fixedPublicUrl();
    if (fixed) {
      // 自建中转（frp + nginx）已经给了固定域名：再起 quick tunnel 只会让二维码指向随机地址
      console.log(`[remote] 已配置固定公网地址 ${fixed}：跳过 cloudflared 隧道`);
      return;
    }
    const bin = resolveCloudflaredBin();
    if (!bin) return;
    try { this.tunnelProc?.kill(); } catch { /* not running */ }
    const child = spawn(bin, ["tunnel", "--url", `http://127.0.0.1:${this.port}`, "--edge-ip-version", "auto"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.tunnelProc = child;
    const grab = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (match) this.tunnelUrl = match[0];
    };
    child.stdout?.on("data", grab);
    child.stderr?.on("data", grab);
    child.on("exit", () => { this.tunnelProc = null; this.tunnelUrl = ""; });
    // 5 秒后若仍无域名，大概率被墙或网络不通，杀掉进程避免资源浪费
    setTimeout(() => {
      if (!this.tunnelUrl && this.tunnelProc === child) {
        try { child.kill(); } catch { /* noop */ }
        this.tunnelProc = null;
      }
    }, 5_000);
  }

  /** 自建中转（frp + nginx）给出的固定公网地址：设了它就以它为唯一入口 ——
   *  二维码 / 配对链接 / https 安全 cookie 都用这个域名，cloudflared 也不起。
   *  ⛔ 只认 http(s) 开头；写错（漏协议、带空格）一律回落旧逻辑，别静默当成域名。 */
  /** 手机上传的图片目录（sendMessage 只认这个目录内的路径，见 main 侧的校验） */
  uploadsDir() {
    return this.storageFile ? path.join(path.dirname(this.storageFile), "remote-uploads") : "";
  }

  /** 手机安装包缓存：<userData>/apk-cache/<资产名>；/apk 按需从 GitHub Release 镜像链现取 */
  private apkCachePath(): string {
    if (!this.storageFile || !this.apkFile) return "";
    return path.join(path.dirname(this.storageFile), "apk-cache", this.apkFile);
  }

  /** 并发去重：连点两下「安装包」只下载一次 */
  private apkFetch: Promise<string> | null = null;

  private ensureApkCached(): Promise<string> {
    if (this.apkFetch) return this.apkFetch;
    this.apkFetch = this.fetchApk().finally(() => { this.apkFetch = null; });
    return this.apkFetch;
  }

  private apkDigestOk(file: string): boolean {
    const expected = REMOTE_APK_SHA256[this.apkFile];
    if (!expected) return false; // 没登记校验和的资产一律不认
    try {
      return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") === expected;
    } catch {
      return false;
    }
  }

  private async fetchApk(): Promise<string> {
    const target = this.apkCachePath();
    if (!target) throw new Error("安装包未配置");
    if (fs.existsSync(target)) {
      if (this.apkDigestOk(target)) return target;
      // 缓存损坏 / 是旧包：删掉重下（删不掉就直接覆盖写）
      try { fs.rmSync(target, { force: true }); } catch { /* 覆盖写也能兜住 */ }
    }
    const base = `https://github.com/PMZPZM0/codex-harness-desktop/releases/download/${REMOTE_APK_RELEASE}/${this.apkFile}`;
    const expected = REMOTE_APK_SHA256[this.apkFile];
    if (!expected) throw new Error(`没有登记 ${this.apkFile} 的校验和，拒绝下载`);
    let lastError = "未知错误";
    /* 11-17：中转网关自己缓存了安装包（`/apk`）。中转在线时优先从它拿 —— 比 GitHub Release 快且
       不依赖墙；GitHub 镜像链保留为兜底。⛔ 仍按同一份 sha256 校验。 */
    const relayBase = this.relay?.publicBase() ? this.relayBaseUrl().replace(/\/+$/, "") : "";
    const candidates = [...(relayBase ? [`${relayBase}/apk`] : []), ...mirrorCandidates(base)];
    for (const candidate of candidates) {
      try {
        const response = await net.fetch(candidate);
        if (!response.ok) { lastError = `HTTP ${response.status}`; continue; }
        const buffer = Buffer.from(await response.arrayBuffer());
        // 镜像挂了常回一个 HTML 错误页：小于 1MB 的"APK"一定是假的
        if (buffer.length < 1024 * 1024) { lastError = "下载内容太小，疑似镜像失败"; continue; }
        if (crypto.createHash("sha256").update(buffer).digest("hex") !== expected) {
          lastError = "校验和不匹配（镜像可能被篡改）";
          continue;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, buffer);
        return target;
      } catch (error: any) {
        lastError = String(error?.message ?? error);
      }
    }
    throw new Error("安装包下载失败（镜像与直连都试过了）：" + lastError);
  }

  private fixedPublicUrl() {
    // 环境变量优先；其次读数据目录里的 remote-public-url.txt（一行，给 GUI 启动的用户留的手动口）
    const raw = String(process.env.HARNESS_REMOTE_PUBLIC_URL ?? "").trim() || this.readPublicUrlFile();
    const value = raw.trim().replace(/\/+$/, "");
    return /^https?:\/\//i.test(value) ? value : "";
  }

  /** 远控端口：默认 17891。桌面版与 PPcode 是同一套代码、装在同一台机器上，
   *  两边同时开远控会抢同一个端口 ⇒ 允许用环境变量或数据目录 remote-port.txt 覆盖。 */
  private resolvedPort(): number {
    const valid = (n: number) => Number.isInteger(n) && n > 0 && n < 65536;
    const fromEnv = Number(String(process.env.HARNESS_REMOTE_PORT ?? "").trim());
    if (valid(fromEnv)) return fromEnv;
    if (this.storageFile) {
      try {
        const file = path.join(path.dirname(this.storageFile), "remote-port.txt");
        if (fs.existsSync(file)) {
          const n = Number((fs.readFileSync(file, "utf8").split(/\r?\n/)[0] ?? "").trim());
          if (valid(n)) return n;
        }
      } catch {
        // 读不到就用默认端口
      }
    }
    return REMOTE_PORT;
  }

  private readPublicUrlFile() {
    if (!this.storageFile) return "";
    try {
      const file = path.join(path.dirname(this.storageFile), "remote-public-url.txt");
      if (!fs.existsSync(file)) return "";
      return (fs.readFileSync(file, "utf8").split(/\r?\n/)[0] ?? "").trim();
    } catch {
      return "";
    }
  }

  /** 配对地址：优先固定公网地址（自建中转）；其次 https 隧道域名（微信可直接打开）；
   * 隧道不可用时只回退局域网 IPv4 地址（同一 Wi-Fi 下微信可打开）。
   * 绝不回退 IPv6 地址——微信内置浏览器会拦截纯 IP。 */
  private externalBase() {
    /* 10-29：内置中转优先（装完即用的产品路径）；离线时退回旧固定地址 / 临时隧道 / 局域网 */
    const relay = this.relay?.publicBase();
    if (relay) return relay;
    const fixed = this.fixedPublicUrl();
    if (fixed) return fixed;
    if (this.tunnelUrl) return this.tunnelUrl;
    if (!this.allowLan()) return "";
    const v4 = this.lanV4Address();
    if (v4) return `http://${v4}:${this.port}`;
    return "";
  }

  /** 默认只监听 127.0.0.1；只有显式设置 HARNESS_REMOTE_ALLOW_LAN=1 才开放局域网/所有网卡。 */
  private allowLan() {
    return process.env.HARNESS_REMOTE_ALLOW_LAN === "1";
  }

  /** 局域网 IPv4 地址（微信在同一 Wi-Fi 下可访问） */
  private lanV4Address() {
    const os = require("node:os");
    for (const list of Object.values(os.networkInterfaces())) {
      for (const entry of list as any[]) {
        if (entry.family === "IPv4" && !entry.internal) return entry.address;
      }
    }
    return "";
  }

  /** 控制面一次性凭据（每次启动重新生成，见 start()）。 */
  private accessToken = "";

  /** 防火墙状态检查（**只查不改**）：规则已存在就续用；不存在只记日志，
   *  不再自动 `netsh advfirewall add rule`（09-13 审计：静默改动系统网络策略是
   *  "零鉴权暴露在局域网"的一环；现在改由用户显式放行，界面/配对页会给提示）。 */
  private reportFirewallState() {
    if (process.platform !== "win32") return;
    const { spawn } = require("node:child_process") as typeof import("node:child_process");
    const rule = "CodexHarness-Remote";
    const check = spawn("netsh", ["advfirewall", "firewall", "show", "rule", `name=${rule}`], { windowsHide: true });
    check.on("exit", (code) => {
      if (code !== 0) {
        console.warn(`[remote] 未发现防火墙放行规则「${rule}」：手机若连不上，请在 Windows 防火墙手动放行 TCP ${this.port}（应用不再自动改系统策略）`);
      }
    });
    check.on("error", () => { /* netsh 不可用 */ });
  }

  /** 配对地址：优先公网 IPv6（手机蜂窝网络可直连，无需同一 Wi-Fi）；没有则退局域网 IPv4 */
  lanAddress() {
    const os = require("node:os");
    const nets = Object.values(os.networkInterfaces()).flat() as any[];
    const globalV6 = nets.find((entry) => entry.family === "IPv6" && !entry.internal && /^2[0-9a-f]{3}:/.test(entry.address));
    if (globalV6) return `[${globalV6.address}]`;
    for (const list of Object.values(os.networkInterfaces())) {
      for (const entry of list as any[]) {
        if (entry.family === "IPv4" && !entry.internal) return entry.address;
      }
    }
    return os.hostname();
  }

  private html(code: string, botId?: string, botName?: string) {
    return buildRemotePageHtml(code, botId, botName, this.events.brandName, this.events.brandIcon);
  }

  private route(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = req.url ?? "/";
    /* iPhone「添加到主屏幕」的图标：必须免鉴权，且走相对路径 icon.png（带 /t/<id> 前缀也能命中）。 */
    if (url.split("?")[0] === "/r/icon.png") {
      const match = String(this.events.brandIcon || "").match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) { res.writeHead(404); res.end(); return; }
      const icon = Buffer.from(match[1], "base64");
      res.writeHead(200, {
        "content-type": "image/png",
        "content-length": String(icon.length),
        "cache-control": "public, max-age=86400",
        "x-content-type-options": "nosniff",
      });
      res.end(icon);
      return;
    }
    // ★ 控制面鉴权（09-13 审计 P0 + 二次加固，**所有路由的统一入口**）：
    //   - 已配对设备：cookie 里带 accessToken + deviceId，且该 deviceId 在已批准表里 → 放行；
    //   - 未配对设备：/api/pair* 是"投名状"入口（校验 6 位配对码 → 挂起等电脑端审批），
    //     允许匿名访问；其余 API 与 WebSocket 一律 401；页面请求返回**配对页**（输码/等审批），
    //     不再是冷冰冰的 401 —— 扫码的人得知道下一步该干什么。
    const pairEndpoint = url.startsWith("/api/pair");
    if (!pairEndpoint && !this.authorize(req, res, url)) return;
    // ── 配对（未鉴权入口）：① 提交 6 位配对码 → 挂起等电脑端审批；② 轮询审批结果 ──
    if (url.startsWith("/api/pair") && req.method === "POST" && !url.startsWith("/api/pair-status")) {
      void this.readBody(req).then((body) => {
        try {
          const data = JSON.parse(body);
          const deviceId = String(data.deviceId ?? "").trim();
          const name = String(data.deviceName ?? "手机").slice(0, 40);
          /* 稳定指纹：手机清本地存储后 deviceId 会变，用它来认"同一台手机"并按新配对清掉旧记录 */
          const fingerprint = String(data.fingerprint ?? "").replace(/[^\w-]/g, "").slice(0, 64);
          /* 老朋友快路：**必须同时验设备秘密**（09-24 安全修复）。
             ⛔ 绝不能退回「只看 approved.has(deviceId)」：deviceId 不是秘密、且永久持久化，
             那样等于把一次性泄漏放大成永久访问权（进而是宿主机任意命令执行 —— 见 ApprovedDevice 注释）。
             没有 secretHash 的历史记录 ⇒ 不认快路，走下面的完整配对（并重新下发秘密）。 */
          const known = deviceId ? this.approved.get(deviceId) : undefined;
          const presented = String(data.deviceSecret ?? "");
          const presentedHash = presented ? sha256Hex(presented) : "";
          const secretMatches = (hash?: string) => Boolean(hash) && presentedHash.length === hash!.length
            && crypto.timingSafeEqual(Buffer.from(presentedHash), Buffer.from(hash!));
          if (known?.secretHash && secretMatches(known.secretHash)) {
            this.approved.set(deviceId, { ...known, lastSeen: Date.now(), ...(fingerprint ? { fingerprint } : {}) });
            this.saveApproved();
            this.grantCookies(res, deviceId);
            this.jsonPair(res, 200, { ok: true, approved: true });
            return;
          }
          /* 同一台手机换过 deviceId（旧版本按 URL 前缀分桶，localStorage 里的 id 会变）：
             秘密对得上任何一条已批准记录 ⇒ 认作同一台，把记录迁到新 id（10-31 用户：「同一个手机识别不出来」）。
             ⛔ 仍以**设备秘密**为凭据；deviceId 只是标签，泄露它本身拿不到访问权。 */
          if (presentedHash) {
            for (const [id, info] of this.approved) {
              if (id === deviceId || !info.secretHash || !secretMatches(info.secretHash)) continue;
              this.approved.delete(id);
              this.approved.set(deviceId, { ...info, name, lastSeen: Date.now(), ...(fingerprint ? { fingerprint } : {}) });
              this.saveApproved();
              console.log(`[remote] 同一台手机换了设备 ID：${id} → ${deviceId}（凭设备秘密迁移）`);
              this.grantCookies(res, deviceId);
              this.jsonPair(res, 200, { ok: true, approved: true });
              return;
            }
          }
          /* 「禁止新设备配对」：已批准设备的快路 / 换 ID 迁移在上面已放行；走到这里一定是新设备。
             锁定时直接拒绝、连码都不校验（避免试探码）。 */
          if (this.pairingLocked()) {
            this.jsonPair(res, 200, { ok: false, error: "这台电脑已关闭新设备配对（可在电脑端「手机远控」里重新开启）" });
            return;
          }
          if (!this.checkPairingCode(String(data.code ?? ""))) {
            this.jsonPair(res, 200, { ok: false, error: "配对码错误或已过期，请对照电脑端显示的 6 位数字重输" });
            return;
          }
          // 配对码正确 → 挂起，等电脑端在应用里点「允许」
          const rid = crypto.randomBytes(6).toString("hex");
          this.pairRequests.set(rid, { rid, deviceId, name, status: "pending", createdAt: Date.now(), fingerprint });
          this.events.onPairRequest?.({ rid, deviceId, name });
          this.jsonPair(res, 200, { ok: true, approved: false, rid });
        } catch (error: any) {
          this.jsonPair(res, 200, { ok: false, error: error.message });
        }
      });
      return;
    }
    if (url.startsWith("/api/pair-status")) {
      const params = new URL(url, "http://x").searchParams;
      const req0 = this.pairRequests.get(params.get("rid") ?? "");
      let status: string = req0?.status ?? "expired";
      if (req0 && status === "pending" && Date.now() - req0.createdAt > PAIR_REQUEST_TTL) { req0.status = "expired"; status = "expired"; }
      let issuedSecret = "";
      if (status === "approved") {
        // 审批通过 → 发凭据（accessToken + deviceId 两个 HttpOnly cookie）+ 一次性设备秘密
        this.grantCookies(res, req0!.deviceId);
        issuedSecret = req0!.secret ?? "";
        this.pairRequests.delete(req0!.rid);
      } else if (status === "denied" || status === "expired") {
        this.pairRequests.delete(params.get("rid") ?? "");
      }
      this.jsonPair(res, 200, { ok: status === "approved", status, ...(issuedSecret ? { deviceSecret: issuedSecret } : {}) });
      return;
    }
    // WebSocket upgrade
    if (url.startsWith("/ws/") && req.headers.upgrade?.toLowerCase() === "websocket") {
      return this.handleWs(req, res);
    }
    // ⚠️ 匹配必须**忽略查询串**：配对链接自带 `?k=<凭据>`，用 `url === "/api/status"`
    // 精确比较会因为查询串而 404（09-13 冒烟测试第一次跑就复现：带凭据反而 404）。
    if (url === "/api/status" || url.startsWith("/api/status?")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: this.events.getStatus?.() ?? "", devices: this.listDevices() }));
      return;
    }
    // 手机对话页轮询增量（隧道下 WebSocket 不可靠，用 HTTP 轮询同步对话流）
    if (url.startsWith("/api/events")) {
      const params = new URL(url, "http://x").searchParams;
      const since = Number(params.get("since") ?? 0);
      const slice = this.pollEvents(since);
      res.writeHead(200, { "content-type": "application/json" });
      // lastSeq = 下一次该带的游标；dropped = 断线太久、缓冲里最早的事件都比游标新（有空洞）
      res.end(JSON.stringify({ events: slice.events, lastSeq: slice.lastSeq, dropped: slice.dropped, now: Date.now() }));
      return;
    }
    // 设备会话记忆：GET 查询某设备上次会话；POST 保存（持久化到 userData，跨扫码恢复）
    if (url.startsWith("/api/session") && req.method === "GET") {
      const params = new URL(url, "http://x").searchParams;
      const device = params.get("device") ?? "";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ threadId: device ? this.deviceThreads.get(device) ?? null : null }));
      return;
    }
    if (url.startsWith("/api/session") && req.method === "POST") {
      void this.readBody(req).then((body) => {
        try {
          const data = JSON.parse(body);
          const device = String(data.device ?? "");
          const threadId = String(data.threadId ?? "");
          if (device && threadId) { this.deviceThreads.set(device, threadId); this.saveDeviceThreads(); }
          this.json(res, 200, { ok: true });
        } catch (error: any) {
          this.json(res, 200, { ok: false, error: error.message });
        }
      });
      return;
    }
    /* 手机主动「断开连接」：**同时撤销电脑端的已批准记录**（10-31 用户：「断开后直接把配对设备删除掉」）。
       旧实现只清手机自己的 cookie，电脑端列表里还留着这台手机、下次也不用重新配对 —— 两边状态不一致。
       ⛔ 必须是已鉴权请求（cookie 已配对），否则任何人发个 POST 就能踢掉设备。 */
    if (url.startsWith("/api/disconnect") && req.method === "POST") {
      const device = this.authorizedDevice(req);
      if (!device) { this.json(res, 401, { ok: false, error: "unauthorized" }); return; }
      /* revokeDevice 内部已联动：删批准记录 + 关长连接 + 清「上次会话」映射 */
      this.json(res, 200, { ok: true, revoked: this.revokeDevice(device) });
      return;
    }
    /* 手机看屏（11-06 P1；11-27 加点击）：start 起采集并让桌面挂提示；frame 取最新 JPEG（每取一次续租）；
       click 在看屏租约内注入左键；stop 主动结束。⛔ 全部要求已配对设备（authorizedDevice）。 */
    if (url.startsWith("/api/screen/start") && req.method === "POST") {
      if (!this.authorizedDevice(req)) { this.json(res, 401, { ok: false, error: "unauthorized" }); return; }
      this.screenLease.start();
      this.startScreenLoop();
      this.events.onScreenView?.({ active: true });
      this.json(res, 200, { ok: true, ttlMs: this.screenLease.ttlMs });
      return;
    }
    if (url.startsWith("/api/screen/frame")) {
      if (!this.authorizedDevice(req)) { this.json(res, 401, { ok: false, error: "unauthorized" }); return; }
      if (this.screenLease.expired()) {
        this.stopScreenView();
        this.json(res, 409, { ok: false, error: "屏幕查看已超时（15 秒没取帧）" });
        return;
      }
      if (!this.screenLease.touch()) { this.json(res, 409, { ok: false, error: "没有进行中的屏幕查看" }); return; }
      if (!this.screenFrame) { this.json(res, 503, { ok: false, error: this.screenError || "还没有画面" }); return; }
      res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store", "content-length": String(this.screenFrame.length) });
      res.end(this.screenFrame);
      return;
    }
    /* 手机点画面：只在看屏租约仍有效、且已配对时注入一次左键；
       ⛔ 不能绕过 start/frame 单独调用 —— 租约停掉后 click 一律 409。 */
    if (url.startsWith("/api/screen/click") && req.method === "POST") {
      if (!this.authorizedDevice(req)) { this.json(res, 401, { ok: false, error: "unauthorized" }); return; }
      if (this.screenLease.expired()) {
        this.stopScreenView();
        this.json(res, 409, { ok: false, error: "屏幕查看已超时（15 秒没取帧）" });
        return;
      }
      if (!this.screenLease.state().active) { this.json(res, 409, { ok: false, error: "没有进行中的屏幕查看" }); return; }
      const bounds = this.screenBounds;
      if (!bounds) { this.json(res, 409, { ok: false, error: "还没有画面" }); return; }
      void this.readBody(req).then(async (body) => {
        try {
          const data = JSON.parse(body) as { x?: unknown; y?: unknown; button?: unknown };
          if (this.screenLease.expired() || !this.screenLease.state().active) {
            this.json(res, 409, { ok: false, error: "屏幕查看已结束" });
            return;
          }
          const button = data.button === "right" ? "right" : "left";
          const result = await clickRemoteScreen(Number(data.x), Number(data.y), bounds, button);
          this.json(res, result.ok ? 200 : 501, result.ok ? { ok: true } : { ok: false, error: result.error });
        } catch {
          this.json(res, 400, { ok: false, error: "点击坐标格式错误" });
        }
      });
      return;
    }
    /* 键盘 / 滚轮：与点击共用同一条看屏租约；不要求画面边界。 */
    if (url.startsWith("/api/screen/input") && req.method === "POST") {
      if (!this.authorizedDevice(req)) { this.json(res, 401, { ok: false, error: "unauthorized" }); return; }
      if (this.screenLease.expired()) {
        this.stopScreenView();
        this.json(res, 409, { ok: false, error: "屏幕查看已超时（15 秒没取帧）" });
        return;
      }
      if (!this.screenLease.state().active) { this.json(res, 409, { ok: false, error: "没有进行中的屏幕查看" }); return; }
      /* 必须是「看得见画面」的会话才能按键/滚轮/输入；否则就是盲控（只 start 不取帧）。 */
      if (!this.screenFrame || !this.screenBounds) { this.json(res, 409, { ok: false, error: "先取到画面后才能操作" }); return; }
      void this.readBody(req).then(async (body) => {
        try {
          const data = JSON.parse(body) as { kind?: unknown; dy?: unknown; key?: unknown; text?: unknown; remove?: unknown; restore?: unknown };
          if (this.screenLease.expired() || !this.screenLease.state().active) {
            this.json(res, 409, { ok: false, error: "屏幕查看已结束" });
            return;
          }
          const kind = String(data.kind ?? "");
          if (kind === "scroll") {
            const dy = Number(data.dy);
            if (!Number.isInteger(dy) || dy === 0 || Math.abs(dy) > 20) { this.json(res, 400, { ok: false, error: "滚动幅度无效" }); return; }
            const result = await scrollRemoteScreen(dy);
            this.json(res, result.ok ? 200 : 501, result.ok ? { ok: true } : { ok: false, error: result.error });
            return;
          }
          if (kind === "key") {
            const keys: RemoteKey[] = ["enter", "esc", "tab", "backspace", "delete", "left", "up", "right", "down", "space", "home", "end", "pageup", "pagedown"];
            const key = String(data.key ?? "") as RemoteKey;
            if (!keys.includes(key)) { this.json(res, 400, { ok: false, error: "不支持的按键" }); return; }
            const result = await pressRemoteKey(key);
            this.json(res, result.ok ? 200 : 501, result.ok ? { ok: true } : { ok: false, error: result.error });
            return;
          }
          if (kind === "text") {
            const result = await editRemoteText(Number(data.remove ?? 0), String(data.text ?? ""), data.restore !== false);
            this.json(res, result.ok ? 200 : 501, result.ok ? { ok: true } : { ok: false, error: result.error });
            return;
          }
          this.json(res, 400, { ok: false, error: "不支持的输入类型" });
        } catch {
          this.json(res, 400, { ok: false, error: "输入格式错误" });
        }
      });
      return;
    }
    if (url.startsWith("/api/screen/stop") && req.method === "POST") {
      if (!this.authorizedDevice(req)) { this.json(res, 401, { ok: false, error: "unauthorized" }); return; }
      this.stopScreenView();
      this.json(res, 200, { ok: true });
      return;
    }
    // 图片上传（+ 号）：只收 dataUrl 图片，落盘到 userData/remote-uploads，回本机绝对路径
    if (url === "/api/upload" && req.method === "POST") {
      void this.readBody(req).then((body) => {
        try {
          const data = JSON.parse(body);
          const match = String(data.dataUrl ?? "").match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
          if (!match) { this.json(res, 200, { ok: false, error: "只支持 png / jpeg / webp / gif" }); return; }
          const buffer = Buffer.from(match[2], "base64");
          if (!buffer.length) { this.json(res, 200, { ok: false, error: "图片是空的" }); return; }
          if (buffer.length > 8 * 1024 * 1024) { this.json(res, 200, { ok: false, error: "图片太大（上限 8MB）" }); return; }
          /* 不只看 dataURL 的 MIME：再验文件头，挡「改后缀的任意字节」。 */
          const png = buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
          const jpeg = buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
          const gif = buffer.length > 6 && buffer.subarray(0, 4).toString("ascii") === "GIF8";
          const webp = buffer.length > 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
          const ext = match[1] === "jpeg" ? "jpg" : match[1];
          const valid = (ext === "png" && png) || (ext === "jpg" && jpeg) || (ext === "gif" && gif) || (ext === "webp" && webp);
          if (!valid) { this.json(res, 200, { ok: false, error: "图片内容和后缀不匹配" }); return; }
          const dir = this.uploadsDir();
          if (!dir) { this.json(res, 200, { ok: false, error: "服务未就绪" }); return; }
          fs.mkdirSync(dir, { recursive: true });
          const file = path.join(dir, `${crypto.randomBytes(8).toString("hex")}.${ext}`);
          fs.writeFileSync(file, buffer);
          this.json(res, 200, { ok: true, path: file });
        } catch (error: any) {
          this.json(res, 200, { ok: false, error: error.message });
        }
      });
      return;
    }
    // 手机安装包下载（＋ 菜单 → 安装包）：缓存命中直接回；未命中按镜像链现取（gh-proxy → ghfast → 直连）
    if (url === "/apk" || url.startsWith("/apk?")) {
      void (async () => {
        try {
          const file = await this.ensureApkCached();
          const buffer = fs.readFileSync(file);
          res.writeHead(200, {
            "content-type": "application/vnd.android.package-archive",
            "content-length": String(buffer.length),
            "content-disposition": `attachment; filename="${this.apkFile}"`,
          });
          res.end(buffer);
        } catch (error: any) {
          this.json(res, 502, { error: error.message });
        }
      })();
      return;
    }
    // 手机对话页 RPC over HTTP（WebSocket 不可用时的同功能入口）
    if (url.startsWith("/api/rpc") && req.method === "POST") {
      void this.readBody(req).then(async (body) => {
        try {
          const data = JSON.parse(body);
          /* ⛔ 手机端能调的 RPC 类型是**显式白名单**（11-06 安全收敛）：不在表里的一律拒，
             而且拒绝发生在任何 handler 之前。⛔ 表与下面分支的一致性由守卫 12ba 双向核对
             （加分支忘登记 / 登记了没实现 都会打红）。 */
          const rpcType = String(data.type ?? "");
          if (!isAllowedRemoteRpc(rpcType)) {
            this.json(res, 200, { reqId: data.reqId, error: "unsupported rpc type" });
            return;
          }
          let result: any = {};
          if (data.type === "list-threads") result = { threads: await (this.events.listThreads?.() ?? Promise.resolve([])) };
          else if (data.type === "get-messages") result = { messages: await (this.events.getThreadMessages?.(String(data.threadId ?? "")) ?? Promise.resolve([])) };
          else if (data.type === "new-thread") result = { threadId: (await (this.events.newThread?.(Boolean(data.boss)) ?? Promise.reject(new Error("unsupported")))).id };
          else if (data.type === "boss-groups") result = { groups: await (this.events.listBossGroups?.() ?? Promise.resolve([])) };
          else if (data.type === "send-message") {
            const images = Array.isArray(data.images) ? data.images.map((p: any) => String(p ?? "")).filter(Boolean) : [];
            const effort = remoteEffortOf(data.effort);
            await (this.events.sendMessage?.(String(data.threadId ?? ""), String(data.text ?? ""), images, effort) ?? Promise.resolve());
            result = { ok: true };
          }
          else if (data.type === "catalog") result = await (this.events.catalog?.() ?? Promise.resolve({ commands: [], skills: [] }));
          else if (data.type === "efforts") result = { efforts: await (this.events.getEfforts?.() ?? Promise.resolve([])) };
          else if (data.type === "interrupt") { await (this.events.interruptThread?.(String(data.threadId ?? "")) ?? Promise.resolve()); result = { ok: true }; }
          else if (data.type === "compact") { await (this.events.compactThread?.(String(data.threadId ?? "")) ?? Promise.resolve()); result = { ok: true }; }
          else if (data.type === "archive") { await (this.events.archiveThread?.(String(data.threadId ?? "")) ?? Promise.resolve()); result = { ok: true }; }
          else if (data.type === "goal") { await (this.events.setGoal?.(String(data.threadId ?? ""), String(data.objective ?? "")) ?? Promise.resolve()); result = { ok: true }; }
          else if (data.type === "tasks") result = await (this.events.listTasks?.() ?? Promise.resolve({ tasks: [] }));
          else if (data.type === "turn-files") result = await (this.events.turnFiles?.(String(data.threadId ?? "")) ?? Promise.resolve({ files: [] }));
          else if (data.type === "file-diff") result = await (this.events.fileDiff?.(String(data.threadId ?? ""), String(data.path ?? "")) ?? Promise.resolve({ diff: "", error: "不支持" }));
          else if (data.type === "goal-get") result = await (this.events.goalGet?.(String(data.threadId ?? "")) ?? Promise.resolve({}));
          else if (data.type === "answer") {
            await (this.events.answer?.({
              kind: String(data.kind ?? ""),
              requestId: String(data.requestId ?? ""),
              questionId: String(data.questionId ?? ""),
              choice: String(data.choice ?? ""),
              threadId: String(data.threadId ?? ""),
            }) ?? Promise.reject(new Error("不支持回答")));
            result = { ok: true };
          }
          else if (data.type === "files-list") result = { files: await (this.events.listFiles?.(String(data.threadId ?? "")) ?? Promise.resolve([])) };
          else if (data.type === "file-read") result = await (this.events.readFile?.(String(data.threadId ?? ""), String(data.path ?? "")) ?? Promise.resolve({ kind: "other" }));
          /* 排队消息（11-06）：手机在「运行中」也能发 —— 入队 / 立即（插队）/ 撤回。
             ⛔ 落点语义与桌面「立即」同源（pending-steer 那套），不在这里另写一份。 */
          else if (data.type === "queue-list") result = { items: await (this.events.queueList?.(String(data.threadId ?? "")) ?? Promise.resolve([])) };
          else if (data.type === "queue-add") {
            const images = Array.isArray(data.images) ? data.images.map((p: any) => String(p ?? "")).filter(Boolean) : [];
            const effort = remoteEffortOf(data.effort);
            await (this.events.queueAdd?.(String(data.threadId ?? ""), String(data.text ?? ""), images, effort) ?? Promise.reject(new Error("不支持排队")));
            result = { ok: true };
          }
          else if (data.type === "queue-start") result = await (this.events.queueStart?.(String(data.threadId ?? ""), String(data.id ?? "")) ?? Promise.reject(new Error("不支持立即发送")));
          else if (data.type === "queue-delete") {
            await (this.events.queueDelete?.(String(data.threadId ?? ""), String(data.id ?? "")) ?? Promise.reject(new Error("不支持撤回")));
            result = { ok: true };
          }
          else result = { error: "unknown rpc type" };
          this.json(res, 200, { reqId: data.reqId, ...result });
        } catch (error: any) {
          this.json(res, 200, { reqId: String(JSON.parse(body || "{}").reqId ?? ""), error: error.message });
        }
      });
      return;
    }
    const m = url.match(/^\/r\/([a-z0-9]+)(\?.*)?$/);
    if (m) {
      const code = m[1];
      // /r/<code>?bot=<id>&name=<名称>：机器人绑定模式
      const params = new URL(url, "http://x").searchParams;
      const botId = params.get("bot") ?? undefined;
      const botName = params.get("name") ?? undefined;
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      });
      res.end(this.html(code, botId, botName));
      return;
    }
    // 根路径（二维码扫出来的地址）：固定跳 /r/mobile —— 会话记忆 key 稳定，
    // 手机端才能跨扫码恢复上次会话（旧逻辑每次随机 code，localStorage key 对不上，历史全丢）
    if (url === "/" || url.startsWith("/?")) {
      res.writeHead(302, { Location: "/r/mobile" });
      res.end();
      return;
    }
    // 绑定会话 API：状态查询 / 手机确认
    if (url.startsWith("/api/bind-status")) {
      const params = new URL(url, "http://x").searchParams;
      const session = this.bindSessions.get(params.get("code") ?? "");
      const ok = Boolean(session && session.botId === params.get("bot") && session.status === "waiting" && Date.now() - session.createdAt < 5 * 60_000);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok }));
      return;
    }
    if (url.startsWith("/api/bind-confirm") && req.method === "POST") {
      void this.readBody(req).then((body) => {
        try {
          const data = JSON.parse(body);
          const session = this.bindSessions.get(String(data.code ?? ""));
          if (!session || session.botId !== data.botId || session.status !== "waiting" || Date.now() - session.createdAt >= 5 * 60_000) {
            this.json(res, 200, { ok: false, error: "绑定码无效或已过期" });
            return;
          }
          session.status = "confirmed";
          session.deviceName = String(data.deviceName ?? "手机");
          this.json(res, 200, { ok: true });
        } catch (error: any) {
          this.json(res, 200, { ok: false, error: error.message });
        }
      });
      return;
    }
    // 根路径（二维码扫出来的地址）：固定跳 /r/mobile —— 会话记忆 key 稳定，
    // 手机端才能跨扫码恢复上次会话（旧逻辑每次随机 code，localStorage key 对不上，历史全丢）
    if (url === "/" || url.startsWith("/?")) {
      res.writeHead(302, { Location: "/r/mobile" });
      res.end();
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  }

  // Minimal handshake-free WebSocket server (RFC6455)
  private handleWs(req: http.IncomingMessage, res: http.ServerResponse) {
    const code = (req.url ?? "").split("/")[2] ?? "";
    const key = req.headers["sec-websocket-key"] as string;
    const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    res.writeHead(101, { Upgrade: "websocket", Connection: "Upgrade", "Sec-WebSocket-Accept": accept });
    const socket = res as any;
    const deviceId = crypto.randomUUID();
    const name = `手机设备 ${this.devices.size + 1}`;
    const device: Device = { id: deviceId, name, code, connectedAt: Date.now(), lastSeen: Date.now(), socket };
    this.devices.set(deviceId, device);
    this.events.onDeviceConnected?.({ id: deviceId, name: device.name });
    // Push status on connect
    this.send(device, JSON.stringify({ type: "status", status: this.events.getStatus?.() ?? "", devices: this.listDevices() }));
    socket.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8");
      for (const frame of text.split("|")) {
        const payload = this.decodeFrame(buf, frame);
        if (payload) this.handleMessage(device, payload);
      }
    });
    socket.on("close", () => this.devices.delete(deviceId));
  }

  private decodeFrame(buf: Buffer, _frame: string) {
    // Very simplified: assume single text frame (masked). Real impl would parse opcode/length.
    if (buf.length < 6) return null;
    const len = buf[1] & 0x7f;
    if (buf.length < 6 + len) return null;
    const mask = buf.subarray(2, 6);
    const payload = buf.subarray(6, 6 + len);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i % 4];
    return out.toString("utf8");
  }

  private handleMessage(device: Device, msg: string) {
    device.lastSeen = Date.now();
    try {
      const data = JSON.parse(msg);
      if (data.type === "ping") return this.send(device, JSON.stringify({ type: "pong" }));
      if (data.type === "command") {
        const command = String(data.command ?? "");
        this.events.onCommand?.(command, { id: device.id, name: device.name });
        this.send(device, JSON.stringify({ type: "ack", command }));
        return;
      }
      // 手机对话 UI 的引擎桥请求（异步，回带 reqId）
      const reqId = String(data.reqId ?? "");
      const reply = (payload: any) => this.send(device, JSON.stringify({ type: "rpc", reqId, ...payload }));
      if (data.type === "list-threads") {
        void (this.events.listThreads?.() ?? Promise.resolve([])).then((threads) => reply({ threads })).catch((e) => reply({ error: e.message }));
        return;
      }
      if (data.type === "get-messages") {
        void (this.events.getThreadMessages?.(String(data.threadId ?? "")) ?? Promise.resolve([])).then((messages) => reply({ messages })).catch((e) => reply({ error: e.message }));
        return;
      }
      if (data.type === "new-thread") {
        void (this.events.newThread?.(Boolean(data.boss)) ?? Promise.reject(new Error("not supported"))).then((thread) => reply({ threadId: thread.id })).catch((e) => reply({ error: e.message }));
        return;
      }
      if (data.type === "boss-groups") {
        void (this.events.listBossGroups?.() ?? Promise.resolve([])).then((groups) => reply({ groups })).catch((e) => reply({ error: e.message }));
        return;
      }
      if (data.type === "efforts") {
        void (this.events.getEfforts?.() ?? Promise.resolve([])).then((efforts) => reply({ efforts })).catch((e) => reply({ error: e.message }));
        return;
      }
      if (data.type === "send-message") {
        const images = Array.isArray(data.images) ? data.images.map((p: any) => String(p ?? "")).filter(Boolean) : [];
        const effort = remoteEffortOf(data.effort);
        /* @ 点名：只收允许的 kind + 限长，避免手机侧塞任意字符串进系统提示 */
        const allowedKinds = ["expert", "member", "team", "subagent", "cli"];
        const mentions = (Array.isArray(data.mentions) ? data.mentions : [])
          .map((entry: any) => ({ kind: String(entry?.kind ?? ""), name: String(entry?.name ?? "").slice(0, 60), key: String(entry?.key ?? "").slice(0, 80) }))
          .filter((entry: any) => allowedKinds.includes(entry.kind) && entry.name)
          .slice(0, 5);
        void (this.events.sendMessage?.(String(data.threadId ?? ""), String(data.text ?? ""), images, effort, mentions) ?? Promise.resolve()).then(() => reply({ ok: true })).catch((e) => reply({ error: e.message }));
        return;
      }
    } catch { /* ignore */ }
  }

  /** 把引擎流式事件推给所有已连接手机（对话实时同步）；
   * 同时落到轮询缓冲：Cloudflare 免费隧道对裸 WebSocket 握手兼容差，手机页用 HTTP 轮询兜底 */
  broadcastThreadEvent(event: { threadId: string; kind: string; text: string; data?: any }) {
    this.pollBuffer.push(event);
    const payload = JSON.stringify({ type: "thread-event", ...event });
    for (const device of this.devices.values()) this.send(device, payload);
    /* ⛔ 11-30：阶段事件**跟在原事件之后单独广播**，不并进 event —— 老手机页不认 kind="phase" 会自动忽略，
       不必为兼容改事件契约。只在「阶段或步数变了」时发，避免每个 delta 都灌一条。 */
    const phase = this.phaseTracker.apply(event);
    if (!phase) return;
    this.phaseTracker.prune();
    const signature = `${phase.kind}:${phase.steps}:${phase.endedAt ? 1 : 0}`;
    /* ⛔ 结束态不走变化节流：上一轮同样步数的 idle 签名会与这一轮相同（如都跑了 5 步），
       一旦被吞，老手机页顶部的「正在生成回复」就永远挂着（页面只能靠这条 idle 收条）。 */
    const terminal = phase.kind === "idle" || phase.kind === "error";
    if (!terminal && this.phaseSent.get(event.threadId) === signature) return;
    if (this.phaseSent.size > 200) this.phaseSent.clear();
    this.phaseSent.set(event.threadId, signature);
    const phaseEvent = { threadId: event.threadId, kind: "phase", text: phase.label, data: phase };
    this.pollBuffer.push(phaseEvent);
    const phasePayload = JSON.stringify({ type: "thread-event", ...phaseEvent });
    for (const device of this.devices.values()) this.send(device, phasePayload);
  }

  /** 轮询增量：游标之后的事件 + 最新游标（seq 语义见 remote-event-buffer.ts） */
  pollEvents(since: number) {
    return this.pollBuffer.since(since);
  }
  private pollBuffer = createEventBuffer(400);
  /** 每线程的运行阶段（手机端阶段条的来源）；阶段变化时额外广播一条 kind="phase"。 */
  private phaseTracker = new PhaseTracker();
  /** 已广播过的阶段签名（tid:kind:steps），用来做「只在变化时发」的节流。 */
  private phaseSent = new Map<string, string>();

  /* ── 手机看屏（11-06 P1；11-27 可点击）────────────────────────────────────
     画面出方向是 JPEG；输入只允许在租约有效期内点击当前截图的显示器（见 /api/screen/click）。
     租约语义见 remote-screen-lease.ts：手机每取一帧续租，15 秒没有取帧就自动停采并通知桌面。 */
  private screenLease = createScreenLease(15_000);
  private screenTimer: ReturnType<typeof setInterval> | null = null;
  private screenFrame: Buffer | null = null;
  private screenBounds: ScreenBounds | null = null;
  private screenError = "";
  private screenCapturing = false;

  private async captureScreenFrame() {
    if (this.screenCapturing) return;
    this.screenCapturing = true;
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1152, height: 720 } });
      if (!this.screenLease.state().active) return;
      const source = sources[0];
      if (!source) { this.screenError = "没有可采集的屏幕"; this.screenBounds = null; return; }
      const displays = screen.getAllDisplays();
      const display = (source.display_id && displays.find((item) => String(item.id) === String(source.display_id))) || displays[0] || screen.getPrimaryDisplay();
      this.screenFrame = source.thumbnail.toJPEG(55);
      this.screenBounds = display.bounds;
      this.screenError = "";
    } catch (error: any) {
      this.screenBounds = null;
      // macOS 未授权「屏幕录制」会走到这里：把原因带给手机，别只给空白
      this.screenError = String(error?.message ?? error ?? "采集失败");
    } finally {
      this.screenCapturing = false;
    }
  }

  private startScreenLoop() {
    if (this.screenTimer) return;
    void this.captureScreenFrame();
    this.screenTimer = setInterval(() => {
      if (this.screenLease.expired()) { this.stopScreenView(); return; }
      void this.captureScreenFrame();
    }, 80);
  }

  /** 停采 + 撤租 + 通知桌面收起「正在被查看」提示（幂等） */
  /** 停采（桌面端也能调：渲染层「停止查看」按钮走 remote:screen-stop） */
  stopScreenView() {
    if (this.screenTimer) { clearInterval(this.screenTimer); this.screenTimer = null; }
    this.screenFrame = null;
    this.screenBounds = null;
    const was = this.screenLease.state().active;
    this.screenLease.stop();
    if (was) this.events.onScreenView?.({ active: false });
  }

  private send(device: Device, text: string) {
    const payload = Buffer.from(text, "utf8");
    const header = Buffer.from([0x81, payload.length]);
    try { device.socket.write(Buffer.concat([header, payload])); } catch { /* closed */ }
  }

  /** 清理长期未连接的已配对设备（用户实测：「已配对设备不会自动删失效的」）。
   *  判据 = max(lastSeen, approvedAt) 早于 30 天；清理后写盘并记一条日志。 */
  private pruneApproved() {
    const now = Date.now();
    let removed = 0;
    for (const [id, info] of this.approved) {
      const last = Math.max(Number(info.lastSeen ?? 0), Number(info.approvedAt ?? 0));
      if (last > 0 && now - last > DEVICE_TTL_MS) { this.approved.delete(id); removed += 1; }
    }
    if (removed) { this.saveApproved(); console.log(`[remote] 已清理 ${removed} 台超过 30 天未连接的已配对设备`); }
  }

  /**
   * 合并升级前的重复记录（10-31 用户截图：同一台 Xiaomi 出现两条「已批准的设备」）。
   * 旧记录没有指纹 ⇒ 用「同名」认作同一台，只保留**最近连接**的那条（手机在用的正是最近那条，
   * 删旧的不会把在用的踢掉）。
   * ⛔ 有指纹的按指纹分组，不同指纹永远不会被合并。
   */
  private dedupeApproved(): number {
    const groups = new Map<string, { id: string; lastSeen: number; approvedAt: number }[]>();
    for (const [id, info] of this.approved) {
      const key = info.fingerprint ? "fp:" + info.fingerprint : "name:" + String(info.name ?? "").trim();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push({ id, lastSeen: Number(info.lastSeen ?? 0), approvedAt: Number(info.approvedAt ?? 0) });
    }
    let removed = 0;
    for (const [, list] of groups) {
      if (list.length < 2) continue;
      list.sort((a, b) => (b.lastSeen - a.lastSeen) || (b.approvedAt - a.approvedAt));
      for (const entry of list.slice(1)) { this.approved.delete(entry.id); removed += 1; }
    }
    if (removed) {
      this.saveApproved();
      console.log(`[remote] 已合并 ${removed} 条重复的已批准设备（同名/同指纹只留最近连接的一条）`);
    }
    return removed;
  }

  /** 已配对设备列表（读之前顺手清理过期条目 + 合并重复） */
  approvedDevices() {
    this.pruneApproved();
    this.dedupeApproved();
    return [...this.approved.entries()].map(([deviceId, info]) => ({ deviceId, name: info.name, approvedAt: info.approvedAt, lastSeen: info.lastSeen }));
  }

  listDevices() {
    return [...this.devices.values()].map((d) => ({ id: d.id, name: d.name, code: d.code, connectedAt: d.connectedAt, lastSeen: d.lastSeen }));
  }

  /** 创建机器人绑定会话：返回绑定页 URL（二维码内容） */
  createBindSession(botId: string, botName: string) {
    const code = crypto.randomBytes(4).toString("hex");
    this.bindSessions.set(code, { botId, code, status: "waiting", createdAt: Date.now() });
    // 清理过期会话
    for (const [key, session] of this.bindSessions) if (Date.now() - session.createdAt > 10 * 60_000) this.bindSessions.delete(key);
    // 机器人绑定二维码：路径在前、参数在后。⛔ 不再带 `k=`（二维码不夹带凭据，
    // 见 pairUrlFor 的说明）—— 绑定前同样要先过配对码 + 审批。
    return `${this.pairUrl()}/r/${code}?bot=${encodeURIComponent(botId)}&name=${encodeURIComponent(botName)}`;
  }

  /** 查询绑定会话状态：waiting / confirmed / expired（找不到即 expired） */
  bindStatus(code: string): "waiting" | "confirmed" | "expired" {
    const session = this.bindSessions.get(code);
    if (!session || Date.now() - session.createdAt > 5 * 60_000) return "expired";
    return session.status;
  }

  /** 取走已确认的绑定（取后标记 waiting 复位为 consumed——用 expired 表示已消费） */
  consumeBind(code: string): { botId: string; deviceName?: string } | null {
    const session = this.bindSessions.get(code);
    if (!session || session.status !== "confirmed") return null;
    session.status = "expired";
    return { botId: session.botId, deviceName: session.deviceName };
  }

  /** 生成新的 6 位配对码（轮换后旧码立即失效） */
  /* 轮换原因决定「旧码还认不认」：到期轮换给 2 分钟宽限（用户盯着屏幕输码时码刚好过期，最容易误报"我填的对"）；
     ⛔ 输错 10 次触发的轮换**不给宽限**（那是防暴力试码，必须立刻作废旧码）。 */
  rotatePairingCode(reason: "start" | "expiry" | "tries" = "start") {
    const { randomInt } = require("node:crypto") as typeof import("node:crypto");
    const previousCode = reason === "expiry" ? this.pairing.code : "";
    this.pairing = {
      code: String(randomInt(100000, 999999)).padStart(6, "0"),
      expiresAt: Date.now() + PAIR_CODE_TTL,
      tries: 0,
      previousCode,
      previousUntil: previousCode ? Date.now() + 2 * 60_000 : 0,
    };
    /* 根地址配对**不广播**：把新码同步给网关，网关只转发给码匹配的电脑（11-14 安全加固）。 */
    this.relay?.setPairCode(this.pairing.code, this.pairing.previousCode, this.pairing.previousUntil);
    return this.pairing.code;
  }

  /** 当前有效的 6 位配对码（过期自动轮换；电脑端界面展示它） */
  pairingCode() {
    if (!this.pairing.code || Date.now() > this.pairing.expiresAt) this.rotatePairingCode("expiry");
    return this.pairing.code;
  }

  /** 校验 6 位配对码：过期/不匹配都算失败；连续错 PAIR_CODE_MAX_TRIES 次作废并轮换 */
  private checkPairingCode(input: string) {
    if (!this.pairing.code) return false;
    /* 到点在**校验时**才被发现：先按「到期」轮换（旧码进入 2 分钟宽限），再比较 —— 否则用户刚过期那一秒输对也会被判失败 */
    if (Date.now() > this.pairing.expiresAt) this.rotatePairingCode("expiry");
    /* ⛔ 只有**输错**才计次：旧实现在输对时也 +1，第 10 次即使输对也会被作废并轮换（审查发现） */
    const value = input.trim();
    /* 到期轮换后的 2 分钟宽限：旧码仍可用（只针对"码刚过期"这一种情况） */
    if (value === this.pairing.code || (this.pairing.previousCode && Date.now() <= this.pairing.previousUntil && value === this.pairing.previousCode)) {
      this.pairing.tries = 0;
      return true;
    }
    this.pairing.tries += 1;
    if (this.pairing.tries >= PAIR_CODE_MAX_TRIES) this.rotatePairingCode("tries");
    return false;
  }

  /** 待审批的配对请求列表（电脑端渲染审批卡片用） */
  pendingPairs() {
    if (this.pairingLocked()) return [];
    for (const [, req] of this.pairRequests) if (Date.now() - req.createdAt > PAIR_REQUEST_TTL) req.status = "expired";
    return [...this.pairRequests.values()].filter((r) => r.status === "pending").map((r) => ({ rid: r.rid, deviceId: r.deviceId, name: r.name, createdAt: r.createdAt }));
  }

  /** 是否禁止新设备配对（状态源 = remote-pairing-lock；UI 与 Bot 渠道共用这一份）。 */
  pairingLocked() { return isPairingLocked(); }

  /** 作废所有在途的配对请求（开启「禁止新设备配对」时由订阅回调调用）。 */
  cancelPendingPairs() {
    for (const request of this.pairRequests.values()) if (request.status === "pending") request.status = "denied";
  }

  /** 电脑端批准：该设备写入已批准表（持久化），请求标记 approved */
  approvePair(rid: string) {
    if (this.pairingLocked()) return false;
    const req = this.pairRequests.get(rid);
    if (!req || req.status !== "pending") return false;
    req.status = "approved";
    /* 09-24 安全修复：配当时生成一枚设备秘密（服务端**只留 sha256**）。
       手机在 /api/pair-status 领走它并存进 localStorage；此后「老朋友」快路必须带上它 ——
       只认 deviceId 的话，deviceId 一次性泄漏就等于永久访问权（见 ApprovedDevice 注释）。 */
    const secret = crypto.randomBytes(32).toString("base64url");
    req.secret = secret;
    this.approved.set(req.deviceId, { name: req.name, approvedAt: Date.now(), lastSeen: Date.now(), secretHash: sha256Hex(secret), ...(req.fingerprint ? { fingerprint: req.fingerprint } : {}) });
    /* 同一台手机重新配对：按稳定指纹清掉旧记录（用户：「一个手机反复连接，旧的配对自动清掉」）。
       ⛔ 只清**指纹相同且不是本次 deviceId** 的条目。
       另：升级前的旧记录没有指纹（无法证明是哪台），只清**同名且 24h 没连过**的那种 —— 那是历史重复条目；
       同名但最近连过的不动（可能是另一台同型号手机）。 */
    if (req.fingerprint) {
      let removed = 0;
      for (const [id, info] of [...this.approved]) {
        if (id === req.deviceId) continue;
        const sameFingerprint = info.fingerprint === req.fingerprint;
        const staleLegacy = !info.fingerprint && info.name === req.name && Date.now() - Number(info.lastSeen ?? 0) > 24 * 3600_000;
        if (sameFingerprint || staleLegacy) { this.approved.delete(id); removed += 1; }
      }
      if (removed) console.log(`[remote] 同一台手机重新配对：已清理 ${removed} 条旧记录（指纹 ${req.fingerprint}）`);
    }
    this.saveApproved();
    return true;
  }

  /** 电脑端拒绝（手机端会看到「已被拒绝」） */
  denyPair(rid: string) {
    const req = this.pairRequests.get(rid);
    if (!req || req.status !== "pending") return false;
    req.status = "denied";
    return true;
  }

  /** 撤销已批准设备（下次连接重新走配对码 + 审批）。
   *  联动（10-31）：撤销后手机必须**立刻**失效 —— 关掉它的长连接、清掉「上次会话」映射，
   *  否则手机还在「在线」、还能继续发指令（用户：「联动做好一点」）。 */
  revokeDevice(deviceId: string) {
    const gone = this.approved.delete(deviceId);
    if (gone) this.saveApproved();
    const socketDevice = this.devices.get(deviceId);
    if (socketDevice) { try { socketDevice.socket.close(); } catch { /* 已断 */ } this.devices.delete(deviceId); }
    if (this.deviceThreads.delete(deviceId)) this.saveDeviceThreads();
    return gone;
  }

  /** 已批准设备列表（界面可撤销） */
  private readBody(request: http.IncomingMessage): Promise<string> {
    return new Promise((resolve) => {
      let body = "";
      let done = false;
      const finish = (value: string) => { if (!done) { done = true; resolve(value); } };
      request.on("data", (chunk: Buffer) => {
        body += chunk.toString("utf8");
        // 图片上传是未鉴权之外唯一的写入口：超过 16MB 直接断开，别让内存被撑爆
        if (body.length > 16 * 1024 * 1024) {
          try { request.destroy(); } catch { /* noop */ }
          finish("");
        }
      });
      request.on("end", () => finish(body));
      request.on("error", () => finish(""));
    });
  }

  /** 下发凭据 cookie（配对码 + 电脑端审批都通过之后） */
  private grantCookies(res: http.ServerResponse, deviceId: string) {
    const secure = this.externalBase().startsWith("https") ? "; Secure" : "";
    res.setHeader("set-cookie", [
      `harness_remote=${this.accessToken}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=2592000`,
      `harness_device=${encodeURIComponent(deviceId)}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=2592000`,
    ]);
  }

  /** 已放行设备的 deviceId（凭据 + 设备都在已批准表里才算数） */
  private authorizedDevice(req: http.IncomingMessage): string {
    if (!this.accessToken) return "";
    const cookie = String(req.headers.cookie ?? "");
    let token = "";
    let deviceId = "";
    for (const part of cookie.split(";")) {
      const bit = part.trim();
      if (bit.startsWith("harness_remote=")) token = bit.slice("harness_remote=".length);
      if (bit.startsWith("harness_device=")) deviceId = bit.slice("harness_device=".length);
    }
    /* 定时安全比较：长度先比，内容用 timingSafeEqual（低风险，但口径同设备秘密）。 */
    const tokenOk = token.length === this.accessToken.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(this.accessToken));
    if (!token || !tokenOk) return "";
    deviceId = decodeURIComponent(deviceId);
    if (!deviceId || !this.approved.has(deviceId)) return "";
    const info = this.approved.get(deviceId)!;
    this.approved.set(deviceId, { ...info, lastSeen: Date.now() });
    return deviceId;
  }

  /** 控制面鉴权：只认「凭据 cookie + 已批准设备」。
   *  未配对的设备访问 API/WS → 401；访问页面 → 200 配对页（输 6 位码 / 等审批提示）。
   *  注：不再接受 URL 里的 `?k=`（09-13 二次加固：能力式 URL 会随链接与截图外泄）。 */
  private authorize(req: http.IncomingMessage, res: http.ServerResponse, url: string): boolean {
    if (this.authorizedDevice(req)) return true;
    const isUpgrade = req.headers.upgrade?.toLowerCase() === "websocket";
    if (url.startsWith("/api/") || isUpgrade) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "unauthorized", hint: "请从应用里重新扫码配对" }));
    } else {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      });
      res.end(this.pairHtml());
    }
    return false;
  }

  /** 配对页：新设备扫码后落到这里 —— 输入电脑端显示的 6 位配对码，然后等电脑端点「允许」。 */
  private pairHtml() {
    return `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>配对这台手机</title><style>
body{font-family:system-ui,sans-serif;background:#f7f7f5;margin:0;color:#23231f}
.card{background:#fff;border:1px solid #e7e7e4;border-radius:14px;padding:22px;margin:48px 16px;text-align:center}
h1{font-size:18px;margin:0 0 8px}p{color:#6f6f69;font-size:13px;line-height:1.75;margin:10px 0}
input{width:100%;box-sizing:border-box;margin-top:14px;padding:14px;font-size:22px;letter-spacing:8px;text-align:center;border:1px solid #d7d9d4;border-radius:12px}
button{width:100%;margin-top:14px;padding:13px;border:0;border-radius:12px;background:#1e1e1c;color:#fff;font-size:15px;cursor:pointer}
 .err{color:#c0392b} .ok{color:#1a7f37;font-weight:600} .wait{color:#8a6d1f}
/* 与对话页共用主题：手机选过黑夜，配对页也黑 */
html[data-theme="dark"]{color-scheme:dark}
html[data-theme="dark"] body{background:#0f1115;color:#e7eaee}
html[data-theme="dark"] .card{background:#161a20;border-color:#2a3038}
html[data-theme="dark"] input{background:#12161c;color:#e7eaee;border-color:#2a3038}
html[data-theme="dark"] p{color:#9aa3ad}
html[data-theme="dark"] button{background:#e7eaee;color:#12161c}
</style>
<div class="card"><h1>配对这台手机</h1><p>打开电脑端「手机远控」，填入 <b>6 位连接码</b>。<br>首次连接需在电脑上点「允许」。</p>
<input id="code" inputmode="numeric" maxlength="6" placeholder="······" autocomplete="one-time-code">
<button onclick="submit()">配对并请求连接</button><p id="state"></p></div>
<script>
/* 中转前缀（10-29）：经 /t/<设备ID> 访问时接口与跳转都要带前缀，否则一律 404。⛔ 必须声明在 KEY_DEVICE / KEY_SECRET 之前（TDZ：先使用后声明 = 整段脚本挂掉） */
const API_BASE = (function(){ const p = location.pathname; const i = p.indexOf("/r/"); return i > 0 ? p.slice(0, i) : ""; })();
try { const savedTheme = localStorage.getItem("chm-theme@" + (location.host || "local")); if (savedTheme === "dark" || savedTheme === "light") document.documentElement.dataset.theme = savedTheme; } catch (e) { /* 忽略 */ }
/* ⛔ 10-30：配对记忆按**主机**分桶（根地址与 /t/<id> 两套前缀会互相读不到 ⇒ 设备秘密丢失 = 每次重开都要重配对）。 */
const STORAGE_HOST = location.host || "local";
const legacyKey = (name) => name + API_BASE;
const storeKey = (name) => name + "@" + STORAGE_HOST;
function readStore(name) {
  try {
    const value = localStorage.getItem(storeKey(name));
    if (value != null) return value;
    const legacy = localStorage.getItem(legacyKey(name));
    if (legacy != null) { localStorage.setItem(storeKey(name), legacy); return legacy; }
  } catch (e) { /* 忽略 */ }
  return null;
}
function writeStore(name, value) { try { localStorage.setItem(storeKey(name), value); } catch (e) { /* 忽略 */ } }
const KEY_DEVICE = "chm-pair-device";
const KEY_SECRET = "chm-pair-secret";
const KEY_CODE = "chm-pair-code";
const KEY_TRIES = "chm-autologin-tries@" + STORAGE_HOST;
function autoTries() { try { return Number(sessionStorage.getItem(KEY_TRIES) || 0); } catch (e) { return 0; } }
function setAutoTries(value) { try { sessionStorage.setItem(KEY_TRIES, String(value)); } catch (e) { /* 忽略 */ } }
let deviceId = readStore(KEY_DEVICE);
if (!deviceId) { deviceId = "dev-" + Math.random().toString(36).slice(2,10) + Date.now().toString(36); writeStore(KEY_DEVICE, deviceId); }
let deviceSecret = readStore(KEY_SECRET) || "";
let savedCode = "";
try { savedCode = readStore(KEY_CODE) || ""; } catch(e) { savedCode = ""; }
const ua = navigator.userAgent;
const deviceName = ua.includes("iPhone") ? "iPhone" : ua.includes("Android") ? "Android 手机" : "手机";
/* 同一台手机的稳定指纹（清本地存储/换入口后 deviceId 会变，指纹不变）：电脑端用它清掉旧配对记录 */
const DEVICE_FP = (function(){ try {
  const parts = [navigator.userAgent, navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone, screen.width + "x" + screen.height, String(screen.colorDepth), String(navigator.hardwareConcurrency || 0)].join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < parts.length; i += 1) { h ^= parts.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return "fp-" + h.toString(16).padStart(8, "0");
} catch (e) { return ""; } })();
const el = document.getElementById("state");
let submitting = false;
/* 被拒 / 过期 / 超时后必须解锁：否则按钮永远禁用，用户只能刷新页面（审查发现） */
function resetSubmit(){ submitting = false; const b = document.querySelector("button"); if (b) b.disabled = false; }
async function submit(){
  /* ⛔ 防重复配对：#code= 自动提交 + 用户手点会发两次，电脑端就出现两张「等待批准」 */
  if (submitting) return;
  const code = document.getElementById("code").value.trim();
  if (code.length !== 6) { el.className = "err"; el.textContent = "请输入 6 位数字"; return; }
  submitting = true;
  const button = document.querySelector("button");
  if (button) button.disabled = true;
  el.className = ""; el.textContent = "正在校验…";
  try {
    const r = await fetch(API_BASE + "/api/pair", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({ code, deviceId, deviceName, deviceSecret, fingerprint: DEVICE_FP }) });
    const j = await r.json();
    if (!j.ok) {
      submitting = false; if (button) button.disabled = false; el.className = "err";
      const message = j.error || "配对失败";
      /* 旧码被判失效时清掉本地预填：不然用户下次进来还是旧码，反复"我填的对却过期"（10-31 实机） */
      if (/过期|错误/.test(message)) { try { writeStore(KEY_CODE, ""); } catch (e) { /* 忽略 */ } el.textContent = message + "（已清空旧码，请填电脑端当前显示的 6 位）"; return; }
      el.textContent = message; return;
    }
    /* 码是对的：存下来，下次进配对页自动填（不必再记/再敲） */
    try { writeStore(KEY_CODE, code); } catch(e) { /* 忽略 */ }
    if (j.deviceSecret) { deviceSecret = j.deviceSecret; writeStore(KEY_SECRET, deviceSecret); }
    if (j.approved) { setAutoTries(0); el.className = "ok"; el.textContent = "已配对，正在进入…"; setTimeout(() => location.replace(API_BASE + "/r/mobile"), 600); return; }
    el.className = "wait"; el.textContent = "配对码正确，等待电脑端批准…";
    poll(j.rid);
  } catch(e) { submitting = false; if (typeof button !== "undefined" && button) button.disabled = false; el.className = "err"; el.textContent = "网络错误：" + e.message; }
}
async function poll(rid){
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      const r = await fetch(API_BASE + "/api/pair-status?rid=" + rid);
      const j = await r.json();
      if (j.status === "approved") { setAutoTries(0); if (j.deviceSecret) { deviceSecret = j.deviceSecret; writeStore(KEY_SECRET, deviceSecret); } el.className = "ok"; el.textContent = "已批准，正在进入…"; setTimeout(() => location.replace(API_BASE + "/r/mobile"), 600); return; }
      if (j.status === "denied") { resetSubmit(); el.className = "err"; el.textContent = "电脑端拒绝了这次连接"; return; }
      if (j.status === "expired") { resetSubmit(); el.className = "err"; el.textContent = "等待超时，请重新配对"; return; }
    } catch { /* 隧道偶尔超时，继续轮询 */ }
  }
  resetSubmit();
  el.className = "err"; el.textContent = "等待批准超时，请重试";
}
// 老朋友自动登录：accessToken 每次应用启动都会重生成、旧 cookie 必然失效 ——
// 带着配对时拿到的设备秘密直接换新凭据，不再让人重新输码 + 电脑端再批一次。
async function autoLogin(){
  if (!deviceSecret) return;
  /* ⛔ 10-30 用户截图：自动登录成功后页面仍被拒时会无限「已登录→正在自动登录」循环。
     熔断：同一会话最多试 3 次，之后把原因摆出来（别再让用户看着转圈）。 */
  if (autoTries() >= 3) {
    el.className = "err";
    el.textContent = "自动登录没有生效：请确认电脑端「手机远控」已打开，或重新输入配对码。";
    return;
  }
  setAutoTries(autoTries() + 1);
  el.className = "wait"; el.textContent = "正在自动登录…";
  try {
    const r = await fetch(API_BASE + "/api/pair", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({ deviceId, deviceName, deviceSecret, fingerprint: DEVICE_FP }) });
    const j = await r.json();
    if (j.ok && j.approved) { setAutoTries(0); el.className = "ok"; el.textContent = "已登录，正在进入…"; location.replace(API_BASE + "/r/mobile"); return; }
  } catch { /* 网络不通就留在表单 */ }
  el.className = ""; el.textContent = "";
}
// App 内置了服务器地址、只让人填 6 位连接码：码走 URL 片段（#code=…，不会进服务器日志），
// 到这里自动填好并提交；没有码才走「设备秘密自动登录」。
const hashCode = (location.hash.match(/code=([0-9]{6})/) || [])[1] || "";
if (hashCode) { document.getElementById("code").value = hashCode; submit(); }
else {
  /* 没有自动码时：把上次手输过的码填好（只是预填，仍需点按钮；秘密仍优先走自动登录） */
  if (savedCode) { try { document.getElementById("code").value = savedCode; } catch(e) { /* 忽略 */ } }
  autoLogin();
}
</script></html>`;
  }

  private json(response: http.ServerResponse, status: number, value: unknown) {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(value));
  }

  /** 配对专用 JSON：带 HMAC 签名头，中转网关据此拒绝假隧道伪造的 ok:true（11-14 安全加固）。
   *  ⛔ 只用于 `/api/pair` 与 `/api/pair-status` —— 其余接口不需要、也不该带这个头。 */
  private jsonPair(response: http.ServerResponse, status: number, value: unknown) {
    const body = JSON.stringify(value);
    const sign = this.storageFile ? signPairBody(path.dirname(this.storageFile), body) : "";
    response.writeHead(status, { "content-type": "application/json", ...(sign ? { "x-harness-pair-sign": sign } : {}) });
    response.end(body);
  }

  pairUrl() {
    // 纯基址（**不带查询串**）：调用方会自己往后拼路径与参数（如 `/r/<code>?bot=…`），
    // 这里若带上 `?k=` 会把 URL 拼坏 —— 需要凭据的场景用下面的 pairUrlAuth / pairUrlFor。
    return this.externalBase();
  }

  /** 带一次性凭据的配对地址（界面展示 / 复制的链接用）：扫码或点开即可通过鉴权。
   *  ⛔ 09-13 二次加固：**不再带 `?k=`** —— 二维码与链接不再夹带任何凭据，
   * 手机连上必须走「6 位配对码 + 电脑端审批」（见 authorize / pairHtml）。 */
  pairUrlAuth() {
    return this.externalBase();
  }

  /** 带凭据 + 可选机器人参数的二维码地址。**由服务端拼**，调用方不要再手工拼 `?`/`&`。
   *  同样不再带 `k=`（理由同上）。 */
  pairUrlFor(botId?: string) {
    const base = this.externalBase();
    if (!base) return base;
    /* 10-29 用户令：「我都扫码了，为啥不能自动配对，还要我输入一遍连接码」——
       手机二维码把**当前连接码放进 hash**：扫码进配对页即自动提交（hash 不进服务器日志）。
       ⛔ 码 5 分钟过期 / 换码后要刷新二维码，否则扫到的是旧码。
       机器人绑定二维码（botId）走另一张页面，不带这个 hash。 */
    if (botId) return `${base}?bot=${encodeURIComponent(botId)}`;
    /* ⛔ 用 pairingCode()：码过期会自动轮换，二维码里永远是新码（旧实现直接把可能过期的码嵌进去） */
    return `${base}?p=1#code=${encodeURIComponent(this.pairingCode())}`;
  }

  stop() {
    try { this.relay?.stop(); } catch { /* 忽略 */ }
    this.relay = null;
    try { this.tunnelProc?.kill(); } catch { /* not running */ }
    this.tunnelProc = null;
    this.tunnelUrl = "";
    this.server?.close();
    this.server = null;
  }
}
