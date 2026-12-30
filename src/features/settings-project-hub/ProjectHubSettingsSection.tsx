/** 设置页 ·「项目协同」（12-29）：甲方多厂家项目总控可视化工作台。
 *
 * 数据面：主进程 projecthub 域（团队模式共享 <hubRoot>/project-hub；按项目角色/厂家裁剪快照）。
 * 界面：项目切换 + 总览仪表盘 + 提交审核看板 + 计划与交付 + 会议/决议/待办 + 记忆治理 + 项目设置。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Briefcase, CheckCircle2, FolderPlus, History, LoaderCircle, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import type { ProjectHubSnapshot } from "../../lib/project-hub.mjs";
import { PROJECT_ROLES, PROJECT_STATUS_LABELS, projectAccessOf } from "../../lib/project-hub.mjs";
import { SettingsPageHero } from "../../components/SettingsPageHero";
import { AppSelect } from "../../components/AppSelect";
import { ToggleSwitch } from "../../components/SettingsWidgets";
import { DashboardPanel } from "./Dashboard";
import { DevRecordsPanel } from "./DevRecordsPanel";
import { KnowledgePanel } from "./KnowledgePanel";
import { MeetingsPanel } from "./MeetingsPanel";
import { MyBoardPanel } from "./MyBoardPanel";
import { PlanPanel } from "./PlanPanel";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { ProjectHubUsageGuide } from "./ProjectHubUsageGuide";
import { SubmissionsPanel } from "./SubmissionsPanel";
import { Field, PhubBadge, PhubModal } from "./PhubUi";
import { PROJECT_TABS, visibleTabsFor, type TabsId } from "./tabs";
import type { OpResult, RunAction } from "./types";

export type ProjectHubSettingsSectionProps = {
  onNotice?: (message: string) => void;
  openAppConfirm?: (title: string, message: string, confirmLabel?: string) => Promise<boolean>;
  /** 联动入口：跳到「登录与团队」设置页。 */
  onOpenTeamPage?: () => void;
  /** 12-30：个人看板独立入口模式（设置 → 个人看板 / 侧栏「个人看板」）——
   *  只渲染个人项目可视化看板（项目选择 + 新建/示例 + MyBoardPanel），⛔ 不依赖登录 / 团队模式 / 项目协同开关。 */
  personalBoardOnly?: boolean;
};

/** 项目协同设置页主壳：加载快照、切换项目/页签、新建项目与载入示例；personalBoardOnly 时只出个人看板。 */
export function ProjectHubSettingsSection({ onNotice, openAppConfirm, onOpenTeamPage, personalBoardOnly = false }: ProjectHubSettingsSectionProps) {
  const [snap, setSnap] = useState<ProjectHubSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [busy, setBusy] = useState("");
  const [projectId, setProjectId] = useState("");
  const [tab, setTab] = useState<TabsId>("overview");
  const [projectForm, setProjectForm] = useState<{ name: string; code: string; clientCompanyId: string; startDate: string; targetDate: string; description: string; workspace: string } | null>(null);
  const [newClientName, setNewClientName] = useState("");
  const [formError, setFormError] = useState("");
  /* 12-29 用户令：项目协同页加详细弹窗使用说明（服务器部署 / 局域网用法）。 */
  const [guideOpen, setGuideOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = (await window.codex.projectHubState()) as ProjectHubSnapshot | { ok: false; error?: string };
      if ("ok" in data && data.ok && Array.isArray(data.projects)) {
        setSnap(data);
        setError("");
        setProjectId((cur) => (cur && data.projects.some((p) => p.id === cur) ? cur : data.projects[0]?.id ?? ""));
      } else {
        setError(String((data as { error?: string }).error ?? "读取项目协同数据失败"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  /* 12-29：主进程自动同步完成（或其它窗口同步）后广播 projecthub-sync ⇒ 本页自动刷新快照与日志。 */
  useEffect(() => {
    const off = window.codex?.onHarnessEvent?.((event) => {
      const ev = event as { type?: string } | null;
      if (ev?.type === "projecthub-sync") void refresh();
    });
    return () => { try { off?.(); } catch { /* 卸载竞态忽略 */ } };
  }, [refresh]);
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(""), 2600);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const run: RunAction = useCallback(async (promise, okMessage) => {
    setError("");
    if (okMessage) setBusy(okMessage);
    try {
      const res = (await promise) as OpResult;
      /* 失败也可能带回按角色裁剪的新快照（如同步失败后日志/状态已落盘）⇒ 先刷新再报错。 */
      if (res && res.state) {
        setSnap(res.state);
        setProjectId((cur) => (cur && res.state!.projects.some((p) => p.id === cur) ? cur : res.state!.projects[0]?.id ?? ""));
      }
      if (res && res.ok) {
        if (okMessage) { setFlash(okMessage); onNotice?.(okMessage); }
      } else {
        setError(String(res?.error ?? "操作失败"));
      }
      return res && typeof res === "object" ? res : { ok: false, error: "操作失败" };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      return { ok: false, error: message };
    } finally {
      setBusy("");
    }
  }, [onNotice]);

  const project = useMemo(() => snap?.projects.find((p) => p.id === projectId) ?? null, [snap, projectId]);
  const access = project && snap ? projectAccessOf(snap.actor, project) : null;
  const allowedTabs = visibleTabsFor(access);
  const allowedTabKey = allowedTabs.join(",");
  useEffect(() => {
    if (access && tab !== "overview" && !visibleTabsFor(access).includes(tab)) setTab("overview");
  }, [access, allowedTabKey, tab]);
  const tabItems = PROJECT_TABS.filter((t) => allowedTabs.includes(t.id));
  const roleHint = PROJECT_ROLES.find((r) => r.id === access?.role)?.hint ?? "";
  const isHubAdmin = snap?.actor.isHubAdmin === true;
  const companies = snap?.companies ?? [];
  const clientCompanies = companies.filter((c) => c.kind === "client");
  const otherCompanies = companies.filter((c) => c.kind !== "client");

  const openNewProject = () => {
    setFormError("");
    setNewClientName("");
    const nextNo = String((snap?.projects.length ?? 0) + 1).padStart(2, "0");
    setProjectForm({
      name: "", code: `PRJ-${nextNo}`, clientCompanyId: clientCompanies[0]?.id ?? "",
      startDate: new Date().toISOString().slice(0, 10),
      targetDate: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10), description: "", workspace: "",
    });
  };
  const createClientCompany = async () => {
    const name = newClientName.trim();
    if (!name || busy) return;
    const res = await run(window.codex.projectHubSaveCompany({ name, kind: "client" }), `已创建甲方单位「${name}」`);
    if (!res.ok) return;
    const id = String(res.result?.id ?? "");
    if (id) setProjectForm((cur) => (cur ? { ...cur, clientCompanyId: id } : cur));
  };
  const saveNewProject = async () => {
    if (!projectForm || busy) return;
    setFormError("");
    if (!projectForm.name.trim()) { setFormError("请填写项目名称"); return; }
    if (!projectForm.clientCompanyId) { setFormError("请选择甲方单位（可先在下方新建）"); return; }
    const res = await run(window.codex.projectHubSaveProject({ ...projectForm, workspace: projectForm.workspace.trim() || undefined }), "项目已创建");
    if (!res.ok) { setFormError(res.error || "创建失败"); return; }
    const id = String(res.result?.id ?? "");
    if (id) { setProjectId(id); setTab("overview"); }
    setProjectForm(null);
  };
  const createDemo = async () => {
    const res = await run(window.codex.projectHubCreateDemo(), "已载入示例项目（三家厂家 / 各状态提交 / 会议决议 / 风险 / 记忆冲突）");
    if (res.ok) {
      const id = String(res.result?.id ?? "");
      if (id) { setProjectId(id); setTab("overview"); }
    }
  };

  /* 12-30：载入示例带示例 Git 仓库/时间线，对应提供「退出示例」清掉全部示例项目（不影响用户自己的项目）。 */
  const hasDemo = (snap?.projects ?? []).some((p) => p.demo === true || (String(p.code).startsWith("DEMO-") && String(p.name).includes("（示例）")));
  const exitDemo = async () => {
    if (busy) return;
    const ok = openAppConfirm ? await openAppConfirm("退出示例", "将删除所有示例项目（DEMO-*）及其示例 Git 仓库、开发记录与时间线数据；你自己的项目不受影响。", "退出示例") : true;
    if (!ok) return;
    await run(window.codex.projectHubExitDemo(), "已退出示例（示例项目与数据已清除）");
  };
  const enabled = snap?.enabled === true;
  /* 12-29 用户令：团队项目开关必须先开通团队模式才能开启（个人模式置灰不可点）。 */
  const teamReady = snap?.hubMode === "team";
  const toggleEnabled = async (next: boolean) => {
    if (busy || (next && !teamReady)) return;
    await run(window.codex.projectHubSetEnabled(next), next ? "项目协同已开启：智能体现在会拿到项目上下文与协作工具" : "项目协同已关闭：不再影响正常对话");
  };

  return (
    <section className="settings-section stack settings-exp-page phub-page" data-testid={personalBoardOnly ? "personal-board-settings" : "project-hub-settings"}>
      {personalBoardOnly ? (
        <>
          <SettingsPageHero
            icon={<History size={20} />}
            title="个人看板"
            subtitle="个人项目可视化看板：按项目把 Git 提交与开发时间线合并为统一时间线——按天 / 按开发者汇总，突出需代码审查的提交或变更；未关联 Git 仓库时只展示开发时间线并提示「暂无 Git 提交记录」。免登录、不依赖团队模式与项目协同开关。"
            hint={project ? `${project.code} · ${project.name}` : (snap ? `${snap.projects.length} 个项目` : undefined)}
          />
          {flash ? <div className="phub-flash" role="status"><CheckCircle2 size={13} /><span>{flash}</span><button type="button" className="phub-icon-btn" title="关闭" onClick={() => setFlash("")}><X size={12} /></button></div> : null}
          {error ? <div className="phub-error is-standalone" role="alert"><span>{error}</span><button type="button" className="phub-icon-btn" title="关闭" onClick={() => setError("")}><X size={12} /></button></div> : null}
          {loading && !snap ? (
            <div className="phub-loading"><LoaderCircle size={15} className="spin" />正在读取个人看板数据…</div>
          ) : !snap ? null : snap.projects.length === 0 ? (
            <div className="phub-empty-hero">
              <div className="phub-empty-icon"><Briefcase size={24} /></div>
              <h3>个人看板 · 还没有项目</h3>
              <p>个人看板按项目展示 Git 提交与开发时间线（按天 / 开发者汇总、需审查高亮、AI 经 project_timeline 持续维护）。新建一个项目并在看板里关联本地 Git 仓库，或先载入示例项目看看效果。</p>
              {isHubAdmin ? (
                <div className="phub-empty-actions">
                  <button type="button" className="primary-setting" disabled={Boolean(busy)} onClick={openNewProject}><FolderPlus size={14} />新建项目</button>
                  <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => void createDemo()}><Sparkles size={14} />载入示例项目</button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div className="phub-topbar">
                <div className="phub-topbar-left">
                  <span className="phub-project-picker">
                    <AppSelect value={projectId} onChange={(value) => setProjectId(value)} ariaLabel="切换项目" options={snap.projects.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} />
                  </span>
                  {project ? <PhubBadge tone={project.status === "active" ? "green" : "amber"}>{PROJECT_STATUS_LABELS[project.status] ?? project.status}</PhubBadge> : null}
                  <span className="phub-role-chip">个人看板 · 免登录可用</span>
                </div>
                <div className="phub-topbar-right">
                  {isHubAdmin ? <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => void createDemo()}><Sparkles size={13} />载入示例项目</button> : null}
                  {hasDemo ? <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => void exitDemo()}>退出示例</button> : null}
                  {isHubAdmin ? <button type="button" className="primary-setting" disabled={Boolean(busy)} onClick={openNewProject}><Plus size={13} />新建项目</button> : null}
                  <button type="button" className="secondary-setting" disabled={loading} onClick={() => void refresh()} title="刷新数据"><RefreshCw size={13} />刷新</button>
                </div>
              </div>
              {project ? <MyBoardPanel snapshot={snap} projectId={projectId} run={run} busy={busy} /> : null}
            </>
          )}
        </>
      ) : (
        <>
      <SettingsPageHero
        icon={<Briefcase size={20} />}
        title="项目协同"
        subtitle="甲方多厂家项目总控：参与单位/子系统、提交审核与变更、会议决议与待办、三作用域记忆治理、外部 PM 系统对账，一页可视化管理。"
        hint={snap ? `${snap.projects.length} 个项目 · ${snap.actor.mode === "team" ? `团队 · ${access?.roleLabel ?? snap.actor.name}` : "个人模式"}` : undefined}
      />

      {flash ? <div className="phub-flash" role="status"><CheckCircle2 size={13} /><span>{flash}</span><button type="button" className="phub-icon-btn" title="关闭" onClick={() => setFlash("")}><X size={12} /></button></div> : null}
      {error ? <div className="phub-error is-standalone" role="alert"><span>{error}</span><button type="button" className="phub-icon-btn" title="关闭" onClick={() => setError("")}><X size={12} /></button></div> : null}

      {snap ? (
        <div className="phub-enable-bar">
          <div className="phub-enable-info">
            <strong>项目协同开关</strong>
            <small>{!teamReady ? "需先开通团队模式才能开启（当前为个人模式）" : enabled ? "已开启：项目上下文/工具、审批收件箱与外部 PM 自动同步生效" : "默认关闭：不影响正常对话；需要时再打开"}</small>
          </div>
          <div className="phub-enable-actions">
            <button type="button" className="secondary-setting phub-guide-trigger" onClick={() => setGuideOpen(true)}><BookOpen size={13} />使用说明</button>
            <ToggleSwitch
            checked={enabled}
            disabled={Boolean(busy) || !snap.actor.isHubAdmin || !teamReady}
            label="项目协同开关"
            title={!teamReady
              ? "需先到「登录与团队」开通团队模式，才能开启项目协同开关"
              : !snap.actor.isHubAdmin
                ? "只有系统管理员可以开关项目协同"
                : enabled ? "关闭后不再向智能体注入项目上下文与工具" : "开启后项目协同参与智能体协作与审批通知"}
            onChange={(next) => void toggleEnabled(next)}
            />
          </div>
        </div>
      ) : null}

      {snap && !enabled ? (
        <div className="phub-disabled-hero">
          <div className="phub-empty-icon"><Briefcase size={24} /></div>
          <h3>团队协作部分未开启</h3>
          <p>{!teamReady
            ? "个人看板是个人能力：不需要登录、团队模式或项目协同开关 —— 从侧栏「个人看板」入口（或左栏 设置 → 团队与项目 → 个人看板）直接进入即可新建项目、关联本地 Git 仓库并使用；AI 也能经 project_timeline 维护时间轴。提交审核 / 会议与决议 / 记忆治理 / 团队项目同步等团队协作能力，需先到「登录与团队」开通团队模式，再回来打开右上角项目协同开关。"
            : `团队协作默认关闭，避免影响正常对话：关闭期间智能体不会收到团队项目上下文与其它 project_* 工具，收件箱不产生提交审批通知，外部 PM 自动同步暂停；个人看板（含 project_timeline）不受影响，可从侧栏「个人看板」入口使用。${snap.actor.isHubAdmin ? "需要甲方/多厂家协作时，在右上角打开开关即可启用。" : "需要甲方/多厂家协作时，请系统管理员在右上角打开开关。"}`}</p>
          <div className="phub-team-link">
            <b>与团队模式联动</b>
            <p>
              {snap.hubMode === "team"
                ? `当前为团队模式（${snap.teamMode === "isolated" ? "用户名独立文件 · 每个成员独立运行时/容器" : "共享智能体"}）：项目主数据落在团队共享目录，成员绑定 Hub 登录账号后按项目角色（甲方负责人/评审人、厂家项目经理/成员、观察员）裁剪页签与数据；开关只有系统管理员可以修改。多人多厂家项目协作推荐使用「用户名独立文件」工作方式。`
                : "当前为个人模式：个人看板可直接从侧栏「个人看板」入口使用，无需登录与团队模式；需要团队协作时再开通团队模式（推荐选「用户名独立文件」以支持多人/独立容器协作），开通后回来打开项目协同开关即可。"}
            </p>
            {onOpenTeamPage ? <button type="button" className="secondary-setting" onClick={onOpenTeamPage}>去「登录与团队」开通团队模式</button> : null}
            <button type="button" className="phub-link-btn" onClick={() => setGuideOpen(true)}>查看详细使用说明（服务器部署 / 局域网用法）</button>
            {hasDemo ? (
              <div className="phub-disabled-actions">
                <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => void exitDemo()}>退出示例</button>
                <span className="phub-muted">清除示例项目（DEMO-*）及其示例 Git 仓库、开发记录与时间线；你自己的项目不受影响。</span>
              </div>
            ) : null}
            <p className="phub-muted">开启团队协作后页签栏会包含「<b>个人看板</b> / 提交审核 / 会议与决议 / 开发记录 / 记忆治理」等；个人看板另有独立入口（侧栏「个人看板」）。</p>
          </div>
        </div>
      ) : null}

      {enabled ? <div className="phub-topbar">
        <div className="phub-topbar-left">
          {snap && snap.projects.length > 0 ? (
            <>
              <span className="phub-project-picker">
                <AppSelect
                  value={projectId}
                  onChange={(value) => {
                    setProjectId(value);
                    /* 12-30 个人看板：切换项目后就地按新项目刷新看板数据（其余页签维持先回总览的旧行为）。 */
                    if (tab !== "myboard") setTab("overview");
                  }}
                  ariaLabel="切换项目"
                  options={snap.projects.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                />
              </span>
              {project ? <PhubBadge tone={project.status === "active" ? "green" : "amber"}>{PROJECT_STATUS_LABELS[project.status] ?? project.status}</PhubBadge> : null}
              {access ? <span className="phub-role-chip" title={access.roleLabel}>我的角色：{access.roleLabel}{access.isAdmin ? " · 系统管理员" : ""}</span> : null}
            </>
          ) : <span className="phub-muted">还没有项目</span>}
        </div>
        <div className="phub-topbar-right">
          {isHubAdmin ? <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => void createDemo()}><Sparkles size={13} />载入示例项目</button> : null}
          {hasDemo ? <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => void exitDemo()}>退出示例</button> : null}
          {isHubAdmin ? <button type="button" className="primary-setting" disabled={Boolean(busy)} onClick={openNewProject}><Plus size={13} />新建项目</button> : null}
          <button type="button" className="secondary-setting" disabled={loading} onClick={() => void refresh()} title="刷新数据"><RefreshCw size={13} />刷新</button>
        </div>
      </div> : null}

      {enabled && project && access ? (
        <p className="phub-access-note">
          <b>当前可见范围</b>：{access.roleLabel}{roleHint ? ` — ${roleHint}` : ""}
          {access.isVendor ? "；已按本厂家裁剪：仅本厂家子系统/交付物/提交/风险/待办与私有记忆，别家私有内容不可见" : ""}
          {!allowedTabs.includes("settings") ? "；项目设置与成员/令牌等管理由甲方负责人维护，已对你隐藏" : ""}。
        </p>
      ) : null}

      {enabled && snap && snap.hubMode === "team" ? (
        <p className="phub-mode-note">
          团队模式（{snap.teamMode === "isolated" ? "用户名独立文件 · 独立运行时/容器" : "共享智能体"}）：项目主数据共享、界面与数据按项目角色与厂家裁剪（{snap.actor.name}{snap.actor.isHubAdmin ? " · 管理员" : ""}）；项目主档/提交/会议按当前登录身份判定权限。
          {snap.storePath ? <> 数据文件：<code>{snap.storePath}</code></> : null}
          {onOpenTeamPage ? <button type="button" className="phub-link-btn" onClick={onOpenTeamPage}>登录与团队</button> : null}
        </p>
      ) : null}

      {!enabled ? null : loading && !snap ? (
        <div className="phub-loading"><LoaderCircle size={15} className="spin" />正在读取项目协同数据…</div>
      ) : !snap ? null : snap.projects.length === 0 ? (
        <div className="phub-empty-hero">
          <div className="phub-empty-icon"><Briefcase size={24} /></div>
          <h3>还没有项目</h3>
          <p>先新增甲方/厂家单位，再建一个甲方项目，把厂家系统与成员拉进来。<br />想先看效果，可以直接载入示例项目：智慧园区一体化平台（甲方的城投集团 + 三家厂家、各状态提交、会议决议、风险、记忆冲突与外部系统同步记录）。</p>
          {isHubAdmin ? (
            <div className="phub-empty-actions">
              <button type="button" className="primary-setting" disabled={Boolean(busy)} onClick={openNewProject}><FolderPlus size={14} />新建项目</button>
              <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => void createDemo()}><Sparkles size={14} />载入示例项目</button>
            </div>
          ) : (
            <p className="phub-muted">团队模式下项目由系统管理员创建；被加入项目后可按项目角色查看与操作对应内容。</p>
          )}
          <div className="phub-empty-tips">
            <span><b>谁提交了什么</b>：提交带编号/版本/作者/历史</span>
            <span><b>待审核 → 审核中 → 通过/退回 → 入基线</b>：状态机与评审意见留痕</span>
            <span><b>会议 → 决议 → 待办</b>：发布纪要自动确认决议并写主档</span>
            <span><b>记忆隔离</b>：甲方主档 / 厂家私有 / 接口共享区</span>
          </div>
        </div>
      ) : (
        <>
          <div className="phub-tabs" role="tablist" aria-label="项目协同页签" data-count={tabItems.length}>
            {tabItems.map((item) => (
              <button type="button" key={item.id} role="tab" aria-selected={tab === item.id} className={`phub-tab${tab === item.id ? " active" : ""}`} title={item.hint} onClick={() => setTab(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          {tab === "overview" ? <DashboardPanel snapshot={snap} projectId={projectId} onNavigate={setTab} /> : null}
          {tab === "myboard" ? <MyBoardPanel snapshot={snap} projectId={projectId} run={run} busy={busy} /> : null}
          {tab === "submissions" ? <SubmissionsPanel snapshot={snap} projectId={projectId} run={run} busy={busy} /> : null}
          {tab === "plan" ? <PlanPanel snapshot={snap} projectId={projectId} run={run} busy={busy} openAppConfirm={openAppConfirm} /> : null}
          {tab === "meetings" ? <MeetingsPanel snapshot={snap} projectId={projectId} run={run} busy={busy} openAppConfirm={openAppConfirm} /> : null}
          {tab === "devrecords" ? <DevRecordsPanel snapshot={snap} projectId={projectId} run={run} busy={busy} /> : null}
          {tab === "knowledge" ? <KnowledgePanel snapshot={snap} projectId={projectId} run={run} busy={busy} openAppConfirm={openAppConfirm} /> : null}
          {tab === "settings" && allowedTabs.includes("settings") ? <ProjectSettingsPanel snapshot={snap} projectId={projectId} run={run} busy={busy} openAppConfirm={openAppConfirm} /> : null}
        </>
      )}

      {guideOpen ? <ProjectHubUsageGuide onClose={() => setGuideOpen(false)} /> : null}

        </>
      )}

      {projectForm ? (
        <PhubModal
          title="新建项目"
          busy={Boolean(busy)}
          onClose={() => setProjectForm(null)}
          footer={(
            <>
              <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => setProjectForm(null)}>取消</button>
              <button type="button" className="primary-setting" disabled={Boolean(busy)} onClick={() => void saveNewProject()}><FolderPlus size={13} />创建项目</button>
            </>
          )}
        >
          {formError ? <div className="phub-error">{formError}</div> : null}
          <div className="phub-form-grid">
            <Field label="项目名称（必填）" wide><input className="phub-input" value={projectForm.name} onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })} placeholder="例如：智慧园区一体化平台建设" /></Field>
            <Field label="项目编号（必填）"><input className="phub-input" value={projectForm.code} onChange={(e) => setProjectForm({ ...projectForm, code: e.target.value })} /></Field>
            <Field label="甲方单位（必填）">
              <AppSelect value={projectForm.clientCompanyId} onChange={(v) => setProjectForm({ ...projectForm, clientCompanyId: v })} ariaLabel="甲方单位" options={clientCompanies.length ? clientCompanies.map((c) => ({ value: c.id, label: c.name })) : [{ value: "", label: "还没有甲方单位，请先在下方新建" }]} />
            </Field>
            <Field label="开始日期"><input type="date" className="phub-input" value={projectForm.startDate} onChange={(e) => setProjectForm({ ...projectForm, startDate: e.target.value })} /></Field>
            <Field label="目标完成日期"><input type="date" className="phub-input" value={projectForm.targetDate} onChange={(e) => setProjectForm({ ...projectForm, targetDate: e.target.value })} /></Field>
            <Field label="项目说明" wide><textarea className="phub-input phub-textarea" rows={3} value={projectForm.description} onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })} placeholder="项目范围、交付边界与参与厂家说明" /></Field>
            <Field label="项目工作区目录（可选）" wide hint="留空自动使用项目默认工作区；填写必须是绝对路径。项目文件与提交文件落在这里的 .codex-harness/project/ 下。">
              <input className="phub-input" value={projectForm.workspace} onChange={(e) => setProjectForm({ ...projectForm, workspace: e.target.value })} placeholder="例如 D://Projects//智慧园区（留空用默认目录）" />
            </Field>
          </div>
          <div className="phub-inline-create">
            <span>还没有甲方单位？</span>
            <input className="phub-input" value={newClientName} onChange={(e) => setNewClientName(e.target.value)} placeholder="输入甲方单位名称" />
            <button type="button" className="secondary-setting" disabled={Boolean(busy) || !newClientName.trim()} onClick={() => void createClientCompany()}><Plus size={12} />新建甲方单位</button>
          </div>
          <p className="phub-form-note">创建人会自动登记为甲方项目负责人；创建后在「项目设置」里添加成员（绑定 Hub 账号决定权限）、厂家单位、子系统与外部 PM 系统映射。{otherCompanies.length ? ` 目前已有 ${otherCompanies.length} 个厂家/其他单位可复用。` : ""}</p>
        </PhubModal>
      ) : null}
    </section>
  );
}
