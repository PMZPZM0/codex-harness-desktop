/**
 * 智能体 · 文件工作台（12-31「智能体文件管理」）：管理该智能体的个人档案（仿 QwenPaw agent 工作区）。
 *
 * 左列：文件列表（身份 / 行为规范 / 记忆与关系 / 自定义 分组）+ 新建自定义 .md；
 * 中列：frontmatter（标题 / 摘要 / 何时读）+ Markdown 正文 + 保存 + 注入预览。
 * 落盘与校验全在主进程（`electron/agent-files.ts`）；本组件只调 `agentfiles:*` 通道，不做第二套规则。
 */
import { useCallback, useEffect, useState } from "react";
import { Eye, FileText, Plus, Save, Trash2 } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";

/** 主进程 `agentfiles:list` 的单个文件视图（与 IPC 返回形状一致）。 */
type AgentFileItem = {
  name: string;
  kind: string;
  group: string;
  title: string;
  summary: string;
  readWhen: string;
  body: string;
  updatedAt: number;
  size: number;
};

const GROUP_LABEL: Record<string, string> = { identity: "身份", rules: "行为规范", memory: "记忆与关系", custom: "自定义" };
const GROUP_ORDER = ["identity", "rules", "memory", "custom"];

/** 错误对象 → 可读文案。 */
function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String((error as { message?: unknown }).message ?? "");
  return String(error ?? "");
}

/** 智能体文件工作台弹窗（12-31）：左边文件树 + 右边编辑区 + 注入预览；所有落盘走 `agentfiles:*` 通道。 */
export function AgentFilesDialog({ agentId, agentName, onClose }: { agentId: string; agentName: string; onClose: () => void }) {
  const [fileList, setFileList] = useState<AgentFileItem[]>([]);
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [readWhen, setReadWhen] = useState("");
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [newName, setNewName] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState("");

  const reload = useCallback(async (): Promise<AgentFileItem[]> => {
    await window.codex.ensureAgentFiles(agentId, agentName).catch(() => undefined);
    const list = await window.codex.listAgentFiles(agentId).catch(() => [] as AgentFileItem[]);
    setFileList(list);
    setSelected((cur) => (cur && list.some((item) => item.name === cur) ? cur : list[0]?.name ?? ""));
    return list;
  }, [agentId, agentName]);

  useEffect(() => { void reload(); }, [reload]);

  /* 选中文件后向主进程读一次最新内容（readAgentFile：list 只给列表，正文以单文件读取为准）。 */
  useEffect(() => {
    let cancelled = false;
    const hit = fileList.find((item) => item.name === selected);
    if (!hit) { setTitle(""); setSummary(""); setReadWhen(""); setBody(""); return; }
    void window.codex.readAgentFile(agentId, selected).then((view) => {
      if (cancelled) return;
      const f = view ?? hit;
      setTitle(f.title);
      setSummary(f.summary);
      setReadWhen(f.readWhen);
      setBody(f.body);
      setNotice("");
    }).catch(() => {
      if (cancelled) return;
      setTitle(hit.title);
      setSummary(hit.summary);
      setReadWhen(hit.readWhen);
      setBody(hit.body);
    });
    return () => { cancelled = true; };
  }, [selected, fileList, agentId]);

  const current = fileList.find((item) => item.name === selected) ?? null;

  const save = async () => {
    if (!selected || saving) return;
    setSaving(true);
    const res = await window.codex.writeAgentFile(agentId, selected, { title, summary, readWhen, body })
      .catch((error: unknown) => ({ ok: false, error: errorText(error) }));
    setSaving(false);
    if (!res.ok) { setNotice(res.error ?? "保存失败"); return; }
    setNotice("已保存 · 下一条消息生效");
    await reload();
  };

  const create = async () => {
    let rel = newName.trim();
    if (!rel) return;
    if (!rel.toLowerCase().endsWith(".md")) rel += ".md";
    const res = await window.codex.writeAgentFile(agentId, rel, { body: `# ${rel.replace(/\.md$/i, "")}\n\n` })
      .catch((error: unknown) => ({ ok: false, error: errorText(error) }));
    if (!res.ok) { setNotice(res.error ?? "新建失败"); return; }
    setNewName("");
    await reload();
    setSelected((("file" in res ? res.file?.name : undefined) ?? rel));
  };

  const remove = async () => {
    if (!current || current.kind !== "custom") return;
    const res = await window.codex.removeAgentFile(agentId, current.name).catch((error: unknown) => ({ ok: false, error: errorText(error) }));
    if (!res.ok) { setNotice(res.error ?? "删除失败"); return; }
    setSelected("");
    await reload();
  };

  const loadPreview = async () => {
    const res = await window.codex.agentFilesInjection(agentId).catch(() => ({ text: "" }));
    setPreview(String(res?.text ?? ""));
    setPreviewOpen(true);
  };

  const groups = GROUP_ORDER.map((group) => ({ group, items: fileList.filter((item) => (item.group || "custom") === group) })).filter((entry) => entry.items.length);
  const overrideGroup = fileList.filter((item) => !GROUP_ORDER.includes(item.group || "custom"));

  return (
    <SettingsDialog
      title={`文件 · ${agentName}`}
      hint="个人档案：身份 / 行为规范 / 记忆与关系（SOUL / AGENTS / PROFILE 会注入该智能体的对话；改动下一条消息生效）"
      icon={<FileText size={15} />}
      size="lg"
      onClose={onClose}
    >
      <div className="agent-files-wrap">
        <aside className="agent-files-list">
          {groups.map((entry) => (
            <div key={entry.group} className="agent-files-group">
              <div className="agent-files-group-label">{GROUP_LABEL[entry.group] ?? entry.group}</div>
              {entry.items.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  className={"agent-files-item" + (item.name === selected ? " is-active" : "")}
                  onClick={() => setSelected(item.name)}
                  title={`${item.name} · ${item.summary || item.title}`}
                >
                  <strong>{item.name}</strong>
                  <small>{item.summary || item.title}</small>
                </button>
              ))}
            </div>
          ))}
          {overrideGroup.length ? (
            <div className="agent-files-group">
              <div className="agent-files-group-label">其它</div>
              {overrideGroup.map((item) => (
                <button key={item.name} type="button" className={"agent-files-item" + (item.name === selected ? " is-active" : "")} onClick={() => setSelected(item.name)}>
                  <strong>{item.name}</strong>
                  <small>{item.summary || item.title}</small>
                </button>
              ))}
            </div>
          ) : null}
          <div className="agent-files-new">
            <input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="自定义文件名，如 checklists/交付检查.md" onKeyDown={(event) => { if (event.key === "Enter") void create(); }} />
            <button type="button" className="secondary-setting" disabled={!newName.trim()} onClick={() => void create()}><Plus size={12} />新建</button>
          </div>
        </aside>

        <section className="agent-files-editor">
          {current ? (
            <>
              <div className="agent-files-editor-head">
                <strong>{current.name}</strong>
                {current.kind === "custom" ? (
                  <button type="button" className="secondary-setting is-danger" onClick={() => void remove()}><Trash2 size={12} />删除</button>
                ) : null}
              </div>
              <div className="agent-files-meta">
                <label><span>标题</span><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="frontmatter: title" /></label>
                <label><span>摘要</span><input value={summary} onChange={(event) => setSummary(event.target.value)} placeholder="一句话（注入/列表用）" /></label>
                <label><span>何时读</span><input value={readWhen} onChange={(event) => setReadWhen(event.target.value)} placeholder="frontmatter: readWhen" /></label>
              </div>
              <textarea className="agent-files-body" value={body} onChange={(event) => setBody(event.target.value)} spellCheck={false} placeholder="Markdown 正文" />
              <div className="agent-files-foot">
                <span className="agent-files-count">{body.length} 字{notice ? ` · ${notice}` : ""}</span>
                <div className="agent-files-actions">
                  <button type="button" className="secondary-setting" onClick={() => void loadPreview()}><Eye size={12} />注入预览</button>
                  <button type="button" className="primary-setting" disabled={saving} onClick={() => void save()}><Save size={12} />{saving ? "保存中…" : "保存"}</button>
                </div>
              </div>
              {previewOpen ? (
                <div className="agent-files-preview">
                  <div className="agent-files-preview-head">
                    <span>注入预览 · {preview.length} 字符（SOUL / AGENTS / PROFILE 三份合计，上限 6000）</span>
                    <button type="button" className="secondary-setting" onClick={() => setPreviewOpen(false)}>收起</button>
                  </div>
                  <pre>{preview || "（还没有可注入的内容）"}</pre>
                </div>
              ) : null}
            </>
          ) : (
            <div className="agent-files-empty">左侧选择一个文件，或新建自定义文件。</div>
          )}
        </section>
      </div>
    </SettingsDialog>
  );
}
