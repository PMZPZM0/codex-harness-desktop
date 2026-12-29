/**
 * 网页版「账号与团队」页：团队账户管理（新增 / 角色 / 启停 / 重置密码 / 删除）
 * + 「管理员管理普通账号的权限与功能展示」开关与普通账号策略编辑 + 最近审计流水。
 * 全部走同源 Hub HTTP API（/api/hub/users、/api/web/meta、/api/web/account-control、/api/hub/audit）。
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, LoaderCircle, Plus, RefreshCw, ShieldCheck, Trash2, UserRoundCog, Users } from "lucide-react";
import { api } from "./api";

type CatalogItem = { id: string; label: string; desc: string };

type HubUser = {
  id: string;
  username: string;
  displayName?: string;
  role: "admin" | "user";
  enabled?: boolean;
  policy?: unknown;
  lastLoginAt?: number;
  createdAt?: number;
};
type AuditRow = { at: number; action: string; actor: string; detail: string };
type Meta = { accountControl: { enabled: boolean }; mode: string; teamMode: string; features: CatalogItem[]; permissions: CatalogItem[] };

/** 与 hub-auth 的 normalizeAccountPolicy 同口径（缺省=全开；只保留目录内的 id，按目录顺序）。 */
function normalizePolicy(raw: unknown, features: CatalogItem[], permissions: CatalogItem[]): { features: string[]; permissions: string[] } {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { features?: unknown; permissions?: unknown }) : {};
  const pick = (list: unknown, catalog: CatalogItem[]) => {
    const allowed = catalog.map((item) => item.id);
    if (!Array.isArray(list)) return allowed;
    const set = new Set(list.map((item) => String(item ?? "").trim()).filter(Boolean));
    return allowed.filter((id) => set.has(id));
  };
  return { features: pick(src.features, features), permissions: pick(src.permissions, permissions) };
}

type Props = {
  onNotice: (message: string, tone?: "ok" | "error") => void;
  openAppConfirm: (title: string, message: string, confirmLabel?: string) => Promise<boolean>;
  currentUserId: string;
};

/** 把毫秒时间戳格式化为本地日期时间（空值返回「—」）。 */
function fmtTime(ms: number | undefined): string {
  if (!ms) return "—";
  try { return new Date(ms).toLocaleString(); } catch { return "—"; }
}

/** 账号与团队面板。 */
export function AccountsPanel({ onNotice, openAppConfirm, currentUserId }: Props) {
  const [users, setUsers] = useState<HubUser[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [createForm, setCreateForm] = useState({ username: "", displayName: "", password: "", role: "user" });
  const [resetMap, setResetMap] = useState<Record<string, string>>({});
  const [resetOpen, setResetOpen] = useState("");
  const [policyUser, setPolicyUser] = useState("");
  const [draftFeatures, setDraftFeatures] = useState<string[]>([]);
  const [draftPermissions, setDraftPermissions] = useState<string[]>([]);

  const reload = useCallback(async () => {
    setError("");
    const [u, m, a] = await Promise.all([
      api<{ users: HubUser[] }>("/api/hub/users"),
      api<Meta>("/api/web/meta"),
      api<{ audit: AuditRow[] }>("/api/hub/audit"),
    ]);
    if (u.ok) setUsers(Array.isArray(u.users) ? (u.users as unknown as HubUser[]) : []);
    else setError(u.error || "读取账户失败");
    if (m.ok) setMeta(m as unknown as Meta);
    if (a.ok) setAudit(Array.isArray(a.audit) ? (a.audit as unknown as AuditRow[]) : []);
    setLoading(false);
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const patchUser = async (id: string, patch: Record<string, unknown>, okMessage?: string) => {
    if (busy) return false;
    setBusy(id);
    try {
      const res = await api(`/api/hub/users/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
      if (!res.ok) { onNotice(res.error || "更新失败", "error"); return false; }
      if (okMessage) onNotice(okMessage, "ok");
      await reload();
      return true;
    } finally { setBusy(""); }
  };

  const createUser = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!createForm.username.trim()) { setError("请填写用户名"); return; }
    if (createForm.password.length < 6) { setError("密码至少 6 位"); return; }
    setBusy("create");
    try {
      const res = await api("/api/hub/users", {
        method: "POST",
        body: { username: createForm.username.trim(), displayName: createForm.displayName.trim(), password: createForm.password, role: createForm.role },
      });
      if (!res.ok) { setError(res.error || "创建失败"); return; }
      onNotice(`已创建账号「${createForm.username.trim()}」`);
      setCreateForm({ username: "", displayName: "", password: "", role: "user" });
      await reload();
    } finally { setBusy(""); }
  };

  const deleteUser = async (user: HubUser) => {
    const ok = await openAppConfirm("删除账号", `确定删除账号「${user.username}」？该操作不可恢复（其项目内历史署名保留）。`, "删除");
    if (!ok) return;
    setBusy(user.id);
    try {
      const res = await api(`/api/hub/users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
      if (!res.ok) { onNotice(res.error || "删除失败", "error"); return; }
      onNotice(`已删除账号「${user.username}」`);
      await reload();
    } finally { setBusy(""); }
  };

  const toggleAccountControl = async (next: boolean) => {
    const res = await api("/api/web/account-control", { method: "POST", body: { enabled: next } });
    if (!res.ok) { onNotice(res.error || "保存失败", "error"); return; }
    onNotice(next ? "已开启：管理员可逐个普通账号配置权限与功能展示" : "已关闭：普通账号统一按默认完整功能与权限展示");
    await reload();
  };

  const openPolicy = (user: HubUser) => {
    if (policyUser === user.id) { setPolicyUser(""); return; }
    const normalized = normalizePolicy(user.policy, meta?.features ?? [], meta?.permissions ?? []);
    setPolicyUser(user.id);
    setDraftFeatures([...normalized.features]);
    setDraftPermissions([...normalized.permissions]);
  };

  const toggleIn = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const savePolicy = async (user: HubUser) => {
    const ok = await patchUser(user.id, { policy: { features: draftFeatures, permissions: draftPermissions } }, `已保存「${user.username}」的权限与功能设置`);
    if (ok) setPolicyUser("");
  };

  return (
    <section className="web-section">
      <div className="web-section-head">
        <div>
          <h2><Users size={18} />账号与团队</h2>
          <p>团队模式账户与权限管理（与桌面端共用同一套账户库）。当前部署：{meta ? `团队模式 · ${meta.teamMode === "isolated" ? "用户名独立文件" : "共享智能体"}` : "—"}</p>
        </div>
        <button type="button" className="web-btn" disabled={loading} onClick={() => void reload()}><RefreshCw size={13} />刷新</button>
      </div>

      {error ? <div className="web-alert" role="alert">{error}</div> : null}

      <div className="web-card">
        <div className="web-card-head">
          <div>
            <strong>管理员管理普通账号的权限与功能展示</strong>
            <small>开启后可在下方成员行点「权限与功能」逐个普通账号配置可见功能与操作权限；管理员账号始终全部开放。</small>
          </div>
          <label className="web-switch" title="管理员管理普通账号的权限与功能展示">
            <input
              type="checkbox"
              checked={meta?.accountControl?.enabled !== false}
              disabled={!meta}
              onChange={(e) => void toggleAccountControl(e.target.checked)}
            />
            <span className="web-switch-track" />
          </label>
        </div>
      </div>

      <form className="web-card web-create-form" onSubmit={(e) => void createUser(e)}>
        <strong>新增成员</strong>
        <div className="web-create-grid">
          <label className="web-field"><span>用户名</span><input value={createForm.username} onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })} placeholder="小写字母/数字开头，2~32 位" /></label>
          <label className="web-field"><span>显示名</span><input value={createForm.displayName} onChange={(e) => setCreateForm({ ...createForm, displayName: e.target.value })} placeholder="可选" /></label>
          <label className="web-field"><span>初始密码（至少 6 位）</span><input type="password" value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} placeholder="初始密码" autoComplete="new-password" /></label>
          <label className="web-field"><span>角色</span>
            <select value={createForm.role} onChange={(e) => setCreateForm({ ...createForm, role: e.target.value })}>
              <option value="user">普通成员</option>
              <option value="admin">管理员</option>
            </select>
          </label>
          <button type="submit" className="web-btn is-primary" disabled={busy === "create"}>
            {busy === "create" ? <LoaderCircle size={13} className="spin" /> : <Plus size={13} />}新增成员
          </button>
        </div>
      </form>

      <div className="web-card">
        <strong>团队成员（{users.length}）</strong>
        {loading ? <div className="web-loading"><LoaderCircle size={15} className="spin" />正在读取成员…</div> : (
          <div className="web-user-list">
            {users.map((user) => {
              const isSelf = user.id === currentUserId;
              const isPolicyOpen = policyUser === user.id;
              const canPolicy = user.role === "user" && meta?.accountControl?.enabled !== false;
              const userBusy = busy === user.id;
              return (
                <div key={user.id} className="web-user-row">
                  <div className="web-user-main">
                    <div className="web-user-name">
                      <b>{user.displayName || user.username}</b>
                      <span className="web-muted">@{user.username}</span>
                      <span className={`web-tag${user.role === "admin" ? " is-admin" : ""}`}>{user.role === "admin" ? "管理员" : "普通成员"}</span>
                      {user.enabled === false ? <span className="web-tag is-off">已停用</span> : null}
                      {isSelf ? <span className="web-tag">当前登录</span> : null}
                    </div>
                    <div className="web-muted web-small">最近登录：{fmtTime(user.lastLoginAt)}</div>
                  </div>
                  <div className="web-user-actions">
                    <select
                      value={user.role}
                      disabled={isSelf || userBusy}
                      title={isSelf ? "不能给自己降级" : "修改角色"}
                      onChange={(e) => void patchUser(user.id, { role: e.target.value }, `已将「${user.username}」设为${e.target.value === "admin" ? "管理员" : "普通成员"}`)}
                    >
                      <option value="user">普通成员</option>
                      <option value="admin">管理员</option>
                    </select>
                    <button type="button" className="web-btn is-small" disabled={isSelf || userBusy} onClick={() => void patchUser(user.id, { enabled: user.enabled === false }, user.enabled === false ? "已启用账号" : "已停用账号")}>
                      {user.enabled === false ? "启用" : "停用"}
                    </button>
                    <button type="button" className="web-btn is-small" disabled={userBusy} onClick={() => { setResetOpen(resetOpen === user.id ? "" : user.id); setResetMap({ ...resetMap, [user.id]: "" }); }}>
                      <KeyRound size={12} />重置密码
                    </button>
                    {canPolicy ? (
                      <button type="button" className={`web-btn is-small${isPolicyOpen ? " is-active" : ""}`} disabled={userBusy} onClick={() => openPolicy(user)}>
                        <UserRoundCog size={12} />权限与功能
                      </button>
                    ) : null}
                    <button type="button" className="web-btn is-small is-danger" disabled={isSelf || userBusy} title={isSelf ? "不能删除自己的账号" : "删除账号"} onClick={() => void deleteUser(user)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                  {resetOpen === user.id ? (
                    <div className="web-user-sub">
                      <input type="password" value={resetMap[user.id] ?? ""} onChange={(e) => setResetMap({ ...resetMap, [user.id]: e.target.value })} placeholder="新密码（至少 6 位）" autoComplete="new-password" />
                      <button
                        type="button"
                        className="web-btn is-primary is-small"
                        disabled={userBusy || (resetMap[user.id] ?? "").length < 6}
                        onClick={async () => {
                          const pw = resetMap[user.id] ?? "";
                          if (await patchUser(user.id, { password: pw }, `已重置「${user.username}」的密码`)) { setResetOpen(""); setResetMap({ ...resetMap, [user.id]: "" }); }
                        }}
                      >
                        保存新密码
                      </button>
                    </div>
                  ) : null}
                  {isPolicyOpen ? (
                    <div className="web-policy-editor">
                      <div className="web-policy-group">
                        <strong>功能展示（取消勾选 = 不可见）</strong>
                        <div className="web-policy-grid">
                          {(meta?.features ?? []).map((item) => (
                            <label key={item.id} className="web-policy-item" title={item.desc}>
                              <input type="checkbox" checked={draftFeatures.includes(item.id)} onChange={() => toggleIn(draftFeatures, item.id, setDraftFeatures)} />
                              <span><b>{item.label}</b><small>{item.desc}</small></span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <div className="web-policy-group">
                        <strong>操作权限（取消勾选 = 禁止该动作）</strong>
                        <div className="web-policy-grid">
                          {(meta?.permissions ?? []).map((item) => (
                            <label key={item.id} className="web-policy-item" title={item.desc}>
                              <input type="checkbox" checked={draftPermissions.includes(item.id)} onChange={() => toggleIn(draftPermissions, item.id, setDraftPermissions)} />
                              <span><b>{item.label}</b><small>{item.desc}</small></span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <div className="web-policy-actions">
                        <button type="button" className="web-btn is-small" onClick={() => setPolicyUser("")}>取消</button>
                        <button type="button" className="web-btn is-primary is-small" disabled={userBusy} onClick={() => void savePolicy(user)}><ShieldCheck size={12} />保存</button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="web-card">
        <strong>最近审计日志</strong>
        {audit.length === 0 ? <div className="web-muted web-small">暂无记录</div> : (
          <div className="web-audit-list">
            {audit.slice(0, 20).map((row, index) => (
              <div key={`${row.at}-${index}`} className="web-audit-row">
                <span className="web-muted">{fmtTime(row.at)}</span>
                <code>{row.action}</code>
                <span>{row.detail}</span>
                <span className="web-muted">{row.actor}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
