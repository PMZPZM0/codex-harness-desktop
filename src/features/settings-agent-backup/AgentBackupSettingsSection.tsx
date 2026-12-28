/**
 * 设置 ·「智能体备份」（12-28，参考 QwenPaw 的备份与恢复）：
 *   · 备份库：列表、创建（完整 / 部分 + 逐项勾选 + 勾选智能体）、导入、导出、删除；
 *   · 恢复：整体恢复（整份替换）与自定义恢复（勾模块 / 智能体，可先自动建恢复前备份）；
 *   · 备份文件是 zip，落盘与恢复逻辑全在主进程（electron/agent-backup.ts），这里只展示与收集输入。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArchiveRestore,
  Bot,
  Check,
  CircleAlert,
  Download,
  Info,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { SettingsPageHero } from "../../components/SettingsPageHero";
import { useEscapeLayer } from "../../hooks/useEscapeLayer";
import {
  AGENT_BACKUP_LIMITS,
  AGENT_BACKUP_MODULES,
  agentBackupModule,
  defaultModulesForMode,
  formatBackupSize,
  moduleLabels,
} from "../../lib/agent-backup.mjs";

type BackupRow = Awaited<ReturnType<typeof window.codex.agentBackupList>>["backups"][number];
type AgentOption = Awaited<ReturnType<typeof window.codex.agentBackupAgents>>["agents"][number];

export type AgentBackupSettingsSectionProps = {
  onNotice?: (message: string) => void;
  openAppConfirm?: (title: string, message: string, confirmLabel?: string) => Promise<boolean>;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** 智能体备份设置页：备份库 + 创建 / 恢复对话框。 */
export function AgentBackupSettingsSection({ onNotice, openAppConfirm }: AgentBackupSettingsSectionProps) {
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [lastRestore, setLastRestore] = useState<{ restored: string[]; preBackupId?: string | undefined; warnings: string[] } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [list, agentList] = await Promise.all([window.codex.agentBackupList(), window.codex.agentBackupAgents()]);
      setBackups(Array.isArray(list.backups) ? list.backups : []);
      setAgents(Array.isArray(agentList.agents) ? agentList.agents : []);
      if (!list.ok && list.error) setError(list.error);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  /* ── 创建备份对话框 ── */
  const [createOpen, setCreateOpen] = useState(false);
  const [cMode, setCMode] = useState<"full" | "partial">("full");
  const [cModules, setCModules] = useState<string[]>(() => defaultModulesForMode("partial"));
  const [cAgents, setCAgents] = useState<string[]>([]);
  const [cName, setCName] = useState("");
  const [cDesc, setCDesc] = useState("");
  const [cError, setCError] = useState("");
  const [cBusy, setCBusy] = useState(false);

  const openCreate = () => {
    setCMode("full");
    setCModules(defaultModulesForMode("partial"));
    setCAgents(agents.map((item) => item.id));
    setCName("");
    setCDesc("");
    setCError("");
    setCreateOpen(true);
    void refresh();
    /* 刚打开设置页、智能体列表还没拉完时点创建：再补拉一次并回填选中（避免一直 0 选中被拦）。 */
    void window.codex.agentBackupAgents().then((res) => {
      if (!res.ok || !Array.isArray(res.agents)) return;
      setAgents(res.agents);
      setCAgents((cur) => (cur.length ? cur : res.agents.map((item) => item.id)));
    }).catch(() => undefined);
  };
  const closeCreate = () => { if (!cBusy) setCreateOpen(false); };
  useEscapeLayer(createOpen, closeCreate);

  const toggleModule = (id: string) => {
    setCModules((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (id === "agents" && !cur.includes(id) && next.includes("agents") && !cAgents.length) setCAgents(agents.map((item) => item.id));
      return next;
    });
  };
  const toggleAgent = (id: string) => setCAgents((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const sensitivePicked = cMode === "full" || cModules.some((id) => Boolean(agentBackupModule(id)?.sensitive));

  const submitCreate = async () => {
    if (cBusy) return;
    setCError("");
    if (cMode === "partial") {
      if (!cModules.length) { setCError("请至少勾选一项要备份的内容"); return; }
      if (cModules.includes("agents") && agents.length > 0 && !cAgents.length) {
        setCError("请至少勾选一个智能体（或取消勾选「智能体与配置」）"); return;
      }
    }
    setCBusy(true);
    try {
      const res = await window.codex.agentBackupCreate({
        mode: cMode,
        modules: cMode === "partial" ? cModules : undefined,
        agents: cMode === "partial" && cModules.includes("agents") ? cAgents : undefined,
        name: cName,
        description: cDesc,
      });
      if (!res.ok || !res.backup) { setCError(res.error ?? "创建备份失败"); return; }
      setCreateOpen(false);
      onNotice?.(`已创建备份「${res.backup.name}」`);
      await refresh();
    } catch (err) {
      setCError(errorText(err));
    } finally {
      setCBusy(false);
    }
  };

  /* ── 恢复对话框 ── */
  const [restoreOf, setRestoreOf] = useState<BackupRow | null>(null);
  const [rMode, setRMode] = useState<"custom" | "full">("custom");
  const [rModules, setRModules] = useState<string[]>([]);
  const [rAgents, setRAgents] = useState<string[]>([]);
  const [rPreBackup, setRPreBackup] = useState(true);
  const [rError, setRError] = useState("");
  const [rBusy, setRBusy] = useState(false);

  const openRestore = (row: BackupRow) => {
    setRMode("custom");
    setRModules([...row.modules]);
    setRAgents([...row.agents]);
    setRPreBackup(true);
    setRError("");
    setRestoreOf(row);
  };
  const closeRestore = () => { if (!rBusy) setRestoreOf(null); };
  useEscapeLayer(!!restoreOf, closeRestore);

  const toggleRestoreModule = (id: string) => {
    setRModules((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };
  const toggleRestoreAgent = (id: string) => setRAgents((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const submitRestore = async () => {
    if (!restoreOf || rBusy) return;
    setRError("");
    if (rMode === "custom" && !rModules.length) { setRError("请至少勾选一项要恢复的内容"); return; }
    if (rMode === "custom" && rModules.includes("agents") && restoreAgentOptions.length > 0 && !rAgents.length) {
      setRError("请至少勾选一个要恢复的智能体（或取消勾选「智能体与配置」）"); return;
    }
    setRBusy(true);
    try {
      const res = await window.codex.agentBackupRestore({
        id: restoreOf.id,
        mode: rMode,
        modules: rMode === "custom" ? rModules : restoreOf.modules,
        agents: rMode === "custom" && rModules.includes("agents") ? rAgents : undefined,
        preBackup: rPreBackup,
      });
      if (!res.ok) { setRError(res.error ?? "恢复失败"); return; }
      setRestoreOf(null);
      setLastRestore({ restored: res.restored ?? [], preBackupId: res.preBackupId, warnings: Array.isArray(res.warnings) ? res.warnings : [] });
      onNotice?.(`已恢复「${restoreOf.name}」，重启应用后生效`);
      await refresh();
    } catch (err) {
      setRError(errorText(err));
    } finally {
      setRBusy(false);
    }
  };

  /* ── 行操作：导出 / 删除 / 导入 ── */
  const exportBackup = async (row: BackupRow) => {
    if (busy) return;
    setBusy(`export:${row.id}`);
    setError("");
    try {
      const res = await window.codex.agentBackupExport({ id: row.id });
      if (res.ok && res.path) onNotice?.(`已导出到 ${res.path}`);
      else if (!res.canceled) setError(res.error ?? "导出失败");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const deleteBackup = async (row: BackupRow) => {
    if (busy) return;
    const ok = await openAppConfirm?.(`删除备份「${row.name}」？`, "只会删除这份备份文件，不影响当前正在使用的数据。", "删除备份");
    if (!ok) return;
    setBusy(`delete:${row.id}`);
    setError("");
    try {
      const res = await window.codex.agentBackupDelete({ id: row.id });
      if (!res.ok) { setError(res.error ?? "删除失败"); return; }
      onNotice?.(`已删除备份「${row.name}」`);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const importBackup = async () => {
    if (busy) return;
    setError("");
    setBusy("import");
    try {
      const res = await window.codex.agentBackupImport({ overwrite: false });
      if (res.canceled) return;
      if (res.conflict && res.meta) {
        const ok = await openAppConfirm?.(
          "备份已存在",
          `备份库里已有同 ID 的备份「${res.meta.name}」（${res.meta.id}）。覆盖它吗？`,
          "覆盖导入",
        );
        if (!ok) return;
        const again = await window.codex.agentBackupImport({ overwrite: true, token: res.token });
        if (!again.ok || !again.backup) { setError(again.error ?? "导入失败"); return; }
        onNotice?.(`已覆盖导入备份「${again.backup.name}」`);
        await refresh();
        return;
      }
      if (!res.ok || !res.backup) { setError(res.error ?? "导入失败"); return; }
      onNotice?.(`已导入备份「${res.backup.name}」`);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const restoreAgentOptions = useMemo(() => {
    if (!restoreOf) return [];
    return restoreOf.agents.map((id) => ({ id, name: restoreOf.agentNames?.[id] || id }));
  }, [restoreOf]);
  /* 恢复选择里是否含敏感模块（密钥 / 渠道凭据）—— 换机可能解不开，恢复后会给逐项提示。 */
  const restoreHasSensitive = Boolean(restoreOf && (rMode === "full" ? restoreOf.sensitive : rModules.some((id) => Boolean(agentBackupModule(id)?.sensitive))));

  const createAgentAll = agents.length > 0 && cAgents.length === agents.length;

  return (
    <section className="settings-section stack settings-exp-page ab-page" data-testid="agent-backup-settings">
      <SettingsPageHero
        icon={<ArchiveRestore size={20} />}
        title="智能体备份"
        subtitle="把智能体配置、技能、记忆等打成备份包，可导出、导入与恢复；支持完整备份或按需勾选内容。"
        hint={`${backups.length} 个备份`}
      />

      {lastRestore && (
        <div className="settings-exp-card ab-done-card">
          <div className="ab-done-body">
            <span className="ab-done-icon"><Check size={14} /></span>
            <span className="ab-done-text">
              <b>恢复完成</b>
              <small>已恢复：{moduleLabels(lastRestore.restored).join("、") || "无"}{lastRestore.preBackupId ? " · 已自动创建恢复前备份" : ""}。重启应用后生效。</small>
              {lastRestore.warnings.length > 0 && (
                <span className="ab-done-warnings" role="note">
                  {lastRestore.warnings.map((warn, index) => (
                    <span className="ab-done-warn" key={index}><ShieldAlert size={11} />{warn}</span>
                  ))}
                </span>
              )}
            </span>
            <button type="button" className="primary-setting" onClick={() => { void window.codex.relaunchApp(); }}>
              <RotateCcw size={13} />立即重启
            </button>
            <button type="button" className="ab-icon-btn" title="关闭提示" onClick={() => setLastRestore(null)}><X size={14} /></button>
          </div>
        </div>
      )}

      <div className="settings-exp-card ab-card">
        <div className="settings-card-head">
          <ArchiveRestore size={15} />
          <strong>备份库</strong>
          <span className="ab-head-actions">
            <button type="button" className="primary-setting" disabled={busy !== "" || cBusy} onClick={openCreate}>
              <ArchiveRestore size={13} />创建备份
            </button>
            <button type="button" className="secondary-setting" disabled={busy !== ""} onClick={() => void importBackup()}>
              {busy === "import" ? <LoaderCircle size={13} className="spin" /> : <Upload size={13} />}导入备份
            </button>
            <button type="button" className="secondary-setting" disabled={busy !== ""} onClick={() => void refresh()} title="刷新列表">
              <RefreshCw size={13} />刷新
            </button>
          </span>
        </div>
        <div className="settings-card-body ab-body">
          {error && <div className="ab-error"><CircleAlert size={13} />{error}</div>}
          {loading ? (
            <div className="ab-loading"><LoaderCircle size={14} className="spin" />读取备份列表…</div>
          ) : !backups.length ? (
            <div className="ab-empty">
              <ArchiveRestore size={22} />
              <b>还没有备份</b>
              <small>点右上角「创建备份」：完整备份一键打包全部内容，或切到「部分备份」按需勾选。</small>
            </div>
          ) : (
            <div className="ab-list">
              {backups.map((row) => (
                <div className="ab-row" key={row.id} data-backup-id={row.id}>
                  <span className="ab-row-icon"><ArchiveRestore size={16} /></span>
                  <div className="ab-row-main">
                    <div className="ab-row-title">
                      <strong title={row.name}>{row.name}</strong>
                      <span className={`ab-badge${row.mode === "full" ? " is-full" : ""}`}>{row.mode === "full" ? "完整" : "部分"}</span>
                      {row.sensitive && <span className="ab-badge is-sensitive"><ShieldAlert size={10} />含敏感信息</span>}
                    </div>
                    {row.description && <p className="ab-row-desc">{row.description}</p>}
                    <div className="ab-row-tags">
                      {moduleLabels(row.modules).map((label) => <span className="ab-tag" key={label}>{label}</span>)}
                      {row.agents.length > 0 && <span className="ab-tag is-agent"><Bot size={10} />{row.agents.length} 个智能体</span>}
                    </div>
                    <div className="ab-row-meta">
                      <span>{fmtTime(row.createdAt)}</span>
                      <span>{formatBackupSize(row.size)}</span>
                      {row.appVersion && <span>v{row.appVersion}</span>}
                      <span className="ab-row-id" title={row.id}>{row.id}</span>
                    </div>
                  </div>
                  <div className="ab-row-actions">
                    <button type="button" className="secondary-setting" disabled={busy !== "" || cBusy} onClick={() => openRestore(row)}>
                      <RotateCcw size={13} />恢复
                    </button>
                    <button type="button" className="ab-icon-btn" title="导出为本地 zip" disabled={busy !== ""} onClick={() => void exportBackup(row)}>
                      {busy === `export:${row.id}` ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}
                    </button>
                    <button type="button" className="ab-icon-btn is-danger" title="删除备份" disabled={busy !== ""} onClick={() => void deleteBackup(row)}>
                      {busy === `delete:${row.id}` ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="ab-footnote">
        <Info size={14} />
        <span>
          备份包是 zip 文件，存放在本机数据目录的 <code>agent-backups/</code> 下；完整备份或勾选敏感项时会包含
<strong>机器人渠道账号凭据（飞书 / QQ / 钉钉 / Telegram / 企微 / 微信）与模型密钥、中转站 / OpenAI 订阅令牌</strong>，请勿分享给他人。密钥由本机系统密钥库加密，换机恢复后会在结果里提示哪些需要重新填写或重新登录。
          单份备份打包内容上限 <strong>{formatBackupSize(AGENT_BACKUP_LIMITS.maxSourceBytes)}</strong>，备份库最多 <strong>{AGENT_BACKUP_LIMITS.maxCount} 份</strong>；项目工作区数据只写回本机已知且仍存在的项目目录。
          恢复会修改当前配置，恢复完成后<strong>重启应用</strong>生效。
        </span>
      </div>

      {/* ── 创建备份对话框 ── */}
      {createOpen && createPortal(
        <div className="modal-backdrop agent-ask-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeCreate(); }}>
          <div className="agent-ask-card ab-modal" role="dialog" aria-modal="true" aria-label="创建智能体备份">
            <header className="ab-modal-head">
              <ArchiveRestore size={17} />
              <strong>创建智能体备份</strong>
              <button type="button" className="ab-icon-btn" title="关闭" disabled={cBusy} onClick={closeCreate}><X size={15} /></button>
            </header>
            <div className="ab-modal-body">
              <div className="ab-field">
                <label htmlFor="ab-create-name">名称</label>
                <input id="ab-create-name" className="ab-input" value={cName} maxLength={80} placeholder="留空自动命名（智能体备份 + 时间）" onChange={(event) => setCName(event.target.value)} />
              </div>
              <div className="ab-field">
                <label htmlFor="ab-create-desc">描述（可选）</label>
                <textarea id="ab-create-desc" className="ab-input ab-textarea" rows={2} value={cDesc} maxLength={300} placeholder="例如：升级前留底 / 迁移到另一台电脑" onChange={(event) => setCDesc(event.target.value)} />
              </div>

              <div className="ab-section-title">备份模式</div>
              <div className="ab-mode-grid" role="radiogroup" aria-label="备份模式">
                <button type="button" role="radio" aria-checked={cMode === "full"} className={`ab-mode-option${cMode === "full" ? " active" : ""}`} onClick={() => setCMode("full")}>
                  <span className="ab-mode-copy">
                    <b>完整备份</b>
                    <small>打包全部内容：智能体与配置、技能、记忆、CLI 会话、机器人连接、模型与密钥。</small>
                  </span>
                  <span className="ab-mode-check" aria-hidden><Check size={12} /></span>
                </button>
                <button type="button" role="radio" aria-checked={cMode === "partial"} className={`ab-mode-option${cMode === "partial" ? " active" : ""}`} onClick={() => setCMode("partial")}>
                  <span className="ab-mode-copy">
                    <b>部分备份</b>
                    <small>自行勾选要备份的内容与智能体；敏感项默认不勾选。</small>
                  </span>
                  <span className="ab-mode-check" aria-hidden><Check size={12} /></span>
                </button>
              </div>

              {cMode === "partial" && (
                <>
                  <div className="ab-section-title">要备份的内容</div>
                  <div className="ab-check-list">
                    {AGENT_BACKUP_MODULES.map((mod) => (
                      <label key={mod.id} className={`ab-check-row${cModules.includes(mod.id) ? " is-checked" : ""}`}>
                        <input type="checkbox" checked={cModules.includes(mod.id)} onChange={() => toggleModule(mod.id)} />
                        <span className="ab-check-copy">
                          <b>{mod.label}{mod.sensitive && <em className="ab-sensitive-tag"><ShieldAlert size={10} />含敏感凭据</em>}</b>
                          <small>{mod.desc}</small>
                        </span>
                      </label>
                    ))}
                  </div>

                  {cModules.includes("agents") && (
                    <div className="ab-agents-block">
                      <div className="ab-agents-head">
                        <span className="ab-section-title">要备份的智能体（已选 {cAgents.length} / {agents.length}）</span>
                        <span className="ab-agents-tools">
                          <button type="button" className="ab-link" onClick={() => setCAgents(createAgentAll ? [] : agents.map((item) => item.id))}>{createAgentAll ? "清空" : "全选"}</button>
                        </span>
                      </div>
                      {agents.length ? (
                        <div className="ab-agents-list">
                          {agents.map((item) => (
                            <label key={item.id} className={`ab-agent-row${cAgents.includes(item.id) ? " is-checked" : ""}`}>
                              <input type="checkbox" checked={cAgents.includes(item.id)} onChange={() => toggleAgent(item.id)} />
                              <span className="ab-agent-icon"><Bot size={12} /></span>
                              <span className="ab-agent-copy">
                                <b>{item.name}</b>
                                <small>{item.description || item.id}</small>
                              </span>
                            </label>
                          ))}
                        </div>
                      ) : (
                        <div className="ab-muted-note">还没有创建的智能体；备份仍会包含专家团、子智能体、CLI 智能体与工作伙伴群配置。</div>
                      )}
                    </div>
                  )}
                </>
              )}

              {sensitivePicked && (
                <div className="ab-warning">
                  <ShieldAlert size={14} />
                  <span>此备份可能包含敏感凭据：机器人连接含渠道 <code>bot_token</code> / <code>app_secret</code>，模型与密钥含 API Key。请勿分享给他人。</span>
                </div>
              )}
              {cError && <div className="ab-error"><CircleAlert size={13} />{cError}</div>}
            </div>
            <footer className="ab-modal-foot">
              <button type="button" className="secondary-setting" disabled={cBusy} onClick={closeCreate}>取消</button>
              <button type="button" className="primary-setting" disabled={cBusy} onClick={() => void submitCreate()}>
                {cBusy ? <LoaderCircle size={13} className="spin" /> : <ArchiveRestore size={13} />}创建备份
              </button>
            </footer>
          </div>
        </div>,
        document.body,
      )}

      {/* ── 恢复备份对话框 ── */}
      {restoreOf && createPortal(
        <div className="modal-backdrop agent-ask-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeRestore(); }}>
          <div className="agent-ask-card ab-modal" role="dialog" aria-modal="true" aria-label="恢复备份">
            <header className="ab-modal-head">
              <RotateCcw size={17} />
              <strong>恢复备份「{restoreOf.name}」</strong>
              <button type="button" className="ab-icon-btn" title="关闭" disabled={rBusy} onClick={closeRestore}><X size={15} /></button>
            </header>
            <div className="ab-modal-body">
              <div className="ab-restore-meta">
                {fmtTime(restoreOf.createdAt)} · {formatBackupSize(restoreOf.size)} · {moduleLabels(restoreOf.modules).join("、")}
                {restoreOf.sensitive && <span className="ab-badge is-sensitive"><ShieldAlert size={10} />含敏感信息</span>}
              </div>

              <div className="ab-section-title">恢复模式</div>
              <div className="ab-mode-grid" role="radiogroup" aria-label="恢复模式">
                <button type="button" role="radio" aria-checked={rMode === "custom"} className={`ab-mode-option${rMode === "custom" ? " active" : ""}`} onClick={() => setRMode("custom")}>
                  <span className="ab-mode-copy">
                    <b>自定义恢复</b>
                    <small>只恢复勾选的模块与智能体；没勾选的内容保持不动（合并 / 覆盖写入）。</small>
                  </span>
                  <span className="ab-mode-check" aria-hidden><Check size={12} /></span>
                </button>
                <button type="button" role="radio" aria-checked={rMode === "full"} className={`ab-mode-option${rMode === "full" ? " active" : ""}`} onClick={() => setRMode("full")}>
                  <span className="ab-mode-copy">
                    <b>整体恢复</b>
                    <small>用备份里的内容整份替换本机对应数据（备份里没有的模块不受影响）。</small>
                  </span>
                  <span className="ab-mode-check" aria-hidden><Check size={12} /></span>
                </button>
              </div>

              <div className="ab-section-title">要恢复的内容</div>
              <div className="ab-check-list">
                {restoreOf.modules.map((id) => {
                  const mod = agentBackupModule(id);
                  const checked = rMode === "full" || rModules.includes(id);
                  return (
                    <label key={id} className={`ab-check-row${checked ? " is-checked" : ""}`}>
                      <input type="checkbox" checked={checked} disabled={rMode === "full"} onChange={() => toggleRestoreModule(id)} />
                      <span className="ab-check-copy">
                        <b>{mod?.label ?? id}{mod?.sensitive && <em className="ab-sensitive-tag"><ShieldAlert size={10} />含敏感凭据</em>}</b>
                        <small>{mod?.desc ?? ""}</small>
                      </span>
                    </label>
                  );
                })}
              </div>

              {rMode === "custom" && rModules.includes("agents") && restoreAgentOptions.length > 0 && (
                <div className="ab-agents-block">
                  <div className="ab-agents-head">
                    <span className="ab-section-title">要恢复的智能体（已选 {rAgents.length} / {restoreAgentOptions.length}）</span>
                    <span className="ab-agents-tools">
                      <button type="button" className="ab-link" onClick={() => setRAgents(rAgents.length === restoreAgentOptions.length ? [] : restoreAgentOptions.map((item) => item.id))}>
                        {rAgents.length === restoreAgentOptions.length ? "清空" : "全选"}
                      </button>
                    </span>
                  </div>
                  <div className="ab-agents-list">
                    {restoreAgentOptions.map((item) => (
                      <label key={item.id} className={`ab-agent-row${rAgents.includes(item.id) ? " is-checked" : ""}`}>
                        <input type="checkbox" checked={rAgents.includes(item.id)} onChange={() => toggleRestoreAgent(item.id)} />
                        <span className="ab-agent-icon"><Bot size={12} /></span>
                        <span className="ab-agent-copy"><b>{item.name}</b></span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <label className="ab-prebackup">
                <input type="checkbox" checked={rPreBackup} onChange={(event) => setRPreBackup(event.target.checked)} />
                <span>恢复前先自动创建一份当前状态的完整备份（出现问题可回退）</span>
              </label>

              {restoreHasSensitive && (
                <div className="ab-warning">
                  <ShieldAlert size={14} />
                  <span>包含敏感凭据：密钥由本机系统密钥库加密，换到另一台电脑恢复后可能无法解密（恢复完成时会逐项提示哪些需要重新填写 / 重新登录）。</span>
                </div>
              )}
              <div className="ab-warning">
                <ShieldAlert size={14} />
                <span>恢复会修改当前配置，此操作不可撤销{rPreBackup ? "（可用恢复前备份回退）" : ""}。恢复完成后需要重启应用生效。</span>
              </div>
              {rError && <div className="ab-error"><CircleAlert size={13} />{rError}</div>}
            </div>
            <footer className="ab-modal-foot">
              <button type="button" className="secondary-setting" disabled={rBusy} onClick={closeRestore}>取消</button>
              <button type="button" className="danger primary-setting" disabled={rBusy} onClick={() => void submitRestore()}>
                {rBusy ? <LoaderCircle size={13} className="spin" /> : <RotateCcw size={13} />}开始恢复
              </button>
            </footer>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
