/** 项目记忆治理：甲方主档 / 厂家私有 / 接口共享区，权威等级、证据、同名冲突与取代链。 */
import { useMemo, useState } from "react";
import { BookOpen, CheckCircle2, GitBranch, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";
import type { KnowledgeEntry, KnowledgeScope } from "../../lib/project-hub.mjs";
import {
  KNOWLEDGE_AUTHORITY_LABELS, KNOWLEDGE_SCOPES, KNOWLEDGE_SCOPE_HINTS, KNOWLEDGE_SCOPE_LABELS,
  projectAccessOf,
} from "../../lib/project-hub.mjs";
import { AppSelect } from "../../components/AppSelect";
import { Field, PhubBadge, PhubEmpty, PhubModal } from "./PhubUi";
import { authorityTone, companyName, fmtDateTime } from "./format";
import type { PanelProps } from "./types";

type KnowledgeForm = {
  id: string; scope: KnowledgeScope; companyId: string; subsystemId: string;
  title: string; body: string; source: string; evidence: string; tagsText: string; authority: string;
};

/** 项目记忆面板：按作用域浏览与治理（新建/编辑/确认/取代/冲突提示）。 */
export function KnowledgePanel({ snapshot, projectId, run, busy, openAppConfirm }: PanelProps) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const access = project ? projectAccessOf(snapshot.actor, project) : null;
  const [scopeTab, setScopeTab] = useState<"" | KnowledgeScope>("");
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<KnowledgeForm | null>(null);
  const [supersede, setSupersede] = useState<{ id: string; title: string; body: string } | null>(null);
  const [error, setError] = useState("");

  const entries = useMemo(() => {
    if (!project) return [];
    const q = query.trim().toLowerCase();
    return snapshot.knowledge
      .filter((k) => k.projectId === project.id && (!scopeTab || k.scope === scopeTab) && (!q || [k.code, k.title, k.body, k.evidence].some((v) => String(v ?? "").toLowerCase().includes(q))))
      .slice().sort((a, b) => Number(Boolean(b.conflictOf)) - Number(Boolean(a.conflictOf)) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }, [snapshot.knowledge, project, scopeTab, query]);
  if (!project || !access) return <PhubEmpty title="请先选择项目" hint="项目记忆在项目内按作用域治理。" />;
  const all = snapshot.knowledge.filter((k) => k.projectId === project.id);
  const canWriteMaster = access.canManageKnowledgeMaster;
  const canWriteVendor = access.isVendor || access.isAdmin;
  const conflictCount = all.filter((k) => k.conflictOf && k.authority !== "superseded").length;
  const vendorCompanies = snapshot.companies.filter((c) => c.kind === "vendor" || c.kind === "other");

  const openForm = (entry?: KnowledgeEntry) => {
    setError("");
    if (entry) {
      setForm({
        id: entry.id, scope: entry.scope, companyId: entry.companyId ?? "", subsystemId: entry.subsystemId ?? "",
        title: entry.title, body: entry.body, source: entry.source ?? "manual", evidence: entry.evidence ?? "",
        tagsText: (entry.tags ?? []).join("，"), authority: entry.authority,
      });
      return;
    }
    const defaultScope: KnowledgeScope = canWriteMaster ? "master" : "vendor";
    setForm({
      id: "", scope: defaultScope, companyId: defaultScope === "vendor" ? (access.companyId || vendorCompanies[0]?.id || "") : "",
      subsystemId: "", title: "", body: "", source: "manual", evidence: "", tagsText: "", authority: "proposed",
    });
  };
  const saveForm = async () => {
    if (!form || busy) return;
    if (!form.title.trim() || !form.body.trim()) { setError("标题与正文不能为空"); return; }
    if (form.scope === "vendor" && !form.companyId) { setError("厂家私有记忆必须指定归属厂家"); return; }
    const res = await run(window.codex.projectHubSaveKnowledge({
      id: form.id || undefined, projectId: project.id, scope: form.scope,
      companyId: form.scope === "vendor" ? form.companyId : undefined, subsystemId: form.subsystemId || undefined,
      title: form.title, body: form.body, source: form.source, evidence: form.evidence,
      tags: form.tagsText.split(/[,，]/).map((x) => x.trim()).filter(Boolean),
      authority: canWriteMaster ? form.authority : undefined,
    }), form.id ? "记忆已更新" : "记忆已写入");
    if (!res.ok) { setError(res.error || "保存失败"); return; }
    setForm(null);
  };
  const confirmEntry = async (entry: KnowledgeEntry, authority: "confirmed" | "authoritative") => {
    if (busy) return;
    const res = await run(window.codex.projectHubKnowledgeAction({ id: entry.id, action: "confirm", authority }), authority === "authoritative" ? "已设为权威口径" : "已确认该记忆");
    if (!res.ok) setError(res.error || "操作失败");
  };
  const submitSupersede = async () => {
    if (!supersede || busy) return;
    if (!supersede.body.trim()) { setError("请填写新版本正文"); return; }
    const res = await run(window.codex.projectHubKnowledgeAction({ id: supersede.id, action: "supersede", title: supersede.title, body: supersede.body }), "已生成新版本，旧条目标记为已被替代");
    if (!res.ok) { setError(res.error || "取代失败"); return; }
    setSupersede(null);
  };
  const removeEntry = async (entry: KnowledgeEntry) => {
    if (busy) return;
    if (!openAppConfirm) return;
    const ok = await openAppConfirm("删除记忆", `确定删除 ${entry.code}「${entry.title}」吗？权威口径不可直接删除，请用「取代」。`, "删除");
    if (!ok) return;
    await run(window.codex.projectHubRemoveEntity({ entityType: "knowledge", entityId: entry.id }), "记忆已删除");
  };

  return (
    <div className="phub-panel phub-knowledge">
      <div className="phub-knowledge-rules">
        {KNOWLEDGE_SCOPES.map((scope) => (
          <div className={`phub-scope-card is-${scope}`} key={scope}>
            <div className="phub-scope-head"><BookOpen size={14} /><strong>{KNOWLEDGE_SCOPE_LABELS[scope]}</strong><span>{all.filter((k) => k.scope === scope).length} 条</span></div>
            <p>{KNOWLEDGE_SCOPE_HINTS[scope]}</p>
          </div>
        ))}
      </div>

      <div className="phub-toolbar">
        <div className="phub-toolbar-left">
          <button type="button" className={`phub-chip-btn${scopeTab === "" ? " active" : ""}`} onClick={() => setScopeTab("")}>全部（{all.length}）</button>
          {KNOWLEDGE_SCOPES.map((scope) => <button type="button" key={scope} className={`phub-chip-btn${scopeTab === scope ? " active" : ""}`} onClick={() => setScopeTab(scope)}>{KNOWLEDGE_SCOPE_LABELS[scope]}</button>)}
          <input className="phub-input phub-search" placeholder="搜索记忆标题/正文/证据…" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div className="phub-toolbar-right">
          {conflictCount ? <span className="phub-warn-text"><ShieldAlert size={12} />{conflictCount} 条同名口径冲突待确认</span> : null}
          {canWriteMaster || canWriteVendor ? <button type="button" className="primary-setting" onClick={() => openForm()}><Plus size={13} />新增记忆</button> : null}
        </div>
      </div>

      {entries.length === 0 ? <PhubEmpty title="这个范围内还没有记忆条目" hint="会议发布时待确认决议会自动写入甲方主档；厂家可维护自己的私有实现备注，接口约定放接口共享区。" /> : (
        <div className="phub-knowledge-list">
          {entries.map((entry) => {
            const canConfirmMaster = canWriteMaster && entry.scope !== "vendor";
            const canConfirmVendor = entry.scope === "vendor" && (access.canWriteVendorKnowledge(entry.companyId ?? "") && (access.role === "vendor_pm" || access.canManageProject));
            const canConfirm = entry.authority === "proposed" || entry.authority === "confirmed";
            const canEdit = entry.authority === "proposed" && (entry.scope === "vendor"
              ? access.canWriteVendorKnowledge(entry.companyId ?? "")
              : canWriteMaster);
            const canDelete = entry.authority !== "authoritative" && (entry.scope === "vendor" ? access.canWriteVendorKnowledge(entry.companyId ?? "") : canWriteMaster);
            return (
              <article className={`phub-knowledge-card${entry.conflictOf ? " is-conflict" : ""}${entry.authority === "superseded" ? " is-superseded" : ""}`} key={entry.id}>
                <div className="phub-knowledge-head">
                  <span className="phub-code">{entry.code}</span>
                  <PhubBadge tone={entry.scope === "master" ? "accent" : entry.scope === "interface" ? "cyan" : "violet"}>{KNOWLEDGE_SCOPE_LABELS[entry.scope]}</PhubBadge>
                  <PhubBadge tone={authorityTone(entry.authority)}>{KNOWLEDGE_AUTHORITY_LABELS[entry.authority] ?? entry.authority}</PhubBadge>
                  {entry.scope === "vendor" ? <span className="phub-muted">{companyName(snapshot.companies, entry.companyId)}</span> : null}
                  <strong>{entry.title}</strong>
                </div>
                {entry.conflictOf ? <div className="phub-conflict-tip"><ShieldAlert size={12} />检测到同作用域同名但内容不同的条目（{entry.conflictOf}）；请核对两处来源后确认口径或使用「取代」。</div> : null}
                <p className="phub-knowledge-body">{entry.body}</p>
                <div className="phub-knowledge-foot">
                  <span>{entry.createdByName || "—"} · {fmtDateTime(entry.createdAt)}{entry.confirmedByName ? ` · 确认 ${entry.confirmedByName}` : ""}</span>
                  <span className="phub-knowledge-evidence">
                    {entry.source && entry.source !== "manual" ? <PhubBadge tone="neutral">来源 {entry.source}</PhubBadge> : null}
                    {entry.evidence ? <em title={entry.evidence}>证据：{entry.evidence}</em> : null}
                    {(entry.tags ?? []).map((tag) => <span className="phub-tag" key={tag}>#{tag}</span>)}
                  </span>
                  <span className="phub-row-actions">
                    {canConfirm && (canConfirmMaster || canConfirmVendor) ? <button type="button" className="phub-mini-btn is-primary" disabled={Boolean(busy)} onClick={() => void confirmEntry(entry, canWriteMaster && entry.scope !== "vendor" ? "authoritative" : "confirmed")}><CheckCircle2 size={11} />{canWriteMaster && entry.scope !== "vendor" ? "设为权威" : "确认"}</button> : null}
                    {entry.authority !== "superseded" && entry.authority !== "proposed" ? <button type="button" className="phub-mini-btn" disabled={Boolean(busy)} onClick={() => setSupersede({ id: entry.id, title: entry.title, body: entry.body })}><GitBranch size={11} />取代</button> : null}
                    {canEdit ? <button type="button" className="phub-icon-btn" title="编辑" onClick={() => openForm(entry)}><Pencil size={12} /></button> : null}
                    {canDelete ? <button type="button" className="phub-icon-btn is-danger" title="删除" onClick={() => void removeEntry(entry)}><Trash2 size={12} /></button> : null}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {form ? (
        <PhubModal title={form.id ? "编辑记忆条目" : "新增记忆条目"} wide busy={Boolean(busy)} onClose={() => setForm(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void saveForm()}>保存</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <div className="phub-form-grid">
            <Field label="作用域" hint={KNOWLEDGE_SCOPE_HINTS[form.scope]}>
              <AppSelect value={form.scope} onChange={(value) => setForm({ ...form, scope: value as KnowledgeScope, companyId: value === "vendor" ? (form.companyId || access.companyId || vendorCompanies[0]?.id || "") : "" })} ariaLabel="记忆作用域" disabled={Boolean(form.id)} options={KNOWLEDGE_SCOPES.filter((scope) => (scope === "vendor" ? canWriteVendor : canWriteMaster)).map((scope) => ({ value: scope, label: KNOWLEDGE_SCOPE_LABELS[scope] }))} />
            </Field>
            {form.scope === "vendor" ? (
              <Field label="归属厂家（必填）">
                <AppSelect value={form.companyId} onChange={(v) => setForm({ ...form, companyId: v })} ariaLabel="归属厂家" options={vendorCompanies.map((c) => ({ value: c.id, label: c.name }))} />
              </Field>
            ) : (
              <Field label="关联子系统（可选）">
                <AppSelect value={form.subsystemId} onChange={(v) => setForm({ ...form, subsystemId: v })} ariaLabel="关联子系统" options={[{ value: "", label: "不指定" }, ...project.subsystems.map((s) => ({ value: s.id, label: s.name }))]} />
              </Field>
            )}
            <Field label="标题（必填）" wide><input className="phub-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="如：统一身份认证接口字段口径" /></Field>
            <Field label="正文（必填）" wide><textarea className="phub-input phub-textarea" rows={4} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="明确结论、适用范围与出处；不要只写结论不写依据" /></Field>
            <Field label="来源">
              <AppSelect value={form.source} onChange={(v) => setForm({ ...form, source: v })} ariaLabel="来源" options={[{ value: "manual", label: "人工录入" }, { value: "meeting", label: "会议决议" }, { value: "submission", label: "交付提交" }, { value: "requirement", label: "需求基线" }, { value: "import", label: "外部系统导入" }]} />
            </Field>
            <Field label="证据（可选）"><input className="phub-input" value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })} placeholder="会议编号/提交编号/文件链接" /></Field>
            {canWriteMaster && form.scope !== "vendor" ? (
              <Field label="权威等级">
                <AppSelect value={form.authority} onChange={(v) => setForm({ ...form, authority: v })} ariaLabel="权威等级" options={[{ value: "proposed", label: "建议/待确认" }, { value: "confirmed", label: "已确认" }, { value: "authoritative", label: "权威口径" }]} />
              </Field>
            ) : null}
            <Field label="标签（用逗号分隔）"><input className="phub-input" value={form.tagsText} onChange={(e) => setForm({ ...form, tagsText: e.target.value })} placeholder="接口，租户，口径" /></Field>
          </div>
          <p className="phub-form-note">已确认/权威条目不可直接覆盖；改口径请用「取代」生成新版本，旧条目标记为已被替代，保留完整证据链。</p>
        </PhubModal>
      ) : null}

      {supersede ? (
        <PhubModal title={`取代记忆：${supersede.title}`} busy={Boolean(busy)} onClose={() => setSupersede(null)} footer={<><button type="button" className="secondary-setting" onClick={() => setSupersede(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void submitSupersede()}>生成新版本</button></>}>
          {error ? <div className="phub-error">{error}</div> : null}
          <p className="phub-muted">旧条目会保留并将权威等级标为「已被替代」，新条目建立 supersedes 关联；后续检索以新版本为准。</p>
          <div className="phub-form-grid">
            <Field label="标题" wide><input className="phub-input" value={supersede.title} onChange={(e) => setSupersede({ ...supersede, title: e.target.value })} /></Field>
            <Field label="新版本正文（必填）" wide><textarea className="phub-input phub-textarea" rows={5} value={supersede.body} onChange={(e) => setSupersede({ ...supersede, body: e.target.value })} /></Field>
          </div>
        </PhubModal>
      ) : null}
    </div>
  );
}
