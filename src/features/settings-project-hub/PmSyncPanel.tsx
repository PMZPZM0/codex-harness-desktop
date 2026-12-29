/** 外部 PM 连接器面板（12-29）：按子系统配置 协议/地址/令牌/方向/自动同步间隔，支持测试连接、立即同步、全部同步。 */
import { useState } from "react";
import { KeyRound, PlugZap, RefreshCw, Settings2, Zap } from "lucide-react";
import { projectAccessOf, type ProjectHubSnapshot, type Subsystem } from "../../lib/project-hub.mjs";
import { companyName, fmtDateTime, LABELS } from "./format";
import { AppSelect } from "../../components/AppSelect";
import { Field, PhubBadge, PhubEmpty, PhubModal } from "./PhubUi";
import {
  PM_ADAPTERS, PM_ADAPTER_LABELS, PM_DIRECTIONS, PM_FIELD_OWNERSHIP, PM_SYNC_LIMITS, pmConnectorReady, type PmAdapterId, type PmDirection,
} from "../../lib/project-hub-sync.mjs";
import type { RunAction } from "./types";

type ConnectorForm = {
  id: string;
  adapter: string;
  systemName: string;
  url: string;
  externalProjectId: string;
  username: string;
  direction: string;
  autoSync: boolean;
  intervalMin: number;
  note: string;
  token: string;
  clearToken: boolean;
};

type Props = {
  snapshot: ProjectHubSnapshot;
  projectId: string;
  run: RunAction;
  busy: string;
};

/** 连接器面板：列子系统的外部 PM 连接器状态与操作，弹窗保存配置（令牌只写不回显）。 */
export function PmSyncPanel({ snapshot, projectId, run, busy }: Props) {
  const project = snapshot.projects.find((p) => p.id === projectId) ?? null;
  const [form, setForm] = useState<ConnectorForm | null>(null);
  const [modalError, setModalError] = useState("");
  const [notice, setNotice] = useState("");
  const access = project ? projectAccessOf(snapshot.actor, project) : null;
  /* 连接器仅甲方负责人/厂家项目经理可见；厂家只看到本厂家子系统。 */
  if (!project || !access || !access.canManageSchedule) return null;
  const subsystems = access.isVendor ? project.subsystems.filter((s) => s.vendorCompanyId === access.companyId) : project.subsystems;
  const activeBusy = Boolean(busy);
  const hasTokenOf = (s: Subsystem) => Boolean(s.externalPm?.hasToken);
  const configuredCount = subsystems.filter((s) => Boolean(s.externalPm?.adapter)).length;

  const openForm = (s: Subsystem) => {
    const pm = s.externalPm ?? {};
    setModalError("");
    setForm({
      id: s.id,
      adapter: pm.adapter ?? "",
      systemName: pm.systemName ?? "",
      url: pm.url ?? "",
      externalProjectId: pm.externalProjectId ?? "",
      username: pm.username ?? "",
      direction: pm.direction ?? "both",
      autoSync: Boolean(pm.autoSync),
      intervalMin: Number(pm.intervalMin) || PM_SYNC_LIMITS.intervalMin,
      note: pm.note ?? "",
      token: "",
      clearToken: false,
    });
  };

  const save = async () => {
    if (!form || activeBusy) return;
    setModalError("");
    if (form.adapter && !form.url.trim()) { setModalError("请填写系统地址（http/https）"); return; }
    const res = await run(window.codex.projectHubSavePmConnector({
      subsystemId: form.id,
      token: form.token.trim() || undefined,
      clearToken: form.clearToken || undefined,
      config: {
        adapter: form.adapter,
        systemName: form.systemName,
        url: form.url,
        externalProjectId: form.externalProjectId,
        username: form.username,
        direction: form.direction,
        autoSync: form.autoSync,
        intervalMin: form.intervalMin,
        note: form.note,
      },
    }), "连接器已保存");
    if (!res.ok) { setModalError(res.error || "保存失败"); return; }
    setForm(null);
  };

  const test = async (s: Subsystem) => {
    if (activeBusy) return;
    setNotice("");
    const res = await run(window.codex.projectHubTestPmConnector({ subsystemId: s.id }), "");
    if (res.ok) setNotice(`${s.name}：${String(res.result?.message ?? "连接测试通过")}`);
  };

  const syncOne = async (s: Subsystem) => {
    if (activeBusy) return;
    setNotice("");
    const res = await run(window.codex.projectHubSyncSubsystem({ subsystemId: s.id }), "同步完成");
    if (res.ok) setNotice(`${s.name}：${String(res.result?.summary ?? "同步完成")}`);
  };

  const syncAll = async () => {
    if (activeBusy) return;
    setNotice("");
    const res = await run(window.codex.projectHubSyncProject({ projectId: project.id }), "批量同步完成");
    if (res.ok) setNotice(String(res.result?.message ?? "批量同步完成"));
  };

  return (
    <section className="phub-card phub-connectors">
      <div className="phub-card-head">
        <PlugZap size={15} /><strong>外部 PM 连接器（自动双向同步）</strong>
        <span className="phub-head-meta">{configuredCount} / {subsystems.length} 个子系统已配置</span>
        <span className="phub-head-actions">
          {configuredCount > 0 ? (
            <button type="button" className="secondary-setting" disabled={activeBusy} onClick={() => void syncAll()}>
              <Zap size={12} />{access.isVendor ? "同步本厂家" : "全部立即同步"}
            </button>
          ) : null}
        </span>
      </div>
      <p className="phub-muted">
        连接厂家自己的 PM 系统（Jira 或标准桥接协议 Bridge），按设定间隔自动拉取 + 推送；令牌加密保存在本机，不进入项目主档与快照。字段所有权：
        {PM_FIELD_OWNERSHIP.map((row) => `${row.object}｜本地：${row.local}；外部：${row.external}`).join("　·　")}
      </p>
      {notice ? <div className="phub-sync-notice"><PhubBadge tone="green">同步结果</PhubBadge><span>{notice}</span></div> : null}
      {subsystems.length === 0 ? <PhubEmpty title="还没有子系统" hint="先在下方或「子系统与外部 PM 系统」里创建子系统，再为它配置外部 PM 连接器。" /> : (
        <div className="phub-connector-list">
          {subsystems.map((s) => {
            const pm = s.externalPm ?? {};
            const adapter = pm.adapter ?? "";
            const ready = adapter ? pmConnectorReady(pm, Boolean(pm.hasToken)) : { ok: false, reason: "" };
            const auto = Boolean(pm.autoSync && adapter && pm.syncMode === "api");
            const interval = Math.max(PM_SYNC_LIMITS.minIntervalMin, Number(pm.intervalMin) || PM_SYNC_LIMITS.intervalMin);
            const nextAt = auto && Number(pm.lastAttemptAt) > 0 ? Number(pm.lastAttemptAt) + interval * 60_000 : 0;
            const lastStatus = pm.lastSyncStatus;
            return (
              <div className="phub-connector-row" key={s.id}>
                <div className="phub-connector-main">
                  <div className="phub-connector-title">
                    <strong>{s.name}</strong>
                    <PhubBadge tone="neutral">{companyName(snapshot.companies, s.vendorCompanyId)}</PhubBadge>
                    {!adapter ? <PhubBadge tone="neutral">未配置连接器</PhubBadge> : (
                      <>
                        <PhubBadge tone={ready.ok ? "green" : "amber"}>
                          {PM_ADAPTER_LABELS[adapter] ?? adapter}{ready.ok ? "" : " · 未就绪"}
                        </PhubBadge>
                        {ready.ok ? <PhubBadge tone={auto ? "violet" : "neutral"}>{auto ? `自动同步 · 每 ${interval} 分钟` : "仅手动触发"}</PhubBadge> : null}
                      </>
                    )}
                    {adapter && lastStatus ? (
                      <PhubBadge tone={lastStatus === "ok" ? "green" : lastStatus === "warning" ? "amber" : "red"}>
                        {LABELS.syncStatus[lastStatus] ?? lastStatus}
                      </PhubBadge>
                    ) : null}
                  </div>
                  <div className="phub-connector-meta">
                    {adapter ? (
                      <span>
                        {pm.systemName || "未命名系统"}{pm.url ? ` · ${pm.url}` : ""}{pm.externalProjectId ? ` · 项目 ${pm.externalProjectId}` : ""}
                        {" · "}方向：{PM_DIRECTIONS[pm.direction ?? "both"] ?? pm.direction}
                        {pm.hasToken ? <span className="phub-token-ok"><KeyRound size={10} /> 令牌已保存</span> : <span className="phub-token-missing"><KeyRound size={10} /> 未保存令牌</span>}
                      </span>
                    ) : <span>未接入厂家 PM 系统；可在「编辑子系统」维护映射或点右侧「配置连接器」。</span>}
                    {adapter ? (
                      <span>
                        {pm.lastSyncAt ? `上次同步 ${fmtDateTime(pm.lastSyncAt)}` : "尚未同步"}
                        {pm.lastSummary ? ` · ${pm.lastSummary}` : ""}
                        {auto && nextAt ? ` · 下次约 ${fmtDateTime(nextAt)}` : ""}
                      </span>
                    ) : null}
                    {adapter && !ready.ok ? <span className="phub-connector-warn">未就绪：{ready.reason}</span> : null}
                    {adapter && pm.lastSyncError ? <span className="phub-connector-warn">最近提示：{pm.lastSyncError}</span> : null}
                  </div>
                </div>
                <div className="phub-row-actions phub-connector-actions">
                  <button type="button" className="secondary-setting" disabled={activeBusy} onClick={() => openForm(s)}><Settings2 size={12} />配置连接器</button>
                  {adapter ? <button type="button" className="secondary-setting" disabled={activeBusy || !ready.ok} onClick={() => void test(s)}><PlugZap size={12} />测试连接</button> : null}
                  {adapter ? <button type="button" className="primary-setting" disabled={activeBusy || !ready.ok} onClick={() => void syncOne(s)}><RefreshCw size={12} />立即同步</button> : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {form ? (
        <PhubModal
          title={`外部 PM 连接器 · ${subsystems.find((s) => s.id === form.id)?.name ?? ""}`}
          wide busy={activeBusy}
          onClose={() => setForm(null)}
          footer={<><button type="button" className="secondary-setting" onClick={() => setForm(null)}>取消</button><button type="button" className="primary-setting" onClick={() => void save()}>保存连接器</button></>}
        >
          {modalError ? <div className="phub-error">{modalError}</div> : null}
          <div className="phub-form-grid">
            <Field label="连接器协议" hint="选「未启用」会关闭该子系统的自动同步（保留已有映射文字）">
              <AppSelect
                value={form.adapter}
                onChange={(v) => setForm({ ...form, adapter: v as PmAdapterId | "" })}
                ariaLabel="连接器协议"
                options={[{ value: "", label: "未启用（人工对账 / 不自动同步）" }, ...PM_ADAPTERS.map((a) => ({ value: a.id, label: a.label }))]}
              />
            </Field>
            <Field label="系统名称"><input className="phub-input" value={form.systemName} onChange={(e) => setForm({ ...form, systemName: e.target.value })} placeholder="例如：厂家自建 PM / Jira" /></Field>
            <Field label="系统地址" hint="Bridge 填厂家服务根地址（如 https://pm.vendor.example）；Jira 填站点地址（如 https://xxx.atlassian.net）">
              <input className="phub-input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…" />
            </Field>
            <Field label={form.adapter === "jira" ? "Jira 项目 Key" : "外部项目编号"} hint={form.adapter === "jira" ? "对应 Jira 项目 Key，例如 PROJ" : "Bridge 拉取/推送时带的 project 参数"}>
              <input className="phub-input" value={form.externalProjectId} onChange={(e) => setForm({ ...form, externalProjectId: e.target.value })} placeholder={form.adapter === "jira" ? "PROJ" : "VA-2026-018"} />
            </Field>
            <Field label="认证用户名（可选）" hint="Jira Cloud 填登录邮箱（Basic 认证：邮箱 + API Token）；Jira 数据中心 PAT 或 Bridge 可留空（Bearer）">
              <input className="phub-input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="name@company.com（可留空）" />
            </Field>
            <Field label="访问令牌" hint="加密存本机 pm-secrets.json，不回显、不进项目主档与同步日志；留空表示保持已保存的令牌">
              <input className="phub-input" type="password" autoComplete="off" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value, clearToken: false })} placeholder={hasTokenOf(subsystems.find((s) => s.id === form.id) as Subsystem) ? "已保存（留空不修改）" : "粘贴 API Token / PAT"} />
            </Field>
            <Field label="同步方向" hint="双向 = 先拉取合并再推送本地变更">
              <AppSelect value={form.direction} onChange={(v) => setForm({ ...form, direction: v as PmDirection })} ariaLabel="同步方向" options={Object.entries(PM_DIRECTIONS).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="自动同步间隔（分钟）" hint={`范围 ${PM_SYNC_LIMITS.minIntervalMin}–${PM_SYNC_LIMITS.maxIntervalMin} 分钟；应用运行时主进程定时触发`}>
              <input className="phub-input" type="number" min={PM_SYNC_LIMITS.minIntervalMin} max={PM_SYNC_LIMITS.maxIntervalMin} value={form.intervalMin} onChange={(e) => setForm({ ...form, intervalMin: Number(e.target.value) || PM_SYNC_LIMITS.intervalMin })} />
            </Field>
            <Field label="自动同步" wide hint="开启后按上面的间隔在应用运行期间自动同步；关闭则只手动触发">
              <label className="phub-check">
                <input type="checkbox" checked={form.autoSync} onChange={(e) => setForm({ ...form, autoSync: e.target.checked })} />
                <span>开启定时自动双向同步</span>
              </label>
            </Field>
            <Field label="备注 / 字段所有权说明" wide>
              <textarea className="phub-input phub-textarea" rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="甲方主档权威：里程碑/验收标准；厂家系统权威：交付物执行状态/截止/负责人、风险等级与状态" />
            </Field>
            {hasTokenOf(subsystems.find((s) => s.id === form.id) as Subsystem) ? (
              <Field label="令牌管理" wide>
                <label className="phub-check">
                  <input type="checkbox" checked={form.clearToken} onChange={(e) => setForm({ ...form, clearToken: e.target.checked, token: "" })} />
                  <span>清除已保存的访问令牌（保存后连接器将不可用，直到重新填写令牌）</span>
                </label>
              </Field>
            ) : null}
          </div>
          <div className="phub-ownership-note">
            <strong>字段所有权（合并规则）</strong>
            {PM_FIELD_OWNERSHIP.map((row) => <span key={row.object}><b>{row.object}</b>：本地权威 = {row.local}；外部权威 = {row.external}。</span>)}
            <span>同一条目在两次同步之间本地与外部都改过会标记冲突并写入日志；外部删除只解除关联，本地创建且无提交引用的条目才同步删除。</span>
          </div>
        </PhubModal>
      ) : null}
    </section>
  );
}
