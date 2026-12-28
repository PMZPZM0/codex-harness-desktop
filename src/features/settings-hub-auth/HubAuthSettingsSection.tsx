/**
 * 设置页 ·「登录与团队」（12-28）：个人模式 / 团队模式（共享智能体 · 用户名独立文件）/ 团队账户管理 / 控制面 HTTP 服务。
 *
 * ⛔ 只负责展示与收集输入：角色校验、管理员保护、密码哈希、限流与审计全在主进程（electron/hub/*）。
 * ⛔ 令牌 / 口令哈希从不经过渲染层；登录态切换（登录 / 退出 / 切换模式）由主进程重启应用进入对应运行时根。
 */
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { AppSelect } from "../../components/AppSelect";
import { ToggleSwitch } from "../../components/SettingsWidgets";
import { Check, CircleAlert, LoaderCircle, LogOut, RefreshCw, Server, ShieldCheck, UserPlus, Users } from "lucide-react";

type HubStatus = Awaited<ReturnType<typeof window.codex.hubStatus>>;
type HubUserRow = Awaited<ReturnType<typeof window.codex.hubListUsers>>["users"][number];
type AuditRow = Awaited<ReturnType<typeof window.codex.hubAudit>>["entries"][number];

export type HubAuthSettingsSectionProps = {
  onNotice?: (message: string) => void;
  openAppConfirm?: (title: string, message: string, confirmLabel?: string) => Promise<boolean>;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 登录与团队设置板块：模式切换 + 团队账户管理 + 控制面服务 + 审计。 */
export function HubAuthSettingsSection({ onNotice, openAppConfirm }: HubAuthSettingsSectionProps) {
  const [status, setStatus] = useState<HubStatus | null>(null);
  const [users, setUsers] = useState<HubUserRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [teamModeDraft, setTeamModeDraft] = useState<"shared" | "isolated">("shared");
  /* 新增成员表单 */
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<"user" | "admin">("user");
  /* 重置密码（行内展开） */
  const [resetId, setResetId] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  /* 控制面 HTTP 服务草稿 */
  const [serverEnabled, setServerEnabled] = useState(false);
  const [serverHost, setServerHost] = useState("127.0.0.1");
  const [serverPort, setServerPort] = useState("17900");

  const refresh = useCallback(async () => {
    try {
      const next = await window.codex.hubStatus();
      setStatus(next);
      setTeamModeDraft(next.teamMode);
      setServerEnabled(next.server.enabled);
      setServerHost(next.server.host);
      setServerPort(String(next.server.port));
      setError("");
      if (next.mode === "team" && next.canManage) {
        const [list, logs] = await Promise.all([
          window.codex.hubListUsers().catch(() => ({ ok: false, users: [] as HubUserRow[] })),
          window.codex.hubAudit({ limit: 20 }).catch(() => ({ ok: false, entries: [] as AuditRow[] })),
        ]);
        setUsers(Array.isArray(list?.users) ? list.users : []);
        setAudit(Array.isArray(logs?.entries) ? logs.entries : []);
      } else {
        setUsers([]);
        setAudit([]);
      }
    } catch (e: unknown) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError("");
    try {
      await fn();
    } catch (e: unknown) {
      const message = errorText(e);
      setError(message);
      onNotice?.(message);
    } finally {
      setBusy("");
    }
  };

  const confirmDialog = async (title: string, message: string, okLabel: string) => {
    if (!openAppConfirm) return true;
    return openAppConfirm(title, message, okLabel);
  };

  const applyMode = (mode: "personal" | "team", teamMode?: "shared" | "isolated") => run(`mode-${mode}`, async () => {
    const ok = await confirmDialog(
      mode === "personal" ? "切回个人模式" : "切换团队模式",
      mode === "personal"
        ? "切回个人模式后不再需要登录，应用使用本机原有个人数据目录；团队账户与运行时目录保留在 Hub 控制目录里（再次启用团队模式可恢复）。应用将重启。"
        : teamMode === "isolated"
          ? "用户名独立文件模式：每个用户登录后进入自己的独立数据目录（文件 / 配置 / 工作数据互不可见）。应用将重启并进入登录 / 创建管理员页面。"
          : "共享智能体模式：团队成员登录后共享同一套智能体能力与配置。应用将重启并进入登录 / 创建管理员页面。",
      "确认并重启",
    );
    if (!ok) return;
    const res = await window.codex.hubSetMode({ mode, teamMode });
    if (!res?.ok) {
      const message = res?.error ?? "切换模式失败";
      setError(message);
      onNotice?.(message);
      return;
    }
    onNotice?.("模式已更新，正在重启应用…");
  });

  const createMember = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run("create", async () => {
      const res = await window.codex.hubCreateUser({ username: newUsername, displayName: newDisplayName, password: newPassword, role: newRole });
      if (!res?.ok) {
        const message = res?.error ?? "创建用户失败";
        setError(message);
        onNotice?.(message);
        return;
      }
      setNewUsername("");
      setNewDisplayName("");
      setNewPassword("");
      setNewRole("user");
      onNotice?.(`已创建成员「${res.user?.username ?? newUsername}」`);
      await refresh();
    });
  };

  const updateMember = (id: string, patch: { role?: string; enabled?: boolean; password?: string }) => run(`user-${id}`, async () => {
    const res = await window.codex.hubUpdateUser({ id, ...patch });
    if (!res?.ok) {
      const message = res?.error ?? "更新用户失败";
      setError(message);
      onNotice?.(message);
      return;
    }
    setResetId("");
    setResetPassword("");
    onNotice?.("账户已更新");
    await refresh();
  });

  const deleteMember = (user: HubUserRow) => run(`del-${user.id}`, async () => {
    const ok = await confirmDialog("删除成员", `删除账户「${user.username}」？其登录会话立即失效（运行时目录会保留，不删工作数据）。`, "删除");
    if (!ok) return;
    const res = await window.codex.hubDeleteUser({ id: user.id });
    if (!res?.ok) {
      const message = res?.error ?? "删除用户失败";
      setError(message);
      onNotice?.(message);
      return;
    }
    onNotice?.(`已删除成员「${user.username}」`);
    await refresh();
  });

  const saveServer = () => run("server", async () => {
    const res = await window.codex.hubSetServer({ enabled: serverEnabled, host: serverHost.trim(), port: Number(serverPort) });
    if (!res?.ok) {
      const message = res?.error ?? "保存服务设置失败";
      setError(message);
      onNotice?.(message);
      return;
    }
    onNotice?.(res.server?.running ? `控制面 HTTP 服务已启动（${res.server.host}:${res.server.boundPort}）` : res.server?.enabled ? "已保存，但服务未启动（见下方原因）" : "控制面 HTTP 服务已关闭");
    await refresh();
  });

  const logout = () => run("logout", async () => {
    const res = await window.codex.hubLogout();
    if (!res?.ok) {
      onNotice?.(res?.error ?? "退出失败");
      return;
    }
    onNotice?.("已退出登录，正在返回登录页…");
  });

  const isTeam = status?.mode === "team";
  const canManage = Boolean(status?.canManage) && isTeam;
  const modeLabel = !isTeam
    ? "个人模式"
    : status?.teamMode === "isolated" ? "团队模式 · 用户名独立文件" : "团队模式 · 共享智能体";

  return (
    <section className="settings-section stack hubsec-settings" data-testid="hub-auth-settings">
      <div className="hubsec-card">
        <div className="hubsec-card-head">
          <span className="hubsec-card-title"><ShieldCheck size={15} />登录与团队模式</span>
          <span className="hubsec-mode-badge" data-mode={isTeam ? status?.teamMode : "personal"}>{modeLabel}</span>
        </div>
        {error && <div className="hubsec-error"><CircleAlert size={13} />{error}</div>}
        {!status ? (
          <div className="hubsec-loading"><LoaderCircle size={14} className="spin" />读取中…</div>
        ) : (
          <>
            <p className="hubsec-desc">
              {!isTeam
                ? "个人模式：单用户本地使用，不需要登录，沿用现有个人数据目录（轻量配置，行为不变）。需要多人使用时再启用团队模式。"
                : "团队模式：成员用各自账户登录（密码 scrypt 哈希、登录限流、操作审计）。可选两种工作方式，随时可由管理员切换。"}
            </p>
            {isTeam && (
              <div className="hubsec-current-user">
                <span>当前登录：<b>{status.user?.displayName || status.user?.username}</b>（{status.user?.role === "admin" ? "管理员" : "成员"} · @{status.user?.username}）</span>
                <span className="hubsec-runtime-note">{status.runtimeLabel}</span>
                <button type="button" className="secondary-setting" disabled={busy !== ""} onClick={() => void logout()}>
                  {busy === "logout" ? <LoaderCircle size={13} className="spin" /> : <LogOut size={13} />}退出登录 / 切换用户
                </button>
              </div>
            )}
            <div className="hubsec-mode-grid">
              <div className={`hubsec-mode-option${status.teamMode === "shared" && isTeam ? " active" : ""}`}>
                <b>共享智能体</b>
                <small>所有成员共享同一套智能体能力与配置（模型、技能、插件、工作区数据）。账户各自独立、操作有审计。</small>
              </div>
              <div className={`hubsec-mode-option${status.teamMode === "isolated" && isTeam ? " active" : ""}`}>
                <b>用户名独立文件</b>
                <small>每个用户名一个独立运行时目录，文件 / 配置 / 工作数据互不可见；跨用户访问在文件通道处被拒绝并记入审计。</small>
              </div>
            </div>
            {(canManage || !isTeam) && (
              <div className="hubsec-mode-actions">
                {!isTeam ? (
                  <>
                    <span>启用团队模式并选择工作方式：</span>
                    <AppSelect
                      className="hubsec-mode-select"
                      value={teamModeDraft}
                      ariaLabel="团队工作方式"
                      options={[{ value: "shared", label: "共享智能体（共享同一套能力/配置）" }, { value: "isolated", label: "用户名独立文件（按用户名隔离）" }]}
                      onChange={(value) => setTeamModeDraft(value === "isolated" ? "isolated" : "shared")}
                    />
                    <button type="button" className="primary-setting" disabled={busy !== ""} onClick={() => void applyMode("team", teamModeDraft)}>
                      {busy === "mode-team" ? <LoaderCircle size={13} className="spin" /> : <Users size={13} />}启用团队模式
                    </button>
                  </>
                ) : (
                  <>
                    <span>切换工作方式：</span>
                    <AppSelect
                      className="hubsec-mode-select"
                      value={teamModeDraft}
                      ariaLabel="团队工作方式"
                      options={[{ value: "shared", label: "共享智能体" }, { value: "isolated", label: "用户名独立文件" }]}
                      onChange={(value) => setTeamModeDraft(value === "isolated" ? "isolated" : "shared")}
                    />
                    <button type="button" className="secondary-setting" disabled={busy !== "" || teamModeDraft === status.teamMode} onClick={() => void applyMode("team", teamModeDraft)}>
                      {busy === "mode-team" ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}应用并重启
                    </button>
                    <button type="button" className="secondary-setting" disabled={busy !== ""} onClick={() => void applyMode("personal")}>
                      <LogOut size={13} />切回个人模式
                    </button>
                  </>
                )}
              </div>
            )}
            {isTeam && !canManage && (
              <p className="hubsec-desc">当前账户是普通成员：仅管理员可以管理账户、切换工作方式与控制面服务。</p>
            )}
          </>
        )}
      </div>

      {isTeam && canManage && (
        <div className="hubsec-card">
          <div className="hubsec-card-head">
            <span className="hubsec-card-title"><Users size={15} />团队成员</span>
            <button type="button" className="secondary-setting" disabled={busy !== ""} onClick={() => void refresh()}><RefreshCw size={13} />刷新</button>
          </div>
          <form className="hubsec-add-user" onSubmit={createMember}>
            <input className="hubsec-input" value={newUsername} onChange={(ev) => setNewUsername(ev.target.value)} placeholder="用户名（小写字母/数字开头）" spellCheck={false} />
            <input className="hubsec-input" value={newDisplayName} onChange={(ev) => setNewDisplayName(ev.target.value)} placeholder="显示名称（可选）" maxLength={40} />
            <input className="hubsec-input" type="password" value={newPassword} onChange={(ev) => setNewPassword(ev.target.value)} placeholder="初始密码（至少 6 位）" autoComplete="new-password" />
            <AppSelect
              className="hubsec-role-select"
              value={newRole}
              ariaLabel="新成员角色"
              options={[{ value: "user", label: "成员" }, { value: "admin", label: "管理员" }]}
              onChange={(value) => setNewRole(value === "admin" ? "admin" : "user")}
            />
            <button type="submit" className="primary-setting" disabled={busy !== "" || !newUsername.trim() || !newPassword}>
              {busy === "create" ? <LoaderCircle size={13} className="spin" /> : <UserPlus size={13} />}添加成员
            </button>
          </form>
          <div className="hubsec-user-list">
            {users.length === 0 && <div className="hubsec-empty">还没有成员</div>}
            {users.map((user) => {
              const self = status?.user?.id === user.id;
              return (
                <div className="hubsec-user-row" key={user.id} data-disabled={!user.enabled}>
                  <div className="hubsec-user-main">
                    <b>{user.displayName || user.username}</b>
                    <code>@{user.username}</code>
                    <span className={`hubsec-role-badge${user.role === "admin" ? " admin" : ""}`}>{user.role === "admin" ? "管理员" : "成员"}</span>
                    {user.online && <span className="hubsec-online">在线</span>}
                    {!user.enabled && <span className="hubsec-offline">已停用</span>}
                    {self && <span className="hubsec-self">当前账户</span>}
                  </div>
                  <div className="hubsec-user-actions">
                    <button type="button" className="hubsec-link-btn" disabled={busy !== "" || self} title={self ? "不能给自己降级" : "切换角色"} onClick={() => void updateMember(user.id, { role: user.role === "admin" ? "user" : "admin" })}>
                      {user.role === "admin" ? "设为成员" : "设为管理员"}
                    </button>
                    <button type="button" className="hubsec-link-btn" disabled={busy !== "" || self} title={self ? "不能停用自己的账户" : "启用 / 停用"} onClick={() => void updateMember(user.id, { enabled: !user.enabled })}>
                      {user.enabled ? "停用" : "启用"}
                    </button>
                    <button type="button" className="hubsec-link-btn" disabled={busy !== ""} onClick={() => { setResetId(resetId === user.id ? "" : user.id); setResetPassword(""); }}>
                      重置密码
                    </button>
                    <button type="button" className="hubsec-link-btn danger" disabled={busy !== "" || self} title={self ? "不能删除自己" : "删除账户"} onClick={() => void deleteMember(user)}>
                      删除
                    </button>
                  </div>
                  {resetId === user.id && (
                    <div className="hubsec-reset-row">
                      <input className="hubsec-input" type="password" value={resetPassword} onChange={(ev) => setResetPassword(ev.target.value)} placeholder="新密码（至少 6 位）" autoComplete="new-password" />
                      <button type="button" className="primary-setting" disabled={busy !== "" || resetPassword.length < 6} onClick={() => void updateMember(user.id, { password: resetPassword })}>
                        <Check size={13} />确认重置
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isTeam && canManage && status && (
        <div className="hubsec-card">
          <div className="hubsec-card-head">
            <span className="hubsec-card-title"><Server size={15} />控制面 HTTP 服务（服务器部署）</span>
            <ToggleSwitch checked={serverEnabled} disabled={busy !== ""} onChange={(next) => setServerEnabled(next)} title={serverEnabled ? "点击关闭" : "点击启用"} />
          </div>
          <p className="hubsec-desc">
            启用后本应用在本机提供 <code>/api/hub/*</code> 身份鉴权与用户管理 API（登录 / 成员管理 / 审计）。
            <b>默认只允许监听回环地址</b>；要给局域网或公网使用，需设置环境变量 <code>CODEX_HARNESS_HUB_ALLOW_PUBLIC=1</code> 并置于 HTTPS 反向代理之后。
          </p>
          <div className="hubsec-server-row">
            <label>监听地址<input className="hubsec-input" value={serverHost} onChange={(ev) => setServerHost(ev.target.value)} placeholder="127.0.0.1" spellCheck={false} /></label>
            <label>端口<input className="hubsec-input" value={serverPort} onChange={(ev) => setServerPort(ev.target.value.replace(/[^0-9]/g, ""))} placeholder="17900" /></label>
            <button type="button" className="primary-setting" disabled={busy !== ""} onClick={() => void saveServer()}>
              {busy === "server" ? <LoaderCircle size={13} className="spin" /> : <Check size={13} />}保存并应用
            </button>
          </div>
          <div className={`hubsec-server-status${status.server.running ? " is-on" : ""}`}>
            {status.server.running
              ? `运行中：http://${status.server.host}:${status.server.boundPort}`
              : status.server.enabled
                ? `未运行${status.server.error ? `：${status.server.error}` : ""}`
                : "未启用"}
          </div>
        </div>
      )}

      {isTeam && canManage && (
        <div className="hubsec-card">
          <div className="hubsec-card-head">
            <span className="hubsec-card-title">审计日志（最近 20 条）</span>
          </div>
          {audit.length === 0 ? (
            <div className="hubsec-empty">暂无记录</div>
          ) : (
            <div className="hubsec-audit-list">
              {audit.map((entry, index) => (
                <div className="hubsec-audit-row" key={`${entry.at}-${index}`}>
                  <time>{new Date(entry.at).toLocaleString()}</time>
                  <b>{entry.action}</b>
                  <span>{entry.actor}</span>
                  <span className="hubsec-audit-detail">{entry.detail}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
