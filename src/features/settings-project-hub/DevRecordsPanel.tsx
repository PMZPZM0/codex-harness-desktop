/** 开发记录（12-29 团队协作改造）：append-only 开发日志列表 + 上传（只增不改，观察员不可写）。 */
import { useMemo, useState } from "react";
import { BookMarked, LoaderCircle, Plus } from "lucide-react";
import { projectAccessOf } from "../../lib/project-hub.mjs";
import { AppSelect } from "../../components/AppSelect";
import { Field, PhubBadge, PhubEmpty, PhubModal } from "./PhubUi";
import { fmtDateTime, subsystemName } from "./format";
import type { PanelProps } from "./types";

type RecordForm = { title: string; content: string; subsystemId: string; tags: string };

const SOURCE_LABELS: Record<string, string> = { desktop: "桌面端", api: "接口写入", team: "团队上报" };

/** 开发记录面板：按时间倒序列出项目开发记录，支持追加新记录（不提供编辑/删除）。 */
export function DevRecordsPanel({ snapshot, projectId, run, busy }: PanelProps) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const access = project ? projectAccessOf(snapshot.actor, project) : null;
  const [form, setForm] = useState<RecordForm | null>(null);
  const [error, setError] = useState("");
  const records = useMemo(
    () => snapshot.devRecords.filter((r) => r.projectId === projectId).slice().sort((a, b) => b.createdAt - a.createdAt),
    [snapshot.devRecords, projectId],
  );
  const subsystemOptions = useMemo(() => {
    if (!project || !access) return [{ value: "", label: "不指定子系统" }];
    const list = access.isVendor ? project.subsystems.filter((s) => s.vendorCompanyId === access.companyId) : project.subsystems;
    return [{ value: "", label: "不指定子系统" }, ...list.map((s) => ({ value: s.id, label: s.name }))];
  }, [project, access]);
  if (!project || !access) return <PhubEmpty title="请先选择项目" hint="开发记录在项目内维护。" />;
  const canWrite = !access.isObserver;

  const save = async () => {
    if (!form || busy) return;
    setError("");
    if (!form.title.trim()) { setError("请填写标题"); return; }
    if (!form.content.trim()) { setError("请填写开发内容"); return; }
    const res = await run(window.codex.projectHubSaveDevRecord({
      projectId: project.id, title: form.title, content: form.content, tags: form.tags,
      ...(form.subsystemId ? { subsystemId: form.subsystemId } : {}),
    }), "开发记录已上传");
    if (!res.ok) { setError(res.error || "上传失败"); return; }
    setForm(null);
  };

  return (
    <div className="phub-panel phub-devrecords">
      <section className="phub-card">
        <div className="phub-card-head">
          <BookMarked size={15} /><strong>开发记录</strong>
          <span className="phub-head-meta">{records.length} 条 · 只增不改</span>
          {canWrite ? <button type="button" className="secondary-setting phub-head-btn" onClick={() => { setError(""); setForm({ title: "", content: "", subsystemId: "", tags: "" }); }}><Plus size={12} />上传开发记录</button> : null}
        </div>
        <p className="phub-muted">记录开发过程的关键决策、改动范围、接口变更与验证结果；append-only 保存，用于追溯与后续团队/AI 理解项目。观察员只读。</p>
        {records.length === 0 ? <PhubEmpty title="还没有开发记录" hint={canWrite ? "点右上角「上传开发记录」写下第一条（标题 + 内容 + 可选子系统/标签）。" : "项目成员上传的开发记录会显示在这里。"} /> : (
          <div className="phub-dev-list">
            {records.map((record) => (
              <article key={record.id} className="phub-dev-item">
                <header>
                  <strong>{record.title}</strong>
                  <PhubBadge tone={record.source === "team" ? "violet" : record.source === "api" ? "accent" : "neutral"}>{SOURCE_LABELS[record.source] ?? record.source}</PhubBadge>
                  {record.subsystemId ? <PhubBadge tone="neutral">{subsystemName(project, record.subsystemId)}</PhubBadge> : null}
                  {record.tags.map((tag) => <span key={tag} className="phub-dev-tag">#{tag}</span>)}
                </header>
                <div className="phub-dev-meta">{fmtDateTime(record.createdAt)} · {record.authorName}{record.companyId ? ` · ${snapshot.companies.find((c) => c.id === record.companyId)?.shortName || snapshot.companies.find((c) => c.id === record.companyId)?.name || ""}` : ""}</div>
                <div className="phub-dev-content">{record.content}</div>
              </article>
            ))}
          </div>
        )}
      </section>

      {form ? (
        <PhubModal title="上传开发记录" busy={Boolean(busy)} onClose={() => setForm(null)} footer={<>
          <button type="button" className="secondary-setting" onClick={() => setForm(null)}>取消</button>
          <button type="button" className="primary-setting" disabled={Boolean(busy)} onClick={() => void save()}>{busy ? <LoaderCircle size={12} className="spin" /> : null}上传</button>
        </>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="标题（必填）" wide><input className="phub-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：完成统一身份认证接口适配" /></Field>
            <Field label="所属子系统（可选）"><AppSelect value={form.subsystemId} onChange={(v) => setForm({ ...form, subsystemId: v })} ariaLabel="所属子系统" options={subsystemOptions} /></Field>
            <Field label="标签（逗号分隔，可选）"><input className="phub-input" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="例如：接口, 兼容性, 已自测" /></Field>
            <Field label="开发内容（必填）" wide hint="改动范围、接口变化、验证方式、遗留事项">
              <textarea className="phub-input phub-textarea" rows={5} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="写下开发过程、改动点与验证结果…" />
            </Field>
          </div>
        </PhubModal>
      ) : null}
    </div>
  );
}
