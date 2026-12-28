/** 提交审核：看板/筛选/创建草稿/详情与审核动作（通过/退回/开始审核/重提/入基线/变更）。 */
import { useMemo, useState } from "react";
import {
  Check, ChevronLeft, Eye, GitBranch, History, Link2, Plus, RotateCcw, Send, X,
} from "lucide-react";
import type { ProjectHubSnapshot, Submission } from "../../lib/project-hub.mjs";
import {
  SUBMISSION_ACTION_LABELS, SUBMISSION_STATUS_LABELS, SUBMISSION_STATUS_ORDER, SUBMISSION_TYPE_LABELS,
  filterSubmissions, projectAccessOf, submissionAllowedActions,
} from "../../lib/project-hub.mjs";
import { AppSelect } from "../../components/AppSelect";
import { Field, PhubBadge, PhubEmpty, PhubModal } from "./PhubUi";
import { companyName, fmtDateTime, submissionTone, subsystemName } from "./format";
import type { RunAction } from "./types";

type DraftForm = {
  id: string; title: string; type: string; subsystemId: string; deliverableId: string;
  dueDate: string; description: string; content: string; attachmentsText: string;
};

function parseAttachments(text: string): Array<{ id: string; name: string; kind: "file" | "link"; value: string }> {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 20).map((line) => {
    const parts = line.split("|").map((x) => x.trim());
    const name = parts.length > 1 ? parts[0] : line;
    const value = parts.length > 1 ? parts.slice(1).join("|").trim() : line;
    return { id: "", name, kind: /^https?:\/\//i.test(value) ? "link" as const : "file" as const, value };
  });
}

/** 提交审核面板：按状态看板展示，支持筛选、创建与处理退回/审核/基线/变更。 */
export function SubmissionsPanel({ snapshot, projectId, run, busy }: {
  snapshot: ProjectHubSnapshot;
  projectId: string;
  run: RunAction;
  busy: string;
}) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const access = project ? projectAccessOf(snapshot.actor, project) : null;
  const [statusFilter, setStatusFilter] = useState("");
  const [subFilter, setSubFilter] = useState("");
  const [query, setQuery] = useState("");
  const [detailId, setDetailId] = useState("");
  const [form, setForm] = useState<DraftForm | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");

  const allSubs = useMemo(() => (project ? snapshot.submissions.filter((s) => s.projectId === project.id) : []), [snapshot.submissions, project]);
  const subs = useMemo(() => filterSubmissions(allSubs, { status: statusFilter, subsystemId: subFilter, query }), [allSubs, statusFilter, subFilter, query]);
  const detail = allSubs.find((s) => s.id === detailId) ?? null;
  const deliverableOptions = useMemo(() => {
    if (!project || !form) return [{ value: "", label: "不关联交付物" }];
    return [{ value: "", label: "不关联交付物" }, ...project.deliverables.filter((d) => !form.subsystemId || d.subsystemId === form.subsystemId).map((d) => ({ value: d.id, label: d.name }))];
  }, [project, form]);
  if (!project || !access) return <PhubEmpty title="请先选择项目" hint="提交审核在项目内进行，需要先创建/选中项目。" />;

  const canCreate = access.canCreateSubmission;
  const writeSubsystems = access.isVendor ? project.subsystems.filter((s) => s.vendorCompanyId === access.companyId) : project.subsystems;
  const complete = allSubs.filter((s) => s.status === "baselined").length;

  const openNew = () => {
    setError("");
    const defaultSys = writeSubsystems[0]?.id ?? "";
    setForm({
      id: "", title: "", type: "deliverable", subsystemId: defaultSys, deliverableId: "",
      dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), description: "", content: "", attachmentsText: "",
    });
  };
  const openEdit = (sub: Submission) => {
    setError("");
    setForm({
      id: sub.id, title: sub.title, type: sub.type, subsystemId: sub.subsystemId, deliverableId: sub.deliverableId ?? "",
      dueDate: sub.dueDate ?? "", description: sub.description ?? "", content: sub.content ?? "",
      attachmentsText: (sub.attachments ?? []).map((a) => `${a.name} | ${a.value}`).join("\n"),
    });
  };

  const saveDraft = async () => {
    if (!form || busy) return;
    setError("");
    if (!form.title.trim()) { setError("提交标题不能为空"); return; }
    if (!form.subsystemId) { setError("请选择所属子系统（厂家）"); return; }
    const res = await run(window.codex.projectHubSaveSubmission({
      id: form.id || undefined, projectId: project.id, subsystemId: form.subsystemId, deliverableId: form.deliverableId || undefined,
      title: form.title, type: form.type, description: form.description, content: form.content, dueDate: form.dueDate,
      attachments: parseAttachments(form.attachmentsText),
    }), form.id ? "草稿已保存" : "已创建草稿");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setForm(null);
    const newId = String(res.result?.id ?? "");
    if (newId) setDetailId(newId);
  };

  const doAction = async (sub: Submission, action: string) => {
    if (busy) return;
    setError("");
    if (action === "edit") { openEdit(sub); return; }
    if (action === "return" && !comment.trim()) { setError("退回必须填写退回原因/修改意见"); return; }
    if (action === "change") {
      const res = await run(window.codex.projectHubSubmissionAction({ id: sub.id, action: "change", comment: comment.trim() }), "已基于基线条目发起变更草稿");
      if (!res.ok) { setError(res.error || "发起变更失败"); return; }
      setComment("");
      setDetailId(String(res.result?.id ?? sub.id));
      return;
    }
    const res = await run(window.codex.projectHubSubmissionAction({ id: sub.id, action, comment: comment.trim() }), `${SUBMISSION_ACTION_LABELS[action] ?? action}完成`);
    if (!res.ok) { setError(res.error || "操作失败"); return; }
    setComment("");
    if (action === "delete") setDetailId("");
  };

  return (
    <div className="phub-panel">
      <div className="phub-toolbar">
        <div className="phub-toolbar-left">
          <AppSelect value={statusFilter} onChange={setStatusFilter} ariaLabel="按状态筛选" options={[{ value: "", label: "全部状态" }, ...SUBMISSION_STATUS_ORDER.map((s) => ({ value: s, label: `${SUBMISSION_STATUS_LABELS[s] ?? s}（${allSubs.filter((x) => x.status === s).length}）` }))]} />
          <AppSelect value={subFilter} onChange={setSubFilter} ariaLabel="按子系统筛选" options={[{ value: "", label: "全部子系统" }, ...project.subsystems.map((s) => ({ value: s.id, label: s.name }))]} />
          <input className="phub-input phub-search" placeholder="搜索编号/标题/提交人…" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div className="phub-toolbar-right">
          <span className="phub-head-meta">共 {allSubs.length} 条 · 已入基线 {complete} 条</span>
          {canCreate ? <button type="button" className="primary-setting" onClick={openNew}><Plus size={13} />新建提交</button> : null}
        </div>
      </div>

      {allSubs.length === 0 ? (
        <PhubEmpty title="还没有提交记录" hint={canCreate ? "点击「新建提交」起草第一份交付物/需求应答；提交后进入待审核，由甲方评审人通过或退回。" : "当前角色为只读，等待厂家提交或甲方发起。"} />
      ) : (
        <div className="phub-board">
          {SUBMISSION_STATUS_ORDER.filter((st) => !statusFilter || st === statusFilter).map((col) => {
            const items = subs.filter((s) => s.status === col);
            return (
              <div className={`phub-board-col is-${col}`} key={col}>
                <div className="phub-board-col-head">
                  <PhubBadge tone={submissionTone(col)}>{SUBMISSION_STATUS_LABELS[col] ?? col}</PhubBadge>
                  <span>{items.length}</span>
                </div>
                <div className="phub-board-cards">
                  {items.map((sub) => {
                    const sys = project.subsystems.find((s) => s.id === sub.subsystemId);
                    const allowed = submissionAllowedActions(snapshot.actor, project, sub);
                    return (
                      <button type="button" className="phub-sub-card" key={sub.id} onClick={() => { setDetailId(sub.id); setComment(""); setError(""); }}>
                        <div className="phub-sub-card-top"><span className="phub-code">{sub.code}</span><PhubBadge tone="neutral">v{sub.version}</PhubBadge>{sub.supersededById ? <PhubBadge tone="red">已被替代</PhubBadge> : null}</div>
                        <strong title={sub.title}>{sub.title}</strong>
                        <small>{SUBMISSION_TYPE_LABELS[sub.type] ?? sub.type} · {sys?.name ?? subsystemName(project, sub.subsystemId)}</small>
                        <div className="phub-sub-card-foot">
                          <span>{sub.authorName}</span>
                          {sub.reviewerName ? <span>评审 {sub.reviewerName}</span> : <span>{sub.dueDate || ""}</span>}
                        </div>
                        {allowed.includes("approve") || allowed.includes("return") ? <em className="phub-sub-flag">待我处理</em> : null}
                      </button>
                    );
                  })}
                  {items.length === 0 ? <div className="phub-board-empty">无</div> : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {form ? (
        <PhubModal
          title={form.id ? "编辑提交草稿" : "新建提交"}
          busy={Boolean(busy)}
          onClose={() => setForm(null)}
          footer={(
            <>
              <button type="button" className="secondary-setting" disabled={Boolean(busy)} onClick={() => setForm(null)}>取消</button>
              <button type="button" className="primary-setting" disabled={Boolean(busy)} onClick={() => void saveDraft()}>{form.id ? "保存草稿" : "创建草稿"}</button>
            </>
          )}
        >
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="标题（必填）" wide><input className="phub-input" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="例如：业务中台需求应答书 V1" /></Field>
            <Field label="提交类型">
              <AppSelect value={form.type} onChange={(value) => setForm({ ...form, type: value })} ariaLabel="提交类型" options={Object.entries(SUBMISSION_TYPE_LABELS).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="所属子系统 / 厂家（必填）">
              <AppSelect value={form.subsystemId} onChange={(value) => setForm({ ...form, subsystemId: value, deliverableId: "" })} ariaLabel="所属子系统" options={[{ value: "", label: "请选择子系统" }, ...writeSubsystems.map((s) => ({ value: s.id, label: `${s.name}（${companyName(snapshot.companies, s.vendorCompanyId)}）` }))]} />
            </Field>
            <Field label="关联交付物">
              <AppSelect value={form.deliverableId} onChange={(value) => setForm({ ...form, deliverableId: value })} ariaLabel="关联交付物" options={deliverableOptions} />
            </Field>
            <Field label="期望完成日期"><input type="date" className="phub-input" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} /></Field>
            <Field label="说明" wide><textarea className="phub-input phub-textarea" rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="交付内容摘要、范围与验收要点" /></Field>
            <Field label="正文 / 交付说明" wide><textarea className="phub-input phub-textarea" rows={5} value={form.content} onChange={(event) => setForm({ ...form, content: event.target.value })} placeholder="可粘贴方案摘要、需求逐条应答或验收结果" /></Field>
            <Field label="附件（每行一个：文件名 | 本地路径或链接）" wide><textarea className="phub-input phub-textarea" rows={2} value={form.attachmentsText} onChange={(event) => setForm({ ...form, attachmentsText: event.target.value })} placeholder={"需求应答书.pdf | D:\\交付\\需求应答书.pdf\n联调说明 | https://example.com/doc"} /></Field>
          </div>
          <p className="phub-form-note">保存后为草稿；进入详情点「提交审核」才进入甲方评审队列。已入基线的提交不可直接改，需「发起变更」生成新版本。</p>
        </PhubModal>
      ) : null}

      {detail ? (
        <PhubModal
          title={`${detail.code} · ${detail.title}`}
          wide
          busy={Boolean(busy)}
          onClose={() => { setDetailId(""); setError(""); }}
          footer={(
            <>
              <button type="button" className="secondary-setting" onClick={() => { setDetailId(""); setError(""); }}><ChevronLeft size={13} />返回看板</button>
              {submissionAllowedActions(snapshot.actor, project, detail).filter((a) => a !== "edit").map((action) => (
                <button
                  key={action}
                  type="button"
                  className={action === "return" || action === "delete" ? "secondary-setting is-danger" : action === "approve" || action === "baseline" || action === "submit" ? "primary-setting" : "secondary-setting"}
                  disabled={Boolean(busy)}
                  onClick={() => void doAction(detail, action)}
                >
                  {action === "submit" ? <Send size={13} /> : action === "resubmit" ? <RotateCcw size={13} /> : action === "baseline" ? <Check size={13} /> : action === "change" ? <GitBranch size={13} /> : action === "delete" ? <X size={13} /> : <Eye size={13} />}
                  {SUBMISSION_ACTION_LABELS[action] ?? action}
                </button>
              ))}
            </>
          )}
        >
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-detail-meta">
            <PhubBadge tone={submissionTone(detail.status)}>{SUBMISSION_STATUS_LABELS[detail.status] ?? detail.status}</PhubBadge>
            <PhubBadge tone="neutral">版本 v{detail.version}</PhubBadge>
            {detail.supersededById ? <PhubBadge tone="red">已被新版本替代</PhubBadge> : null}
            <span>{SUBMISSION_TYPE_LABELS[detail.type] ?? detail.type}</span>
            <span>提交人 <b>{detail.authorName}</b> · {companyName(snapshot.companies, detail.companyId)}</span>
            <span>子系统 <b>{subsystemName(project, detail.subsystemId)}</b></span>
          </div>
          {detail.description ? <p className="phub-detail-desc">{detail.description}</p> : null}
          {detail.content ? <pre className="phub-detail-content">{detail.content}</pre> : <p className="phub-muted">（未填写正文，可在编辑草稿时补充）</p>}
          {detail.attachments.length ? (
            <div className="phub-attach-list">
              {detail.attachments.map((att) => <span className="phub-attach" key={att.id} title={att.value}><Link2 size={11} />{att.name}</span>)}
            </div>
          ) : null}
          <div className="phub-detail-facts">
            <span>提交时间：{fmtDateTime(detail.submittedAt)}</span>
            <span>评审人：{detail.reviewerName || "—"}</span>
            <span>评审时间：{fmtDateTime(detail.reviewedAt)}</span>
            <span>入基线：{detail.baselinedByName || "—"} {fmtDateTime(detail.baselinedAt)}</span>
            {detail.dueDate ? <span>期望完成：{detail.dueDate}</span> : null}
          </div>
          {submissionAllowedActions(snapshot.actor, project, detail).some((a) => ["approve", "return", "start_review", "baseline", "submit", "resubmit", "change"].includes(a)) ? (
            <Field label="评审意见 / 退回原因 / 变更说明（退回时必填）" wide hint="会写入提交历史，作为谁在何时因何退回/通过/变更的追溯证据。">
              <textarea className="phub-input phub-textarea" rows={2} value={comment} onChange={(event) => setComment(event.target.value)} placeholder="例如：接口字段缺少租户编号，请补充后重提" />
            </Field>
          ) : null}
          <div className="phub-section-title"><History size={13} />流转历史（谁提交了什么、谁审核、何时入基线）</div>
          <div className="phub-history">
            {detail.history.slice().reverse().map((h) => (
              <div className="phub-history-row" key={h.id}>
                <span className="phub-history-dot" />
                <div>
                  <p><b>{h.actorName}</b>{h.actorRole ? <em>{h.actorRole}</em> : null} {SUBMISSION_ACTION_LABELS[h.action] ?? h.action}{h.from && h.to && h.from !== h.to ? `（${SUBMISSION_STATUS_LABELS[h.from] ?? h.from} → ${SUBMISSION_STATUS_LABELS[h.to] ?? h.to}）` : ""}</p>
                  {h.comment ? <blockquote>{h.comment}</blockquote> : null}
                  <small>{fmtDateTime(h.at)}</small>
                </div>
              </div>
            ))}
            {detail.history.length === 0 ? <p className="phub-muted">暂无历史</p> : null}
          </div>
        </PhubModal>
      ) : null}
    </div>
  );
}
