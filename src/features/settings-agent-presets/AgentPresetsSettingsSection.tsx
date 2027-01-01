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
import { ArrowLeft, Bot, FileText, Link2, PencilLine, Plus, RefreshCw, Terminal, Trash2, Users } from "lucide-react";
import { ToggleSwitch } from "../../components/SettingsWidgets";
import { AppSelect } from "../../components/AppSelect";
import { SettingsDialog } from "../../components/SettingsDialog";
import { CodexAvatar } from "../../components/CodexAvatar";
import { AgentAvatar } from "../../components/AgentAvatar";
import { AgentPresetAvatar, AgentPresetDialog } from "../agent-presets";
import { AgentFilesDialog } from "../agent-files";
import { TeamSetupWizard, TeamSharedDialog } from "../team-setup";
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
  /** 12-31 智能体文件工作台：当前在编辑文件的智能体（null = 关闭）。 */
  const [filesAgent, setFilesAgent] = useState<{ id: string; name: string } | null>(null);
  /** 12-31 一键组团向导 + 团队共享文件夹弹窗 + 已有团队列表（来自 harnessTeamList）。 */
  const [wizardOpen, setWizardOpen] = useState(false);
  const [sharedTeam, setSharedTeam] = useState<{ id: string; name: string } | null>(null);
  const [teams, setTeams] = useState<Array<{ id: string; name: string; members: number }>>([]);
  const [busy, setBusy] = useState(false);
  /** 12-31 已安装的本机 CLI 智能体（与内置默认 / 已创建智能体一视同仁展示：文件、机器人连接、编辑）。 */
  const [cliRows, setCliRows] = useState<Array<{ key: string; name: string; profession: string; description: string; enabled: boolean; permissionTier: string }>>([]);
  const [cliEditing, setCliEditing] = useState<{ key: string; name: string; description: string; enabled: boolean; permissionTier: string } | null>(null);
  const [cliSaving, setCliSaving] = useState(false);

  useEffect(() => { void refreshAgentPresetContext(); }, []);

  /** 读已安装的 CLI 智能体：调度目录 targets（kind=cli + installed）定「装了哪些」，listCliAgents 补名称/描述/启用/权限档。 */
  const loadCliRows = async () => {
    try {
      const catalog = await window.codex.listDispatchCatalog?.().catch(() => null);
      const targets = (Array.isArray((catalog as { targets?: unknown } | null)?.targets) ? (catalog as { targets: Array<Record<string, unknown>> }).targets : []);
      const installed = targets.filter((t) => t && t.kind === "cli" && t.installed === true && String(t.key ?? ""));
      if (!installed.length) { setCliRows([]); return; }
      const details = await window.codex.listCliAgents?.().catch(() => null);
      const byId = new Map((Array.isArray(details?.items) ? details.items : []).map((it) => [String(it.id), it]));
      setCliRows(installed.map((t) => {
        const key = String(t.key);
        const hit = byId.get(key);
        return {
          key,
          name: String(hit?.name || t.name || key),
          profession: String(t.profession ?? ""),
          description: String(hit?.description || t.description || ""),
          enabled: hit ? hit.enabled !== false : true,
          permissionTier: String((hit as { permissionTier?: string } | undefined)?.permissionTier || "standard"),
        };
      }));
    } catch { /* 读不到就不显示 CLI 区块（不影响其它智能体管理） */ }
  };
  useEffect(() => { void loadCliRows(); }, []);
  /* 01-01（用户问「后续新装的 CLI 会同步展示吗」）：订阅主进程 `cli-agents-changed`（安装完成 / 保存 / 停用 / 卸载都会广播）
     ⇒ 本页开着时新装的 CLI 也立刻出现在「本机 CLI 智能体（已安装）」，无需手动刷新或重进页面。 */
  useEffect(() => {
    const off = window.codex.onHarnessEvent?.((event: unknown) => {
      if ((event as { type?: string } | null)?.type === "cli-agents-changed") void loadCliRows();
    });
    return () => { off?.(); };
  }, []);

  const saveCliEditing = async () => {
    if (!cliEditing || cliSaving) return;
    setCliSaving(true);
    try {
      const res = await window.codex.saveCliAgent({
        id: cliEditing.key,
        name: cliEditing.name.trim(),
        description: cliEditing.description.trim(),
        enabled: cliEditing.enabled,
        permissionTier: cliEditing.permissionTier,
      });
      if (!res?.ok) { setNotice?.("保存失败", res?.error ?? "请稍后再试"); return; }
      setCliEditing(null);
      setNotice?.("已保存 CLI 智能体", `「${cliEditing.name.trim()}」的名称 / 描述 / 启用 / 权限档已更新`);
      void loadCliRows();
      void refreshAgentPresetContext();
    } catch (error) {
      setNotice?.("保存失败", String((error as Error)?.message ?? error));
    } finally { setCliSaving(false); }
  };

  const loadTeams = async () => {
    try {
      const res = await window.codex.harnessTeamList();
      const groups = (Array.isArray(res?.groups) ? res.groups : []) as Array<{ id?: unknown; name?: unknown; members?: unknown }>;
      setTeams(groups.map((g) => ({ id: String(g?.id ?? ""), name: String(g?.name ?? g?.id ?? "团队"), members: Array.isArray(g?.members) ? g.members.length : 0 })).filter((t) => t.id));
    } catch { /* 读取失败保留旧列表 */ }
  };
  useEffect(() => { void loadTeams(); }, []);

  const cliInstalled = useMemo(() => agentPresetCliInstalledOf(snapshot), [snapshot]);
  const expertsKeys = useMemo(() => expertSourceKeysOf(snapshot.experts), [snapshot.experts]);
  const items = snapshot.items;
  const presetAgentIds = useMemo(() => items.map((item) => item.id), [items]);
  /* 12-26：专家团成员也可单独连接机器人（归属 id = team:<teamId>:<memberId>）——
     成员 id 与预设一起进 knownAgentIds，避免成员机器人被误收容到内置默认卡片。 */
  const teamMembers = useMemo(() => teamBotAgentsOf(snapshot.experts), [snapshot.experts]);
  /* 12-31：本机 CLI 智能体的机器人归属 id = `cli:<cliId>`（与智能体预设 id 同列，别让它们被当孤儿收容到默认卡片）。 */
  const cliAgentIds = useMemo(() => cliRows.map((row) => `cli:${row.key}`), [cliRows]);
  const knownIds = useMemo(() => [...presetAgentIds, ...teamMembers.map((entry) => entry.agentId), ...cliAgentIds], [presetAgentIds, teamMembers, cliAgentIds]);
  /* 12-28：机器人连接区只显示「已创建智能体」的专家团里尚未单独建智能体的成员（已建智能体的在上方卡片里，不重复）。 */
  const botTeams = useMemo(() => filterExpertTeamsByPresets(snapshot.experts, items), [snapshot.experts, items]);
  const allBots = botCtx?.bots ?? [];
  const channelOnline = botCtx?.channelOnline ?? {};
  const presetNames = useMemo(() => Object.fromEntries(items.map((item) => [item.id, item.name])) as Record<string, string>, [items]);
  const agentNames = useMemo(() => {
    const map: Record<string, string> = { [BUILTIN_AGENT_ID]: BUILTIN_AGENT_NAME, ...presetNames };
    for (const entry of teamMembers) map[entry.agentId] = entry.name;
    for (const row of cliRows) map[`cli:${row.key}`] = row.name;
    return map;
  }, [presetNames, teamMembers, cliRows]);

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
          <button type="button" className="secondary-setting" title="选人 → 定上下级 → 建飞书群与共享文件夹" onClick={() => setWizardOpen(true)}><Users size={14} />一键组团</button>
          <button type="button" className="icon-button" title="刷新智能体列表" onClick={() => { void refreshAgentPresetContext(); void loadTeams(); void loadCliRows(); }}><RefreshCw size={14} /></button>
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
                  className="secondary-setting agent-files-card-btn"
                  title="管理内置默认智能体的个人文件（SOUL / AGENTS / PROFILE 等）"
                  onClick={() => setFilesAgent({ id: BUILTIN_AGENT_ID, name: BUILTIN_AGENT_NAME })}
                >
                  <FileText size={12} />文件
                </button>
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
                  <button
                    type="button"
                    className="secondary-setting agent-files-card-btn"
                    title={`管理「${item.name}」的个人文件（SOUL / AGENTS / PROFILE 等）`}
                    onClick={() => setFilesAgent({ id: item.id, name: item.name })}
                  >
                    <FileText size={12} />文件
                  </button>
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

      {/* 12-31 用户令：「这里没有显示已安装的 cli 智能体，更新同步一下展示，跟默认 codex 一样，文件，编辑等等那些」
          ⇒ 已安装的本机 CLI 智能体也在本页上卡片（与内置默认 / 已创建智能体同款操作：文件 / 机器人连接 / 编辑）。 */}
      {cliRows.length ? (
        <>
          <div className="agent-bots-manage-head">
            <h3>本机 CLI 智能体（已安装）</h3>
            <p>已安装的 CLI 智能体与内置默认智能体一视同仁：可以管理它自己的个人文件（SOUL / AGENTS / PROFILE / MEMORY）、机器人连接与配置；在主界面选中它时由该 CLI 直连执行，会话里读写同一份记忆（<code>agents/cli_&lt;id&gt;/files</code>），和内置默认 Codex 共用一套文件联动。</p>
          </div>
          <div className="agent-preset-list">
            {cliRows.map((row) => {
              const fileId = `cli:${row.key}`;
              return (
                <div className="agent-preset-card" key={fileId} data-cli-agent-id={row.key}>
                  <div className="agent-preset-card-top">
                    {/* 12-31 用户：「cli 智能体的头像呢」⇒ 与「新建智能体」同款卡通头像（按 CLI id 稳定取图，同 id 同脸） */}
                    <AgentAvatar kind="subagent" seed={`cli:${row.key}`} size={40} />
                    <div className="agent-preset-card-title">
                      <strong title={row.name}>{row.name}</strong>
                      <span className="agent-preset-tag is-type">CLI 智能体</span>
                      {row.profession ? <span className="agent-preset-tag">{row.profession}</span> : null}
                      {row.enabled ? null : <span className="agent-preset-tag is-warn">已停用</span>}
                      <span className="agent-preset-tag">已安装</span>
                    </div>
                    <div className="agent-preset-card-actions">
                      <button
                        type="button"
                        className="secondary-setting agent-files-card-btn"
                        title={`管理「${row.name}」的个人文件（SOUL / AGENTS / PROFILE 等）`}
                        onClick={() => setFilesAgent({ id: fileId, name: row.name })}
                      >
                        <FileText size={12} />文件
                      </button>
                      {botCtx ? (
                        <button
                          type="button"
                          className="secondary-setting is-bot-action"
                          title={`为「${row.name}」配置机器人连接`}
                          onClick={() => setBotAgent({ id: fileId, name: row.name, engineLabel: row.name, engineIsCli: true })}
                        >
                          <Link2 size={12} />机器人连接
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="secondary-setting"
                        title="编辑这个 CLI 智能体（名称 / 描述 / 启用 / 权限档）"
                        onClick={() => setCliEditing({ key: row.key, name: row.name, description: row.description, enabled: row.enabled, permissionTier: row.permissionTier })}
                      >
                        <PencilLine size={12} />编辑
                      </button>
                    </div>
                  </div>
                  <div className="agent-preset-card-body">
                    {botCtx ? <div className="agent-preset-card-bots">{renderBotChips(fileId)}</div> : null}
                    {row.description ? <p className="agent-preset-card-desc" title={row.description}>{row.description}</p> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : null}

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

      {teams.length ? (
        <>
          <div className="agent-bots-manage-head">
            <h3>我的团队</h3>
            <p>团队里每个成员保留自己的飞书机器人（同群应答）；共享文件夹存放团队规范 / SOP，可在下面打开编辑。</p>
          </div>
          <div className="agent-teams-overview">
            {teams.map((t) => (
              <div key={t.id} className="agent-teams-row">
                <div><strong>{t.name}</strong><small>{t.members} 位成员</small></div>
                <div className="agent-teams-row-actions">
                  <button type="button" className="secondary-setting" onClick={() => setSharedTeam({ id: t.id, name: t.name })}>共享文件夹</button>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {botCtx ? <AgentTeamBotsSection teams={botTeams} botCtx={botCtx} presetAgentIds={presetAgentIds} presetNames={presetNames} /> : null}

      {filesAgent ? (
        <AgentFilesDialog agentId={filesAgent.id} agentName={filesAgent.name} onClose={() => setFilesAgent(null)} />
      ) : null}

      {wizardOpen ? (
        <TeamSetupWizard
          agents={[{ id: BUILTIN_AGENT_ID, name: BUILTIN_AGENT_NAME }, ...items.map((it) => ({ id: it.id, name: it.name }))]}
          bots={allBots}
          channelOnline={channelOnline}
          existingNames={teams.map((t) => t.name)}
          onClose={() => setWizardOpen(false)}
          onDone={(info) => {
            setWizardOpen(false);
            void loadTeams();
            setNotice?.("已创建团队", `「${info.groupName}」：${info.shared ? "共享文件夹已建；" : ""}${info.chatId ? `飞书群已建（拉入 ${info.added} 个机器人${info.failed ? `，${info.failed} 个失败` : ""}）` : "未建飞书群"}`);
          }}
        />
      ) : null}

      {sharedTeam ? (
        <TeamSharedDialog groupId={sharedTeam.id} groupName={sharedTeam.name} onClose={() => setSharedTeam(null)} />
      ) : null}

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

      {cliEditing ? (
        <SettingsDialog
          title="编辑 CLI 智能体"
          size="sm"
          icon={<Terminal size={15} />}
          onClose={() => { if (!cliSaving) setCliEditing(null); }}
        >
          <div className="agent-cli-edit">
            <label className="agent-cli-edit-field">
              <span>名称</span>
              <input value={cliEditing.name} maxLength={40} onChange={(event) => setCliEditing({ ...cliEditing, name: event.target.value })} />
            </label>
            <label className="agent-cli-edit-field">
              <span>描述（主界面切换器与派活目录里显示）</span>
              <textarea rows={3} maxLength={300} value={cliEditing.description} onChange={(event) => setCliEditing({ ...cliEditing, description: event.target.value })} />
            </label>
            <div className="agent-cli-edit-field">
              <span>派活权限档</span>
              <AppSelect
                ariaLabel="派活权限档"
                value={cliEditing.permissionTier}
                onChange={(next) => setCliEditing({ ...cliEditing, permissionTier: next })}
                options={[
                  { value: "safe", label: "safe · 只读" },
                  { value: "standard", label: "standard · 可改文件（默认）" },
                  { value: "full", label: "full · 连命令一起放行" },
                ]}
              />
            </div>
            <div className="agent-cli-edit-toggle">
              <span>启用（关闭后不在主界面智能体下拉框与派活目录里出现）</span>
              <ToggleSwitch checked={cliEditing.enabled} label="启用 CLI 智能体" onChange={(next) => setCliEditing({ ...cliEditing, enabled: next })} />
            </div>
            <div className="cli-agent-form-actions">
              <button type="button" className="cli-agents-btn" disabled={cliSaving} onClick={() => setCliEditing(null)}>取消</button>
              <button type="button" className="cli-agents-btn primary" disabled={cliSaving || !cliEditing.name.trim()} onClick={() => void saveCliEditing()}>{cliSaving ? "保存中…" : "保存"}</button>
            </div>
          </div>
        </SettingsDialog>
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
