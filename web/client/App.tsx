/**
 * 网页版外壳：登录门禁（首次初始化管理员 / 账号密码登录）→ 主界面（项目协同 + 账号与团队）。
 * 项目协同界面直接复用桌面端组件 `ProjectHubSettingsSection`（由 shim.ts 把 window.codex 接到 HTTP API）。
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Briefcase, CheckCircle2, KeyRound, LoaderCircle, LogOut, MessageSquare, RefreshCw, ShieldCheck, Users, X } from "lucide-react";
import { ProjectHubSettingsSection } from "../../src/features/settings-project-hub/ProjectHubSettingsSection";
import { AccountsPanel } from "./AccountsPanel";
import { ChatPanel } from "./ChatPanel";
import { api } from "./api";

export type HubUser = { id: string; username: string; displayName?: string; role: "admin" | "user"; enabled?: boolean };
type HubStatus = { ok: boolean; mode: string; teamMode: string; bootstrapped: boolean; authenticated: boolean; user: HubUser | null };
type Notice = { message: string; tone: "ok" | "error" };
type ConfirmRequest = { title: string; message: string; label: string; resolve: (ok: boolean) => void };

/** 网页版根部组件：读服务端状态 → 分流到登录 / 初始化 / 主界面。 */
export function WebApp() {
  const [status, setStatus] = useState<HubStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState<"chat" | "project-hub" | "accounts">("chat");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const noticeTimer = useRef<number | null>(null);

  const pushNotice = useCallback((message: string, tone: Notice["tone"] = "ok") => {
    setNotice({ message, tone });
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), tone === "error" ? 5200 : 3000);
  }, []);

  const load = useCallback(async () => {
    const res = await api<HubStatus>("/api/hub/status");
    if (res.ok) {
      setStatus(res as unknown as HubStatus);
      setLoadError("");
    } else {
      setLoadError(res.error ?? "无法连接服务端");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => { if (noticeTimer.current) window.clearTimeout(noticeTimer.current); }, []);

  const openAppConfirm = useCallback((title: string, message: string, confirmLabel?: string): Promise<boolean> => (
    new Promise((resolve) => setConfirmReq({ title, message, label: confirmLabel || "确定", resolve }))
  ), []);

  const user = status?.user ?? null;
  const isAdmin = user?.role === "admin";

  if (loadError && !status) {
    return (
      <div className="web-gate">
        <div className="web-gate-card">
          <div className="web-gate-icon"><ShieldCheck size={22} /></div>
          <h1>无法连接服务端</h1>
          <p className="web-gate-desc">{loadError}</p>
          <button type="button" className="web-btn is-primary is-block" onClick={() => void load()}><RefreshCw size={14} />重试</button>
        </div>
      </div>
    );
  }
  if (!status) {
    return <div className="web-gate"><div className="web-loading"><LoaderCircle size={18} className="spin" />正在连接 Codex Harness 网页版…</div></div>;
  }
  if (status.mode !== "team") {
    return (
      <div className="web-gate">
        <div className="web-gate-card">
          <div className="web-gate-icon"><ShieldCheck size={22} /></div>
          <h1>服务端未启用团队模式</h1>
          <p className="web-gate-desc">网页版只支持团队登录。请把 hub 配置的 <code>mode</code> 改为 <code>team</code> 后重启服务（或删除 config.json 让服务端自动初始化）。</p>
        </div>
      </div>
    );
  }
  if (!status.authenticated || !user) {
    return status.bootstrapped
      ? <LoginForm onDone={load} />
      : <SetupForm onDone={load} />;
  }

  return (
    <div className="web-shell">
      <header className="web-topbar">
        <div className="web-brand">
          <span className="web-brand-mark"><Briefcase size={15} /></span>
          <span className="web-brand-text"><b>Codex Harness</b><small>网页版 · 对话与项目协同</small></span>
        </div>
        <nav className="web-nav" aria-label="主导航">
          <button type="button" className={`web-nav-btn${page === "chat" ? " is-active" : ""}`} onClick={() => setPage("chat")}>
            <MessageSquare size={14} />对话
          </button>
          <button type="button" className={`web-nav-btn${page === "project-hub" ? " is-active" : ""}`} onClick={() => setPage("project-hub")}>
            <Briefcase size={14} />项目协同
          </button>
          {isAdmin ? (
            <button type="button" className={`web-nav-btn${page === "accounts" ? " is-active" : ""}`} onClick={() => setPage("accounts")}>
              <Users size={14} />账号与团队
            </button>
          ) : null}
        </nav>
        <div className="web-user">
          <span className="web-user-chip"><ShieldCheck size={12} />{user.displayName || user.username}{isAdmin ? " · 管理员" : ""}</span>
          <button
            type="button"
            className="web-btn is-ghost"
            title="退出登录"
            onClick={async () => { await api("/api/hub/logout", { method: "POST", body: {} }); await load(); }}
          >
            <LogOut size={14} />退出
          </button>
        </div>
      </header>

      <main className={`web-main${page === "chat" ? " is-chat" : page === "project-hub" ? " is-wide" : ""}`}>
        {page === "chat" ? (
          <ChatPanel onNotice={pushNotice} />
        ) : page === "project-hub" ? (
          <div className="web-project-wrap">
            <ProjectHubSettingsSection
              onNotice={(message) => pushNotice(message, "ok")}
              openAppConfirm={openAppConfirm}
              onOpenTeamPage={() => {
                if (isAdmin) setPage("accounts");
                else pushNotice("账号与团队仅管理员可管理", "error");
              }}
            />
          </div>
        ) : (
          <AccountsPanel onNotice={pushNotice} openAppConfirm={openAppConfirm} currentUserId={user.id} />
        )}
      </main>

      {notice ? (
        <div className={`web-toast${notice.tone === "error" ? " is-error" : ""}`} role="status">
          {notice.tone === "error" ? <X size={14} /> : <CheckCircle2 size={14} />}
          <span>{notice.message}</span>
          <button type="button" className="web-toast-close" title="关闭" onClick={() => setNotice(null)}><X size={12} /></button>
        </div>
      ) : null}

      {confirmReq ? (
        <div className="web-confirm-mask" role="dialog" aria-modal="true" aria-label={confirmReq.title}>
          <div className="web-confirm-box">
            <h3>{confirmReq.title}</h3>
            <p>{confirmReq.message}</p>
            <div className="web-confirm-actions">
              <button type="button" className="web-btn" onClick={() => { confirmReq.resolve(false); setConfirmReq(null); }}>取消</button>
              <button type="button" className="web-btn is-primary" onClick={() => { confirmReq.resolve(true); setConfirmReq(null); }}>{confirmReq.label}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 登录卡片：用户名 + 密码；服务端 429 时提示稍后再试。 */
function LoginForm({ onDone }: { onDone: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!username.trim() || !password) { setError("请输入用户名和密码"); return; }
    setBusy(true);
    try {
      const res = await api("/api/hub/login", { method: "POST", body: { username: username.trim(), password } });
      if (!res.ok) { setError(res.error || "登录失败"); return; }
      await onDone();
    } finally { setBusy(false); }
  };

  return (
    <div className="web-gate">
      <form className="web-gate-card" onSubmit={(e) => void submit(e)}>
        <div className="web-gate-icon"><ShieldCheck size={22} /></div>
        <h1>登录 Codex Harness</h1>
        <p className="web-gate-desc">团队模式 · 网页版。与桌面端共用同一套团队账户与项目主档。</p>
        {error ? <div className="web-gate-error" role="alert">{error}</div> : null}
        <label className="web-field"><span>用户名</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="输入用户名" autoComplete="username" autoFocus />
        </label>
        <label className="web-field"><span>密码</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="输入密码" autoComplete="current-password" />
        </label>
        <button type="submit" className="web-btn is-primary is-block" disabled={busy}>
          {busy ? <LoaderCircle size={14} className="spin" /> : <KeyRound size={14} />}{busy ? "正在登录…" : "登录"}
        </button>
        <p className="web-gate-foot">忘记密码：由管理员在「账号与团队」重置；离线可在服务器运行 <code>node scripts/hub-recover.mjs reset-password --username &lt;用户名&gt;</code>。</p>
      </form>
    </div>
  );
}

/** 首次部署初始化管理员（服务端无任何账户时可用；首个账户强制管理员）。 */
function SetupForm({ onDone }: { onDone: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!username.trim()) { setError("请填写用户名（小写字母/数字开头，2~32 位）"); return; }
    if (password.length < 6) { setError("密码至少 6 位"); return; }
    if (password !== confirm) { setError("两次输入的密码不一致"); return; }
    setBusy(true);
    try {
      const res = await api("/api/hub/setup", { method: "POST", body: { username: username.trim(), password, displayName: displayName.trim() } });
      if (!res.ok) { setError(res.error || "初始化失败"); return; }
      await onDone();
    } finally { setBusy(false); }
  };

  return (
    <div className="web-gate">
      <form className="web-gate-card" onSubmit={(e) => void submit(e)}>
        <div className="web-gate-icon"><ShieldCheck size={22} /></div>
        <h1>初始化管理员账户</h1>
        <p className="web-gate-desc">这是该部署的第一个团队账户，将自动成为系统管理员；之后可在「账号与团队」添加成员。</p>
        {error ? <div className="web-gate-error" role="alert">{error}</div> : null}
        <label className="web-field"><span>用户名</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="例如 admin 或 zhangsan" autoComplete="username" autoFocus />
        </label>
        <label className="web-field"><span>显示名（可选）</span>
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="例如 张三" autoComplete="name" />
        </label>
        <label className="web-field"><span>密码（至少 6 位）</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="设置登录密码" autoComplete="new-password" />
        </label>
        <label className="web-field"><span>确认密码</span>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="再输入一次" autoComplete="new-password" />
        </label>
        <button type="submit" className="web-btn is-primary is-block" disabled={busy}>
          {busy ? <LoaderCircle size={14} className="spin" /> : <ShieldCheck size={14} />}{busy ? "正在创建…" : "创建管理员并进入"}
        </button>
      </form>
    </div>
  );
}

export type { Notice };
export type { ConfirmRequest };
