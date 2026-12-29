/** 项目总览仪表盘：健康度、里程碑时间线、子系统交付矩阵、待办/风险、最近动态。 */
import {
  AlertTriangle, ArrowRight, Briefcase, CalendarClock, CheckCircle2, CircleDot, Clock3, FileText, GitCommitHorizontal, Layers, ListChecks, Settings2, ShieldAlert, Users,
} from "lucide-react";
import type { ReactNode } from "react";
import type { ProjectHubSnapshot } from "../../lib/project-hub.mjs";
import { projectAccessOf, projectMetrics, subsystemMatrix } from "../../lib/project-hub.mjs";
import { PhubBadge, PhubBar, PhubEmpty } from "./PhubUi";
import {
  authorityTone, companyName, dateMs, fmtDateTime, isOverdue, LABELS, severityTone, subsystemTone,
} from "./format";
import type { TabsId } from "./tabs";

/** 总览面板（只读指标 + 快捷跳转各业务页签）。 */
export function DashboardPanel({ snapshot, projectId, onNavigate }: {
  snapshot: ProjectHubSnapshot;
  projectId: string;
  onNavigate: (tab: TabsId) => void;
}) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  if (!project) return <PhubEmpty title="请选择或创建一个项目" hint="总览会在选中项目后显示交付进度、提交审核与会议决议情况。" />;
  const subs = snapshot.submissions.filter((s) => s.projectId === project.id);
  const acts = snapshot.actions.filter((a) => a.projectId === project.id);
  const decs = snapshot.decisions.filter((d) => d.projectId === project.id);
  const risks = snapshot.risks.filter((r) => r.projectId === project.id);
  const meets = snapshot.meetings.filter((m) => m.projectId === project.id);
  const dels = project.deliverables;
  const access = projectAccessOf(snapshot.actor, project);
  const metrics = projectMetrics(project, snapshot.submissions, snapshot.actions, snapshot.decisions, snapshot.risks, snapshot.meetings, dels);
  const matrixAll = subsystemMatrix(project, snapshot.submissions, snapshot.actions, snapshot.risks, dels);
  /* 厂家视角只看本厂家子系统矩阵（快照已按本厂家裁剪交付物/提交/风险）。 */
  const matrix = access?.isVendor
    ? matrixAll.filter((row) => project.subsystems.some((sys) => sys.id === row.id && sys.vendorCompanyId === access.companyId))
    : matrixAll;
  const knowledge = snapshot.knowledge.filter((k) => k.projectId === project.id);
  const conflicts = knowledge.filter((k) => k.conflictOf && k.authority !== "superseded").length;
  const activity = snapshot.activity.filter((a) => a.projectId === project.id).slice(-12).reverse();

  const startMs = dateMs(project.startDate) || Math.min(...project.milestones.map((m) => dateMs(m.dueDate)).filter(Boolean), Date.now());
  const targetMs = dateMs(project.targetDate) || Math.max(...project.milestones.map((m) => dateMs(m.dueDate)).filter(Boolean), startMs + 86400000 * 30);
  const span = Math.max(86400000, targetMs - startMs);
  const milestones = [...project.milestones].sort((a, b) => dateMs(a.dueDate) - dateMs(b.dueDate));
  const isBlank = milestones.length === 0 && matrix.length === 0 && subs.length === 0
    && meets.length === 0 && risks.length === 0 && knowledge.length === 0 && dels.length === 0;
  const upcoming = [
    ...acts.filter((a) => ["open", "in_progress"].includes(a.status)).map((a) => ({ id: `a-${a.id}`, title: `${a.code} ${a.title}`, owner: a.ownerName || "未指派", date: a.dueDate, kind: "待办", tone: isOverdue(a.dueDate) ? "red" : "amber" })),
    ...meets.filter((m) => ["planned", "in_progress", "minutes_pending"].includes(m.status)).map((m) => ({ id: `m-${m.id}`, title: `${m.code} ${m.title}`, owner: m.organizerName || "—", date: m.startsAt, kind: m.status === "minutes_pending" ? "纪要待确认" : "会议", tone: m.status === "minutes_pending" ? "amber" : "cyan" })),
  ].slice(0, 8);

  if (isBlank) {
    const canOpenSettings = Boolean(access && (access.canManageProject || access.role === "vendor_pm"));
    const steps: Array<{ icon: ReactNode; title: string; desc: string; tab: TabsId; cta: string }> = [
      canOpenSettings
        ? { icon: <Settings2 size={15} />, title: "1 · 项目设置", desc: "添加参与单位、成员与项目角色、子系统（厂家承接范围）；需要时可在项目设置里接入外部 PM 系统。", tab: "settings", cta: access?.role === "vendor_pm" ? "去维护本厂家子系统" : "去项目设置" }
        : { icon: <Settings2 size={15} />, title: "1 · 项目配置", desc: "参与单位、成员与权限、子系统由甲方项目负责人配置；你被加入项目后按项目角色看到对应页签与数据。", tab: "overview", cta: "" },
      { icon: <CalendarClock size={15} />, title: "2 · 计划与交付", desc: access?.isVendor ? "查看本厂家子系统相关的里程碑、交付物与风险；需要时登记风险或更新状态。" : "建立里程碑与交付物（含验收标准），登记风险与责任人，总览会按时间线展示。", tab: "plan", cta: "打开计划与交付" },
      { icon: <FileText size={15} />, title: "3 · 提交审核", desc: access?.isObserver ? "只读查看提交记录；当前角色不可新建或评审提交。" : "厂家提交交付物 → 待审核 → 审核中 → 通过/退回 → 入基线，每次提交带编号、版本与流转历史。", tab: "submissions", cta: "打开提交看板" },
      { icon: <GitCommitHorizontal size={15} />, title: "4 · 会议与记忆", desc: "发布会议纪要自动确认决议并写入甲方主档；主档 / 厂家私有 / 接口共享三作用域记忆避免口径冲突。", tab: "meetings", cta: "会议与决议" },
    ];
    return (
      <div className="phub-onboard">
        <div className="phub-onboard-head">
          <div className="phub-empty-icon"><Briefcase size={22} /></div>
          <div>
            <h3>{project.code} · {project.name} 还没有开始搭建</h3>
            <p>按下面 4 步补全项目主档，数据会自动汇总到总览；想先看完整效果，也可以载入示例项目对比。</p>
          </div>
        </div>
        <div className="phub-onboard-steps">
          {steps.map((step) => (
            <section className="phub-onboard-step" key={step.title}>
              <div className="phub-onboard-step-head">
                <span className="phub-onboard-step-icon">{step.icon}</span>
                <strong>{step.title}</strong>
              </div>
              <p>{step.desc}</p>
              {step.cta ? <button type="button" className="phub-mini-btn" onClick={() => onNavigate(step.tab)}>{step.cta}<ArrowRight size={11} /></button> : null}
            </section>
          ))}
        </div>
        <p className="phub-onboard-note">
          智能体协作：打开项目协同开关后，默认 Codex 与 CLI 智能体在项目工作区内会自动获得项目上下文与 project_* 工具；工作伙伴群可在群设置里绑定本项目。
          {access?.isVendor ? " 当前为厂家视角：仅本厂家子系统、交付物、提交、风险/待办与私有记忆可见。" : ""}
        </p>
      </div>
    );
  }

  return (
    <div className="phub-dashboard">
      <div className="phub-kpi-grid">
        <div className="phub-kpi is-primary">
          <div className="phub-kpi-head"><span>整体交付进度</span><Layers size={15} /></div>
          <strong className="phub-kpi-num">{metrics.progressPct}<small>%</small></strong>
          <PhubBar value={metrics.progressPct} tone={metrics.progressPct >= 70 ? "green" : "accent"} />
          <small>交付物 {metrics.deliverableProgress}% · 提交 {metrics.submissionProgress}%</small>
        </div>
        <button type="button" className="phub-kpi" onClick={() => onNavigate("submissions")}>
          <div className="phub-kpi-head"><span>待审核提交</span><CircleDot size={15} /></div>
          <strong className="phub-kpi-num">{metrics.pendingReview}<small> 条</small></strong>
          <small>已通过 {metrics.statusCounts.approved ?? 0} · 已退回 {metrics.returned} · 已入基线 {metrics.baselined}</small>
        </button>
        <button type="button" className="phub-kpi" onClick={() => onNavigate("meetings")}>
          <div className="phub-kpi-head"><span>待确认决议</span><GitCommitHorizontal size={15} /></div>
          <strong className="phub-kpi-num">{metrics.pendingDecisions}<small> 条</small></strong>
          <small>已确认 {metrics.confirmedDecisions} · 待确认纪要 {metrics.minutesPending} 场</small>
        </button>
        <button type="button" className="phub-kpi" onClick={() => onNavigate("meetings")}>
          <div className="phub-kpi-head"><span>待办 / 逾期</span><ListChecks size={15} /></div>
          <strong className="phub-kpi-num">{metrics.openActions}<small> 项</small></strong>
          <small className={metrics.overdueActions ? "is-danger" : ""}>{metrics.overdueActions ? `⚠ 逾期 ${metrics.overdueActions} 项` : `已完成 ${metrics.doneActions} 项`}</small>
        </button>
        <button type="button" className="phub-kpi" onClick={() => onNavigate("plan")}>
          <div className="phub-kpi-head"><span>风险与问题</span><ShieldAlert size={15} /></div>
          <strong className="phub-kpi-num">{metrics.openRisks}<small> 项</small></strong>
          <small className={metrics.criticalRisks ? "is-danger" : ""}>{metrics.criticalRisks ? `⚠ 高/严重 ${metrics.criticalRisks} 项` : "无高等级未关闭风险"}</small>
        </button>
        <button type="button" className="phub-kpi" onClick={() => onNavigate("knowledge")}>
          <div className="phub-kpi-head"><span>项目记忆</span><Users size={15} /></div>
          <strong className="phub-kpi-num">{knowledge.length}<small> 条</small></strong>
          <small className={conflicts ? "is-danger" : ""}>{conflicts ? `⚠ 同名口径冲突 ${conflicts} 条` : `主档 ${knowledge.filter((k) => k.scope === "master").length} · 接口 ${knowledge.filter((k) => k.scope === "interface").length}`}</small>
        </button>
      </div>

      <div className="phub-dash-two">
        <section className="phub-card">
          <div className="phub-card-head">
            <CalendarClock size={15} /><strong>里程碑时间线</strong>
            <span className="phub-head-meta">{project.startDate || "—"} → {project.targetDate || "—"}</span>
          </div>
          {milestones.length === 0 ? (
            <PhubEmpty title="还没有里程碑" hint="到「计划与交付」页签添加里程碑与交付物后，这里会按时间轴展示。" action={<button type="button" className="secondary-setting" onClick={() => onNavigate("plan")}>去添加</button>} />
          ) : (
            <div className="phub-gantt">
              {milestones.map((ms) => {
                const due = dateMs(ms.dueDate);
                const pct = due ? Math.max(3, Math.min(100, ((due - startMs) / span) * 100)) : 0;
                return (
                  <div className="phub-gantt-row" key={ms.id}>
                    <div className="phub-gantt-label">
                      <strong title={ms.name}>{ms.name}</strong>
                      <small>{ms.subsystemId ? "子系统" : "整体"} · {ms.dueDate || "未定日期"}</small>
                    </div>
                    <div className="phub-gantt-track">
                      <div className={`phub-gantt-bar is-${ms.status}`} style={{ width: `${pct}%` }} />
                      <span className={`phub-gantt-dot is-${ms.status}`} style={{ left: `${pct}%` }} title={ms.name} />
                    </div>
                    <PhubBadge tone={ms.status === "done" ? "green" : ms.status === "blocked" ? "red" : ms.status === "in_progress" ? "accent" : "neutral"}>{LABELS.subsystemStatus[ms.status] ?? ms.status}</PhubBadge>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="phub-card">
          <div className="phub-card-head">
            <Layers size={15} /><strong>{access?.isVendor ? "本厂家子系统交付矩阵" : "子系统交付矩阵"}</strong>
            <span className="phub-head-meta">{matrix.length} 个子系统</span>
          </div>
          {matrix.length === 0 ? (
            <PhubEmpty title="还没有子系统" hint="在「项目设置」里为每个厂家/子系统建档，才能按厂家汇总交付与待审情况。" action={<button type="button" className="secondary-setting" onClick={() => onNavigate("settings")}>去添加</button>} />
          ) : (
            <div className="phub-matrix">
              {matrix.map((sys) => (
                <div className={`phub-matrix-row${sys.needsAttention ? " is-warn" : ""}`} key={sys.id}>
                  <div className="phub-matrix-main">
                    <strong>{sys.name}{sys.code ? <em>{sys.code}</em> : null}</strong>
                    <small>{companyName(snapshot.companies, sys.vendorCompanyId)}{sys.ownerName ? ` · ${sys.ownerName}` : ""}</small>
                  </div>
                  <div className="phub-matrix-bar">
                    <PhubBar value={sys.progressPct} tone={sys.progressPct >= 70 ? "green" : "accent"} />
                    <span>{sys.progressPct}%</span>
                  </div>
                  <div className="phub-matrix-counts">
                    <PhubBadge tone={subsystemTone(sys.status)}>{LABELS.subsystemStatus[sys.status] ?? sys.status}</PhubBadge>
                    <span title="待审核提交">待审 {sys.pendingReview}</span>
                    <span title="已入基线提交">基线 {sys.baselined}</span>
                    <span title="已验收交付物/交付物总数">交付 {sys.acceptedDeliverables}/{sys.deliverablesTotal}</span>
                    {sys.openRisks > 0 ? <span className="is-danger">风险 {sys.openRisks}</span> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="phub-dash-three">
        <section className="phub-card">
          <div className="phub-card-head"><Clock3 size={15} /><strong>近期待办与会议</strong></div>
          {upcoming.length === 0 ? <PhubEmpty title="暂无待办或会议" hint="会议决议与待办会集中在这里跟踪，逾期会标红。" /> : (
            <div className="phub-agenda-list">
              {upcoming.map((item) => (
                <div className="phub-agenda-item" key={item.id}>
                  <PhubBadge tone={item.tone as "red" | "amber" | "cyan"}>{item.kind}</PhubBadge>
                  <div className="phub-agenda-main">
                    <strong title={item.title}>{item.title}</strong>
                    <small>{item.owner}{item.date ? ` · ${item.date}` : ""}{isOverdue(item.date) ? " · 已逾期" : ""}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="phub-card">
          <div className="phub-card-head"><AlertTriangle size={15} /><strong>风险与冲突</strong><span className="phub-head-meta">需关注</span></div>
          {risks.filter((r) => r.status !== "closed").length === 0 && conflicts === 0 ? <PhubEmpty title="没有未关闭风险或口径冲突" hint="风险登记与记忆冲突会汇总在这里。" /> : (
            <div className="phub-risk-list">
              {risks.filter((r) => r.status !== "closed").slice(0, 5).map((r) => (
                <div className="phub-risk-item" key={r.id}>
                  <PhubBadge tone={severityTone(r.severity)}>{LABELS.riskSeverity[r.severity] ?? r.severity}</PhubBadge>
                  <div><strong>{r.code} {r.title}</strong><small>{r.ownerName ? `负责人 ${r.ownerName}` : "未指派"}{r.dueDate ? ` · ${r.dueDate}` : ""}</small></div>
                </div>
              ))}
              {knowledge.filter((k) => k.conflictOf && k.authority !== "superseded").slice(0, 3).map((k) => (
                <div className="phub-risk-item is-conflict" key={k.id}>
                  <PhubBadge tone={authorityTone(k.authority)}>冲突</PhubBadge>
                  <div><strong>{k.code} {k.title}</strong><small>与既有条目口径不一致，待确认：{LABELS.knowledgeAuthority[k.authority] ?? k.authority}</small></div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="phub-card">
          <div className="phub-card-head"><GitCommitHorizontal size={15} /><strong>最近动态</strong></div>
          {activity.length === 0 ? <PhubEmpty title="还没有动态" hint="提交、审核、会议、决议与记忆变更都会按时间记录在这里。" /> : (
            <div className="phub-activity">
              {activity.map((a) => (
                <div className="phub-activity-row" key={a.id}>
                  <span className="phub-activity-dot" />
                  <div>
                    <p><b>{a.actorName || "系统"}</b> {a.summary}</p>
                    <small>{fmtDateTime(a.at)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="phub-quick-links">
        <button type="button" className="secondary-setting" onClick={() => onNavigate("submissions")}><CheckCircle2 size={13} />提交审核看板</button>
        <button type="button" className="secondary-setting" onClick={() => onNavigate("meetings")}><GitCommitHorizontal size={13} />会议 · 决议 · 待办</button>
        <button type="button" className="secondary-setting" onClick={() => onNavigate("knowledge")}><ShieldAlert size={13} />项目记忆治理</button>
        <button type="button" className="secondary-setting" onClick={() => onNavigate("settings")}><Users size={13} />成员与权限</button>
      </div>
    </div>
  );
}
