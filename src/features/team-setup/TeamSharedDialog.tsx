/**
 * 团队共享文件夹弹窗（12-31）：目录树 + 文件编辑 + 权限表只读视图 + 最近审计。
 *
 * 落盘/ACL 执行端在主进程 `electron/team-shared.ts`（本地用户视角 subject=user）；
 * 本组件只调 `teamshared:*` 通道（`ensureTeamShared` 首次打开会补模板与默认 ACL）。
 */
import { useCallback, useEffect, useState } from "react";
import { FolderOpen, Save } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";

type SharedFile = { path: string; title: string; summary: string; body: string; updatedAt: number; size: number };
type AuditRow = { at: number; actor: string; action: string; path: string; ok: boolean; code?: string };

const ACL_TEXT = "user / lead 恒可读写；member 默认只读，norms/** 与 SOP/** 可带入上下文（use）；edit 与 use 独立。";

/** 团队共享文件夹弹窗（12-31）：文件树 + 编辑保存 + 删除（二次点击确认）+ ACL 只读视图 + 最近审计。 */
export function TeamSharedDialog({ groupId, groupName, onClose }: { groupId: string; groupName: string; onClose: () => void }) {
  const [sharedFiles, setSharedFiles] = useState<SharedFile[]>([]);
  const [acl, setAcl] = useState<unknown>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState("");
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async (): Promise<SharedFile[]> => {
    await window.codex.ensureTeamShared(groupId, groupName).catch(() => undefined);
    const res = await window.codex.listTeamShared(groupId).catch(() => ({ files: [] as SharedFile[] }));
    const list = Array.isArray(res?.files) ? (res.files as SharedFile[]) : [];
    setSharedFiles(list);
    setSelected((cur) => (cur && list.some((f) => f.path === cur) ? cur : list[0]?.path ?? ""));
    const rows = await window.codex.readTeamSharedAudit(groupId, 12).catch(() => [] as AuditRow[]);
    setAudit(Array.isArray(rows) ? rows : []);
    const aclNow = await window.codex.getTeamSharedAcl(groupId).catch(() => null);
    setAcl(aclNow);
    return list;
  }, [groupId, groupName]);

  useEffect(() => { void reload(); }, [reload]);

  /* 选中文件后向主进程读一次正文（readTeamShared 走 ACL read 判定，本地用户视角恒可）。 */
  useEffect(() => {
    let cancelled = false;
    setConfirmRemove(false);
    const hit = sharedFiles.find((f) => f.path === selected);
    setTitle(hit?.title ?? "");
    setSummary(hit?.summary ?? "");
    setBody(hit?.body ?? "");
    setNotice("");
    if (!selected) return;
    void window.codex.readTeamShared(groupId, selected).then((res) => {
      if (cancelled || !res?.ok || !res.file) return;
      setTitle(res.file.title);
      setSummary(res.file.summary);
      setBody(res.file.body);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [selected, sharedFiles, groupId]);

  const current = sharedFiles.find((f) => f.path === selected) ?? null;

  const remove = async () => {
    if (!current) return;
    if (!confirmRemove) { setConfirmRemove(true); setNotice("再点一次「确认删除」将删除这个共享文件（会记入审计）"); return; }
    const res = await window.codex.removeTeamShared(groupId, current.path).catch((error: unknown) => ({ ok: false, error: String((error as Error)?.message ?? error) }));
    setConfirmRemove(false);
    if (!res.ok) { setNotice(res.error ?? "删除失败"); return; }
    setSelected("");
    await reload();
  };

  const save = async () => {
    if (!current || saving) return;
    setSaving(true);
    const res = await window.codex.writeTeamShared(groupId, current.path, { title, summary, body })
      .catch((error: unknown) => ({ ok: false, error: String((error as Error)?.message ?? error) }));
    setSaving(false);
    if (!res.ok) { setNotice(res.error || "保存失败"); return; }
    setNotice("已保存（文件变更会出现在审计里）");
    await reload();
  };

  return (
    <SettingsDialog
      title={`团队共享文件夹 · ${groupName}`}
      hint="团队工作规范、SOP 与协作流程（成员机器人经 team_shared_read/write 按 ACL 访问；use=true 的规范会带入上下文）"
      icon={<FolderOpen size={15} />}
      size="lg"
      onClose={onClose}
    >
      <div className="team-shared-wrap">
        <aside className="team-shared-list">
          {sharedFiles.map((f) => (
            <button key={f.path} type="button" className={"team-shared-item" + (f.path === selected ? " is-active" : "")} onClick={() => setSelected(f.path)} title={f.path}>
              <strong>{f.title || f.path}</strong>
              <small>{f.path}</small>
            </button>
          ))}
          {sharedFiles.length === 0 ? <small className="team-shared-empty">还没有共享文件。</small> : null}
        </aside>
        <section className="team-shared-editor">
          {current ? (
            <>
              <div className="team-shared-editor-head">
                <strong>{current.path}</strong>
                <span className="team-shared-head-right">
                  <small>{current.size} 字节</small>
                  <button type="button" className="secondary-setting is-danger" onClick={() => void remove()}>{confirmRemove ? "确认删除" : "删除"}</button>
                </span>
              </div>
              <div className="team-shared-meta">
                <label><span>标题</span><input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
                <label><span>摘要</span><input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="一句话（use 注入时显示）" /></label>
              </div>
              <textarea className="team-shared-body" value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} />
              <div className="team-shared-foot">
                <span className="team-shared-notice">{notice || ACL_TEXT}</span>
                <button type="button" className="primary-setting" disabled={saving} onClick={() => void save()}><Save size={12} />{saving ? "保存中…" : "保存"}</button>
              </div>
            </>
          ) : (
            <div className="team-shared-empty">左侧选择一个共享文件。</div>
          )}
          {acl ? (
            <details className="team-shared-acl">
              <summary>权限表（_acl.json · 只读）</summary>
              <pre>{JSON.stringify(acl, null, 2)}</pre>
            </details>
          ) : null}
          {audit.length ? (
            <div className="team-shared-audit">
              <div className="team-shared-audit-title">最近操作</div>
              {audit.map((row, idx) => (
                <div key={idx} className={"team-shared-audit-row" + (row.ok ? "" : " is-deny")}>
                  <span>{new Date(row.at).toLocaleString("zh-CN")}</span>
                  <span>{row.actor} · {row.action}</span>
                  <span>{row.path}{row.ok ? "" : ` · ${row.code ?? "拒绝"}`}</span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      </div>
    </SettingsDialog>
  );
}
