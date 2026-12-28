/** 会议与决议：会议台账（议程/纪要/发布）、决议登记册（确认/替代/废止）、待办跟踪。 */
import { useMemo, useState } from "react";
import {
  CalendarDays, CheckCircle2, Circle, ListChecks, Pencil, Plus, Send, Trash2, Users, XCircle,
} from "lucide-react";
import type { ActionItem, Decision, Meeting, ProjectHubSnapshot } from "../../lib/project-hub.mjs";
import {
  ACTION_STATUS_LABELS, DECISION_STATUS_LABELS, MEETING_STATUS_LABELS, MEETING_TYPE_LABELS,
  decisionAllowedActions, meetingAllowedActions, projectAccessOf,
} from "../../lib/project-hub.mjs";
import { AppSelect } from "../../components/AppSelect";
import { Field, PhubBadge, PhubEmpty, PhubModal } from "./PhubUi";
import { companyName, fmtDateTime, isOverdue, meetingTone, subsystemName } from "./format";
import type { PanelProps } from "./types";

type MeetingForm = {
  id: string; title: string; type: string; startsAt: string; durationMin: string; location: string;
  participantsText: string; agendaText: string; transcript: string; minutes: string;
};
type DecisionForm = { id: string; meetingId: string; title: string; text: string; rationale: string; impact: string };
type ActionForm = { id: string; meetingId: string; decisionId: string; title: string; ownerName: string; ownerCompanyId: string; subsystemId: string; dueDate: string; status: string; priority: string; note: string };

function parseParticipants(text: string): Array<Record<string, unknown>> {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 40).map((line) => {
    const [name, role = ""] = line.split("|").map((x) => x.trim());
    return { id: "", name, role, attended: false };
  });
}
function participantsText(list: Array<{ name: string; role?: string }>): string {
  return list.map((p) => (p.role ? `${p.name} | ${p.role}` : p.name)).join("\n");
}
function parseAgenda(text: string): Array<Record<string, unknown>> {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 40).map((line) => {
    const [title, presenter = "", notes = ""] = line.split("|").map((x) => x.trim());
    return { id: "", title, presenter, notes, outcomeType: "note", outcomeText: "" };
  });
}
function agendaText(list: Array<{ title: string; presenter?: string; notes?: string }>): string {
  return list.map((a) => [a.title, a.presenter ?? "", a.notes ?? ""].join(" | ").replace(/(\s*\|\s*)+$/, "")).join("\n");
}

/** 会议与决议面板：会议详情闭环 + 决议登记册 + 待办清单。 */
export function MeetingsPanel({ snapshot, projectId, run, busy, openAppConfirm }: PanelProps) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const access = project ? projectAccessOf(snapshot.actor, project) : null;
  const [mForm, setMForm] = useState<MeetingForm | null>(null);
  const [detailId, setDetailId] = useState("");
  const [decForm, setDecForm] = useState<DecisionForm | null>(null);
  const [actForm, setActForm] = useState<ActionForm | null>(null);
  const [supersede, setSupersede] = useState<{ id: string; title: string; titleText: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const meetings = useMemo(() => (project ? snapshot.meetings.filter((m) => m.projectId === project.id).sort((a, b) => String(b.startsAt).localeCompare(String(a.startsAt))) : []), [snapshot.meetings, project]);
  const decisions = useMemo(() => (project ? snapshot.decisions.filter((d) => d.projectId === project.id) : []), [snapshot.decisions, project]);
  const actions = useMemo(() => (project ? snapshot.actions.filter((a) => a.projectId === project.id) : []), [snapshot.actions, project]);
  if (!project || !access) return <PhubEmpty title="请先选择项目" hint="会议与决议在项目内维护。" />;
  const detail = meetings.find((m) => m.id === detailId) ?? null;
  const canSchedule = access.canManageSchedule;
  const canDecide = access.canManageKnowledgeMaster;

  const openMeeting = (m?: Meeting) => {
    setError("");
    setMForm(m
      ? { id: m.id, title: m.title, type: m.type, startsAt: m.startsAt || "", durationMin: String(m.durationMin ?? 60), location: m.location ?? "", participantsText: participantsText(m.participants), agendaText: agendaText(m.agenda), transcript: m.transcript ?? "", minutes: m.minutes ?? "" }
      : { id: "", title: "", type: "regular", startsAt: new Date(Date.now() + 86400000).toISOString().slice(0, 16), durationMin: "60", location: "线上会议", participantsText: "", agendaText: "", transcript: "", minutes: "" });
  };
  const saveMeeting = async () => {
    if (!mForm || busy) return;
    if (!mForm.title.trim()) { setError("会议标题不能为空"); return; }
    const res = await run(window.codex.projectHubSaveMeeting({
      id: mForm.id || undefined, projectId: project.id, title: mForm.title, type: mForm.type, startsAt: mForm.startsAt,
      durationMin: Number(mForm.durationMin) || 60, location: mForm.location,
      participants: parseParticipants(mForm.participantsText), agenda: parseAgenda(mForm.agendaText),
      transcript: mForm.transcript, minutes: mForm.minutes,
    }), mForm.id ? "会议已更新" : "会议已创建");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    const id = String(res.result?.id ?? mForm.id);
    setMForm(null);
    if (id) setDetailId(id);
  };
  const meetingAct = async (meeting: Meeting, action: string) => {
    if (busy) return;
    const res = await run(window.codex.projectHubMeetingAction({ id: meeting.id, action }), `${action === "publish" ? "纪要已发布：待确认决议已确认并写入甲方主档" : action === "start" ? "会议已开始" : action === "finish" ? "会议结束，纪要待确认" : action === "close" ? "会议已归档" : "会议已重开"}`);
    if (!res.ok) setError(res.error || "操作失败");
  };
  const openDecision = (d?: Decision, meetingId = "") => {
    setError("");
    setDecForm(d ? { id: d.id, meetingId: d.meetingId ?? "", title: d.title, text: d.text, rationale: d.rationale ?? "", impact: d.impact ?? "" }
      : { id: "", meetingId, title: "", text: "", rationale: "", impact: "" });
  };
  const saveDecision = async () => {
    if (!decForm || busy) return;
    if (!decForm.title.trim() || !decForm.text.trim()) { setError("决议标题与内容不能为空"); return; }
    const res = await run(window.codex.projectHubSaveDecision({ ...decForm, id: decForm.id || undefined, projectId: project.id, meetingId: decForm.meetingId || undefined }), decForm.id ? "决议已更新" : "已起草决议（待确认）");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setDecForm(null);
  };
  const decisionAct = async (d: Decision, action: string) => {
    if (busy) return;
    if (action === "supersede") { setSupersede({ id: d.id, title: d.title, titleText: d.title, text: d.text }); return; }
    if (action === "deprecate" && openAppConfirm) {
      const ok = await openAppConfirm("废止决议", `确定废止 ${d.code}「${d.title}」吗？其关联的主档记忆会标记为已被替代。`, "废止");
      if (!ok) return;
    }
    const res = await run(window.codex.projectHubDecisionAction({ id: d.id, action }), action === "confirm" ? "决议已确认并写入甲方主档记忆" : "决议已废止");
    if (!res.ok) setError(res.error || "操作失败");
  };
  const submitSupersede = async () => {
    if (!supersede || busy) return;
    if (!supersede.text.trim()) { setError("请填写新决议内容"); return; }
    const res = await run(window.codex.projectHubDecisionAction({ id: supersede.id, action: "supersede", title: supersede.titleText, text: supersede.text }), "已生成新决议并替代旧决议（旧条目标记已被替代）");
    if (!res.ok) { setError(res.error || "替代失败"); return; }
    setSupersede(null);
  };
  const openAction = (a?: ActionItem, meetingId = "", decisionId = "") => {
    setError("");
    setActForm(a
      ? { id: a.id, meetingId: a.meetingId ?? "", decisionId: a.decisionId ?? "", title: a.title, ownerName: a.ownerName ?? "", ownerCompanyId: a.ownerCompanyId ?? "", subsystemId: a.subsystemId ?? "", dueDate: a.dueDate ?? "", status: a.status, priority: a.priority ?? "normal", note: a.note ?? "" }
      : { id: "", meetingId, decisionId, title: "", ownerName: "", ownerCompanyId: "", subsystemId: "", dueDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), status: "open", priority: "normal", note: "" });
  };
  const saveAction = async () => {
    if (!actForm || busy) return;
    if (!actForm.title.trim()) { setError("待办标题不能为空"); return; }
    const res = await run(window.codex.projectHubSaveAction({ ...actForm, id: actForm.id || undefined, projectId: project.id, meetingId: actForm.meetingId || undefined, decisionId: actForm.decisionId || undefined, subsystemId: actForm.subsystemId || undefined }), actForm.id ? "待办已更新" : "已新增待办");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setActForm(null);
  };
  const toggleAction = async (a: ActionItem) => {
    if (busy) return;
    await run(window.codex.projectHubSaveAction({ ...a, status: a.status === "done" ? "open" : "done" }), a.status === "done" ? "待办已恢复" : "待办已完成");
  };
  const removeEntity = async (entityType: string, entityId: string, label: string) => {
    if (busy) return;
    if (!openAppConfirm) return;
    const ok = await openAppConfirm("删除确认", `确定删除「${label}」吗？该操作不可撤销。`, "删除");
    if (!ok) return;
    await run(window.codex.projectHubRemoveEntity({ entityType, entityId }), `已删除「${label}」`);
  };

  return (
    <div className="phub-panel phub-meetings">
      {note ? <div className="phub-notice-row"><CheckCircle2 size={13} /><span>{note}</span><button type="button" className="phub-icon-btn" onClick={() => setNote("")}><XCircle size={12} /></button></div> : null}
      <section className="phub-card">
        <div className="phub-card-head">
          <CalendarDays size={15} /><strong>会议</strong><span className="phub-head-meta">{meetings.length} 场 · 待确认纪要 {meetings.filter((m) => m.status === "minutes_pending").length} 场</span>
          {canSchedule ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => { setNote(""); openMeeting(); }}><Plus size={12} />创建会议</button> : null}
        </div>
        {meetings.length === 0 ? <PhubEmpty title="还没有会议" hint="创建会议后可维护议程、纪要草稿与逐字稿；发布纪要会把待确认决议确认并写入甲方主档。" /> : (
          <div className="phub-meeting-grid">
            {meetings.map((m) => (
              <button type="button" className="phub-meeting-card" key={m.id} onClick={() => { setDetailId(m.id); setError(""); }}>
                <div className="phub-meeting-top">
                  <span className="phub-code">{m.code}</span>
                  <PhubBadge tone={meetingTone(m.status)}>{MEETING_STATUS_LABELS[m.status] ?? m.status}</PhubBadge>
                  <PhubBadge tone="neutral">{MEETING_TYPE_LABELS[m.type] ?? m.type}</PhubBadge>
                </div>
                <strong>{m.title}</strong>
                <small>{m.startsAt ? m.startsAt.replace("T", " ") : "待定"} · {m.durationMin ?? 60} 分钟{m.location ? ` · ${m.location}` : ""}</small>
                <div className="phub-meeting-meta">
                  <span><Users size={11} />{m.participants.length} 人</span>
                  <span><ListChecks size={11} />议程 {m.agenda.length} 项</span>
                  {m.participants.filter((p) => p.companyId).length ? <span>{Array.from(new Set(m.participants.map((p) => companyName(snapshot.companies, p.companyId)).filter((x) => x !== "—"))).slice(0, 3).join(" / ")}</span> : null}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="phub-dash-two">
        <section className="phub-card">
          <div className="phub-card-head">
            <CheckCircle2 size={15} /><strong>决议登记册</strong><span className="phub-head-meta">{decisions.length} 条 · 待确认 {decisions.filter((d) => d.status === "proposed").length}</span>
            {canSchedule || access.canReview ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => { setNote(""); openDecision(); }}><Plus size={12} />起草决议</button> : null}
          </div>
          {decisions.length === 0 ? <PhubEmpty title="还没有决议" hint="会上讨论的结论先记为「待确认」，甲方负责人确认后写入甲方主档记忆；改口径走「替代」而不是覆盖。" /> : (
            <div className="phub-decision-list">
              {decisions.slice().sort((a, b) => b.createdAt - a.createdAt).map((d) => {
                const meeting = meetings.find((m) => m.id === d.meetingId);
                const allowed = decisionAllowedActions(snapshot.actor, project, d);
                return (
                  <div className="phub-decision-card" key={d.id}>
                    <div className="phub-decision-head">
                      <span className="phub-code">{d.code}</span>
                      <strong>{d.title}</strong>
                      <PhubBadge tone={d.status === "confirmed" ? "green" : d.status === "superseded" ? "neutral" : d.status === "deprecated" ? "red" : "amber"}>{DECISION_STATUS_LABELS[d.status] ?? d.status}</PhubBadge>
                    </div>
                    <p>{d.text}</p>
                    {d.rationale ? <p className="phub-muted"><b>依据：</b>{d.rationale}</p> : null}
                    <div className="phub-decision-foot">
                      <span>{meeting ? `会议 ${meeting.code}` : "无关联会议"} · {d.authorName || "—"}{d.confirmedByName ? ` · 确认人 ${d.confirmedByName}` : ""}</span>
                      <span className="phub-row-actions">
                        {allowed.includes("confirm") ? <button type="button" className="phub-mini-btn is-primary" disabled={Boolean(busy)} onClick={() => void decisionAct(d, "confirm")}><CheckCircle2 size={11} />确认并写入主档</button> : null}
                        {allowed.includes("supersede") ? <button type="button" className="phub-mini-btn" disabled={Boolean(busy)} onClick={() => void decisionAct(d, "supersede")}>替代…</button> : null}
                        {allowed.includes("deprecate") ? <button type="button" className="phub-mini-btn is-danger" disabled={Boolean(busy)} onClick={() => void decisionAct(d, "deprecate")}>废止</button> : null}
                        {(d.status === "proposed" && (canSchedule || access.canReview)) || access.canManageProject ? <button type="button" className="phub-icon-btn" title="编辑决议" onClick={() => openDecision(d)}><Pencil size={12} /></button> : null}
                        {canDecide ? <button type="button" className="phub-icon-btn is-danger" title="删除决议" onClick={() => void removeEntity("decision", d.id, `${d.code} ${d.title}`)}><Trash2 size={12} /></button> : null}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="phub-card">
          <div className="phub-card-head">
            <ListChecks size={15} /><strong>待办跟踪</strong><span className="phub-head-meta">{actions.filter((a) => a.status !== "done" && a.status !== "cancelled").length} 项未完成 · 逾期 {actions.filter((a) => ["open", "in_progress"].includes(a.status) && isOverdue(a.dueDate)).length}</span>
            {!access.isObserver ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => { setNote(""); openAction(); }}><Plus size={12} />新增待办</button> : null}
          </div>
          {actions.length === 0 ? <PhubEmpty title="还没有待办" hint="会议行动项与决议落地事项都在这里跟踪，逾期自动标红。" /> : (
            <div className="phub-action-list">
              {actions.slice().sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999"))).map((a) => (
                <div className={`phub-action-row${a.status === "done" ? " is-done" : ""}${["open", "in_progress"].includes(a.status) && isOverdue(a.dueDate) ? " is-overdue" : ""}`} key={a.id}>
                  <button type="button" className="phub-check" title={a.status === "done" ? "恢复待办" : "标记完成"} disabled={Boolean(busy)} onClick={() => void toggleAction(a)}>
                    {a.status === "done" ? <CheckCircle2 size={16} /> : <Circle size={16} />}
                  </button>
                  <div className="phub-action-main">
                    <strong>{a.code} {a.title}</strong>
                    <small>{a.ownerName ? `${a.ownerName}${a.ownerCompanyId ? `（${companyName(snapshot.companies, a.ownerCompanyId)}）` : ""}` : "未指派"}{a.dueDate ? ` · ${a.dueDate}${isOverdue(a.dueDate) && a.status !== "done" ? " · 已逾期" : ""}` : ""}{a.subsystemId ? ` · ${subsystemName(project, a.subsystemId)}` : ""}</small>
                  </div>
                  <PhubBadge tone={a.status === "done" ? "green" : a.status === "cancelled" ? "neutral" : isOverdue(a.dueDate) ? "red" : a.status === "in_progress" ? "accent" : "amber"}>{ACTION_STATUS_LABELS[a.status] ?? a.status}</PhubBadge>
                  <span className="phub-row-actions">
                    {!access.isObserver ? <button type="button" className="phub-icon-btn" title="编辑待办" onClick={() => openAction(a)}><Pencil size={12} /></button> : null}
                    {!access.isObserver ? <button type="button" className="phub-icon-btn is-danger" title="删除待办" onClick={() => void removeEntity("action", a.id, `${a.code} ${a.title}`)}><Trash2 size={12} /></button> : null}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {detail ? (
        <PhubModal
          title={`${detail.code} · ${detail.title}`}
          wide
          busy={Boolean(busy)}
          onClose={() => { setDetailId(""); setError(""); }}
          footer={(
            <>
              <button type="button" className="secondary-setting" onClick={() => { setDetailId(""); setError(""); }}>返回列表</button>
              {canSchedule || access.canManageProject ? <button type="button" className="secondary-setting" onClick={() => openMeeting(detail)}><Pencil size={13} />编辑会议</button> : null}
              {meetingAllowedActions(snapshot.actor, project, detail).map((action) => (
                <button key={action} type="button" className={action === "publish" || action === "finish" ? "primary-setting" : "secondary-setting"} disabled={Boolean(busy)} onClick={() => void meetingAct(detail, action)}>
                  {action === "publish" ? <Send size={13} /> : null}
                  {action === "start" ? "开始会议" : action === "finish" ? "结束会议（纪要待确认）" : action === "publish" ? "发布纪要（确认决议→主档）" : action === "close" ? "归档会议" : "重新打开"}
                </button>
              ))}
            </>
          )}
        >
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-detail-meta">
            <PhubBadge tone={meetingTone(detail.status)}>{MEETING_STATUS_LABELS[detail.status] ?? detail.status}</PhubBadge>
            <span>{MEETING_TYPE_LABELS[detail.type] ?? detail.type}</span>
            <span>{detail.startsAt ? detail.startsAt.replace("T", " ") : "待定"} · {detail.durationMin ?? 60} 分钟</span>
            <span>组织人 {detail.organizerName || "—"}</span>
            {detail.location ? <span>{detail.location}</span> : null}
          </div>
          {detail.publishedAt ? <p className="phub-muted">纪要发布：{detail.publishedBy || "—"} · {fmtDateTime(detail.publishedAt)}（待确认决议已确认并写入甲方主档记忆）</p> : null}
          <div className="phub-section-title">议程与结果（{detail.agenda.length} 项）</div>
          {detail.agenda.length ? (
            <div className="phub-agenda-detail">
              {detail.agenda.map((item, idx) => (
                <div className="phub-agenda-detail-row" key={item.id}>
                  <span className="phub-agenda-no">{idx + 1}</span>
                  <div>
                    <strong>{item.title}{item.presenter ? <em> · {item.presenter}</em> : null}</strong>
                    {item.notes ? <p>{item.notes}</p> : null}
                    {item.outcomeText ? <blockquote><b>{item.outcomeType === "decision" ? "决议" : item.outcomeType === "action" ? "行动项" : "记录"}：</b>{item.outcomeText}</blockquote> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="phub-muted">还没有议程，可点「编辑会议」填写。</p>}
          {detail.participants.length ? <div className="phub-participant-chips">{detail.participants.map((p) => <span key={p.id} className="phub-participant-chip"><Users size={11} />{p.name}{p.role ? ` · ${p.role}` : ""}{p.companyId ? ` · ${companyName(snapshot.companies, p.companyId)}` : ""}</span>)}</div> : null}
          {detail.transcript ? <><div className="phub-section-title">逐字稿</div><pre className="phub-detail-content">{detail.transcript}</pre></> : null}
          {detail.minutes ? <><div className="phub-section-title">会议纪要</div><pre className="phub-detail-content">{detail.minutes}</pre></> : null}
          <div className="phub-section-title">本场会议决议（{decisions.filter((d) => d.meetingId === detail.id).length}）</div>
          {decisions.filter((d) => d.meetingId === detail.id).length ? decisions.filter((d) => d.meetingId === detail.id).map((d) => (
            <div className="phub-related-row" key={d.id}><span className="phub-code">{d.code}</span><span>{d.title}</span><PhubBadge tone={d.status === "confirmed" ? "green" : d.status === "proposed" ? "amber" : "neutral"}>{DECISION_STATUS_LABELS[d.status] ?? d.status}</PhubBadge></div>
          )) : <p className="phub-muted">还没有关联决议。可以在下方为本会议起草决议，发布纪要时会一并确认并写入主档。</p>}
          {canSchedule || access.canReview ? <button type="button" className="secondary-setting" onClick={() => openDecision(undefined, detail.id)}><Plus size={12} />为本会议起草决议</button> : null}
          <div className="phub-section-title">本场会议待办（{actions.filter((a) => a.meetingId === detail.id).length}）</div>
          {actions.filter((a) => a.meetingId === detail.id).length ? actions.filter((a) => a.meetingId === detail.id).map((a) => (
            <div className="phub-related-row" key={a.id}><span className="phub-code">{a.code}</span><span>{a.title}</span><span>{a.ownerName || "未指派"} · {a.dueDate || "无截止"}</span><PhubBadge tone={a.status === "done" ? "green" : "amber"}>{ACTION_STATUS_LABELS[a.status] ?? a.status}</PhubBadge></div>
          )) : <p className="phub-muted">还没有关联待办。</p>}
          {!access.isObserver ? <button type="button" className="secondary-setting" onClick={() => openAction(undefined, detail.id)}><Plus size={12} />为本会议新增待办</button> : null}
        </PhubModal>
      ) : null}

      {mForm ? (
        <PhubModal title={mForm.id ? "编辑会议" : "创建会议"} wide busy={Boolean(busy)} onClose={() => setMForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setMForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveMeeting()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="会议标题（必填）" wide><input className="phub-input" value={mForm.title} onChange={(e) => setMForm({ ...mForm, title: e.target.value })} placeholder="例如：三方接口联调协调会" /></Field>
            <Field label="会议类型"><AppSelect value={mForm.type} onChange={(v) => setMForm({ ...mForm, type: v })} ariaLabel="会议类型" options={Object.entries(MEETING_TYPE_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="开始时间"><input type="datetime-local" className="phub-input" value={mForm.startsAt} onChange={(e) => setMForm({ ...mForm, startsAt: e.target.value })} /></Field>
            <Field label="时长（分钟）"><input type="number" min={15} step={15} className="phub-input" value={mForm.durationMin} onChange={(e) => setMForm({ ...mForm, durationMin: e.target.value })} /></Field>
            <Field label="地点 / 会议链接"><input className="phub-input" value={mForm.location} onChange={(e) => setMForm({ ...mForm, location: e.target.value })} /></Field>
            <Field label="参会人（每行：姓名 | 角色/单位）" wide><textarea className="phub-input phub-textarea" rows={3} value={mForm.participantsText} onChange={(e) => setMForm({ ...mForm, participantsText: e.target.value })} placeholder={"甲方项目负责人 | 甲方\n王工 | 星辰软件项目经理"} /></Field>
            <Field label="议程（每行：议题 | 主讲人 | 备注）" wide><textarea className="phub-input phub-textarea" rows={3} value={mForm.agendaText} onChange={(e) => setMForm({ ...mForm, agendaText: e.target.value })} placeholder={"统一身份认证接口字段对齐 | 王工 | 字段命名与租户编号"} /></Field>
            <Field label="逐字稿（可选）" wide><textarea className="phub-input phub-textarea" rows={3} value={mForm.transcript} onChange={(e) => setMForm({ ...mForm, transcript: e.target.value })} placeholder="可粘贴会议录音转写文本" /></Field>
            <Field label="会议纪要（草稿/定稿）" wide><textarea className="phub-input phub-textarea" rows={4} value={mForm.minutes} onChange={(e) => setMForm({ ...mForm, minutes: e.target.value })} placeholder="决议、待确认问题与后续行动；发布纪要时待确认决议会写入主档记忆" /></Field>
          </div>
        </PhubModal>
      ) : null}

      {decForm ? (
        <PhubModal title={decForm.id ? "编辑决议" : "起草决议"} busy={Boolean(busy)} onClose={() => setDecForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setDecForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveDecision()}>保存为待确认</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="关联会议" wide><AppSelect value={decForm.meetingId} onChange={(v) => setDecForm({ ...decForm, meetingId: v })} ariaLabel="关联会议" options={[{ value: "", label: "不关联会议" }, ...meetings.map((m) => ({ value: m.id, label: `${m.code} ${m.title}` }))]} /></Field>
            <Field label="决议标题（必填）" wide><input className="phub-input" value={decForm.title} onChange={(e) => setDecForm({ ...decForm, title: e.target.value })} placeholder="一句话口径" /></Field>
            <Field label="决议内容（必填）" wide><textarea className="phub-input phub-textarea" rows={3} value={decForm.text} onChange={(e) => setDecForm({ ...decForm, text: e.target.value })} placeholder="明确的结论/口径与适用范围" /></Field>
            <Field label="依据 / 背景" wide><textarea className="phub-input phub-textarea" rows={2} value={decForm.rationale} onChange={(e) => setDecForm({ ...decForm, rationale: e.target.value })} /></Field>
            <Field label="影响范围" wide><input className="phub-input" value={decForm.impact} onChange={(e) => setDecForm({ ...decForm, impact: e.target.value })} placeholder="如：业务中台、数据中台、IoT 安防" /></Field>
          </div>
        </PhubModal>
      ) : null}

      {actForm ? (
        <PhubModal title={actForm.id ? "编辑待办" : "新增待办"} busy={Boolean(busy)} onClose={() => setActForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setActForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveAction()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="待办标题（必填）" wide><input className="phub-input" value={actForm.title} onChange={(e) => setActForm({ ...actForm, title: e.target.value })} /></Field>
            <Field label="负责人"><input className="phub-input" value={actForm.ownerName} onChange={(e) => setActForm({ ...actForm, ownerName: e.target.value })} placeholder="姓名" /></Field>
            <Field label="负责单位"><AppSelect value={actForm.ownerCompanyId} onChange={(v) => setActForm({ ...actForm, ownerCompanyId: v })} ariaLabel="负责单位" options={[{ value: "", label: "未指定" }, ...snapshot.companies.map((c) => ({ value: c.id, label: c.shortName || c.name }))]} /></Field>
            <Field label="截止日期"><input type="date" className="phub-input" value={actForm.dueDate} onChange={(e) => setActForm({ ...actForm, dueDate: e.target.value })} /></Field>
            <Field label="状态"><AppSelect value={actForm.status} onChange={(v) => setActForm({ ...actForm, status: v })} ariaLabel="待办状态" options={Object.entries(ACTION_STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="优先级"><AppSelect value={actForm.priority} onChange={(v) => setActForm({ ...actForm, priority: v })} ariaLabel="优先级" options={[{ value: "low", label: "低" }, { value: "normal", label: "普通" }, { value: "high", label: "高" }]} /></Field>
            <Field label="关联会议"><AppSelect value={actForm.meetingId} onChange={(v) => setActForm({ ...actForm, meetingId: v })} ariaLabel="关联会议" options={[{ value: "", label: "不关联会议" }, ...meetings.map((m) => ({ value: m.id, label: `${m.code} ${m.title}` }))]} /></Field>
            <Field label="关联子系统"><AppSelect value={actForm.subsystemId} onChange={(v) => setActForm({ ...actForm, subsystemId: v })} ariaLabel="关联子系统" options={[{ value: "", label: "项目级" }, ...project.subsystems.map((s) => ({ value: s.id, label: s.name }))]} /></Field>
            <Field label="备注" wide><textarea className="phub-input phub-textarea" rows={2} value={actForm.note} onChange={(e) => setActForm({ ...actForm, note: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}

      {supersede ? (
        <PhubModal title={`替代决议：${supersede.title}`} busy={Boolean(busy)} onClose={() => setSupersede(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setSupersede(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void submitSupersede()}>生成替代决议</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <p className="phub-muted">旧决议会被标记为「已被替代」并保留原文；新决议直接确认并写入甲方主档记忆，主档旧条目同步标记为已替代。</p>
          <div className="phub-form-grid">
            <Field label="新决议标题" wide><input className="phub-input" value={supersede.titleText} onChange={(e) => setSupersede({ ...supersede, titleText: e.target.value })} /></Field>
            <Field label="新决议内容（必填）" wide><textarea className="phub-input phub-textarea" rows={4} value={supersede.text} onChange={(e) => setSupersede({ ...supersede, text: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}
    </div>
  );
}
