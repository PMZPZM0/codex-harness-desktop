/**
 * 登录域（从 src/App.tsx 原样搬来，纯搬迁零行为改动）。
 *
 * 公开面见同目录 index.ts。
 */

import { PPTokenEndpoints } from "../../lib/pptoken-endpoints";
import { Rocket, CircleGauge, Wallet, Settings2, ChevronDown, Check, KeyRound, WifiOff, ExternalLink, Cloud } from "lucide-react";
import { Spinner } from "../../components/CardShell";
import { createPortal } from "react-dom";
import { performRelayLogin, writeRelayActive } from "../../lib/relay";
import { normalizeCredential } from "../../lib/relay-input.mjs";
import { ProviderSetupDialog, type ProviderSetupCompleted, type ProviderSetupIntent } from "../provider-setup";
/* 云端用户中心的地址由账号服务基址派生（⛔ 不写死域名）—— 见 src/lib/cloud-links.mjs。 */
import { cloudUserCenterUrl } from "../../lib/cloud-links.mjs";
/* 10-22「登录即用」：登录页与设置页共用同一套自动配置顺序（模型 → 知识库 → 记忆 → 生效位）。 */
import { provisionCloud } from "../../lib/cloud-provision.mjs";
import { useRef, useState, useLayoutEffect, useEffect, KeyboardEvent } from "react";
import { useEscapeLayer } from "../../hooks/useEscapeLayer";

/** 表单字段的帮助气泡：点问号弹出，自动选上下方并夹在视口内。 */
export function FieldHelp({ text }: { text: string }) {
  const anchorRef = useRef<HTMLElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ anchorTop: number; anchorBottom: number; left: number; up: boolean } | null>(null);
  const TIP_W = 300;
  const open = () => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.min(TIP_W, window.innerWidth - 24);
    // 水平方向贴 ? 的左边缘，再夹进视口（不越界，也就不会伸到左侧列表头上）
    const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    // 先按「向下」渲染，真正的上下翻转交给下面的布局副作用按实测高度决定
    setBox({ anchorTop: r.top, anchorBottom: r.bottom, left, up: false });
  };
  const close = () => setBox(null);
  // ⛔ 翻转必须按**实测高度**决定，不能写死阈值估算：说明文字长短差很多（「上游协议」那段实测
  //    294px），按 190 估就会向下弹、底部被视口切掉 50px，用户看不到后一半说明。
  //    useLayoutEffect 在浏览器绘制前执行，翻转过程用户看不到。
  useLayoutEffect(() => {
    const el = popRef.current;
    if (!box || !el || box.up) return;
    const h = el.offsetHeight;
    const below = window.innerHeight - box.anchorBottom - 7 - 12;
    const above = box.anchorTop - 7 - 12;
    // 下方装得下就保持向下；装不下才向上，且上方必须比下方更宽裕（两边都紧就选大的那侧）
    if (below < h && above > below) setBox((prev) => (prev ? { ...prev, up: true } : prev));
  }, [box]);
  useEscapeLayer(Boolean(box), () => setBox(null));
  useEffect(() => {
    if (!box) return;
    // 滚动/改窗口后锚点会移动，而 fixed 浮层不跟随 —— 直接收起比错位好
    const dismiss = () => setBox(null);
    // 形参用 Event + 断言：本文件的 KeyboardEvent 是 React 类型（导入遮蔽了 DOM 那个），
    // 直接标它会让 addEventListener("keydown") 的重载匹配失败（同 18082 既有写法）
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [box]);
  return (
    <>
      <i
        ref={anchorRef}
        className="field-help"
        tabIndex={0}
        role="note"
        aria-label={text}
        onMouseEnter={open}
        onMouseLeave={close}
        onFocus={open}
        onBlur={close}
      >?</i>
      {box && createPortal(
        <div
          ref={popRef}
          className="field-help-pop"
          role="tooltip"
          style={{
            top: box.up ? undefined : box.anchorBottom + 7,
            bottom: box.up ? window.innerHeight - box.anchorTop + 7 : undefined,
            left: box.left,
            maxWidth: Math.min(TIP_W, window.innerWidth - 24),
          }}
        >{text}</div>,
        document.body,
      )}
    </>
  );
}

/** 云账号登录入口是否显示（12-28 用户令：默认隐藏）。
 *  云账号依赖独立的云端账号服务（需要部署在服务器上的那一套），本地个人使用不依赖它；
 *  该服务已下线、设置页也置灰停用。自建 / 恢复云端服务时，用 localStorage 的
 *  `harness-cloud-login=1` 临时显示（或把这里改成 true 永久打开）。 */
function cloudLoginVisible(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem("harness-cloud-login") === "1";
  } catch {
    return false;
  }
}

/** 登录页：默认只列几种登录方式（小卡），点一张才展开表单。 */
export function LoginScreen({ onSkip, onLogin }: { onSkip: () => void; onLogin: (info: { provider: string; name: string; baseUrl: string; apiKey: string; model: string; username?: string; saved?: any; models?: string[] }) => Promise<boolean> }) {
  const [mode, setMode] = useState<"custom" | "pptoken" | "relay" | "openai" | "cloud">("pptoken");
  const CLOUD_LOGIN_ENABLED = cloudLoginVisible();
  /* 10-31 用户：「默认小选项，点击后放大登录界面」—— 默认只列选项（小卡），
     点一张才展开表单（卡片变宽 + 高度用 grid-rows 0fr→1fr 动画撑开）。 */
  const [expanded, setExpanded] = useState(false);
  /* 10-31 用户：「点击外面自动缩起来，点击卡片就展开」——范围判定只认卡片本身。 */
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [username, setUsername] = useState(() => localStorage.getItem("username") || "");
  const [apiBase, setApiBase] = useState(PPTokenEndpoints[0].url);
  const [apiKey, setApiKey] = useState("");
  const [endpoint, setEndpoint] = useState(0);
  const [endpointOpen, setEndpointOpen] = useState(false);
  const endpointRef = useRef<HTMLDivElement>(null);
  const apiBaseRef = useRef<HTMLInputElement>(null);
  const apiKeyRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  /* 10-24：四路登录（云 / 中转站 / 官方订阅 / 自定义）统一落到自动配置弹窗 ——
     检测模型 → 勾选 → 保存启用（旧供应商自动停用）→ 重启。 */
  const [setupIntent, setSetupIntent] = useState<ProviderSetupIntent | null>(null);
  const [showPw, setShowPw] = useState(false);
  // 中转站账户登录（sub2api 兼容）
  const [relayDraft, setRelayDraft] = useState({ baseUrl: "https://api.pp.cab", email: "", password: "" });
  /* 云账号登录（10-16）：用云账号的账号密码换云端令牌，登录后把云端勾选的模型同步成本机供应商。
     ⛔ 与「中转站账户」是两条独立的登录线：那套是 sub2api 网关（余额/套餐 + 自建 Key），
        这套是云账号服务（云端勾选模型 + 代理令牌 + 云端知识库/记忆）。 */
  const [cloudDraft, setCloudDraft] = useState({ baseUrl: "", username: "", password: "" });
  /** 云端用户中心地址：登录前拿不到账号库，只能问一次账号服务基址（拿不到就不显示入口）。 */
  const [userCenter, setUserCenter] = useState("");
  useEffect(() => {
    if (mode !== "cloud" || userCenter) return;
    const api = window.codex as unknown as { cloudAuthStatus?: () => Promise<{ baseUrl?: string }> };
    api.cloudAuthStatus?.()
      .then((s) => setUserCenter(cloudUserCenterUrl(s?.baseUrl)))
      .catch(() => undefined);
  }, [mode, userCenter]);
  // OpenAI 官方订阅登录（设备码流程）
  const [openaiDevice, setOpenaiDevice] = useState<{ url: string; code: string; raw?: string } | null>(null);
  const [openaiProxy, setOpenaiProxy] = useState(() => localStorage.getItem("openai-proxy") ?? "");
  const openaiTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (openaiTimerRef.current) window.clearInterval(openaiTimerRef.current); }, []);

  /* 展开态下点卡片外面 ⇒ 收起（回到"只列选项"）。用 mousedown 捕获阶段：
     先于按钮的 click 触发，避免"点某个选项 → 先收起再展开"的抖动。 */
  useEffect(() => {
    if (!expanded) return;
    const onDown = (event: MouseEvent) => {
      const el = cardRef.current;
      if (!el || el.contains(event.target as Node)) return;
      setExpanded(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [expanded]);

  useEffect(() => {
    if (!endpointOpen) return;
    const onDown = (event: MouseEvent) => { if (!endpointRef.current?.contains(event.target as Node)) setEndpointOpen(false); };
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("mousedown", onDown); };
  }, [endpointOpen]);
  useEscapeLayer(endpointOpen, () => setEndpointOpen(false));

  /* 弹窗完成后：把已保存的生效档案交给 handleLogin 收尾（模型选择 / 进主界面 / 恢复会话），
     不再重复探测与保存；需要重启时再拉起应用重启。 */
  const finishSetup = async ({ result, intent }: ProviderSetupCompleted, options: { restart: boolean }) => {
    const saved = result.saved;
    const models = result.models ?? [];
    const ok = await onLogin({
      provider: saved?.provider || intent.provider,
      name: saved?.name || intent.name,
      baseUrl: saved?.baseUrl || intent.baseUrl,
      apiKey: "",
      model: saved?.model || models[0] || "",
      username: (intent.account || username.trim() || undefined),
      saved,
      models,
    });
    if (ok && intent.relayActive) writeRelayActive({ ...intent.relayActive, switchedAt: Date.now() });
    setSetupIntent(null);
    if (!ok) { setStatus("供应商已保存，但进入主界面失败 —— 请重启应用后重试"); return; }
    if (options.restart) window.setTimeout(() => { void window.codex.relaunchApp().catch(() => undefined); }, 900);
  };

  const doLogin = async (provider: string, name: string, baseUrl: string, key: string) => {
    setStatus("");
    setSetupIntent({ provider, name, baseUrl, apiKey: key, source: "custom", sourceLabel: provider.startsWith("pptoken") ? "PPtoken" : "自定义 API", editable: true, autoStart: true, account: username.trim() || undefined });
  };

  // 中转站账户登录：登录 → 自动选计费方式（有套餐用套餐，否则余额）→ 生成供应商进主界面
  // ⛔ 链路本体在 lib/relay.ts 的 performRelayLogin —— 引导弹窗里也有同一个入口，
  //   两处共用一份实现（含"无分组 key 被网关 403 时改绑套餐分组重试"的兜底），避免漂移。
  const relayLogin = async () => {
    setBusy(true); setStatus("");
    /* ⛔ 提交前净化（10-09 自 PPcode 同步）：中文输入法的全角 `＠`、粘贴带进来的尾随
       空白/换行，肉眼一样、字节不同，站点一律回 invalid email or password。 */
    const email = normalizeCredential(relayDraft.email);
    const password = normalizeCredential(relayDraft.password);
    if (email !== relayDraft.email || password !== relayDraft.password) {
      setRelayDraft((d) => ({ ...d, email, password }));
      setStatus("已自动修正输入：全角字符已转半角 / 首尾空白已去除");
    }
    const result = await performRelayLogin({
      baseUrl: relayDraft.baseUrl,
      email,
      password,
      username: username.trim() || undefined,
      onLogin,
      deferActivation: true,
    });
    setBusy(false);
    if (!result.ok) { setStatus(result.message ?? "中转站登录失败"); return; }
    if (!result.pending) { setStatus("中转站登录成功，但没有解析到可用供应商 —— 请到「设置 → 中转站」重试"); return; }
    /* 模型列表交给弹窗再拉一次并展示进度；勾选后由弹窗落盘，取消则供应商不会写进档案。 */
    setSetupIntent({
      provider: result.pending.provider,
      name: result.pending.name,
      baseUrl: result.pending.baseUrl,
      apiKey: result.pending.apiKey,
      source: "relay",
      /* 凭据来自中转站登录解析（key 已按分组绑定），不在弹窗里改 —— 否则 relay-active
         会指向一把与保存后的档案不一致的 key。检测失败可重试。 */
      editable: false,
      autoStart: true,
      account: username.trim() || result.active?.email,
      relayActive: result.active,
    });
  };

  /**
   * 云账号登录（10-16 立；10-22 改「登录即用」）：账号密码 → 云端会话令牌 →
   * **自动配置**（模型 + 知识库 + 记忆）→ 把 baseUrl / 令牌交给 onLogin 生效并进主界面。
   *
   * ⛔ 分工：**写档案**是主进程 `cloud-*` 域的活；这里只负责「登录 + 自动配好 + 进主界面」。
   *   自动配置顺序收在 `src/lib/cloud-provision.mjs`（设置页用同一个函数，⛔ 不写第二套）。
   *   `activate:false`：生效位交给 onLogin 的保存链（它本来就会重启引擎一次），
   *   避免自动配置与登录收尾各重启一次。
   */
  const cloudLogin = async () => {
    setBusy(true); setStatus("");
    try {
      const api = window.codex as unknown as {
        cloudAuthLogin?: (input: { baseUrl?: string; username: string; password: string }) => Promise<{ ok: boolean; error?: string }>;
        cloudAuthStatus?: () => Promise<{ baseUrl: string; active: { baseUrl: string } | null }>;
        cloudModelsToken?: (input?: { force?: boolean }) => Promise<{ ok: boolean; token: string }>;
      };
      if (!api.cloudAuthLogin) { setStatus("当前构建未包含云账号接口，请更新后再试"); return; }
      const r = await api.cloudAuthLogin({
        baseUrl: cloudDraft.baseUrl.trim() || undefined,
        username: cloudDraft.username.trim(),
        password: cloudDraft.password,
      });
      if (!r.ok) { setStatus(r.error || "云账号登录失败"); return; }
      /* 模型 + 知识库 + 记忆一次配齐（知识库/记忆未开通只记跳过，不挡登录）。 */
      const report = await provisionCloud(api, { activate: false });
      if (!report.models?.ok) {
        setStatus(`已登录，但模型同步失败（${report.models?.error || "未知原因"}）—— 稍后在「设置 → 云账号」重试`);
        onSkip(); // 账号已经登上了，别把人卡在登录页
        return;
      }
      /* count=0 也让弹窗打开：云端可能列出了模型但都没勾选 —— 弹窗里可以直接全选。 */
      const st = await api.cloudAuthStatus?.();
      const tok = await api.cloudModelsToken?.({ force: false });
      const base = String(st?.active?.baseUrl || "").replace(/\/+$/, "");
      if (!base || !tok?.token) {
        setStatus("已登录，但取代理凭据失败 —— 请到「设置 → 云账号」点「重签密钥并同步」");
        onSkip();
        return;
      }
      /* 交给统一弹窗：展示云端目录、勾选模型、保存并启用（旧供应商自动停用）→ 重启。 */
      setBusy(false);
      setSetupIntent({
        provider: "cloud",
        name: "云端模型",
        baseUrl: `${base}/proxy`,
        apiKey: tok.token,
        source: "cloud",
        autoStart: true,
        account: username.trim() || cloudDraft.username.trim() || undefined,
      });
    } catch (error: any) { setStatus("云账号登录失败：" + (error?.message ?? error)); }
    finally { setBusy(false); }
  };

  // OpenAI 官方订阅：设备码登录 → 收进账号库 → 写 auth.json + 重启引擎 → 自动配置进主界面
  const openaiLogin = async () => {
    setBusy(true); setStatus("");
    try {
      const proxyValue = openaiProxy.trim();
      if (proxyValue) localStorage.setItem("openai-proxy", proxyValue); else localStorage.removeItem("openai-proxy");
      void window.codex.openaiSetProxy(proxyValue).catch(() => undefined);
      await window.codex.openaiLoginStart({ proxy: proxyValue || undefined });
      let opened = false;
      const openAuth = (url: string) => {
        if (opened || !url) return;
        opened = true;
        void window.codex.openExternal(url).catch((e: any) => setStatus("打开浏览器失败：" + (e.message ?? e) + "，请手动访问 " + url));
      };
      const first = await window.codex.openaiLoginStatus();
      setOpenaiDevice({ url: first.url, code: first.code, raw: first.lines });
      if (first.error) setStatus("登录失败：" + first.error + "。OpenAI 有区域限制——请确认代理已开启，或填好代理地址后重试。");
      openAuth(first.url);
      const startedAt = Date.now();
      if (openaiTimerRef.current) window.clearInterval(openaiTimerRef.current);
      openaiTimerRef.current = window.setInterval(async () => {
        const s = await window.codex.openaiLoginStatus();
        setOpenaiDevice({ url: s.url, code: s.code, raw: s.lines });
        openAuth(s.url);
        if (s.error && !s.childAlive && !s.loggedIn) {
          if (openaiTimerRef.current) window.clearInterval(openaiTimerRef.current);
          openaiTimerRef.current = null;
          setStatus("登录失败：" + s.error + "。OpenAI 有区域限制——请确认代理已开启，或填好代理地址后重试。");
          setBusy(false);
        }
        if (s.loggedIn) {
          if (openaiTimerRef.current) window.clearInterval(openaiTimerRef.current);
          openaiTimerRef.current = null;
          setOpenaiDevice(null);
          const saved = await window.codex.openaiCaptureLogin();
          await window.codex.openaiAccountSwitch(saved.id);
          setBusy(false);
          /* 统一弹窗：拉官方订阅模型目录 → 勾选 → 保存并启用（旧供应商自动停用）→ 重启。 */
          setSetupIntent({
            provider: "openai-official",
            name: "OpenAI 官方订阅",
            baseUrl: "https://chatgpt.com/backend-api/codex",
            apiKey: "",
            source: "openai",
            autoStart: true,
            account: username.trim() || saved.email || undefined,
          });
        } else if (Date.now() - startedAt > 15 * 60_000) {
          if (openaiTimerRef.current) window.clearInterval(openaiTimerRef.current);
          openaiTimerRef.current = null;
          void window.codex.openaiLoginCancel();
        }
      }, 2500);
    } catch (error: any) { setStatus("OpenAI 登录失败：" + (error.message ?? error)); }
  };

  return (
    <div className="login-screen">
      <div
        ref={cardRef}
        className={`login-card${expanded ? " is-expanded" : ""}`}
        /* 收起态点卡片任意处 = 展开（默认就是 PPToken 推荐那一栏） */
        onClick={() => { if (!expanded) setExpanded(true); }}
      >
        <div className="login-brand"><img className="login-logo-img" src="./icon.png" alt="" width={40} height={40} /><div><strong>Codex Harness</strong></div></div>
        <h1>开始使用</h1>
        <p className="login-sub">配置 API 即可开始；暂不登录可直接体验主界面</p>

        <div className="login-options">
          <button type="button" className={`login-option ${expanded && mode === "pptoken" ? "active" : ""}`} onClick={() => { setMode("pptoken"); setExpanded((open) => (mode === "pptoken" ? !open : true)); setEndpointOpen(false); queueMicrotask(() => apiKeyRef.current?.focus()); }}>
            <Rocket size={16} /><span className="login-option-text"><span className="login-option-title">PPtoken 推荐</span><small>中转线路 · 粘贴 Key 即用</small></span>
          </button>
          <button type="button" className={`login-option ${expanded && mode === "openai" ? "active" : ""}`} onClick={() => { setMode("openai"); setExpanded((open) => (mode === "openai" ? !open : true)); setEndpointOpen(false); }}>
            <CircleGauge size={16} /><span className="login-option-text"><span className="login-option-title">OpenAI 官方订阅</span><small>ChatGPT 账号设备码登录</small></span>
          </button>
          <button type="button" className={`login-option ${expanded && mode === "relay" ? "active" : ""}`} onClick={() => { setMode("relay"); setExpanded((open) => (mode === "relay" ? !open : true)); setEndpointOpen(false); }}>
            <Wallet size={16} /><span className="login-option-text"><span className="login-option-title">中转站账户</span><small>sub2api 网关 · 余额/套餐</small></span>
          </button>
          <button type="button" className={`login-option ${expanded && mode === "custom" ? "active" : ""}`} onClick={() => { setMode("custom"); setExpanded((open) => (mode === "custom" ? !open : true)); setEndpointOpen(false); queueMicrotask(() => { apiBaseRef.current?.focus(); apiBaseRef.current?.select(); }); }}>
            <Settings2 size={16} /><span className="login-option-text"><span className="login-option-title">自定义 API</span><small>任意 OpenAI 兼容端点</small></span>
          </button>
          {CLOUD_LOGIN_ENABLED && (
            <button type="button" className={`login-option ${expanded && mode === "cloud" ? "active" : ""}`} onClick={() => { setMode("cloud"); setExpanded((open) => (mode === "cloud" ? !open : true)); setEndpointOpen(false); }}>
              <Cloud size={16} /><span className="login-option-text"><span className="login-option-title">云账号</span><small>登录即用，自动配好模型/知识库/记忆</small></span>
            </button>
          )}
        </div>

        {/* 10-31：表单整体包在 grid-rows 容器里 —— 收起时 0fr（高度为 0），展开时 1fr，
            高度过渡才可能平滑（`height: auto` 无法过渡）。 */}
        <div className="login-form-wrap">
          <div className="login-form-inner">
            {mode === "openai" ? (
              <div className="login-fields">
                <p className="relay-login-hint">点击下方按钮后浏览器会打开 OpenAI 授权页，输入验证码即可；登录成功自动启用 Codex 订阅并进入主界面。OpenAI 有区域限制，需要可访问 OpenAI 的网络（代理）。</p>
                <label className="se-field"><span>用户名（选填）</span>
                  <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="怎么称呼你？登录后显示在界面左上角" />
                </label>
                <label className="se-field"><span>代理地址（可选）</span>
                  <input value={openaiProxy} onChange={(e) => setOpenaiProxy(e.target.value)} placeholder="http://127.0.0.1:7890" />
                </label>
            {openaiDevice && (
                  <div className="official-device openai-device-panel">
                    {openaiDevice.url && <>浏览器已打开授权页，输入验证码：<b>{openaiDevice.code || "见下方引擎输出"}</b></>}
                    {!openaiDevice.url && "正在向 OpenAI 申请设备验证码…"}
                    {openaiDevice.raw && <pre className="official-usage">{openaiDevice.raw}</pre>}
                  </div>
                )}
              </div>
            ) : mode === "relay" ? (
              <div className="login-fields">
                <label className="se-field"><span>中转站地址（sub2api 网关）</span>
                  <input value={relayDraft.baseUrl} onChange={(e) => setRelayDraft({ ...relayDraft, baseUrl: e.target.value })} placeholder="https://api.pp.cab" />
                </label>
                <label className="se-field"><span>邮箱</span>
                  <input value={relayDraft.email} onChange={(e) => setRelayDraft({ ...relayDraft, email: e.target.value })} placeholder="你在中转站的账号邮箱" />
                </label>
                <label className="se-field"><span>密码</span>
                  <input type="password" value={relayDraft.password} onChange={(e) => setRelayDraft({ ...relayDraft, password: e.target.value })} placeholder="中转站账号密码" onKeyDown={(e) => { if (e.key === "Enter" && relayDraft.email && relayDraft.password && !busy) void relayLogin(); }} />
                </label>
                <p className="relay-login-hint">登录后自动同步余额与订阅套餐，优先使用生效中的套餐（无套餐走余额），并生成好供应商直接开聊；后续可在 设置 → 中转站 切换计费方式。</p>
              </div>
            ) : mode === "cloud" ? (
              <div className="login-fields">
                <label className="se-field"><span>云账号</span>
                  <input value={cloudDraft.username} onChange={(e) => setCloudDraft({ ...cloudDraft, username: e.target.value })} placeholder="你在云端的账号（与网页端同一个）" />
                </label>
                <label className="se-field"><span>密码</span>
                  <input type="password" value={cloudDraft.password} onChange={(e) => setCloudDraft({ ...cloudDraft, password: e.target.value })} placeholder="云账号密码" onKeyDown={(e) => { if (e.key === "Enter" && cloudDraft.username.trim() && cloudDraft.password.trim() && !busy) void cloudLogin(); }} />
                </label>
                <label className="se-field"><span>服务地址（可选）</span>
                  <input value={cloudDraft.baseUrl} onChange={(e) => setCloudDraft({ ...cloudDraft, baseUrl: e.target.value })} placeholder="留空用默认云端；自建部署才需要填" />
                </label>
                <p className="relay-login-hint">登录后自动配好：云端勾选的模型同步成本机供应商，云端知识库与记忆一并接通（未开通的会写明原因）。之后可在 设置 → 云账号 查看就绪状态 / 手动同步 / 退出。</p>
              </div>
            ) : (
            <div className="login-fields">
              <label className="se-field"><span>用户名（选填）</span>
                <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="怎么称呼你？登录后显示在界面左上角" />
              </label>

              {mode === "pptoken" ? (
                <label className="se-field"><span>API 端点</span>
                  <div className={`login-endpoint-select ${endpointOpen ? "open" : ""}`} ref={endpointRef}>
                    <button type="button" className="login-endpoint-trigger" onClick={() => setEndpointOpen((open) => !open)} aria-expanded={endpointOpen}>
                      <span><b>{PPTokenEndpoints[endpoint].label}</b><small>{PPTokenEndpoints[endpoint].url}</small></span><ChevronDown size={15} />
                    </button>
                    {endpointOpen && <div className="login-endpoint-menu" role="listbox">{PPTokenEndpoints.map((option, index) => <button type="button" role="option" aria-selected={index === endpoint} className={index === endpoint ? "active" : ""} key={option.id} onClick={() => { setEndpoint(index); setApiBase(option.url); setEndpointOpen(false); }}><span><b>{option.label}</b><small>{option.url}</small></span>{index === endpoint && <Check size={14} />}</button>)}</div>}
                  </div>
                </label>
              ) : (
                <label className="se-field"><span>API 地址</span>
                  <input ref={apiBaseRef} autoFocus value={apiBase} onChange={(e) => setApiBase(e.target.value)} placeholder="https://api.example.com/v1" />
                </label>
              )}

              <label className="se-field"><span>API 密钥</span>
                <div className="pw-wrap"><input ref={apiKeyRef} type={showPw ? "text" : "password"} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..." /><button type="button" className="pw-toggle" onClick={() => setShowPw(!showPw)}>{showPw ? "隐藏" : "显示"}</button></div>
              </label>
            </div>
            )}

            {status && <div className="login-status">{status}</div>}

            {mode === "openai" ? (
              <button className="primary-setting login-btn" disabled={busy} onClick={() => void openaiLogin()}>
                {busy ? <><Spinner />等待浏览器登录…</> : <><CircleGauge size={15} />登录并启用订阅</>}
              </button>
            ) : mode === "relay" ? (
              <button className="primary-setting login-btn" disabled={!relayDraft.baseUrl.trim() || !relayDraft.email.trim() || !relayDraft.password.trim() || busy} onClick={() => void relayLogin()}>
                {busy ? <><Spinner />正在登录中转站…</> : <><Wallet size={15} />登录并自动配置</>}
              </button>
            ) : mode === "cloud" ? (
              <button className="primary-setting login-btn" disabled={!cloudDraft.username.trim() || !cloudDraft.password.trim() || busy} onClick={() => void cloudLogin()}>
                {busy ? <><Spinner />正在登录并自动配置…</> : <><Cloud size={15} />登录并自动配置</>}
              </button>
            ) : (
            <button className="primary-setting login-btn" disabled={!apiBase.trim() || !apiKey.trim() || busy} onClick={() => { const selected = PPTokenEndpoints[endpoint]; void doLogin(mode === "pptoken" ? selected.id : `custom-login-${Date.now()}`, mode === "pptoken" ? selected.name : "自定义 API", apiBase.trim().replace(/\/$/, ""), apiKey.trim()); }}>
              {busy ? <><Spinner />正在探测模型…</> : <><KeyRound size={15} />探测并登录</>}
            </button>
            )}
          </div>
        </div>
        <button className="ghost login-skip" onClick={onSkip}><WifiOff size={14} />暂时不登录，直接进入</button>
        <a className="login-sponsor-link" href="https://api.pp.cab/register?aff=X82JSNVC3W3S" onClick={(event) => { event.preventDefault(); void window.codex.openExternal("https://api.pp.cab/register?aff=X82JSNVC3W3S"); }}>
          <Rocket size={12} />没有 API Key？注册 PPtoken 领取体验额度<ExternalLink size={11} />
        </a>
        <div className="login-foot">检测成功后会打开自动配置：勾选模型 → 保存启用 → 重启</div>
      </div>
      {setupIntent && (
        <ProviderSetupDialog
          intent={setupIntent}
          onClose={() => setSetupIntent(null)}
          onCompleted={finishSetup}
        />
      )}
    </div>
  );
}
