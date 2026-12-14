/**
 * 中转站账户域（16 个 handler：登录 / 多账户 / 余额套餐密钥 / **密钥管理（删·改分组）** / 订阅支付 / keys-all）
 *
 * ── 10-03：改为插件形态 + 接缝化（方案 §6 阶段 2/3）────────────────────────
 * 原为「函数式注册」：deps 由 main.ts 传参 + `main.ts` 那一行调 `registerRelayIpc()`。
 * 现在 deps 经**基座门面 runtime-refs** 取活绑定，宿主能力经 `inject: ["ipc","host"]` 取。
 * 通道名 / handler 体逐字保留（零行为变化）。
 *
 * ⛔ 为什么 deps 走 runtime-refs 而不是继续传参：插件的 `setup(ctx)` 拿不到 main.ts 的局部值，
 *    而 deps 全是**跨域共用符号**（模型域读写、网络错误翻译、CodexServer 单例）——
 *    按【132】反向依赖原则它们本就属于基座层，main.ts 传参只是历史形态。
 *
 * ⛔ 支付窗口的隔离设置：`host.window.create` 会**强制补齐**
 *    contextIsolation / nodeIntegration / sandbox —— 本域原代码本就写了这三项，
 *    所以行为不变；强制项在内核侧是"域传什么都改不掉"，属安全收敛。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { normalizeRelayStore, pickRelayActiveId, relayProviderIdOf } from "../relay-accounts";
import { guardedFetch } from "../net-guard";
import { server as relayServer } from "../runtime-refs";
// 跨域共用符号的基座门面（10-03）：用命名空间整体引入，避免与内部同名局部变量打架
import * as runtimeRefs from "../runtime-refs";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import type { HostCaps } from "../runtime/seams";

export interface RelayIpcDeps {
  /** 通道宿主：10-03 起由组合表挂载时从容器取（原为 main.ts 传参后直接摸 ipcMain） */
  ipcHost: IpcHost;
  /** 宿主能力接缝（app / secure / window） */
  host: HostCaps;
  readCustomModels: () => Promise<{ provider: string; enabled?: boolean }[]>;
  readCustomModel: () => Promise<{ provider?: string } | null>;
  // ⛔ 用 any 而非 { provider: string; enabled?: boolean }：main.ts 的实际实现是 (value: CustomModelFile) => Promise<void>，
  //    参数类型逆变 ⇒ 过窄的形参会报 TS2322。relay 域本就不该依赖模型域的内部类型（域解耦）。
  upsertCustomModel: (m: any) => Promise<unknown>;
  customModelFile: string;
  describeNetworkError: (error: unknown, what: string) => Error;
  // ⛔ 10-03：`server` 不再由 deps 传入 —— 组合表挂载早于 setServer（见 currentServer 注释），
  //    传进来只会捕获到 undefined。改为域内经 runtime-refs 活绑定取。
}

/**
 * 模块级出口（09-21）：main.ts 的「启用/停用 relay 供应商」联动需要 account store 的读写，
 * 而 store 的文件路径与实现都在 registerRelayIpc 内部（保持与搬迁前一致的求值时机：仍是模块级调用时求值）。
 * ⇒ 这里做一对**薄包装**，registerRelayIpc 调用后即可用；未注册就调用会**明确报错**（而不是静默 undefined）。
 * ⚠️ 函数体内仍有同名的局部实现（函数声明会遮蔽模块级同名函数），内部调用走的仍是局部实现 —— 语义与搬迁前一致。
 */
let relayStoreApi: {
  read: () => Promise<any>;
  write: (store: any) => Promise<void>;
} | null = null;

/** 读中转账号库；⛔ 必须先注册 relay 域（否则抛错，避免静默读到空）。 */
export async function readRelayStore(): Promise<any> {
  if (!relayStoreApi) throw new Error("relay 域尚未注册：readRelayStore() 必须在 main.ts 的 registerRelayIpc(...) 之后调用");
  return relayStoreApi.read();
}
/** 写中转账号库；同样要求 relay 域已注册。 */
export async function writeRelayStore(store: any): Promise<void> {
  if (!relayStoreApi) throw new Error("relay 域尚未注册：writeRelayStore() 必须在 main.ts 的 registerRelayIpc(...) 之后调用");
  return relayStoreApi.write(store);
}

const RELAY_CHANNELS = [
  "relay:login", "relay:load-account", "relay:accounts", "relay:toggle-account",
  "relay:switch-account", "relay:remove-account", "relay:overview", "relay:create-key",
  "relay:select", "relay:key-billing", "relay:register", "relay:payment-plans",
  "relay:open-purchase", "relay:keys-all",
  // 10-09 密钥管理两条：删密钥 / 改密钥分组（上游 PUT 对 group_id=null 是「不修改」⇒ 只能分组间切换）
  "relay:delete-key", "relay:update-key-group",
];

/**
 * 中转站域的插件入口（10-03）。
 *
 * 为什么要「defineFeature 包一层 + 保留 registerRelayIpc 内部实现」而不是把 400 行
 * 整体塞进 setup()：后者会让 diff 变成"整文件重写"，code review 逐行核对失效、
 * 出问题也无法用 git bisect 定位。前者只改**装配处**，主体逐字不动。
 */
export const relayFeature = defineFeature<null>({
  id: "relay",
  inject: ["ipc", "host"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    const host = ctx.get<HostCaps>("host");
    if (!ipcHost) throw new Error("relay: 缺少 ipc 服务（宿主未提供）");
    if (!host) throw new Error("relay: 缺少 host 接缝（宿主未提供）");
    registerRelayIpc({
      ipcHost,
      host,
      // 跨域共用符号经基座门面取活绑定（【132】反向依赖原则：它们本就属基座层）
      readCustomModels: runtimeRefs.readCustomModels,
      readCustomModel: runtimeRefs.readCustomModel,
      upsertCustomModel: runtimeRefs.upsertCustomModel,
      customModelFile: runtimeRefs.customModelFile,
      describeNetworkError: runtimeRefs.describeNetworkError,
    });
    // 卸载即摘通道（可逆副作用：域的私有状态 relayStoreApi / purchaseWindow 随之失效）
    ctx.effect(() => {
      for (const ch of RELAY_CHANNELS) ipcHost.removeHandler(ch);
    });
  },
});

function registerRelayIpc(deps: RelayIpcDeps) {
  const { readCustomModels, readCustomModel, upsertCustomModel, customModelFile, describeNetworkError } = deps;
  const ipcHost = deps.ipcHost;
  // 宿主能力一律经接缝取（10-03）：app 路径锚点 / 密钥加密 / 支付窗口创建。
  // ⛔ 这三项都是高权限能力（读 userData、触碰系统密钥库、创建窗口）——
  //    留在域里直接 import electron 就等于"插件自选安全策略"，那是内核该守的边界。
  const { app: appHost, secure, window: windowHost } = deps.host;
  /* 网页登录窗口里站点可能 `window.open`（客服、支付中间页…）：Electron 默认会给新窗口
     **不带**沙箱/隔离选项 ⇒ 一律拒掉、改用系统浏览器打开。 */
  const shellHost = deps.host.shell;
  // ⛔⛔ **`server` 必须延后取，不能从 deps 解构**：`export let server!` 是活绑定，而
  //    `setServer(new CodexServer(...))` 在 main.ts 第 337 行才执行 —— 本域改由组合表挂载
  //    （import 在第 96 行）⇒ **挂载时 server 仍是 undefined**。解构会把它永久捕获成
  //    undefined，`server.restart()` 到运行时才炸（且只在切账户时才触发，极难归因）。
  //    每次使用时从门面现取，拿到的一定是当前实例。
  const currentServer = () => relayServer;
  // —— 中转站账户（sub2api 兼容网关：登录 / 余额 / 订阅套餐 / 密钥） ——
  // 协议实证（Wei-Shaw/sub2api）：POST /api/v1/auth/login{email,password}→{access_token,refresh_token,user}；
  // GET /api/v1/user/profile→data.balance(USD)；GET /api/v1/subscriptions/summary→[{group_id,group_name,monthly_used_usd,monthly_limit_usd,expires_at}]；
  // GET /api/v1/keys→[{id,key(明文),name,group_id,quota,quota_used,status}]；POST /api/v1/keys{name,group_id?}；
  // GET /api/v1/groups/available；网关 OpenAI 兼容 = {baseUrl}/v1。
  const relayAccountFile = path.join(appHost.getPath("userData"), "relay-account.json");
  const relayStoreFile = path.join(appHost.getPath("userData"), "relay-store.json");
  type RelayAccount = {
    baseUrl: string;
    email: string;
    passwordEnc?: string; // safeStorage 加密，401 时自动重登
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: number;
    selectedMode?: "balance" | "plan";
    selectedGroupId?: number | null;
    selectedKeyId?: number;
    selectedKeyName?: string;
    disabled?: boolean; // 停用 = 退出切换候选（数据保留）；当前生效账号不允许停用
  };
  type RelayStore = { activeId: string | null; accounts: (RelayAccount & { id: string })[] };
  // 多账户库：id = base|email；老的单账户 relay-account.json 首次读取时自动迁移
  async function readRelayStore(): Promise<RelayStore> {
    try {
      const parsed = JSON.parse(await fs.readFile(relayStoreFile, "utf8"));
      if (parsed && Array.isArray(parsed.accounts)) {
        // ⛔ 自愈（09-21）：activeId 指向不存在/已停用的账号 → 置空并落盘。
        // 真机事故：库里 activeId 指着一个 disabled 账号，卡片同屏显示「使用中 + 已停用 + 当前生效」，
        // 而 readRelayAccount()（余额/套餐/密钥全走它）会拿这个停用账号当生效账号用。
        const { store, changed } = normalizeRelayStore<RelayAccount & { id: string }>(parsed);
        if (changed) {
          console.warn(`[relay] 账号库自愈：activeId=${JSON.stringify((parsed as any).activeId)} 指向不存在或已停用的账号 → 置空`);
          try { await fs.writeFile(relayStoreFile, JSON.stringify(store, null, 2), "utf8"); } catch { /* 落盘失败不阻断读取 */ }
        }
        return store;
      }
    } catch { /* 首次/损坏：走迁移 */ }
    try {
      const legacy = JSON.parse(await fs.readFile(relayAccountFile, "utf8"));
      if (legacy?.baseUrl && legacy?.email) {
        const store: RelayStore = { activeId: `${relayBase(legacy.baseUrl)}|${legacy.email}`, accounts: [{ ...legacy, id: `${relayBase(legacy.baseUrl)}|${legacy.email}` }] };
        await fs.writeFile(relayStoreFile, JSON.stringify(store, null, 2), "utf8");
        return store;
      }
    } catch { /* 无旧数据 */ }
    return { activeId: null, accounts: [] };
  }
  async function writeRelayStore(store: RelayStore) {
    await fs.writeFile(relayStoreFile, JSON.stringify(store, null, 2), "utf8");
  }
  /** 当前生效账号。自愈后 activeId 必然指向可用账号，所以这里不再需要额外过滤。 */
  async function readRelayAccount(): Promise<RelayAccount | null> {
    const store = await readRelayStore();
    return store.accounts.find((a) => a.id === store.activeId) ?? null;
  }
  /** 落盘账号（含新增/更新）。`activate:false` ＝**只更新凭据，不许改 activeId**。
   *  ⛔ 401 自动重登必须传 `activate:false`：否则「打开中转站页 → relay:keys-all 给每个账号补 token」
   *    会把停用账号顶成生效账号（09-21 真机事故），顺带把引擎的模型配置也换掉。 */
  async function writeRelayAccount(account: RelayAccount & { id?: string }, options: { activate?: boolean } = {}) {
    const store = await readRelayStore();
    const id = account.id ?? `${relayBase(account.baseUrl)}|${account.email}`;
    const next = { ...account, id };
    const idx = store.accounts.findIndex((a) => a.id === id);
    if (idx >= 0) store.accounts[idx] = next; else store.accounts.push(next);
    if (options.activate !== false) store.activeId = id;
    await writeRelayStore(store);
  }
  /** 账号退出「生效」时的统一收尾（停用 / 删除 / 退出登录共用）：禁用同网关 relay 供应商；
   *  若它正是当前生效模型 → 清空并重启引擎。
   *  ⛔ 只清 store.activeId 会留下「模型配置里挂着一个用不上的供应商」，用户下一次切模型时
   *    会看到一个找不到账号对应的条目（正向/反向联动都失配）。 */
  async function deactivateRelayProvider(account: { baseUrl?: string }): Promise<void> {
    const providerId = relayProviderIdOf(account.baseUrl);
    if (!providerId) return;
    const models = await readCustomModels();
    const target = models.find((m) => m.provider === providerId);
    if (!target) return;
    if (target.enabled !== false) await upsertCustomModel({ ...target, enabled: false });
    const current = await readCustomModel();
    if (current?.provider === providerId) {
      await fs.writeFile(customModelFile, "null", "utf8");
      await currentServer().restart();
    }
  }
  function relayBase(input: string | undefined): string {
    const raw = String(input ?? "").trim().replace(/\/+$/, "");
    if (!raw) return "https://api.pptoken.cc";
    /* 12-14 用户实测：把 OpenAI 兼容的 **API 基址**（带 `/v1`）填进「站点地址」后，
       网页登录被拼成 `{站点}/v1/login` —— 网关直接回 18 字节纯文本 `404 page not found`，
       窗口一片空白（用户看到的正是这个）；API 侧也会拼成 `/v1/api/v1/auth/...` 全错。
       ⇒ 统一剥掉已知的 API 路径后缀，只保留站点根。
       ⛔ 只剥**完全匹配**的结尾，不碰 `/v1beta`、`/v2` 这类未知后缀（宁可报错也不猜错）。 */
    const stripped = raw.replace(/\/(?:api\/v1|openai\/v1|v1)$/i, "").replace(/\/+$/, "");
    return stripped || raw;
  }
  async function relayRequest(url: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: any; message?: string }> {
    let response: Response;
    try {
      response = await guardedFetch(url, { signal: AbortSignal.timeout(20_000), ...init }, { timeoutMs: 20_000 });
    } catch (error) {
      throw describeNetworkError(error, "中转站请求");
    }
    const payload = await response.json().catch(() => null);
    const code = payload?.code;
    const ok = response.ok && (code === undefined || code === 0 || code === 200);
    return { ok, status: response.status, data: payload?.data ?? payload, message: payload?.message };
  }
  async function relayLoginRaw(baseUrl: string, email: string, password: string) {
    const { ok, data, message } = await relayRequest(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!ok || !data?.access_token) throw new Error("中转站登录失败：" + (message || "账号或密码不正确"));
    return data as { access_token: string; refresh_token?: string; expires_in?: number; user?: { balance?: number } };
  }
  // 认证请求：401 且本地存有加密密码时自动重登一次再重试
  async function relayAuthedFetch(account: RelayAccount, urlPath: string, body?: unknown, method?: "GET" | "POST" | "PUT" | "DELETE"): Promise<any> {
    const base = relayBase(account.baseUrl);
    const verb = method ?? (body === undefined ? "GET" : "POST");
    const call = (token: string) => relayRequest(`${base}${urlPath}`, {
      method: verb,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let result = await call(account.accessToken ?? "");
    if (result.status === 401) {
      /* 12-14：先 refresh token（网页登录账号没有密码，只能靠它恢复），失败再回落密码重登。
         ⛔ 旧实现只认 passwordEnc ⇒ 网页登录的账号一过期就是死路（真机：0 把密钥 + 余额空）。 */
      if (await relayRecoverSession(account, base)) result = await call(account.accessToken ?? "");
    }
    if (!result.ok) {
      // 401 走到这里 = 两条恢复路都不通 ⇒ 说人话，⛔ 别把裸 "Token has expired" 甩给用户
      if (result.status === 401) throw new Error("登录已过期，请重新登录中转站（设置 → 中转站 → 登录 / 注册）");
      throw new Error("中转站请求失败：" + (result.message || `HTTP ${result.status}`));
    }
    return result.data;
  }
  /* ⛔⛔ 12-14 真机事故：这里原来是 `async`，而 relay:overview 里 subscriptions 那行**漏了 await**。
     token 过期 → summary 请求失败返回 null → 三元兜底取到的是 **Promise 对象** → IPC 返回时
     序列化失败 ⇒ 渲染层只看到 `[ERR_UNCLONABLE] relayOverview: An object could not be cloned`。
     ⇒ 本函数根本没有异步操作，直接同步化（`await`/`.then` 对同步返回值同样成立，调用方无需改）。 */
  function relayAsArray(data: any): any[] {
    return Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : Array.isArray(data?.items) ? data.items : [];
  }
  /* 刷新登录态：`POST {站点}/api/v1/auth/refresh {refresh_token}` → {access_token, refresh_token, expires_in}
     （12-14 实测真实站点：200 + message=success + code=0；接口名 `refresh-token` 是 404，别混）。
     ⛔⛔ 站点会**轮换** refresh_token：同一个旧值第二次用直接 401 `invalid refresh token`。
     ⇒ 拿到新值必须**立刻落盘**，否则下一次刷新必失败（等于把用户登出）。 */
  async function relayRefreshRaw(baseUrl: string, refreshToken: string) {
    const { ok, data, message } = await relayRequest(`${baseUrl}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!ok || !data?.access_token) throw new Error("刷新登录态失败：" + (message || "refresh token 无效"));
    return data as { access_token: string; refresh_token?: string; expires_in?: number };
  }
  /** 401 恢复：**先 refresh token（网页登录没有密码，只能靠它）**，再回落密码重登。
   *  两条都走不通 ⇒ 返回 false，由调用方给「请重新登录」的明确文案（⛔ 别把裸 401 甩给用户）。 */
  async function relayRecoverSession(account: RelayAccount, base: string): Promise<boolean> {
    if (account.refreshToken) {
      try {
        const refreshed = await relayRefreshRaw(base, account.refreshToken);
        account.accessToken = refreshed.access_token;
        if (refreshed.refresh_token) account.refreshToken = refreshed.refresh_token;
        account.tokenExpiresAt = refreshed.expires_in ? Date.now() + refreshed.expires_in * 1000 : undefined;
        await writeRelayAccount(account, { activate: false });
        return true;
      } catch { /* 落到密码重登 */ }
    }
    if (account.passwordEnc && secure.isEncryptionAvailable()) {
      try {
        const password = secure.decryptString(Buffer.from(account.passwordEnc, "base64"));
        const login = await relayLoginRaw(base, account.email, password);
        account.accessToken = login.access_token;
        if (login.refresh_token) account.refreshToken = login.refresh_token;
        account.tokenExpiresAt = login.expires_in ? Date.now() + login.expires_in * 1000 : undefined;
        await writeRelayAccount(account, { activate: false });
        return true;
      } catch { /* 落到明确错误 */ }
    }
    return false;
  }
  // 登记模块级出口（供 main.ts 的「启用/停用 relay 供应商」联动使用）
  relayStoreApi = { read: readRelayStore, write: writeRelayStore };

  ipcHost.handle("relay:login", async (_e, input: { baseUrl: string; email: string; password: string }) => {
    const baseUrl = relayBase(input.baseUrl);
    const email = String(input.email ?? "").trim();
    const login = await relayLoginRaw(baseUrl, email, String(input.password ?? ""));
    const account: RelayAccount = {
      baseUrl,
      email,
      accessToken: login.access_token,
      refreshToken: login.refresh_token,
      tokenExpiresAt: login.expires_in ? Date.now() + login.expires_in * 1000 : undefined,
    };
    if (secure.isEncryptionAvailable()) {
      try { account.passwordEnc = secure.encryptString(String(input.password ?? "")).toString("base64"); } catch { /* 加密不可用就不存密码，401 时需重新登录 */ }
    }
    await writeRelayAccount(account);
    return { email, baseUrl, balance: Number(login.user?.balance ?? 0) };
  });
  /* ⛔⛔ 11-24 用户实测：设置 → 中转站点登录报「中转站登录失败: tencent captcha verification failed」。
     实测（`POST {站点}/api/v1/auth/login` 用假账号也一样）= 站点已开启腾讯 TCaptcha：登录必须先过
     验证码，请求体要带 `tencent_captcha_ticket` + `tencent_captcha_randstr`（站点前端 LoginView 实证）。
     而腾讯验证码校验来源域名，桌面端（`file://`）拿不到 ticket ⇒ **API 密码登录这条路对启用验证码的站点走不通**。
     ⇒ 补一条「网页登录」：开真实站点窗口，用户在站内完成验证码/注册/支付，宿主只读
       localStorage 的 auth_token / auth_user（与 relay:open-purchase **写**的是同一批键，这里方向相反）。
     ⛔ 只读不写、独立 partition、沙箱；用户关窗即取消。 */
  function relayTokenEmail(token: string): string {
    /* 从 JWT 载荷里取邮箱：站点写入的 auth_user 偶尔为空/结构变化，用它兜底给账号起名。
       只解码不验签 —— 这个值仅用于本地显示与去重，不参与任何鉴权判断。 */
    const segment = String(token ?? "").split(".")[1];
    if (!segment) return "";
    try {
      const json = Buffer.from(segment.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      const payload = JSON.parse(json) as { email?: string; user_email?: string };
      return String(payload.email ?? payload.user_email ?? "").trim();
    } catch { return ""; }
  }
  let relayLoginWindow: Electron.BrowserWindow | null = null;
  ipcHost.handle("relay:browser-login", async (_e, input: { baseUrl?: string } = {}) => {
    const baseUrl = relayBase(input.baseUrl);
    if (relayLoginWindow && !relayLoginWindow.isDestroyed()) {
      relayLoginWindow.focus();
      throw new Error("登录窗口已经打开了，请在那个窗口里完成登录");
    }
    const win = windowHost.create({
      width: 620,
      height: 820,
      minWidth: 460,
      minHeight: 560,
      title: "登录 / 注册 · 中转站",
      autoHideMenuBar: true,
      backgroundColor: "#ffffff",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        /* ⛔ 独立分区：站点的 localStorage 不与应用其它窗口共享，退出登录态也不会互相污染。
           12-14 换名到 `v2`：旧分区曾缓存过坏资源（清理时应用仍在运行，Chromium 又把缓存写回），
           之后每次打开都只剩白屏。换新分区一次性绕开，旧目录留着不影响功能。
           `backgroundThrottling: false`：窗口被遮挡/失焦时也不节流渲染 —— 它是给用户看的登录页，
           不需要省那点 CPU，反而要避免「看起来白屏」。 */
        partition: "persist:relay-web-login-v2",
        backgroundThrottling: false,
      },
    });
    relayLoginWindow = win;
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shellHost.openExternal(url).catch(() => undefined);
      return { action: "deny" };
    });
    /* 12-14 三种坏态与对应兜底（用户实测：一行英文 404 / 整窗白屏 / 连标题都没有）：
       ⛔ 关键教训：**页面没渲染时 executeJavaScript 注入提示是不成立的**（白屏时连 body 都没有）。
       ⇒ 加载失败与超时一律用 `data:` URL **换成提示页**（不依赖页面状态）；
          4xx 才用页面内提示条；白屏则先清缓存重载一次。 */
    const showErrorPage = (detail: string) => {
      if (win.isDestroyed()) return;
      const text = `中转站登录页没有加载出来。\n\n${detail}\n\n`
        + "请关闭本窗口重试；或改用系统浏览器打开站点完成登录。\n"
        + "如果反复白屏：完全退出应用再重新打开（会重建渲染缓存）。"
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const html = `<!doctype html><meta charset="utf-8"><body style="font:14px/1.7 system-ui,Segoe UI,sans-serif;padding:32px;color:#c0392b;white-space:pre-wrap">${text}</body>`;
      void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => undefined);
    };
    let loadFinished = false;
    let selfHealed = false;
    let healTimer: NodeJS.Timeout | null = null;
    let loadTimeout: NodeJS.Timeout | null = null;
    /* 12-14 实测：产品窗口只到 `did-navigate 200` 就再没有任何事件（子资源没回来）⇒ 页面白屏。
       把失败请求记下来（只留主机+路径前 40 字符，⛔ 不带查询串），下次一眼能看出卡在哪。 */
    const failedRequests: string[] = [];
    try {
      win.webContents.session.webRequest.onErrorOccurred(({ url, error }) => {
        let shown = String(url);
        try { const u = new URL(shown); shown = `${u.host}${u.pathname}`.slice(0, 80); } catch { /* 保持原样 */ }
        failedRequests.push(`${error} ${shown}`);
        console.log(`[relay-web-login] 请求失败 ${error} ${shown}`);
      });
    } catch { /* 注册失败不影响主流程 */ }
    /* 12-14：实测「文档已加载但正文为空」= 站点脚本执行报错。把错误原文记下来（截断 300 字符）。
       Electron 44 的 console-message 事件体是对象，level 为 "error" | "warning" | "info" | "debug"。 */
    win.webContents.on("console-message", (event) => {
      const detail = event as { level?: string; message?: string };
      if (detail?.level !== "error" && detail?.level !== "warning") return;
      const message = String(detail?.message ?? "");
      if (message) console.log(`[relay-web-login] 控制台(${detail.level}): ${message.slice(0, 300)}`);
    });
    win.webContents.on("preload-error", (_event, preloadPath, error) => {
      console.log(`[relay-web-login] preload 错误 ${preloadPath}: ${String(error).slice(0, 200)}`);
    });

    win.webContents.on("did-fail-load", (_event, code, desc, url, isMain) => {
      if (!isMain) return;
      console.log(`[relay-web-login] 加载失败 code=${code} ${desc} url=${url}`);
      if (loadTimeout) { clearTimeout(loadTimeout); loadTimeout = null; }
      showErrorPage(`原因：${desc}（错误码 ${code}）\n地址：${url}`);
    });
    win.webContents.on("did-navigate", (_event, url, httpResponseCode) => {
      console.log(`[relay-web-login] 导航 code=${httpResponseCode} url=${url}`);
      if (httpResponseCode < 400) return;
      /* 4xx：页面自己有内容（Go 的 404 文本），只追加中文说明条，⛔ 不清空 body。 */
      const tip = `这个地址下没有登录页（HTTP ${httpResponseCode}）。当前地址：${url}\n`
        + "请检查「站点地址」：应为站点首页（如 https://api.pptoken.cc），不要带 /v1 这类 API 后缀。";
      void win.webContents.executeJavaScript(
        `(() => {
           const bar = document.createElement("div");
           bar.style.cssText = "position:fixed;inset:0 0 auto 0;z-index:2147483647;padding:14px 18px;background:#fdecea;color:#c0392b;font:13px/1.6 system-ui,Segoe UI,sans-serif;white-space:pre-wrap";
           bar.textContent = ${JSON.stringify(tip)};
           (document.body || document.documentElement).prepend(bar);
         })()`,
        true,
      ).catch(() => undefined);
    });
    win.webContents.on("did-finish-load", () => {
      loadFinished = true;
      if (loadTimeout) { clearTimeout(loadTimeout); loadTimeout = null; }
      if (healTimer) clearTimeout(healTimer);
      /* 给单页应用留渲染时间再判定，避免把「还在渲染」误判成白屏。 */
      healTimer = setTimeout(() => {
        void (async () => {
          if (win.isDestroyed()) return;
          try {
            const length = await win.webContents.executeJavaScript(
              "Number(((document.body && document.body.innerText) || '').trim().length)",
              true,
            );
            if (Number(length) > 20) return;
            if (!selfHealed) {
              selfHealed = true;
              console.log("[relay-web-login] 检出白屏 → 清 HTTP/代码缓存并重载一次");
              /* 12-14 实测：白屏真凶是 GPUCache（GPU 合成缓存）损坏 —— 换分区/清 HTTP 缓存都无效。
                 code cache 一并清掉（V8 编译产物），重载用忽略缓存的路径。 */
              await win.webContents.session.clearCache().catch(() => undefined);
              await win.webContents.session.clearCodeCaches({}).catch(() => undefined);
              win.webContents.reloadIgnoringCache();
              return;
            }
            showErrorPage("页面加载完成但没有任何内容（脚本未执行）。");
          } catch {
            /* 执行上下文不可用（页面已崩/被销毁）= 一定看不到内容 ⇒ 也必须给可见结果，⛔ 不能静默。 */
            showErrorPage("页面加载后无法读取内容（渲染进程异常）。");
          }
        })();
      }, 1500);
    });
    /* ⛔ 不能只看 did-finish-load：实测「导航 200 后子资源不回来」时 finish 永不触发，
       超时就是唯一出口。到点先看正文，有内容就不打扰；空则把原因与失败请求显示出来。 */
    loadTimeout = setTimeout(() => {
      void (async () => {
        if (win.isDestroyed()) return;
        let bodyLen = -1;
        try {
          bodyLen = Number(await win.webContents.executeJavaScript(
            "Number(((document.body && document.body.innerText) || '').trim().length)",
            true,
          ));
        } catch { /* 执行上下文不可用 = 必然白屏 */ }
        if (bodyLen > 20) return;
        console.log(`[relay-web-login] 12 秒未渲染出内容（finish=${loadFinished}，失败请求 ${failedRequests.length}）`);
        showErrorPage(
          "加载 12 秒仍未渲染出内容。\n"
          + (failedRequests.length
            ? `失败请求（最多列 3 条）：\n${failedRequests.slice(0, 3).join("\n")}\n`
            : "没有任何请求报错，更像页面被挂起或脚本未执行。\n")
          + `页面状态：${loadFinished ? "文档已加载" : "文档未加载完"}`,
        );
      })();
    }, 12_000);
    win.on("closed", () => {
      if (healTimer) { clearTimeout(healTimer); healTimer = null; }
      if (loadTimeout) { clearTimeout(loadTimeout); loadTimeout = null; }
    });
    void win.loadURL(`${baseUrl}/login`).catch((error: unknown) => {
      console.log("[relay-web-login] 登录页加载失败:", error instanceof Error ? error.message : String(error));
    });
    const harvested = await new Promise<{ token: string; refresh: string; email: string } | null>((resolve) => {
      let settled = false;
      let poll: NodeJS.Timeout | null = null;
      let deadline: NodeJS.Timeout | null = null;
      const finish = (value: { token: string; refresh: string; email: string } | null) => {
        if (settled) return;
        settled = true;
        if (poll) clearInterval(poll);
        if (deadline) clearTimeout(deadline);
        resolve(value);
      };
      win.once("closed", () => finish(null));
      deadline = setTimeout(() => finish(null), 6 * 60_000);   // 注册 + 验证码 + 支付都可能要几分钟
      poll = setInterval(() => {
        void (async () => {
          if (win.isDestroyed()) { finish(null); return; }
          try {
            const raw = await win.webContents.executeJavaScript(
              `(() => { try { return JSON.stringify({ t: localStorage.getItem("auth_token") || "", r: localStorage.getItem("refresh_token") || "", u: localStorage.getItem("auth_user") || "" }); } catch { return ""; } })()`,
              true,
            );
            const parsed = JSON.parse(String(raw || "")) as { t?: string; r?: string; u?: string };
            if (!parsed?.t) return;
            let email = "";
            try { email = String((JSON.parse(String(parsed.u || "{}")) as { email?: string }).email ?? ""); } catch { /* auth_user 不是 JSON 就交给 JWT 兜底 */ }
            finish({ token: parsed.t, refresh: String(parsed.r ?? ""), email: email.trim() });
          } catch { /* 页面导航中执行上下文被销毁：忽略，下一拍再读 */ }
        })();
      }, 700);
    });
    if (!win.isDestroyed()) win.destroy();
    if (relayLoginWindow === win) relayLoginWindow = null;
    if (!harvested) throw new Error("没有完成登录（窗口被关闭或等待超时），可以重试一次");
    const email = harvested.email || relayTokenEmail(harvested.token) || "未命名账号";
    /* ⛔ 不写 passwordEnc：网页登录没有密码，401 时不会自动重登（会提示重新登录）。
       这是有意的 —— 为了「自动重登」在本地多存一份密码，代价大于收益。 */
    const account: RelayAccount = {
      baseUrl,
      email,
      accessToken: harvested.token,
      refreshToken: harvested.refresh || undefined,
    };
    await writeRelayAccount(account);
    return { email, baseUrl };
  });
  ipcHost.handle("relay:load-account", async () => {
    const account = await readRelayAccount();
    if (!account) return null;
    return { baseUrl: account.baseUrl, email: account.email, loggedIn: Boolean(account.accessToken), selectedMode: account.selectedMode ?? null, selectedGroupId: account.selectedGroupId ?? null, selectedKeyName: account.selectedKeyName ?? null };
  });
  // ⛔ 原 `relay:logout`（无参、按 activeId 删账号）已删（09-21 账号管理优化）：它删的是**当前生效**
  //    账号，而弹窗是给**某一个**账号打开的 ⇒ 用户可能看着 A 的面板删掉 B；它也是「删除」的第二条
  //    隐藏入口（卡片上那个小图标之外没人知道）。现在语义拆清楚：删除走 `relay:remove-account(id)`
  //    （无歧义、有二次确认），「退出生效」走卡片开关（停用，数据保留）。
  ipcHost.handle("relay:accounts", async () => {
    const store = await readRelayStore();
    return store.accounts.map((a) => ({ id: a.id, baseUrl: a.baseUrl, email: a.email, loggedIn: Boolean(a.accessToken), selectedMode: a.selectedMode ?? null, selectedGroupId: a.selectedGroupId ?? null, selectedKeyName: a.selectedKeyName ?? null, active: a.id === store.activeId, disabled: Boolean(a.disabled) }));
  });
  // 账号启用/停用：停用 = 退出切换候选（数据保留，随时可重新启用）。
  // 停用**当前生效**账号时同步退出生效状态：清 activeId + 禁用其 relay 供应商（引擎侧不再可用）。
  ipcHost.handle("relay:toggle-account", async (_e, input: { id: string; disabled: boolean }) => {
    const store = await readRelayStore();
    const account = store.accounts.find((a) => a.id === input.id);
    if (!account) throw new Error("账户不存在");
    account.disabled = input.disabled || undefined;
    if (input.disabled && store.activeId === input.id) {
      // 先落盘再收尾供应商：收尾可能重启引擎，进程若在那一步出问题，账号状态也已经是「已停用」了
      store.activeId = null;
      await writeRelayStore(store);
      await deactivateRelayProvider(account);
      return { ok: true, disabled: true, deactivated: true };
    }
    await writeRelayStore(store);
    return { ok: true, disabled: Boolean(account.disabled), deactivated: false };
  });
  ipcHost.handle("relay:switch-account", async (_e, id: string) => {
    const store = await readRelayStore();
    const target = store.accounts.find((a) => a.id === id);
    if (!target) throw new Error("账户不存在");
    if (target.disabled) throw new Error("该账号已停用，请先在卡片上重新启用");
    if (!target.accessToken) throw new Error("该账号的登录凭据已失效，请重新登录后再设为当前");
    store.activeId = id;
    await writeRelayStore(store);
    return { ok: true, baseUrl: target.baseUrl, email: target.email };
  });
  ipcHost.handle("relay:remove-account", async (_e, id: string) => {
    const store = await readRelayStore();
    const target = store.accounts.find((a) => a.id === id) ?? null;
    // 没这个账号就当无事发生：**不要**顺手重挑 activeId（否则一次误调用会把别的账号悄悄变成生效）
    if (!target) return { ok: true, activeId: store.activeId, removed: false, deactivated: false };
    const wasActive = store.activeId === id;
    store.accounts = store.accounts.filter((a) => a.id !== id);
    // ⛔ 只有「删的正好是生效账号」才重挑接手者；接手者必须**可用**（停用/无凭据的账号不能当生效
    //    账号 —— 09-21 事故的第二个入口就是这里取 `accounts[0]`，正好可能取到停用账号）。
    if (wasActive) store.activeId = pickRelayActiveId(store.accounts);
    await writeRelayStore(store);
    // 删掉的是生效账号 → 同步收尾它的供应商（否则模型配置里会留一个没有账号对应的条目）
    if (wasActive) await deactivateRelayProvider(target);
    return { ok: true, activeId: store.activeId, removed: true, deactivated: wasActive };
  });
  // ⛔ `id` 可选（09-21）：管理面板要能看**被点开的那个账号**的余额/套餐/密钥。
  //    从前一律读「当前生效账号」，于是「点卡片看一眼」要么显示别人的数据、要么靠 openManage
  //    偷偷切换生效账号来对齐（用户实测报的副作用：点击管理直接生效了）。
  ipcHost.handle("relay:overview", async (_e, id?: string) => {
    const account = id ? (await readRelayStore()).accounts.find((a) => a.id === String(id)) ?? null : await readRelayAccount();
    if (!account?.accessToken) throw new Error("尚未登录中转站");
    const profile = await relayAuthedFetch(account, "/api/v1/user/profile").catch(() => null);
    // subscriptions/summary 的 data 是 {active_count,total_used_usd,subscriptions:[...]}——数组嵌在 subscriptions 字段
    const summaryRaw = await relayAuthedFetch(account, "/api/v1/subscriptions/summary").catch(() => null);
    const subscriptions = Array.isArray(summaryRaw) ? summaryRaw : Array.isArray(summaryRaw?.subscriptions) ? summaryRaw.subscriptions : relayAsArray(summaryRaw);
    const keys = await relayAuthedFetch(account, "/api/v1/keys").then(relayAsArray).catch(() => [] as any[]);
    const groups = await relayAuthedFetch(account, "/api/v1/groups/available").then(relayAsArray).catch(() => [] as any[]);
    return {
      baseUrl: account.baseUrl,
      email: account.email,
      balance: Number(profile?.balance ?? 0),
      subscriptions,
      keys,
      groups,
      selectedMode: account.selectedMode ?? null,
      selectedGroupId: account.selectedGroupId ?? null,
      selectedKeyId: account.selectedKeyId ?? null,
      selectedKeyName: account.selectedKeyName ?? null,
    };
  });
  /* ⛔⛔ 12-14 用户实测报错兜到底：`Invalid request: json: cannot unmarshal string into Go struct field
     CreateAPIKeyRequest.ip_whitelist of type []string`。
     取证（真实站点 api.optoken.cc，带用户账号 token 的端到端探针，三条都实测）：
       A 带 11-24 那份「站点表单默认值」→ **400**，就是上面那句（IP 白名单填的是空字符串，不是数组）；
       B 只发 `{ name }` → **200 成功**（建完已删，无残留）；
       C `{ name, ip_whitelist: [], ip_blacklist: [] }` → 200。
     上游真源（github.com/Wei-Shaw/sub2api，LGPL-3.0，main）`backend/internal/handler/api_key_handler.go`
     的 `CreateAPIKeyRequest` 只有：name（required）/ group_id / custom_key / ip_whitelist **[]string** /
     ip_blacklist **[]string** / quota / expires_in_days / rate_limit_5h·1d·7d。没有 status / use_custom_key /
     enable_* / expiration_preset 这些**站点前端表单**字段，`status` 由服务层写死 active。
     ⇒ 11-24 记的「只发 name 会 500 internal error」是误判（那轮本地没 token、只按前端源码对齐，见台账）。
     ⇒ 结论：按上游结构体发**类型正确的最小体**，有分组才带 group_id。
     ⛔ 别再补 status / enable_* / expiration_preset 这类前端表单值，也别把 ip_whitelist 写成字符串：
        少传字段服务层全有默认（权威：service.APIKeyService.Create），多传错类型直接 400。 */
  ipcHost.handle("relay:create-key", async (_e, input: { name: string; groupId?: number | null; accountId?: string }) => {
    // accountId 可选：面板看哪个账号就把密钥建在哪个账号上（原先只能建在当前生效账号上）
    const account = input.accountId ? (await readRelayStore()).accounts.find((a) => a.id === String(input.accountId)) ?? null : await readRelayAccount();
    if (!account?.accessToken) throw new Error("尚未登录中转站");
    const body: Record<string, unknown> = { name: String(input.name ?? "").trim() };
    // group_id 可空：null 与「不传」等价（服务端 `if req.GroupID != nil` 才校验分组权限）⇒ 没选分组就不传
    if (input.groupId) body.group_id = Number(input.groupId);
    return relayAuthedFetch(account, "/api/v1/keys", body);
  });
  // 密钥管理（10-09 自 PPcode 同步：已建的密钥要能删、能换分组）
  // ⛔ 上游 `PUT /keys/:id` 对 `group_id=null` 是「不修改」（service 里 `req.GroupID != nil` 才写）
  //    ⇒ 「解绑成无分组」**做不到**，UI 只提供分组间的切换。
  ipcHost.handle("relay:update-key-group", async (_e, input: { id: number; groupId: number; accountId?: string }) => {
    const account = input.accountId ? (await readRelayStore()).accounts.find((a) => a.id === String(input.accountId)) ?? null : await readRelayAccount();
    if (!account?.accessToken) throw new Error("尚未登录中转站");
    const id = Number(input.id);
    const groupId = Number(input.groupId);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(groupId) || groupId <= 0) throw new Error("密钥或分组不合法");
    const updated = await relayAuthedFetch(account, `/api/v1/keys/${id}`, { group_id: groupId }, "PUT");
    // 改的是当前生效密钥 ⇒ 让「已选分组」跟着走，概览/徽标立即对上（⛔ 不改 activeId）
    if (account.selectedKeyId === id) {
      account.selectedGroupId = groupId;
      await writeRelayAccount(account, { activate: false });
    }
    return updated ?? { ok: true };
  });
  ipcHost.handle("relay:delete-key", async (_e, input: { id: number; accountId?: string }) => {
    const account = input.accountId ? (await readRelayStore()).accounts.find((a) => a.id === String(input.accountId)) ?? null : await readRelayAccount();
    if (!account?.accessToken) throw new Error("尚未登录中转站");
    const id = Number(input.id);
    if (!Number.isInteger(id) || id <= 0) throw new Error("密钥不合法");
    // ⛔ 正在使用的密钥不许删：删掉后当前供应商拿着一把死 key，所有请求 401（先切再删）
    if (account.selectedKeyId === id) throw new Error("该密钥正在使用中：请先切换到其它密钥或套餐，再删除。");
    await relayAuthedFetch(account, `/api/v1/keys/${id}`, undefined, "DELETE");
    return { ok: true };
  });

  ipcHost.handle("relay:select", async (_e, input: { mode: "balance" | "plan"; groupId: number | null; keyId?: number; keyName?: string }) => {
    const account = await readRelayAccount();
    if (!account) throw new Error("尚未登录中转站");
    account.selectedMode = input.mode;
    account.selectedGroupId = input.groupId;
    account.selectedKeyId = input.keyId;
    account.selectedKeyName = input.keyName;
    await writeRelayAccount(account);
    return { ok: true };
  });
  // 主界面余额徽标：用 API key 直接查网关账单（无需面板 token）
  ipcHost.handle("relay:key-billing", async (_e, input: { baseUrl: string; apiKey: string }) => {
    const base = relayBase(input.baseUrl);
    const { ok, data, message } = await relayRequest(`${base}/v1/sub2api/billing`, { headers: { Authorization: `Bearer ${input.apiKey}` } });
    if (!ok) throw new Error("账单查询失败：" + (message || ""));
    return data;
  });

  // ── 付费订阅：应用内注册 → 自动登录 → 套餐目录 → 站内付款弹窗 ──
  // 协议实证（Wei-Shaw/sub2api + pptoken 实测 09-12）：
  //   POST /api/v1/auth/register {email,password,aff_code?}（站点可选用 verify_code/turnstile，
  //   未开启时三字段即可；开启时报错原文透传，渲染层降级为外部注册页）
  ipcHost.handle("relay:register", async (_e, input: { baseUrl: string; email: string; password: string; affCode?: string }) => {
    const baseUrl = relayBase(input.baseUrl);
    const email = String(input.email ?? "").trim();
    const password = String(input.password ?? "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("邮箱格式不正确");
    if (password.length < 6) throw new Error("密码至少 6 位");
    const { ok, data, message } = await relayRequest(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, ...(input.affCode ? { aff_code: input.affCode } : {}) }),
    });
    if (!ok) throw new Error("注册失败：" + (message || `HTTP ${data?.status ?? ""}`));
    // 注册成功 = 立即登录（同一套凭据），落多账号库并设为当前 —— 真正的「注册完自动登录」
    const login = await relayLoginRaw(baseUrl, email, password);
    const account: RelayAccount = {
      baseUrl,
      email,
      accessToken: login.access_token,
      refreshToken: login.refresh_token,
      tokenExpiresAt: login.expires_in ? Date.now() + login.expires_in * 1000 : undefined,
    };
    if (secure.isEncryptionAvailable()) {
      try { account.passwordEnc = secure.encryptString(password).toString("base64"); } catch { /* 加密不可用就不存密码 */ }
    }
    await writeRelayAccount(account);
    return { email, baseUrl, balance: Number(login.user?.balance ?? 0) };
  });
  // 套餐市场目录（站方定价/有效期/划线价/features），登录后可拉
  ipcHost.handle("relay:payment-plans", async () => {
    const account = await readRelayAccount();
    if (!account?.accessToken) throw new Error("尚未登录中转站");
    const plans = await relayAuthedFetch(account, "/api/v1/payment/plans");
    const arr = Array.isArray(plans) ? plans : Array.isArray(plans?.data) ? plans.data : [];
    return arr.filter((p: any) => p?.for_sale !== false);
  });
  // 付款页弹窗：独立窗口打开 {站点}/purchase，首帧加载后把面板 token 注入站点 localStorage
  // （sub2api 前端键名实证：auth_token / refresh_token / token_expires_at）再刷新一次 —— 打开即登录态，
  // 用户在站内完成选套餐+支付；应用侧同时轮询 subscriptions/summary 等待新订阅出现。
  let purchaseWindow: Electron.BrowserWindow | null = null;
  ipcHost.handle("relay:open-purchase", async () => {
    const account = await readRelayAccount();
    if (!account?.accessToken) throw new Error("尚未登录中转站");
    const base = relayBase(account.baseUrl);
    if (purchaseWindow && !purchaseWindow.isDestroyed()) {
      purchaseWindow.focus();
      return { ok: true, url: `${base}/purchase` };
    }
    const win = windowHost.create({
      width: 1120,
      height: 840,
      minWidth: 760,
      minHeight: 560,
      title: "订阅支付 · 中转站",
      autoHideMenuBar: true,
      backgroundColor: "#0d0f12",
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    purchaseWindow = win;
    let injected = false;
    win.webContents.on("did-finish-load", async () => {
      if (injected || win.isDestroyed()) return;
      injected = true;
      try {
        const script = [
          `localStorage.setItem("auth_token", ${JSON.stringify(account.accessToken ?? "")});`,
          account.refreshToken ? `localStorage.setItem("refresh_token", ${JSON.stringify(account.refreshToken)});` : "",
          `localStorage.setItem("token_expires_at", String(${account.tokenExpiresAt ?? Date.now() + 3600_000}));`,
          "true;",
        ].join(" ");
        await win.webContents.executeJavaScript(script, true);
        win.webContents.reload();
      } catch { /* 注入失败 = 用户在站内手动登录，不堵流程 */ }
    });
    win.on("closed", () => { if (purchaseWindow === win) purchaseWindow = null; });
    // loadURL 不阻塞 IPC 返回：收银台页加载慢/失败（代理、断网）不应卡死订阅流程——
    // 渲染层拿到返回值就开始轮询 summary（用户也可以在站点官网手动付款后点「我已完成支付」）
    void win.loadURL(`${base}/purchase`).catch((error: unknown) => {
      console.log("[relay-purchase] 支付页加载失败:", error instanceof Error ? error.message : String(error));
    });
    return { ok: true, url: `${base}/purchase` };
  });

  // ── 中转站多账号：全部账号的密钥（按账户分组返回，渲染层折叠展示）──
  ipcHost.handle("relay:keys-all", async () => {
    const store = await readRelayStore();
    const groups: any[] = [];
    for (const account of store.accounts) {
      try {
        const keys = await relayAuthedFetch(account, "/api/v1/keys").then(relayAsArray);
        groups.push({ id: account.id, email: account.email, baseUrl: account.baseUrl, active: account.id === store.activeId, selectedKeyId: account.selectedKeyId ?? null, keys });
      } catch (error: any) {
        groups.push({ id: account.id, email: account.email, baseUrl: account.baseUrl, active: account.id === store.activeId, selectedKeyId: account.selectedKeyId ?? null, keys: [], error: String(error.message ?? error) });
      }
    }
    return groups;
  });

}