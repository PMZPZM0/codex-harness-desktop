/** 计划与交付：里程碑、交付物与风险台账（含新增/编辑/删除）。 */
import { useMemo, useState } from "react";
import { CalendarClock, Flag, PackageCheck, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";
import type { Deliverable, Milestone, ProjectHubSnapshot, Risk } from "../../lib/project-hub.mjs";
import {
  DELIVERABLE_STATUS_LABELS, MILESTONE_STATUS_LABELS, RISK_SEVERITY_LABELS, RISK_STATUS_LABELS,
  projectAccessOf,
} from "../../lib/project-hub.mjs";
import { AppSelect } from "../../components/AppSelect";
import { Field, PhubBadge, PhubEmpty, PhubModal } from "./PhubUi";
import { companyName, dateMs, isOverdue, severityTone, subsystemName } from "./format";
import type { PanelProps } from "./types";

type MilestoneForm = { id: string; name: string; subsystemId: string; dueDate: string; status: string; note: string };
type DeliverableForm = { id: string; name: string; subsystemId: string; milestoneId: string; dueDate: string; ownerName: string; status: string; acceptanceCriteria: string; note: string };
type RiskForm = { id: string; title: string; subsystemId: string; severity: string; status: string; ownerName: string; dueDate: string; description: string; mitigation: string };

/** 计划与交付面板：里程碑时间线台账 + 交付物清单 + 风险台账。 */
export function PlanPanel({ snapshot, projectId, run, busy, openAppConfirm }: PanelProps) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const access = project ? projectAccessOf(snapshot.actor, project) : null;
  const [msForm, setMsForm] = useState<MilestoneForm | null>(null);
  const [delForm, setDelForm] = useState<DeliverableForm | null>(null);
  const [riskForm, setRiskForm] = useState<RiskForm | null>(null);
  const [error, setError] = useState("");

  const subsystemOptions = useMemo(() => {
    if (!project) return [];
    const list = access?.isVendor ? project.subsystems.filter((s) => s.vendorCompanyId === access.companyId) : project.subsystems;
    return [{ value: "", label: "不指定子系统" }, ...list.map((s) => ({ value: s.id, label: `${s.name}（${companyName(snapshot.companies, s.vendorCompanyId)}）` }))];
  }, [project, access, snapshot.companies]);
  if (!project || !access) return <PhubEmpty title="请先选择项目" hint="计划与交付在项目内维护。" />;
  const canSchedule = access.canManageSchedule;
  const canRisk = !access.isObserver;
  const milestones = [...project.milestones].sort((a, b) => dateMs(a.dueDate) - dateMs(b.dueDate));
  const risks = snapshot.risks.filter((r) => r.projectId === project.id);

  const openMs = (ms?: Milestone) => {
    setError("");
    setMsForm(ms
      ? { id: ms.id, name: ms.name, subsystemId: ms.subsystemId ?? "", dueDate: ms.dueDate ?? "", status: ms.status, note: ms.note ?? "" }
      : { id: "", name: "", subsystemId: "", dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), status: "planned", note: "" });
  };
  const openDel = (d?: Deliverable) => {
    setError("");
    const defaultSys = subsystemOptions.find((o) => o.value)?.value ?? "";
    setDelForm(d
      ? { id: d.id, name: d.name, subsystemId: d.subsystemId, milestoneId: d.milestoneId ?? "", dueDate: d.dueDate ?? "", ownerName: d.ownerName ?? "", status: d.status, acceptanceCriteria: d.acceptanceCriteria ?? "", note: d.note ?? "" }
      : { id: "", name: "", subsystemId: defaultSys, milestoneId: "", dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10), ownerName: "", status: "planned", acceptanceCriteria: "", note: "" });
  };
  const openRisk = (r?: Risk) => {
    setError("");
    setRiskForm(r
      ? { id: r.id, title: r.title, subsystemId: r.subsystemId ?? "", severity: r.severity, status: r.status, ownerName: r.ownerName ?? "", dueDate: r.dueDate ?? "", description: r.description ?? "", mitigation: r.mitigation ?? "" }
      : { id: "", title: "", subsystemId: "", severity: "medium", status: "open", ownerName: "", dueDate: "", description: "", mitigation: "" });
  };

  const saveMs = async () => {
    if (!msForm || busy) return;
    if (!msForm.name.trim()) { setError("里程碑名称不能为空"); return; }
    const res = await run(window.codex.projectHubSaveMilestone({ ...msForm, id: msForm.id || undefined, projectId: project.id,  }), msForm.id ? "里程碑已更新" : "里程碑已创建");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setMsForm(null);
  };
  const saveDel = async () => {
    if (!delForm || busy) return;
    if (!delForm.name.trim()) { setError("交付物名称不能为空"); return; }
    if (!delForm.subsystemId) { setError("请选择所属子系统"); return; }
    const res = await run(window.codex.projectHubSaveDeliverable({ ...delForm, id: delForm.id || undefined, projectId: project.id, milestoneId: delForm.milestoneId || undefined }), delForm.id ? "交付物已更新" : "交付物已创建");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setDelForm(null);
  };
  const saveRisk = async () => {
    if (!riskForm || busy) return;
    if (!riskForm.title.trim()) { setError("风险标题不能为空"); return; }
    const res = await run(window.codex.projectHubSaveRisk({ ...riskForm, id: riskForm.id || undefined, projectId: project.id,  }), riskForm.id ? "风险已更新" : "风险已登记");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setRiskForm(null);
  };
  const remove = async (entityType: string, entityId: string, label: string) => {
    if (busy) return;
    if (!openAppConfirm) return;
    const ok = await openAppConfirm("删除确认", `确定删除「${label}」吗？该操作不可撤销（已有引用的条目会被后端拒绝）。`, "删除");
    if (!ok) return;
    await run(window.codex.projectHubRemoveEntity({ entityType, entityId }), `已删除「${label}」`);
  };

  return (
    <div className="phub-panel phub-plan">
      <section className="phub-card">
        <div className="phub-card-head">
          <CalendarClock size={15} /><strong>里程碑</strong><span className="phub-head-meta">{milestones.length} 个</span>
          {canSchedule ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => openMs()}><Plus size={12} />新增里程碑</button> : null}
        </div>
        {milestones.length === 0 ? <PhubEmpty title="还没有里程碑" hint="按阶段设里程碑（如需求基线冻结、试运行、终验），可关联子系统和交付物。" /> : (
          <div className="phub-ms-list">
            {milestones.map((ms) => (
              <div className="phub-ms-row" key={ms.id}>
                <span className={`phub-ms-dot is-${ms.status}`}><Flag size={13} /></span>
                <div className="phub-ms-main">
                  <strong>{ms.name}</strong>
                  <small>{ms.subsystemId ? subsystemName(project, ms.subsystemId) : "整体项目"} · {ms.dueDate || "未定日期"}{isOverdue(ms.dueDate) && ms.status !== "done" ? " · 已逾期" : ""}</small>
                  {ms.note ? <p>{ms.note}</p> : null}
                </div>
                <PhubBadge tone={ms.status === "done" ? "green" : ms.status === "blocked" ? "red" : ms.status === "in_progress" ? "accent" : "neutral"}>{MILESTONE_STATUS_LABELS[ms.status] ?? ms.status}</PhubBadge>
                {canSchedule ? (
                  <div className="phub-row-actions">
                    <button type="button" className="phub-icon-btn" title="编辑里程碑" onClick={() => openMs(ms)}><Pencil size={12} /></button>
                    <button type="button" className="phub-icon-btn is-danger" title="删除里程碑" onClick={() => void remove("milestone", ms.id, ms.name)}><Trash2 size={12} /></button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="phub-card">
        <div className="phub-card-head">
          <PackageCheck size={15} /><strong>交付物清单</strong><span className="phub-head-meta">{project.deliverables.length} 项 · 已验收 {project.deliverables.filter((d) => d.status === "accepted").length}</span>
          {canSchedule ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => openDel()}><Plus size={12} />新增交付物</button> : null}
        </div>
        {project.deliverables.length === 0 ? <PhubEmpty title="还没有交付物" hint="交付物定义验收标准与截止日；厂家提交并纳入基线后自动标记「已验收」。" /> : (
          <div className="phub-table-wrap">
            <table className="phub-table">
              <thead><tr><th>交付物</th><th>子系统 / 厂家</th><th>里程碑</th><th>负责人</th><th>截止</th><th>状态</th><th style={{ width: 64 }}>操作</th></tr></thead>
              <tbody>
                {project.deliverables.map((d) => (
                  <tr key={d.id}>
                    <td><strong>{d.name}</strong>{d.acceptanceCriteria ? <small>{d.acceptanceCriteria}</small> : null}</td>
                    <td>{subsystemName(project, d.subsystemId)}<small>{companyName(snapshot.companies, project.subsystems.find((s) => s.id === d.subsystemId)?.vendorCompanyId)}</small></td>
                    <td>{project.milestones.find((m) => m.id === d.milestoneId)?.name ?? "—"}</td>
                    <td>{d.ownerName || "—"}</td>
                    <td className={isOverdue(d.dueDate) && d.status !== "accepted" ? "is-danger" : ""}>{d.dueDate || "—"}</td>
                    <td><PhubBadge tone={d.status === "accepted" ? "green" : d.status === "rejected" ? "red" : d.status === "submitted" ? "amber" : d.status === "in_progress" ? "accent" : "neutral"}>{DELIVERABLE_STATUS_LABELS[d.status] ?? d.status}</PhubBadge></td>
                    <td>
                      <div className="phub-row-actions">
                        {canSchedule ? <button type="button" className="phub-icon-btn" title="编辑交付物" onClick={() => openDel(d)}><Pencil size={12} /></button> : null}
                        {canSchedule ? <button type="button" className="phub-icon-btn is-danger" title="删除交付物" onClick={() => void remove("deliverable", d.id, d.name)}><Trash2 size={12} /></button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="phub-card">
        <div className="phub-card-head">
          <ShieldAlert size={15} /><strong>风险与问题</strong><span className="phub-head-meta">{risks.filter((r) => r.status !== "closed").length} 项未关闭</span>
          {canRisk ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => openRisk()}><Plus size={12} />登记风险</button> : null}
        </div>
        {risks.length === 0 ? <PhubEmpty title="没有登记风险" hint="高风险会显示在总览「需关注」和子系统矩阵。" /> : (
          <div className="phub-risk-grid">
            {risks.map((r) => (
              <div className={`phub-risk-card${r.status === "closed" ? " is-closed" : ""}`} key={r.id}>
                <div className="phub-risk-card-head">
                  <PhubBadge tone={severityTone(r.severity)}>{RISK_SEVERITY_LABELS[r.severity] ?? r.severity}</PhubBadge>
                  <strong>{r.code} {r.title}</strong>
                  <PhubBadge tone={r.status === "closed" ? "green" : r.status === "mitigating" ? "accent" : "amber"}>{RISK_STATUS_LABELS[r.status] ?? r.status}</PhubBadge>
                </div>
                {r.description ? <p>{r.description}</p> : null}
                {r.mitigation ? <p className="phub-mitigation"><b>应对：</b>{r.mitigation}</p> : null}
                <div className="phub-risk-card-foot">
                  <span>{r.subsystemId ? subsystemName(project, r.subsystemId) : "项目级"}{r.ownerName ? ` · ${r.ownerName}` : ""}{r.dueDate ? ` · ${r.dueDate}` : ""}</span>
                  {canRisk ? (
                    <span className="phub-row-actions">
                      <button type="button" className="phub-icon-btn" title="编辑风险" onClick={() => openRisk(r)}><Pencil size={12} /></button>
                      <button type="button" className="phub-icon-btn is-danger" title="删除风险" onClick={() => void remove("risk", r.id, r.title)}><Trash2 size={12} /></button>
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {msForm ? (
        <PhubModal title={msForm.id ? "编辑里程碑" : "新增里程碑"} busy={Boolean(busy)} onClose={() => setMsForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setMsForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveMs()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="名称（必填）" wide><input className="phub-input" value={msForm.name} onChange={(e) => setMsForm({ ...msForm, name: e.target.value })} placeholder="例如：业务中台上线试运行" /></Field>
            <Field label="关联子系统"><AppSelect value={msForm.subsystemId} onChange={(v) => setMsForm({ ...msForm, subsystemId: v })} ariaLabel="关联子系统" options={subsystemOptions} /></Field>
            <Field label="截止日期"><input type="date" className="phub-input" value={msForm.dueDate} onChange={(e) => setMsForm({ ...msForm, dueDate: e.target.value })} /></Field>
            <Field label="状态"><AppSelect value={msForm.status} onChange={(v) => setMsForm({ ...msForm, status: v })} ariaLabel="里程碑状态" options={Object.entries(MILESTONE_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="备注" wide><textarea className="phub-input phub-textarea" rows={2} value={msForm.note} onChange={(e) => setMsForm({ ...msForm, note: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}

      {delForm ? (
        <PhubModal title={delForm.id ? "编辑交付物" : "新增交付物"} busy={Boolean(busy)} onClose={() => setDelForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setDelForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveDel()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="名称（必填）" wide><input className="phub-input" value={delForm.name} onChange={(e) => setDelForm({ ...delForm, name: e.target.value })} placeholder="例如：统一身份认证接口设计" /></Field>
            <Field label="所属子系统（必填）"><AppSelect value={delForm.subsystemId} onChange={(v) => setDelForm({ ...delForm, subsystemId: v, milestoneId: "" })} ariaLabel="所属子系统" options={subsystemOptions.filter((o) => o.value)} /></Field>
            <Field label="关联里程碑"><AppSelect value={delForm.milestoneId} onChange={(v) => setDelForm({ ...delForm, milestoneId: v })} ariaLabel="关联里程碑" options={[{ value: "", label: "不关联里程碑" }, ...project.milestones.filter((m) => !m.subsystemId || m.subsystemId === delForm.subsystemId).map((m) => ({ value: m.id, label: m.name }))]} /></Field>
            <Field label="负责人"><input className="phub-input" value={delForm.ownerName} onChange={(e) => setDelForm({ ...delForm, ownerName: e.target.value })} placeholder="厂家负责人姓名" /></Field>
            <Field label="截止日期"><input type="date" className="phub-input" value={delForm.dueDate} onChange={(e) => setDelForm({ ...delForm, dueDate: e.target.value })} /></Field>
            <Field label="状态"><AppSelect value={delForm.status} onChange={(v) => setDelForm({ ...delForm, status: v })} ariaLabel="交付物状态" options={Object.entries(DELIVERABLE_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="验收标准" wide><textarea className="phub-input phub-textarea" rows={2} value={delForm.acceptanceCriteria} onChange={(e) => setDelForm({ ...delForm, acceptanceCriteria: e.target.value })} placeholder="甲方验收时对照的要点" /></Field>
            <Field label="备注" wide><textarea className="phub-input phub-textarea" rows={2} value={delForm.note} onChange={(e) => setDelForm({ ...delForm, note: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}

      {riskForm ? (
        <PhubModal title={riskForm.id ? "编辑风险" : "登记风险"} busy={Boolean(busy)} onClose={() => setRiskForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setRiskForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveRisk()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="标题（必填）" wide><input className="phub-input" value={riskForm.title} onChange={(e) => setRiskForm({ ...riskForm, title: e.target.value })} placeholder="例如：接口口径不一致导致返工" /></Field>
            <Field label="关联子系统"><AppSelect value={riskForm.subsystemId} onChange={(v) => setRiskForm({ ...riskForm, subsystemId: v })} ariaLabel="关联子系统" options={subsystemOptions} /></Field>
            <Field label="等级"><AppSelect value={riskForm.severity} onChange={(v) => setRiskForm({ ...riskForm, severity: v })} ariaLabel="风险等级" options={Object.entries(RISK_SEVERITY_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="状态"><AppSelect value={riskForm.status} onChange={(v) => setRiskForm({ ...riskForm, status: v })} ariaLabel="风险状态" options={Object.entries(RISK_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="负责人"><input className="phub-input" value={riskForm.ownerName} onChange={(e) => setRiskForm({ ...riskForm, ownerName: e.target.value })} /></Field>
            <Field label="截止日期"><input type="date" className="phub-input" value={riskForm.dueDate} onChange={(e) => setRiskForm({ ...riskForm, dueDate: e.target.value })} /></Field>
            <Field label="描述" wide><textarea className="phub-input phub-textarea" rows={2} value={riskForm.description} onChange={(e) => setRiskForm({ ...riskForm, description: e.target.value })} /></Field>
            <Field label="应对措施" wide><textarea className="phub-input phub-textarea" rows={2} value={riskForm.mitigation} onChange={(e) => setRiskForm({ ...riskForm, mitigation: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}
    </div>
  );
}
