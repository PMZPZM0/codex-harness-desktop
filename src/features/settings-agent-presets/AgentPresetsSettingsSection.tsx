/**
 * 设置页 · 智能体管理（12-26「新建智能体」配套模块）。
 *
 * 列出用户创建的智能体预设（三类：Codex 引擎智能体 / 专家智能体 / CLI 引擎智能体），
 * 支持新建、编辑、删除；与主界面智能体下拉框共用同一份 store（`agent-presets-store`）
 * 与同一个弹窗（`AgentPresetDialog`）⇒ 任一处增删改，另一处即时同步。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Bot, PencilLine, Plus, RefreshCw, Trash2 } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { AgentPresetAvatar, AgentPresetDialog } from "../agent-presets";
import {
  AGENT_PRESET_TYPE_LABELS,
  agentPresetAvailability,
  agentPresetEngineLabel,
  expertSourceKeysOf,
  type AgentPreset,
} from "../../lib/agent-presets.mjs";
import {
  agentPresetCliInstalledOf,
  getAgentPresetsState,
  refreshAgentPresetContext,
  subscribeAgentPresets,
} from "../../lib/agent-presets-store.mjs";

export type AgentPresetsSettingsSectionProps = {
  setNotice?: (text: string, detail?: string) => void;
  onBack?: () => void;
};

/** 设置页「智能体管理」：列出已创建的智能体，支持新建 / 编辑 / 删除（与主界面下拉框共用同一 store）。 */
export function AgentPresetsSettingsSection({ setNotice, onBack }: AgentPresetsSettingsSectionProps) {
  const snapshot = useSyncExternalStore(subscribeAgentPresets, getAgentPresetsState, getAgentPresetsState);
  const [editor, setEditor] = useState<{ mode: "create" } | { mode: "edit"; item: AgentPreset } | null>(null);
  const [removing, setRemoving] = useState<AgentPreset | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { void refreshAgentPresetContext(); }, []);

  const cliInstalled = useMemo(() => agentPresetCliInstalledOf(snapshot), [snapshot]);
  const expertsKeys = useMemo(() => expertSourceKeysOf(snapshot.experts), [snapshot.experts]);
  const items = snapshot.items;

  const remove = async (item: AgentPreset) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await window.codex.removeAgentPreset(item.id);
      if (!res?.ok) {
        setNotice?.("删除失败", res?.error ?? "请稍后再试");
        return;
      }
      setRemoving(null);
      setNotice?.("已删除智能体", `「${item.name}」已删除，主界面智能体下拉框同步移除`);
      void refreshAgentPresetContext();
    } catch (error) {
      setNotice?.("删除失败", String((error as Error)?.message ?? error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-section stack agent-preset-manage">
      <div className="settings-toolbar-row">
        {onBack ? <button type="button" className="settings-back-row" onClick={onBack}><ArrowLeft size={14} />返回智能体团队</button> : null}
        <div className="settings-heading-actions">
          <button type="button" className="primary-setting" onClick={() => setEditor({ mode: "create" })}><Plus size={14} />新建智能体</button>
          <button type="button" className="icon-button" title="刷新智能体列表" onClick={() => void refreshAgentPresetContext()}><RefreshCw size={14} /></button>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="subagent-empty">
          <Bot size={28} />
          <strong>还没有创建智能体</strong>
          <p>
            点「新建智能体」创建：<b>Codex 引擎智能体</b>（默认 Codex 引擎）、<b>专家智能体</b>（引用专家中心的专家，头像自动同步）
            或 <b>CLI 引擎智能体</b>（指定本机 CLI 智能体执行）。建好后会出现在主界面的智能体下拉框里，可直接选用。
          </p>
          <button type="button" className="primary-setting" onClick={() => setEditor({ mode: "create" })}><Plus size={14} />创建第一个智能体</button>
        </div>
      ) : (
        <div className="agent-preset-list">
          {items.map((item) => {
            const avail = agentPresetAvailability(item, { cliInstalled, experts: expertsKeys });
            const engineText = agentPresetEngineLabel(item.engine, snapshot.cliAgents);
            return (
              <div className="agent-preset-card" key={item.id}>
                <AgentPresetAvatar agent={item} experts={snapshot.experts} size={40} />
                <div className="agent-preset-card-main">
                  <div className="agent-preset-card-head">
                    <strong title={item.name}>{item.name}</strong>
                  </div>
                  <div className="agent-preset-card-meta">
                    <span className="agent-preset-tag is-type">{AGENT_PRESET_TYPE_LABELS[item.type]}</span>
                    <span className="agent-preset-tag">{engineText}</span>
                    {!avail.ok ? <span className="agent-preset-tag is-warn">{avail.reason}</span> : null}
                  </div>
                  {item.description ? <p className="agent-preset-card-desc" title={item.description}>{item.description}</p> : null}
                </div>
                <div className="agent-preset-card-actions">
                  <button type="button" className="secondary-setting" title="编辑这个智能体" onClick={() => setEditor({ mode: "edit", item })}><PencilLine size={12} />编辑</button>
                  <button type="button" className="secondary-setting" title="删除这个智能体" disabled={busy} onClick={() => setRemoving(item)}><Trash2 size={12} />删除</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editor ? (
        <AgentPresetDialog
          key={editor.mode === "edit" ? editor.item.id : "create"}
          initial={editor.mode === "edit" ? editor.item : null}
          experts={snapshot.experts}
          cliAgents={snapshot.cliAgents}
          onClose={() => setEditor(null)}
          onSaved={(item) => {
            setEditor(null);
            void refreshAgentPresetContext();
            setNotice?.(editor.mode === "edit" ? "已保存智能体" : "已创建智能体", `「${item.name}」已保存，主界面智能体下拉框同步更新`);
          }}
        />
      ) : null}

      {removing ? (
        <SettingsDialog
          title="删除智能体"
          size="sm"
          icon={<Trash2 size={15} />}
          onClose={() => { if (!busy) setRemoving(null); }}
        >
          <div className="agent-preset-confirm">
            <p>确定删除智能体「<b>{removing.name}</b>」吗？删除后它不再出现在主界面智能体下拉框；已有会话不受影响。</p>
            <div className="cli-agent-form-actions">
              <button type="button" className="cli-agents-btn" disabled={busy} onClick={() => setRemoving(null)}>取消</button>
              <button type="button" className="cli-agents-btn primary is-danger" disabled={busy} onClick={() => void remove(removing)}>{busy ? "删除中…" : "确认删除"}</button>
            </div>
          </div>
        </SettingsDialog>
      ) : null}
    </section>
  );
}
