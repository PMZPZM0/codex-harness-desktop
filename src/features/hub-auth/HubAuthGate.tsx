/**
 * Hub 登录门禁（12-28）：团队模式下未登录时显示登录 / 首次创建管理员界面；个人模式或已登录直接渲染应用。
 *
 * ⛔ 这里只是「界面门禁」：真正的身份与权限判定全在主进程（electron/hub/*）——
 *   渲染层拿不到任何口令哈希；登录成功后主进程发一次性启动票据并重启应用进入对应运行时根
 *   （共享智能体根 或 <hub>/runtimes/<username>）。票据无效/过期时主进程回到隔离的 prelogin 目录。
 */
import { useCallback, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { LoaderCircle, RefreshCw, ShieldCheck, UserPlus } from "lucide-react";
import { setHubAccountAccess } from "./account-access";

type HubStatus = Awaited<ReturnType<typeof window.codex.hubStatus>>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 团队模式登录 / 初始化管理员门禁（包住整个 App；个人模式直接透传 children）。 */
export function HubAuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<HubStatus | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const next = await window.codex.hubStatus();
      /* 生效的普通账号权限/功能范围先写入共享 store，再渲染应用（保证首帧导航已按范围隐藏）。 */
      setHubAccountAccess(next.accountAccess);
      setStatus(next);
      setError("");
    } catch (e: unknown) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="app-lock-screen hub-auth-gate" role="status" aria-live="polite">
        <div className="app-lock-card app-lock-card-center">
          <span className="app-lock-emblem"><ShieldCheck size={22} /></span>
          <h2>正在检查登录状态…</h2>
          <LoaderCircle size={18} className="spin" />
        </div>
      </div>
    );
  }
  if (error || !status) {
    return (
      <div className="app-lock-screen hub-auth-gate" role="alert">
        <div className="app-lock-card app-lock-card-center">
          <span className="app-lock-emblem is-warn"><ShieldCheck size={22} /></span>
          <h2>无法读取登录状态</h2>
          <code className="app-lock-inline-error">{error || "主进程未返回登录状态"}</code>
          <button type="button" className="app-lock-primary" onClick={() => { setLoading(true); void load(); }}>
            <RefreshCw size={14} />重试
          </button>
        </div>
      </div>
    );
  }
  if (!status.needsLogin) return <>{children}</>;
  return <HubLoginScreen status={status} onRecheck={() => { setLoading(true); void load(); }} />;
}

function HubLoginScreen({ status, onRecheck }: { status: HubStatus; onRecheck: () => void }) {
  const setupMode = !status.bootstrapped;
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  /* 12-29：记住账号密码（主进程 safeStorage 加密落盘；仅登录模式显示，首次初始化管理员不显示）。 */
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState(false);

  useEffect(() => {
    if (setupMode) return;
    let alive = true;
    void (async () => {
      try {
        const saved = await window.codex.hubGetRememberedLogin();
        if (!alive || !saved?.ok || !saved.username) return;
        setUsername(saved.username);
        setPassword(saved.password || "");
        setRemember(true);
      } catch {
        /* 读取失败按「未记住」处理，不阻塞登录 */
      }
    })();
    return () => { alive = false; };
  }, [setupMode]);

  const modeNote = status.teamMode === "isolated"
    ? "团队模式 · 用户名独立文件：登录后进入你自己的独立数据目录，配置、文件与工作数据按用户名隔离，其他用户无法访问。"
    : "团队模式 · 共享智能体：登录后与团队成员共享同一套智能体能力与配置（账户各自独立、操作有审计）。";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || entering) return;
    setError("");
    if (setupMode && password !== confirm) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    try {
      const result = setupMode
        ? await window.codex.hubSetupAdmin({ username, password, displayName })
        : await window.codex.hubLogin({ username, password, remember });
      if (!result?.ok) {
        setError(String(result?.error ?? (setupMode ? "创建管理员失败" : "登录失败")));
        return;
      }
      setEntering(true);
    } catch (e: unknown) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-lock-screen hub-auth-gate" role="dialog" aria-modal="true" aria-label={setupMode ? "创建团队管理员账户" : "登录 Codex Harness"}>
      <div className="app-lock-card hub-auth-card">
        <span className="app-lock-emblem"><ShieldCheck size={22} /></span>
        <h2>{setupMode ? "创建团队管理员账户" : "登录 Codex Harness"}</h2>
        <p className="hub-auth-mode-note">{modeNote}</p>
        {entering ? (
          <div className="hub-auth-entering" role="status" aria-live="polite">
            <LoaderCircle size={18} className="spin" />
            <span>{setupMode ? "管理员账户已创建，正在进入工作区…" : "登录成功，正在进入你的工作区…"}</span>
          </div>
        ) : (
          <form className="hub-auth-form" onSubmit={(ev) => void submit(ev)}>
            <label className="hub-auth-field">
              <span>用户名</span>
              <input
                className="app-lock-input hub-auth-input"
                value={username}
                onChange={(ev) => setUsername(ev.target.value)}
                placeholder={setupMode ? "例如 admin（小写字母/数字开头，2~32 位）" : "输入用户名"}
                autoFocus
                autoComplete="username"
                spellCheck={false}
              />
            </label>
            {setupMode && (
              <label className="hub-auth-field">
                <span>显示名称（可选）</span>
                <input
                  className="app-lock-input hub-auth-input"
                  value={displayName}
                  onChange={(ev) => setDisplayName(ev.target.value)}
                  placeholder="例如 管理员 / 张三"
                  maxLength={40}
                />
              </label>
            )}
            <label className="hub-auth-field">
              <span>密码</span>
              <input
                className="app-lock-input hub-auth-input"
                type="password"
                value={password}
                onChange={(ev) => setPassword(ev.target.value)}
                placeholder={setupMode ? "至少 6 位" : "输入密码"}
                autoComplete={setupMode ? "new-password" : "current-password"}
              />
            </label>
            {!setupMode && (
              <label className="hub-auth-remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(ev) => {
                    const next = ev.target.checked;
                    setRemember(next);
                    /* 取消勾选立即清掉本机已保存的账号密码；勾选后等登录成功再由主进程写入（不存错密码）。 */
                    if (!next) void window.codex.hubClearRememberedLogin().catch(() => undefined);
                  }}
                />
                <span>记住账号密码（本机加密保存，下次自动填入）</span>
              </label>
            )}
            {setupMode && (
              <label className="hub-auth-field">
                <span>确认密码</span>
                <input
                  className="app-lock-input hub-auth-input"
                  type="password"
                  value={confirm}
                  onChange={(ev) => setConfirm(ev.target.value)}
                  placeholder="再输入一次"
                  autoComplete="new-password"
                />
              </label>
            )}
            {error && <div className="hub-auth-error" role="alert">{error}</div>}
            <button type="submit" className="app-lock-primary" disabled={busy || !username.trim() || !password}>
              {busy ? <LoaderCircle size={14} className="spin" /> : setupMode ? <UserPlus size={14} /> : <ShieldCheck size={14} />}
              {busy ? "处理中…" : setupMode ? "创建管理员并进入" : "登录"}
            </button>
            <div className="hub-auth-foot">
              <span>{setupMode ? "首个账户自动成为管理员；之后可在「设置 → 登录与团队」添加成员。" : "忘记密码请联系团队管理员在「设置 → 登录与团队」里重置。"}</span>
              <button type="button" className="hub-auth-link" onClick={onRecheck}><RefreshCw size={11} />刷新状态</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
