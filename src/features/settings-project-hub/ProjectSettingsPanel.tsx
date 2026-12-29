/** 项目设置：项目基础信息、参与单位、成员与权限、子系统/外部 PM 映射、同步对账记录。 */
import { useMemo, useState } from "react";
import { Building2, CloudSync, Copy, Download, FolderCog, KeyRound, Pencil, Plus, RefreshCw, Trash2, UserRoundPlus, Users } from "lucide-react";
import type { Company, ProjectMember, Subsystem } from "../../lib/project-hub.mjs";
import {
  API_TOKEN_TEMPLATES, PROJECT_API_SCOPES, PROJECT_ROLES, PROJECT_ROLE_LABELS, PROJECT_STATUS_LABELS, SUBSYSTEM_STATUS_LABELS, SYNC_DIRECTIONS, SYNC_MODE_LABELS,
  SYNC_STATUS_LABELS, projectAccessOf, templateApiScopes,
} from "../../lib/project-hub.mjs";
import { AppSelect } from "../../components/AppSelect";
import { Field, PhubBadge, PhubEmpty, PhubModal } from "./PhubUi";
import { companyName, fmtDateTime, subsystemTone } from "./format";
import { PmSyncPanel } from "./PmSyncPanel";
import type { PanelProps } from "./types";

type CompanyForm = { id: string; name: string; shortName: string; kind: string; contact: string };
type MemberForm = { id: string; name: string; companyId: string; role: string; userId: string; title: string; email: string };
type SysForm = { id: string; name: string; code: string; vendorCompanyId: string; description: string; ownerName: string; dueDate: string; status: string; pmSystemName: string; pmUrl: string; pmExternalId: string; pmSyncMode: string; pmNote: string };
type ProjectForm = { name: string; code: string; clientCompanyId: string; status: string; startDate: string; targetDate: string; description: string; workspace: string; repo: string; baselineVersion: string; extensions: string };
type SyncForm = { subsystemId: string; direction: string; status: string; summary: string; detail: string };
type TokenForm = { label: string; role: string; companyId: string; template: string; scopes: string[]; expiresInDays: string };

/** 项目设置面板：基础信息 / 单位 / 成员权限 / 子系统与外部系统 / 同步对账。 */
export function ProjectSettingsPanel({ snapshot, projectId, run, busy, openAppConfirm }: PanelProps) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const access = project ? projectAccessOf(snapshot.actor, project) : null;
  const [projForm, setProjForm] = useState<ProjectForm | null>(null);
  const [companyForm, setCompanyForm] = useState<CompanyForm | null>(null);
  const [memberForm, setMemberForm] = useState<MemberForm | null>(null);
  const [sysForm, setSysForm] = useState<SysForm | null>(null);
  const [syncForm, setSyncForm] = useState<SyncForm | null>(null);
  const [tokenForm, setTokenForm] = useState<TokenForm | null>(null);
  const [issuedToken, setIssuedToken] = useState<{ token: string; label: string } | null>(null);
  const [error, setError] = useState("");
  const companies = snapshot.companies;
  if (!project || !access) return <PhubEmpty title="请先选择项目" hint="项目设置需要先创建或选中项目。" />;
  const canManage = access.canManageProject;
  /* 项目设置按角色分档：甲方负责人/管理员全量；厂家项目经理只看到本厂家子系统与连接器；其它角色无权进入。 */
  const vendorSettings = !canManage && access.role === "vendor_pm";
  if (!canManage && !vendorSettings) {
    return <PhubEmpty title="无权查看项目设置" hint="项目设置仅甲方项目负责人、系统管理员与厂家项目经理（仅本厂家子系统）可见；其他成员请从对应页签查看有权限的内容。" />;
  }
  const visibleSubsystems = vendorSettings ? project.subsystems.filter((s) => s.vendorCompanyId === access.companyId) : project.subsystems;
  const vendors = companies.filter((c) => c.kind === "vendor" || c.kind === "other");
  const syncLogs = snapshot.syncLogs.filter((l) => l.projectId === project.id).slice().sort((a, b) => b.at - a.at).slice(0, 20);

  const openProject = () => {
    setError("");
    setProjForm({
      name: project.name, code: project.code, clientCompanyId: project.clientCompanyId, status: project.status,
      startDate: project.startDate ?? "", targetDate: project.targetDate ?? "", description: project.description ?? "", workspace: project.workspace ?? "",
      repo: project.repo ?? "", baselineVersion: project.baselineVersion ?? "", extensions: project.extensions ?? "",
    });
  };
  /* 导出项目主体基线包（manifest + zip）：渲染层收到 base64 后触发浏览器/桌面下载。 */
  const exportBaseline = async () => {
    if (busy) return;
    setError("");
    const res = await run(window.codex.projectHubExportBaseline({ projectId: project.id }), "已导出项目主体基线包");
    if (!res.ok) { setError(res.error || "导出基线包失败"); return; }
    const base64 = String(res.result?.base64 ?? "");
    const filename = String(res.result?.filename ?? `${project.code}-baseline.zip`);
    if (!base64) return;
    try {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = filename; link.style.display = "none";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      setError("基线包下载失败（base64 解码失败）");
    }
  };
  const saveProject = async () => {
    if (!projForm || busy) return;
    const res = await run(window.codex.projectHubSaveProject({ id: project.id, ...projForm }), "项目信息已更新");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setProjForm(null);
  };
  const openCompany = (c?: Company) => {
    setError("");
    setCompanyForm(c ? { id: c.id, name: c.name, shortName: c.shortName ?? "", kind: c.kind, contact: c.contact ?? "" } : { id: "", name: "", shortName: "", kind: "vendor", contact: "" });
  };
  const saveCompany = async () => {
    if (!companyForm || busy) return;
    if (!companyForm.name.trim()) { setError("单位名称不能为空"); return; }
    const res = await run(window.codex.projectHubSaveCompany(companyForm.id ? companyForm : { name: companyForm.name, shortName: companyForm.shortName, kind: companyForm.kind, contact: companyForm.contact }), companyForm.id ? "单位已更新" : "单位已添加");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setCompanyForm(null);
  };
  const openMember = (m?: ProjectMember) => {
    setError("");
    setMemberForm(m ? { id: m.id, name: m.name, companyId: m.companyId ?? "", role: m.role, userId: m.userId ?? "", title: m.title ?? "", email: m.email ?? "" }
      : { id: "", name: "", companyId: "", role: "vendor_member", userId: "", title: "", email: "" });
  };
  const saveMember = async () => {
    if (!memberForm || busy) return;
    if (!memberForm.name.trim()) { setError("成员姓名不能为空"); return; }
    const res = await run(window.codex.projectHubSaveMember({ ...memberForm, id: memberForm.id || undefined, projectId: project.id, userId: memberForm.userId || undefined }), memberForm.id ? "成员已更新" : "成员已添加");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setMemberForm(null);
  };
  const removeMember = async (m: ProjectMember) => {
    if (busy) return;
    if (!openAppConfirm) return;
    const ok = await openAppConfirm("移除成员", `确定把「${m.name}」移出项目吗？其历史提交/会议记录仍保留署名。`, "移除");
    if (!ok) return;
    await run(window.codex.projectHubRemoveMember({ projectId: project.id, memberId: m.id }), "成员已移除");
  };
  const openSys = (s?: Subsystem) => {
    setError("");
    setSysForm(s
      ? { id: s.id, name: s.name, code: s.code ?? "", vendorCompanyId: s.vendorCompanyId, description: s.description ?? "", ownerName: s.ownerName ?? "", dueDate: s.dueDate ?? "", status: s.status, pmSystemName: s.externalPm?.systemName ?? "", pmUrl: s.externalPm?.url ?? "", pmExternalId: s.externalPm?.externalProjectId ?? "", pmSyncMode: s.externalPm?.syncMode ?? "manual", pmNote: s.externalPm?.note ?? "" }
      : { id: "", name: "", code: "", vendorCompanyId: vendors[0]?.id ?? "", description: "", ownerName: "", dueDate: "", status: "planned", pmSystemName: "", pmUrl: "", pmExternalId: "", pmSyncMode: "manual", pmNote: "" });
  };
  const saveSys = async () => {
    if (!sysForm || busy) return;
    if (!sysForm.name.trim()) { setError("子系统名称不能为空"); return; }
    if (!sysForm.vendorCompanyId) { setError("请选择承接厂家"); return; }
    const res = await run(window.codex.projectHubSaveSubsystem({
      id: sysForm.id || undefined, projectId: project.id, name: sysForm.name, code: sysForm.code, vendorCompanyId: sysForm.vendorCompanyId,
      description: sysForm.description, ownerName: sysForm.ownerName, dueDate: sysForm.dueDate, status: sysForm.status,
      externalPm: { systemName: sysForm.pmSystemName, url: sysForm.pmUrl, externalProjectId: sysForm.pmExternalId, syncMode: sysForm.pmSyncMode, note: sysForm.pmNote },
    }), sysForm.id ? "子系统已更新" : "子系统已创建");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setSysForm(null);
  };
  const removeSys = async (s: Subsystem) => {
    if (busy) return;
    if (!openAppConfirm) return;
    const ok = await openAppConfirm("删除子系统", `确定删除「${s.name}」吗？若其下有提交/交付物会被拒绝（先清理再删）。`, "删除");
    if (!ok) return;
    await run(window.codex.projectHubRemoveEntity({ entityType: "subsystem", entityId: s.id }), "子系统已删除");
  };
  const saveSync = async () => {
    if (!syncForm || busy) return;
    if (!syncForm.subsystemId) { setError("请选择子系统"); return; }
    if (!syncForm.summary.trim()) { setError("请填写同步摘要"); return; }
    const res = await run(window.codex.projectHubSaveSync({ projectId: project.id, ...syncForm }), "已登记同步/对账记录");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setSyncForm(null);
  };
  const projectTokens = snapshot.projectTokens.filter((t) => t.projectId === project.id);
  const activeTokens = projectTokens.filter((t) => !t.revokedAt);
  const createToken = async () => {
    if (!tokenForm || busy) return;
    setError("");
    const roleMeta = PROJECT_ROLES.find((r) => r.id === tokenForm.role);
    if (roleMeta?.group === "vendor" && !tokenForm.companyId) { setError("厂家角色令牌需要选择所属厂家单位"); return; }
    if (tokenForm.scopes.length === 0) { setError("至少勾选一项接口权限"); return; }
    const res = await run(window.codex.projectHubCreateToken({
      projectId: project.id, label: tokenForm.label, role: tokenForm.role,
      template: tokenForm.template, scopes: tokenForm.scopes,
      expiresInDays: Number(tokenForm.expiresInDays) || 0,
      ...(tokenForm.companyId ? { companyId: tokenForm.companyId } : {}),
    }), "项目 API 令牌已创建");
    if (!res.ok) { setError(res.error || "创建令牌失败"); return; }
    setIssuedToken({ token: String(res.result?.token ?? ""), label: String(res.result?.label ?? tokenForm.label) });
    setTokenForm(null);
  };
  /** 令牌权限模板切换：套用模板的权限勾选；自定义 = 保留当前勾选。 */
  const applyTokenTemplate = (templateId: string) => {
    if (!tokenForm) return;
    const scopes = templateId === "custom" ? tokenForm.scopes : (templateApiScopes(templateId) ?? tokenForm.scopes);
    setTokenForm({ ...tokenForm, template: templateId, scopes });
  };
  const toggleTokenScope = (scopeId: string) => {
    if (!tokenForm) return;
    const scopes = tokenForm.scopes.includes(scopeId) ? tokenForm.scopes.filter((s) => s !== scopeId) : [...tokenForm.scopes, scopeId];
    setTokenForm({ ...tokenForm, template: "custom", scopes: PROJECT_API_SCOPES.map((s) => s.id).filter((id) => scopes.includes(id)) });
  };
  const revokeToken = async (tokenId: string, label: string) => {
    if (busy || !openAppConfirm) return;
    const ok = await openAppConfirm("吊销项目 API 令牌", `确定吊销令牌「${label}」吗？使用它的容器/远程智能体会立即失去访问权限。`, "吊销");
    if (!ok) return;
    await run(window.codex.projectHubRevokeToken({ tokenId }), "令牌已吊销");
  };
  const removeProject = async () => {
    if (!canManage || busy) return;
    if (!openAppConfirm) return;
    const ok = await openAppConfirm("删除项目", `确定删除项目「${project.name}」吗？其提交、会议、决议、风险与记忆都会一并删除，不可恢复。`, "删除项目");
    if (!ok) return;
    await run(window.codex.projectHubDeleteProject(project.id), "项目已删除");
  };

  return (
    <div className="phub-panel phub-settings">
      {!canManage ? (
        <section className="phub-card">
          <div className="phub-card-head">
            <FolderCog size={15} /><strong>厂家设置（本厂家）</strong>
            <span className="phub-head-meta">{access.companyId ? companyName(companies, access.companyId) : access.roleLabel}</span>
          </div>
          <p className="phub-muted">项目主档、参与单位、成员与权限、API 令牌与其它厂家子系统由甲方项目负责人管理；这里只显示你所在厂家的子系统与外部 PM 连接器，别家内容不可见。</p>
        </section>
      ) : (
      <section className="phub-card">
        <div className="phub-card-head">
          <FolderCog size={15} /><strong>项目主档</strong>
          <PhubBadge tone={project.status === "active" ? "green" : project.status === "on_hold" ? "amber" : "neutral"}>{PROJECT_STATUS_LABELS[project.status] ?? project.status}</PhubBadge>
          <span className="phub-head-meta">{project.code} · {companyName(companies, project.clientCompanyId)}</span>
          <span className="phub-head-actions">
            {canManage ? <button type="button" className="secondary-setting" onClick={() => void exportBaseline()}><Download size={12} />导出基线包</button> : null}
            {canManage ? <button type="button" className="secondary-setting" onClick={openProject}><Pencil size={12} />编辑项目</button> : null}
            {canManage ? <button type="button" className="secondary-setting is-danger" onClick={() => void removeProject()}><Trash2 size={12} />删除项目</button> : null}
          </span>
        </div>
        <div className="phub-project-summary">
          <p>{project.description || "尚未填写项目说明。"}</p>
          <div className="phub-detail-facts">
            <span>计划周期：{project.startDate || "—"} → {project.targetDate || "—"}</span>
            <span>工作区：<code>{project.workspace || "—"}</code></span>
            <span>主体来源：{project.repo || "未填写"}</span>
            <span>基线版本：<b>{project.baselineVersion || "—"}</b></span>
            <span>子系统 {project.subsystems.length} 个</span>
            <span>成员 {project.members.length} 人</span>
            <span>当前身份：<b>{access.roleLabel}{access.isAdmin ? "（系统管理员）" : ""}</b></span>
          </div>
          {project.extensions ? <pre className="phub-extensions-box">{project.extensions}</pre> : null}
        </div>
      </section>
      )}

      {canManage ? (<>
      <section className="phub-card">
        <div className="phub-card-head">
          <Building2 size={15} /><strong>参与单位</strong><span className="phub-head-meta">甲方 / 厂家 / 监理</span>
          <button type="button" className="secondary-setting phub-head-btn" onClick={() => openCompany()}><Plus size={12} />新增单位</button>
        </div>
        <div className="phub-company-grid">
          {companies.map((c) => (
            <div className="phub-company-card" key={c.id}>
              <div><strong>{c.name}</strong>{c.shortName ? <PhubBadge tone="neutral">{c.shortName}</PhubBadge> : null}<PhubBadge tone={c.kind === "client" ? "accent" : c.kind === "vendor" ? "violet" : "neutral"}>{c.kind === "client" ? "甲方" : c.kind === "vendor" ? "厂家" : c.kind === "supervisor" ? "监理" : "其他"}</PhubBadge></div>
              <small>{c.contact || "未填写联系人"} · 承接子系统 {project.subsystems.filter((s) => s.vendorCompanyId === c.id).length} 个</small>
              <button type="button" className="phub-icon-btn" title="编辑单位" onClick={() => openCompany(c)}><Pencil size={12} /></button>
            </div>
          ))}
          {companies.length === 0 ? <PhubEmpty title="还没有参与单位" hint="先新增甲方与各厂家单位，再把成员和子系统挂到单位下。" action={<button type="button" className="secondary-setting" onClick={() => openCompany()}><Plus size={12} />新增单位</button>} /> : null}
        </div>
      </section>

      <section className="phub-card">
        <div className="phub-card-head">
          <Users size={15} /><strong>成员与项目权限</strong><span className="phub-head-meta">{project.members.length} 人</span>
          {access.canManageMembers ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => openMember()}><UserRoundPlus size={12} />添加成员</button> : null}
        </div>
        <p className="phub-muted">角色是「在项目里」的权限（与系统管理员 admin/user 分开）：甲方负责人可管项目/成员/评审/纳入基线；甲方评审人可评审但不能管项目；厂家 PM 管本厂家子系统/交付物；厂家成员提交与维护本厂家记忆；观察员只读。团队模式下可绑定 Hub 登录账号决定谁能登录操作，未绑定账号的成员只用于会议/署名记录。</p>
        <div className="phub-table-wrap">
          <table className="phub-table">
            <thead><tr><th>成员</th><th>所属单位</th><th>项目角色</th><th>绑定账号</th><th>备注</th><th style={{ width: 64 }}>操作</th></tr></thead>
            <tbody>
              {project.members.map((m) => (
                <tr key={m.id}>
                  <td><strong>{m.name}</strong>{m.title ? <small>{m.title}</small> : null}</td>
                  <td>{m.companyId ? companyName(companies, m.companyId) : "—"}</td>
                  <td><PhubBadge tone={m.role.startsWith("client") ? "accent" : m.role.startsWith("vendor") ? "violet" : "neutral"}>{PROJECT_ROLE_LABELS[m.role] ?? m.role}</PhubBadge></td>
                  <td>{m.userId ? (snapshot.hubUsers.find((u) => u.id === m.userId)?.name ?? m.userId) : <span className="phub-muted">未绑定（署名记录）</span>}</td>
                  <td>{m.email || "—"}</td>
                  <td>
                    <div className="phub-row-actions">
                      {access.canManageMembers ? <button type="button" className="phub-icon-btn" title="编辑成员" onClick={() => openMember(m)}><Pencil size={12} /></button> : null}
                      {access.canManageMembers ? <button type="button" className="phub-icon-btn is-danger" title="移除成员" onClick={() => void removeMember(m)}><Trash2 size={12} /></button> : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="phub-role-hints">
          {PROJECT_ROLES.map((role) => <span key={role.id} title={role.hint}><b>{role.label}</b>：{role.hint}</span>)}
        </div>
      </section>
      </>) : null}

      <section className="phub-card">
        <div className="phub-card-head">
          <FolderCog size={15} /><strong>子系统与外部 PM 系统</strong><span className="phub-head-meta">{visibleSubsystems.length} 个</span>
          {canManage ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => openSys()}><Plus size={12} />新增子系统</button> : null}
        </div>
        {visibleSubsystems.length === 0 ? <PhubEmpty title={vendorSettings ? "本厂家还没有子系统" : "还没有子系统"} hint={vendorSettings ? "子系统由甲方项目负责人建档后，你才能在这里维护本厂家的子系统与外部 PM 连接器。" : "每个厂家承接的子系统建档（含外部 PM 系统名称/地址/外部项目 ID/同步方式），提交审核、里程碑与交付物都归属子系统。"} /> : (
          <div className="phub-table-wrap">
            <table className="phub-table">
              <thead><tr><th>子系统</th><th>承接厂家</th><th>负责人</th><th>状态</th><th>外部 PM 系统映射</th><th style={{ width: 64 }}>操作</th></tr></thead>
              <tbody>
                {visibleSubsystems.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong><small>{s.code || "—"} · {s.description || "无描述"}</small></td>
                    <td>{companyName(companies, s.vendorCompanyId)}</td>
                    <td>{s.ownerName || "—"}</td>
                    <td><PhubBadge tone={subsystemTone(s.status)}>{SUBSYSTEM_STATUS_LABELS[s.status] ?? s.status}</PhubBadge></td>
                    <td>
                      {s.externalPm?.systemName ? (
                        <><strong>{s.externalPm.systemName}</strong><small>{SYNC_MODE_LABELS[s.externalPm.syncMode ?? "manual"] ?? s.externalPm.syncMode}{s.externalPm.externalProjectId ? ` · ${s.externalPm.externalProjectId}` : ""} · 上次同步 {fmtDateTime(s.externalPm.lastSyncAt)}</small></>
                      ) : <span className="phub-muted">未配置（人工对账）</span>}
                    </td>
                    <td>
                      <div className="phub-row-actions">
                        {canManage || (vendorSettings && access.canManageSchedule) ? <button type="button" className="phub-icon-btn" title="编辑子系统" onClick={() => openSys(s)}><Pencil size={12} /></button> : null}
                        {canManage ? <button type="button" className="phub-icon-btn is-danger" title="删除子系统" onClick={() => void removeSys(s)}><Trash2 size={12} /></button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canManage ? (
      <section className="phub-card">
        <div className="phub-card-head">
          <KeyRound size={15} /><strong>项目 API 令牌（容器 / 远程智能体）</strong>
          <span className="phub-head-meta">{activeTokens.length} 个有效</span>
          {access.canManageMembers ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => { setError(""); const scopes = templateApiScopes("external_team") ?? []; setTokenForm({ label: "", role: "vendor_member", companyId: vendors[0]?.id ?? "", template: "external_team", scopes, expiresInDays: "30" }); }}><Plus size={12} />新建令牌</button> : null}
        </div>
        <p className="phub-muted">用于容器智能体、局域网脚本或服务器客户端调用 <code>/api/project-hub/*</code>（Bearer 令牌）；令牌身份收窄到本项目、所选角色/厂家与<b>管理员勾选的接口权限</b>（只读 / 提交评审 / 开发记录 / 写入记忆 / 下载基线），可按天数到期，吊销立即失效。原值只在创建时显示一次。详见 <code>docs/PROJECT-HUB-REMOTE.md</code>。</p>
        {projectTokens.length === 0 ? <PhubEmpty title="还没有项目 API 令牌" hint="项目负责人可为容器/远程智能体创建令牌；仅当项目协同总开关开启且 Hub HTTP 服务启动后可用。" /> : (
          <div className="phub-table-wrap">
            <table className="phub-table">
              <thead><tr><th>名称</th><th>项目角色</th><th>接口权限</th><th>厂家单位</th><th>状态</th><th>创建 / 最近使用</th><th style={{ width: 64 }}>操作</th></tr></thead>
              <tbody>
                {projectTokens.map((t) => {
                  const expired = Boolean(t.expiresAt && t.expiresAt <= Date.now());
                  /* fail-closed：scopes 缺失/为空显示「无权限」（与 actorHasApiScope 同口径）。 */
                  const scopeIds = Array.isArray(t.scopes) ? t.scopes : [];
                  return (
                    <tr key={t.id} className={t.revokedAt ? "is-revoked" : ""}>
                      <td><strong>{t.label}</strong><small>{t.createdByName || "—"}</small></td>
                      <td><PhubBadge tone={t.role.startsWith("client") ? "accent" : t.role.startsWith("vendor") ? "violet" : "neutral"}>{PROJECT_ROLE_LABELS[t.role] ?? t.role}</PhubBadge></td>
                      <td><div className="phub-scope-badges">{scopeIds.length === 0 ? <span className="phub-scope-chip">无权限</span> : (scopeIds.length === PROJECT_API_SCOPES.length ? ["全部权限"] : PROJECT_API_SCOPES.filter((s) => scopeIds.includes(s.id)).map((s) => s.label)).map((label) => <span key={label} className="phub-scope-chip" title={label}>{label}</span>)}</div></td>
                      <td>{t.companyId ? companyName(companies, t.companyId) : "—"}</td>
                      <td>{t.revokedAt ? <PhubBadge tone="red">已吊销</PhubBadge> : expired ? <PhubBadge tone="amber">已过期</PhubBadge> : <PhubBadge tone="green">有效</PhubBadge>}{t.expiresAt ? <small>至 {fmtDateTime(t.expiresAt)}</small> : null}</td>
                      <td><small>创建 {fmtDateTime(t.createdAt)} · 最近使用 {t.lastUsedAt ? fmtDateTime(t.lastUsedAt) : "未使用"}</small></td>
                      <td>{!t.revokedAt && access.canManageMembers ? <button type="button" className="phub-icon-btn is-danger" title="吊销令牌" onClick={() => void revokeToken(t.id, t.label)}><Trash2 size={12} /></button> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      ) : null}

      <PmSyncPanel snapshot={snapshot} projectId={project.id} run={run} busy={busy} />

      <section className="phub-card">
        <div className="phub-card-head">
          <RefreshCw size={15} /><strong>外部系统同步 / 对账记录</strong><span className="phub-head-meta">字段所有权：甲方主档管里程碑/接口/验收；厂家系统管内部任务</span>
          {access.canManageSchedule && visibleSubsystems.length > 0 ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => { setError(""); setSyncForm({ subsystemId: visibleSubsystems[0]?.id ?? "", direction: "manual", status: "ok", summary: "", detail: "" }); }}><CloudSync size={12} />登记同步</button> : null}
        </div>
        {syncLogs.length === 0 ? <PhubEmpty title="还没有同步记录" hint="记录每次从厂家 PM 系统拉取/推送/人工对账的结果，差异会留痕并可在总览和会议上追踪。" /> : (
          <div className="phub-sync-list">
            {syncLogs.map((log) => (
              <div className="phub-sync-row" key={log.id}>
                <PhubBadge tone={log.status === "ok" ? "green" : log.status === "warning" ? "amber" : "red"}>{SYNC_STATUS_LABELS[log.status] ?? log.status}</PhubBadge>
                <div className="phub-sync-main">
                  <strong>{visibleSubsystems.find((s) => s.id === log.subsystemId)?.name ?? "—"} · {log.summary}</strong>
                  <small>{fmtDateTime(log.at)} · {log.actorName || "—"} · {SYNC_DIRECTIONS[log.direction] ?? log.direction}{log.detail ? ` · ${log.detail}` : ""}</small>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {projForm ? (
        <PhubModal title="编辑项目主档" busy={Boolean(busy)} onClose={() => setProjForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setProjForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveProject()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="项目名称（必填）" wide><input className="phub-input" value={projForm.name} onChange={(e) => setProjForm({ ...projForm, name: e.target.value })} /></Field>
            <Field label="项目编号（必填）"><input className="phub-input" value={projForm.code} onChange={(e) => setProjForm({ ...projForm, code: e.target.value })} /></Field>
            <Field label="甲方单位（必填）"><AppSelect value={projForm.clientCompanyId} onChange={(v) => setProjForm({ ...projForm, clientCompanyId: v })} ariaLabel="甲方单位" options={companies.map((c) => ({ value: c.id, label: c.name }))} /></Field>
            <Field label="状态"><AppSelect value={projForm.status} onChange={(v) => setProjForm({ ...projForm, status: v })} ariaLabel="项目状态" options={Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="开始日期"><input type="date" className="phub-input" value={projForm.startDate} onChange={(e) => setProjForm({ ...projForm, startDate: e.target.value })} /></Field>
            <Field label="目标完成日期"><input type="date" className="phub-input" value={projForm.targetDate} onChange={(e) => setProjForm({ ...projForm, targetDate: e.target.value })} /></Field>
            <Field label="项目说明" wide><textarea className="phub-input phub-textarea" rows={3} value={projForm.description} onChange={(e) => setProjForm({ ...projForm, description: e.target.value })} /></Field>
            <Field label="项目工作区目录" wide hint="绝对路径（项目文件与提交文件落在 <工作区>/.codex-harness/project/；留空保持当前/默认目录）">
              <input className="phub-input" value={projForm.workspace} onChange={(e) => setProjForm({ ...projForm, workspace: e.target.value })} placeholder="例如 D://Projects//智慧园区" />
            </Field>
            <Field label="项目主体来源（仓库地址 / 本地仓库路径 / 基线来源，可选）" hint="关联 Git 仓库后「个人看板」会读取本地提交（本地路径直接填；远程地址请把克隆目录作为项目工作区）。未关联时看板只展示开发时间线并提示「暂无 Git 提交记录」">
              <input className="phub-input" value={projForm.repo} onChange={(e) => setProjForm({ ...projForm, repo: e.target.value })} placeholder="例如 D://Projects//app 或 https://git.example.com/team/project-base.git" />
            </Field>
            <Field label="基线版本（导出基线包用）"><input className="phub-input" value={projForm.baselineVersion} onChange={(e) => setProjForm({ ...projForm, baselineVersion: e.target.value })} placeholder="例如 v1.0" /></Field>
            <Field label="扩展点与接口约定（给外部团队 / AI 看）" wide hint="在哪里扩展、哪些接口可改、哪些目录禁止改；会写入基线包 extensions.md 与 manifest">
              <textarea className="phub-input phub-textarea" rows={4} value={projForm.extensions} onChange={(e) => setProjForm({ ...projForm, extensions: e.target.value })} placeholder="例如：扩展只在 extensions/ 下新增模块；公共接口只允许新增字段；禁止修改 core/ 目录…" />
            </Field>
          </div>
        </PhubModal>
      ) : null}

      {companyForm ? (
        <PhubModal title={companyForm.id ? "编辑单位" : "新增参与单位"} busy={Boolean(busy)} onClose={() => setCompanyForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setCompanyForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveCompany()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="单位名称（必填）" wide><input className="phub-input" value={companyForm.name} onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })} placeholder="例如：星辰软件有限公司" /></Field>
            <Field label="简称"><input className="phub-input" value={companyForm.shortName} onChange={(e) => setCompanyForm({ ...companyForm, shortName: e.target.value })} /></Field>
            <Field label="类型"><AppSelect value={companyForm.kind} onChange={(v) => setCompanyForm({ ...companyForm, kind: v })} ariaLabel="单位类型" options={[{ value: "client", label: "甲方" }, { value: "vendor", label: "厂家" }, { value: "supervisor", label: "监理 / 第三方" }, { value: "other", label: "其他" }]} /></Field>
            <Field label="联系人 / 联系方式" wide><input className="phub-input" value={companyForm.contact} onChange={(e) => setCompanyForm({ ...companyForm, contact: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}

      {memberForm ? (
        <PhubModal title={memberForm.id ? "编辑成员" : "添加项目成员"} busy={Boolean(busy)} onClose={() => setMemberForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setMemberForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveMember()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="姓名（必填）"><input className="phub-input" value={memberForm.name} onChange={(e) => setMemberForm({ ...memberForm, name: e.target.value })} /></Field>
            <Field label="所属单位"><AppSelect value={memberForm.companyId} onChange={(v) => setMemberForm({ ...memberForm, companyId: v })} ariaLabel="所属单位" options={[{ value: "", label: "不指定" }, ...companies.map((c) => ({ value: c.id, label: c.name }))]} /></Field>
            <Field label="项目角色" hint={PROJECT_ROLES.find((r) => r.id === memberForm.role)?.hint}>
              <AppSelect value={memberForm.role} onChange={(v) => setMemberForm({ ...memberForm, role: v })} ariaLabel="项目角色" options={PROJECT_ROLES.map((r) => ({ value: r.id, label: r.label }))} />
            </Field>
            <Field label="绑定登录账号（可选）" hint="绑定后才拥有该项目里的操作权限；未绑定仅用于署名记录。">
              <AppSelect value={memberForm.userId} onChange={(v) => {
                const user = snapshot.hubUsers.find((u) => u.id === v);
                setMemberForm({ ...memberForm, userId: v, name: user && !memberForm.name.trim() ? user.name : memberForm.name });
              }} ariaLabel="绑定登录账号" options={[{ value: "", label: "不绑定（仅署名）" }, ...snapshot.hubUsers.map((u) => ({ value: u.id, label: `${u.name}（${u.username}）` }))]} />
            </Field>
            <Field label="职务 / 岗位"><input className="phub-input" value={memberForm.title} onChange={(e) => setMemberForm({ ...memberForm, title: e.target.value })} /></Field>
            <Field label="联系方式"><input className="phub-input" value={memberForm.email} onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}

      {sysForm ? (
        <PhubModal title={sysForm.id ? "编辑子系统" : "新增子系统"} wide busy={Boolean(busy)} onClose={() => setSysForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setSysForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveSys()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="子系统名称（必填）"><input className="phub-input" value={sysForm.name} onChange={(e) => setSysForm({ ...sysForm, name: e.target.value })} placeholder="例如：数据中台" /></Field>
            <Field label="编号"><input className="phub-input" value={sysForm.code} onChange={(e) => setSysForm({ ...sysForm, code: e.target.value })} placeholder="SYS-01" /></Field>
            <Field label="承接厂家（必填）"><AppSelect value={sysForm.vendorCompanyId} onChange={(v) => setSysForm({ ...sysForm, vendorCompanyId: v })} ariaLabel="承接厂家" options={vendors.map((c) => ({ value: c.id, label: c.name }))} /></Field>
            <Field label="厂家负责人"><input className="phub-input" value={sysForm.ownerName} onChange={(e) => setSysForm({ ...sysForm, ownerName: e.target.value })} /></Field>
            <Field label="状态"><AppSelect value={sysForm.status} onChange={(v) => setSysForm({ ...sysForm, status: v })} ariaLabel="子系统状态" options={Object.entries(SUBSYSTEM_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="计划交付日期"><input type="date" className="phub-input" value={sysForm.dueDate} onChange={(e) => setSysForm({ ...sysForm, dueDate: e.target.value })} /></Field>
            <Field label="子系统说明" wide><textarea className="phub-input phub-textarea" rows={2} value={sysForm.description} onChange={(e) => setSysForm({ ...sysForm, description: e.target.value })} /></Field>
            <Field label="外部 PM 系统名称"><input className="phub-input" value={sysForm.pmSystemName} onChange={(e) => setSysForm({ ...sysForm, pmSystemName: e.target.value })} placeholder="例如：厂家自建 PM / Jira / 禅道" /></Field>
            <Field label="同步方式"><AppSelect value={sysForm.pmSyncMode} onChange={(v) => setSysForm({ ...sysForm, pmSyncMode: v })} ariaLabel="同步方式" options={Object.entries(SYNC_MODE_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="外部项目 / 编号"><input className="phub-input" value={sysForm.pmExternalId} onChange={(e) => setSysForm({ ...sysForm, pmExternalId: e.target.value })} /></Field>
            <Field label="系统地址"><input className="phub-input" value={sysForm.pmUrl} onChange={(e) => setSysForm({ ...sysForm, pmUrl: e.target.value })} placeholder="https://…" /></Field>
            <Field label="字段所有权 / 对接备注" wide><textarea className="phub-input phub-textarea" rows={2} value={sysForm.pmNote} onChange={(e) => setSysForm({ ...sysForm, pmNote: e.target.value })} placeholder="甲方主档权威：里程碑/接口/验收；厂家系统权威：内部任务拆解/缺陷/工时" /></Field>
          </div>
        </PhubModal>
      ) : null}

      {syncForm ? (
        <PhubModal title="登记外部系统同步 / 对账" busy={Boolean(busy)} onClose={() => setSyncForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setSyncForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveSync()}>保存记录</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="子系统（必填）"><AppSelect value={syncForm.subsystemId} onChange={(v) => setSyncForm({ ...syncForm, subsystemId: v })} ariaLabel="子系统" options={visibleSubsystems.map((s) => ({ value: s.id, label: s.name }))} /></Field>
            <Field label="方向"><AppSelect value={syncForm.direction} onChange={(v) => setSyncForm({ ...syncForm, direction: v })} ariaLabel="同步方向" options={Object.entries(SYNC_DIRECTIONS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="结果"><AppSelect value={syncForm.status} onChange={(v) => setSyncForm({ ...syncForm, status: v })} ariaLabel="同步结果" options={Object.entries(SYNC_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="摘要（必填）" wide><input className="phub-input" value={syncForm.summary} onChange={(e) => setSyncForm({ ...syncForm, summary: e.target.value })} placeholder="例如：从厂家 PM 系统拉取里程碑与交付物状态" /></Field>
            <Field label="差异 / 明细" wide><textarea className="phub-input phub-textarea" rows={3} value={syncForm.detail} onChange={(e) => setSyncForm({ ...syncForm, detail: e.target.value })} placeholder="记录差异点与已通知的更正动作" /></Field>
          </div>
        </PhubModal>
      ) : null}
      {tokenForm ? (
        <PhubModal title="新建项目 API 令牌" busy={Boolean(busy)} onClose={() => setTokenForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setTokenForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void createToken()}>创建令牌</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="令牌名称（可选）" wide><input className="phub-input" value={tokenForm.label} onChange={(e) => setTokenForm({ ...tokenForm, label: e.target.value })} placeholder="例如：容器智能体-交付脚本" /></Field>
            <Field label="项目角色（必选）" hint="令牌只能在该项目里按此角色行事">
              <AppSelect value={tokenForm.role} onChange={(v) => setTokenForm({ ...tokenForm, role: v, companyId: (PROJECT_ROLES.find((r) => r.id === v)?.group === "vendor") ? (tokenForm.companyId || vendors[0]?.id || "") : "" })} ariaLabel="令牌角色" options={PROJECT_ROLES.map((r) => ({ value: r.id, label: r.label }))} />
            </Field>
            {PROJECT_ROLES.find((r) => r.id === tokenForm.role)?.group === "vendor" ? (
              <Field label="绑定厂家单位（必选）"><AppSelect value={tokenForm.companyId} onChange={(v) => setTokenForm({ ...tokenForm, companyId: v })} ariaLabel="绑定厂家" options={vendors.map((c) => ({ value: c.id, label: c.name }))} /></Field>
            ) : null}
            <Field label="到期时间" hint="到期后令牌自动失效（按 401 处理）">
              <AppSelect value={tokenForm.expiresInDays} onChange={(v) => setTokenForm({ ...tokenForm, expiresInDays: v })} ariaLabel="令牌有效期" options={[{ value: "0", label: "永不过期" }, { value: "7", label: "7 天" }, { value: "30", label: "30 天" }, { value: "90", label: "90 天" }]} />
            </Field>
            <Field label="权限模板" hint="先选一套模板，再按需勾选/取消具体接口权限" wide>
              <AppSelect value={tokenForm.template} onChange={applyTokenTemplate} ariaLabel="权限模板" options={[...API_TOKEN_TEMPLATES.map((t) => ({ value: t.id, label: t.label })), { value: "custom", label: "自定义" }]} />
            </Field>
            <div className="phub-scope-grid" role="group" aria-label="接口权限">
              {PROJECT_API_SCOPES.map((scope) => (
                <label key={scope.id} className="phub-check phub-scope-item" title={scope.desc}>
                  <input type="checkbox" checked={tokenForm.scopes.includes(scope.id)} onChange={() => toggleTokenScope(scope.id)} />
                  <span><b>{scope.label}</b><small>{scope.desc}</small></span>
                </label>
              ))}
            </div>
          </div>
        </PhubModal>
      ) : null}

      {issuedToken ? (
        <PhubModal title="令牌已创建（只显示这一次）" busy={false} onClose={() => setIssuedToken(null)} footer={<button type="button" className="primary-setting" onClick={() => setIssuedToken(null)}>我已保存</button>}>
          <p className="phub-muted">请立即复制并妥善保存令牌「{issuedToken.label}」；关闭后无法再次查看，只能吊销后重新创建。</p>
          <div className="phub-token-box"><code>{issuedToken.token}</code><button type="button" className="secondary-setting" onClick={() => { void navigator.clipboard?.writeText(issuedToken.token); }}><Copy size={12} />复制</button></div>
        </PhubModal>
      ) : null}

    </div>
  );
}
