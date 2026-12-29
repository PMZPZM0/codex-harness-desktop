/**
 * 设置页 · 智能体管理（12-26「新建智能体」配套模块；12-26 并入机器人连接管理）。
 *
 * 列出内置默认智能体（Codex 默认）与用户创建的智能体预设（三类：Codex 引擎智能体 / 专家智能体 / CLI 引擎智能体），
 * 支持新建、编辑、删除；与主界面智能体下拉框共用同一份 store（`agent-presets-store`）与同一个弹窗（`AgentPresetDialog`）
 * ⇒ 任一处增删改，另一处即时同步。
 *
 * 机器人连接（12-26 从「移动端远程控制 → 机器人管理」迁移到这里）：
 *   · 每张智能体卡片都有「机器人连接」按钮 ⇒ 打开 `AgentBotsDialog`，只配置该智能体名下的机器人；
 *   · 卡片上直接展示该智能体已连接的机器人与连接状态（已连接 / 已启用未连接 / 未启用 / 渠道被占用）；
 *   · 迁移前没有 agentId 的老机器人归到「内置默认智能体」卡片下（原样保留、不丢配置）；
 *   · 删除智能体时，它名下的机器人转给内置默认智能体（不中断连接、不丢配置）。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Bot, Link2, PencilLine, Plus, RefreshCw, Trash2 } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { CodexAvatar } from "../../components/CodexAvatar";
import { AgentPresetAvatar, AgentPresetDialog } from "../agent-presets";
import { AgentBotsDialog, AgentTeamBotsSection, type AgentBotsContext, type AgentBotsTarget } from "../agent-bots";
import {
  AGENT_PRESET_TYPE_LABELS,
  agentPresetAvailability,
  agentPresetEngineLabel,
  expertSourceKeysOf,
  filterExpertTeamsByPresets,
  type AgentPreset,
} from "../../lib/agent-presets.mjs";
import {
  BUILTIN_AGENT_ID,
  BUILTIN_AGENT_NAME,
  botAgentIdOf,
  botChannelLabel,
  botConnectionLabel,
  botConnectionStateOf,
  botsOfAgent,
  teamBotAgentsOf,
} from "../../lib/agent-bots.mjs";
import {
  agentPresetCliInstalledOf,
  getAgentPresetsState,
  refreshAgentPresetContext,
  subscribeAgentPresets,
} from "../../lib/agent-presets-store.mjs";

export type AgentPresetsSettingsSectionProps = {
  setNotice?: (text: string, detail?: string) => void;
  onBack?: () => void;
  /** 机器人连接需要的全局状态（由设置页从 app 状态透传；缺省时隐藏机器人连接入口）。 */
  botCtx?: AgentBotsContext;
};

/** 设置页「智能体管理」：列出智能体（含内置默认），支持新建 / 编辑 / 删除，并为每个智能体配置机器人连接。 */
export function AgentPresetsSettingsSection({ setNotice, onBack, botCtx }: AgentPresetsSettingsSectionProps) {
  const snapshot = useSyncExternalStore(subscribeAgentPresets, getAgentPresetsState, getAgentPresetsState);
  const [editor, setEditor] = useState<{ mode: "create" } | { mode: "edit"; item: AgentPreset } | null>(null);
  const [removing, setRemoving] = useState<AgentPreset | null>(null);
  const [botAgent, setBotAgent] = useState<AgentBotsTarget | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { void refreshAgentPresetContext(); }, []);

  const cliInstalled = useMemo(() => agentPresetCliInstalledOf(snapshot), [snapshot]);
  const expertsKeys = useMemo(() => expertSourceKeysOf(snapshot.experts), [snapshot.experts]);
  const items = snapshot.items;
  const presetAgentIds = useMemo(() => items.map((item) => item.id), [items]);
  /* 12-26：专家团成员也可单独连接机器人（归属 id = team:<teamId>:<memberId>）——
     成员 id 与预设一起进 knownAgentIds，避免成员机器人被误收容到内置默认卡片。 */
  const teamMembers = useMemo(() => teamBotAgentsOf(snapshot.experts), [snapshot.experts]);
  const knownIds = useMemo(() => [...presetAgentIds, ...teamMembers.map((entry) => entry.agentId)], [presetAgentIds, teamMembers]);
  /* 12-28：机器人连接区只显示「已创建智能体」的专家团里尚未单独建智能体的成员（已建智能体的在上方卡片里，不重复）。 */
  const botTeams = useMemo(() => filterExpertTeamsByPresets(snapshot.experts, items), [snapshot.experts, items]);
  const allBots = botCtx?.bots ?? [];
  const channelOnline = botCtx?.channelOnline ?? {};
  const presetNames = useMemo(() => Object.fromEntries(items.map((item) => [item.id, item.name])) as Record<string, string>, [items]);
  const agentNames = useMemo(() => {
    const map: Record<string, string> = { [BUILTIN_AGENT_ID]: BUILTIN_AGENT_NAME, ...presetNames };
    for (const entry of teamMembers) map[entry.agentId] = entry.name;
    return map;
  }, [presetNames, teamMembers]);

  /** 该智能体名下的机器人（含内置默认视图里收容的老配置/孤儿机器人）。 */
  const botsOf = (agentId: string) => (botCtx ? botsOfAgent(allBots, agentId, knownIds) : []);

  /** 卡片上的机器人状态 chips：未连接机器人 / 每个已配置机器人的渠道 + 连接状态。 */
  const renderBotChips = (agentId: string) => {
    const list = botsOf(agentId);
    if (!list.length) return <span className="agent-bot-empty">未连接机器人</span>;
    return list.map((bot) => {
      const state = botConnectionStateOf(bot, allBots, channelOnline);
      return (
        <span key={bot.id} className={"agent-bot-chip is-" + state} title={`${bot.name} · ${botConnectionLabel(state)}`}>
          {botChannelLabel(bot.channel) || "未选渠道"} · {botConnectionLabel(state)}
        </span>
      );
    });
  };

  const removingBots = removing && botCtx ? botsOfAgent(botCtx.bots, removing.id, knownIds) : [];

  const remove = async (item: AgentPreset) => {
    if (busy) return;
    setBusy(true);
    try {
      const movingBots = botCtx ? botsOfAgent(botCtx.bots, item.id, knownIds) : [];
      const res = await window.codex.removeAgentPreset(item.id);
      if (!res?.ok) {
        setNotice?.("删除失败", res?.error ?? "请稍后再试");
        return;
      }
      /* 删除智能体后，它名下的机器人转给内置默认智能体（不中断连接、不丢配置；用户可在默认卡片里再断开/删除）。 */
      if (movingBots.length) {
        botCtx?.setBotsPersist((cur) => cur.map((bot) => (botAgentIdOf(bot) === item.id ? { ...bot, agentId: BUILTIN_AGENT_ID } : bot)));
      }
      setRemoving(null);
      setNotice?.(
        "已删除智能体",
        movingBots.length
          ? `「${item.name}」已删除，其 ${movingBots.length} 个机器人已转给内置默认智能体「${BUILTIN_AGENT_NAME}」`
          : `「${item.name}」已删除，主界面智能体下拉框同步移除`,
      );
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

      <div className="agent-bots-manage-head">
        <h3>智能体的机器人连接管理</h3>
        <p>微信、飞书等机器人连接按智能体独立管理：每个智能体卡片点「机器人连接」即可新增、修改或断开它自己的机器人；已连接的机器人及状态直接显示在卡片上。</p>
      </div>

      <div className="agent-preset-list">
        {botCtx ? (
          <div className="agent-preset-card is-builtin" data-agent-id={BUILTIN_AGENT_ID}>
            <div className="agent-preset-card-top">
              <CodexAvatar size={40} />
              <div className="agent-preset-card-title">
                <strong>{BUILTIN_AGENT_NAME}</strong>
                <span className="agent-preset-tag">内置</span>
              </div>
              <div className="agent-preset-card-actions">
                <button
                  type="button"
                  className="secondary-setting is-bot-action"
                  title="为内置默认智能体配置机器人连接"
                  onClick={() => setBotAgent({ id: BUILTIN_AGENT_ID, name: BUILTIN_AGENT_NAME, builtin: true })}
                >
                  <Link2 size={12} />机器人连接
                </button>
              </div>
            </div>
            <div className="agent-preset-card-body">
              <div className="agent-preset-card-bots">{renderBotChips(BUILTIN_AGENT_ID)}</div>
              <p className="agent-preset-card-desc">内置默认智能体；迁移前已连接的机器人（未指定智能体的旧配置）都归到这里，原配置与数据原样保留。</p>
            </div>
          </div>
        ) : null}

        {items.map((item) => {
          const avail = agentPresetAvailability(item, { cliInstalled, experts: expertsKeys });
          const engineText = agentPresetEngineLabel(item.engine, snapshot.cliAgents);
          return (
            <div className="agent-preset-card" key={item.id} data-agent-id={item.id}>
              <div className="agent-preset-card-top">
                <AgentPresetAvatar agent={item} experts={snapshot.experts} size={40} />
                <div className="agent-preset-card-title">
                  <strong title={item.name}>{item.name}</strong>
                  <span className="agent-preset-tag is-type">{AGENT_PRESET_TYPE_LABELS[item.type]}</span>
                  <span className="agent-preset-tag">{engineText}</span>
                  {!avail.ok ? <span className="agent-preset-tag is-warn">{avail.reason}</span> : null}
                </div>
                <div className="agent-preset-card-actions">
                  {botCtx ? (
                    <button
                      type="button"
                      className="secondary-setting is-bot-action"
                      title={`为「${item.name}」配置机器人连接`}
                      onClick={() => setBotAgent({ id: item.id, name: item.name, engineLabel: engineText, engineIsCli: item.engine !== "codex" })}
                    >
                      <Link2 size={12} />机器人连接
                    </button>
                  ) : null}
                  <button type="button" className="secondary-setting" title="编辑这个智能体" onClick={() => setEditor({ mode: "edit", item })}><PencilLine size={12} />编辑</button>
                  <button type="button" className="secondary-setting is-danger" title="删除这个智能体" disabled={busy} onClick={() => setRemoving(item)}><Trash2 size={12} />删除</button>
                </div>
              </div>
              <div className="agent-preset-card-body">
                {botCtx ? <div className="agent-preset-card-bots">{renderBotChips(item.id)}</div> : null}
                {item.description ? <p className="agent-preset-card-desc" title={item.description}>{item.description}</p> : null}
              </div>
            </div>
          );
        })}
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
      ) : null}

      {botCtx ? <AgentTeamBotsSection teams={botTeams} botCtx={botCtx} presetAgentIds={presetAgentIds} presetNames={presetNames} /> : null}

      {botAgent && botCtx ? (
        <AgentBotsDialog agent={botAgent} knownAgentIds={knownIds} ctx={{ ...botCtx, agentNames }} onClose={() => setBotAgent(null)} />
      ) : null}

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
            {removingBots.length > 0 ? (
              <p>该智能体名下有 <b>{removingBots.length}</b> 个机器人（{removingBots.map((bot) => `${bot.name}${botChannelLabel(bot.channel) ? ` · ${botChannelLabel(bot.channel)}` : ""}`).join("、")}）；删除后它们会转给内置默认智能体「{BUILTIN_AGENT_NAME}」，连接不会中断，可在那里继续管理或断开。</p>
            ) : null}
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
