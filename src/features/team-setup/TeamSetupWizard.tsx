/**
 * 一键组团向导（12-31，为飞书频道定制）：选人 → 定上下级 → 飞书群与共享文件夹。
 *
 * 一次提交做四件事（全部走既有通道，不在渲染层另存规则）：
 *   1. `harnessTeamCreate` 建团队（members 带 managerId，默认全员挂负责人）；
 *   2. `ensureTeamShared` 建团队共享文件夹（模板 + 默认 ACL）；
 *   3. `createFeishuTeamChat` 用成员自己的飞书机器人建群并拉入其它成员机器人；
 *      `linkTeamFeishu` 把 chatId 与 members[].botId 写进 TeamGroup；
 *   4. `refreshTeamContacts` 刷新各智能体 CONTACTS.md 自动段。
 */
import { useMemo, useState } from "react";
import { Users } from "lucide-react";
import { SettingsDialog } from "../../components/SettingsDialog";
import { AppSelect } from "../../components/AppSelect";
import { botConnectionStateOf, botChannelLabel, botsOfAgent, type AgentBotEntry } from "../../lib/agent-bots.mjs";

/** 可组团的智能体（内置默认 + 已创建预设）。 */
export type TeamSetupAgent = { id: string; name: string };

type WizardStep = 1 | 2 | 3;

function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String((error as { message?: unknown }).message ?? "");
  return String(error ?? "");
}

/** 默认群规矩（写进 TeamGroup.rules，每次派活注入）。 */
const DEFAULT_TEAM_RULES = "群里成员机器人各自应答；只有被 @ 或被点名时才说话；要交棒只 @ 一位队友并写清要什么；收到收尾消息不再 @ 任何人。";

/** 一键组团向导（12-31）：三步（选人 → 定上下级 → 飞书群与共享文件夹）一次建团队、建共享文件夹、建飞书群并拉成员机器人。 */
export function TeamSetupWizard({
  agents,
  bots,
  channelOnline,
  existingNames,
  onClose,
  onDone,
}: {
  agents: TeamSetupAgent[];
  bots: AgentBotEntry[];
  channelOnline: Record<string, boolean | undefined>;
  existingNames: string[];
  onClose: () => void;
  onDone: (info: { groupId: string; groupName: string; chatId: string; added: number; failed: number; shared: boolean }) => void;
}) {
  const [step, setStep] = useState<WizardStep>(1);
  const [teamName, setTeamName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [leadId, setLeadId] = useState("");
  const [managers, setManagers] = useState<Record<string, string>>({});
  const [withShared, setWithShared] = useState(true);
  const [withChat, setWithChat] = useState(true);
  const [creatorBotId, setCreatorBotId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pickedAgents = useMemo(() => picked.map((id) => agents.find((a) => a.id === id)).filter(Boolean) as TeamSetupAgent[], [picked, agents]);
  const lead = pickedAgents.find((a) => a.id === leadId) ?? pickedAgents[0] ?? null;

  /** 某成员名下的飞书机器人（启用中优先；取第一条）。 */
  const feishuBotOfAgent = (agentId: string): AgentBotEntry | null => {
    const list = botsOfAgent(bots, agentId, null).filter((b) => b.channel === "feishu");
    return list.find((b) => b.enabled && botConnectionStateOf(b, bots, channelOnline) === "connected") ?? null;
  };
  const connectedFeishuBots = pickedAgents
    .map((a) => ({ agent: a, bot: feishuBotOfAgent(a.id) }))
    .filter((x): x is { agent: TeamSetupAgent; bot: AgentBotEntry } => Boolean(x.bot));
  const creator = connectedFeishuBots.find((x) => x.bot.id === creatorBotId) ?? connectedFeishuBots[0] ?? null;

  const togglePick = (id: string) => {
    setPicked((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (next.length && !next.includes(leadId)) setLeadId(next[0]);
      if (!next.includes(leadId)) setLeadId(next[0] ?? "");
      return next;
    });
  };

  const canNext1 = picked.length >= 1 && teamName.trim().length > 0;
  const stepTitle = step === 1 ? "① 选人" : step === 2 ? "② 定上下级" : "③ 飞书群与共享文件夹";

  const submit = async () => {
    if (busy || !lead) return;
    setBusy(true);
    setError("");
    try {
      const name = teamName.trim();
      const members = pickedAgents.map((a) => ({
        id: a.id,
        kind: "bot" as const,
        name: a.name,
        managerId: a.id === lead.id ? "" : (managers[a.id] || lead.id),
        canDelegate: [] as string[],
        addedBy: "user",
        muted: false,
        targetKind: "agent" as const,
        targetKey: a.id,
        targetProfession: "",
        avatar: "",
      }));
      const created = await window.codex.harnessTeamCreate({ name, leadId: lead.id, members, memory: "", rules: DEFAULT_TEAM_RULES });
      if (!created?.ok || !created.group?.id) { setError(created?.error || "创建团队失败"); return; }
      const groupId = String(created.group.id);

      let shared = false;
      if (withShared) {
        const ensured = await window.codex.ensureTeamShared(groupId, name).catch(() => null);
        shared = Boolean(ensured);
      }

      const links = pickedAgents
        .map((a) => ({ memberId: a.id, bot: feishuBotOfAgent(a.id) }))
        .filter((x): x is { memberId: string; bot: AgentBotEntry } => Boolean(x.bot));
      let chatId = "";
      let added = 0;
      let failed = 0;
      if (withChat && creator) {
        const memberBotIds = links.map((l) => l.bot.id);
        const chat = await window.codex.createFeishuTeamChat({ botId: creator.bot.id, name, memberBotIds });
        if (chat?.ok && chat.chatId) {
          chatId = chat.chatId;
          added = Array.isArray(chat.added) ? chat.added.length : 0;
          failed = Array.isArray(chat.failed) ? chat.failed.length : 0;
        } else if (chat?.error) {
          setError(`团队已创建，但飞书建群失败：${chat.error}`);
        }
        if (chatId || links.length) {
          await window.codex.linkTeamFeishu(groupId, {
            ...(chatId ? { chatIds: [chatId] } : {}),
            members: links.map((l) => ({ memberId: l.memberId, botId: l.bot.id })),
          }).catch(() => undefined);
        }
      } else if (links.length) {
        await window.codex.linkTeamFeishu(groupId, { members: links.map((l) => ({ memberId: l.memberId, botId: l.bot.id })) }).catch(() => undefined);
      }

      await window.codex.refreshTeamContacts().catch(() => undefined);
      onDone({ groupId, groupName: name, chatId, added, failed, shared });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsDialog
      title={`一键组团 · ${stepTitle}`}
      hint="成员各自保留自己的飞书机器人（同一飞书群应答）；组团负责建群、拉机器人、建共享文件夹并生成上下级"
      icon={<Users size={15} />}
      size="md"
      onClose={() => { if (!busy) onClose(); }}
    >
      <div className="team-setup-wrap">
        {step === 1 ? (
          <>
            <div className="team-setup-field">
              <span>团队名称</span>
              <input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder={`例如：交付一组`} maxLength={30} />
              {teamName.trim() && existingNames.includes(teamName.trim()) ? <small className="team-setup-warn">已有同名团队（仍可创建）</small> : null}
            </div>
            <div className="team-setup-field">
              <span>选择成员（点选；第一个勾选的默认是负责人）</span>
              <div className="team-setup-people">
                {agents.map((a) => {
                  const on = picked.includes(a.id);
                  const isLead = on && (leadId === a.id || (!leadId && picked[0] === a.id));
                  return (
                    <button key={a.id} type="button" className={"team-setup-person" + (on ? " is-picked" : "")} onClick={() => togglePick(a.id)}>
                      <strong>{a.name}</strong>
                      <small>{isLead ? "负责人" : on ? "成员" : "未选"}</small>
                    </button>
                  );
                })}
                {agents.length === 0 ? <small>先到「智能体管理」创建智能体。</small> : null}
              </div>
            </div>
            {picked.length > 0 ? (
              <div className="team-setup-field">
                <span>负责人</span>
                <AppSelect
                  value={lead?.id ?? ""}
                  onChange={(value: string) => setLeadId(value)}
                  ariaLabel="负责人"
                  options={pickedAgents.map((a) => ({ value: a.id, label: a.name }))}
                />
              </div>
            ) : null}
          </>
        ) : null}

        {step === 2 ? (
          <div className="team-setup-field">
            <span>直属上级（默认全部挂在负责人「{lead?.name ?? "—"}」下；上级可给下级派活，下级向直属上级汇报）</span>
            <div className="team-setup-rel">
              {pickedAgents.map((a) => {
                const isLead = a.id === lead?.id;
                return (
                  <div key={a.id} className="team-setup-rel-row">
                    <strong>{a.name}{isLead ? "（负责人）" : ""}</strong>
                    {isLead ? <small>团队负责人，无上级</small> : (
                      <AppSelect
                        value={managers[a.id] || lead?.id || ""}
                        onChange={(value: string) => setManagers((cur) => ({ ...cur, [a.id]: value }))}
                        ariaLabel={`${a.name} 的直属上级`}
                        options={pickedAgents.filter((x) => x.id !== a.id).map((x) => ({ value: x.id, label: x.name }))}
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <small>成环/非法上级会被服务端拒绝（请保持单向层级）。</small>
          </div>
        ) : null}

        {step === 3 ? (
          <>
            <div className="team-setup-field">
              <label className="team-setup-check">
                <input type="checkbox" checked={withShared} onChange={(e) => setWithShared(e.target.checked)} />
                <span>创建团队共享文件夹（norms 协作规范 / SOP 流程 / 模板 + 权限表；成员默认可读，负责人可编辑）</span>
              </label>
              <label className="team-setup-check">
                <input type="checkbox" checked={withChat} onChange={(e) => setWithChat(e.target.checked)} />
                <span>自动创建飞书群并拉入成员机器人（需要至少一位成员的飞书机器人已连接）</span>
              </label>
            </div>
            <div className="team-setup-field">
              <span>成员飞书机器人</span>
              <div className="team-setup-bots">
                {pickedAgents.map((a) => {
                  const bot = feishuBotOfAgent(a.id);
                  return (
                    <div key={a.id} className="team-setup-bot-row">
                      <strong>{a.name}</strong>
                      <small>{bot ? `${bot.name} · ${botChannelLabel("feishu")} · 已连接` : "未连接飞书（可在机器人连接里连；跳过则不进群）"}</small>
                    </div>
                  );
                })}
              </div>
              {withChat && connectedFeishuBots.length > 0 ? (
                <div className="team-setup-field">
                  <span>建群用的机器人（以它建群并拉其它成员机器人；需开通 im:chat 权限）</span>
                  <AppSelect
                    value={creator?.bot.id ?? ""}
                    onChange={(value: string) => setCreatorBotId(value)}
                    ariaLabel="建群机器人"
                    options={connectedFeishuBots.map((x) => ({ value: x.bot.id, label: `${x.agent.name} · ${x.bot.name}` }))}
                  />
                </div>
              ) : null}
              {withChat && connectedFeishuBots.length === 0 ? <small className="team-setup-warn">没有已连接的飞书机器人：将只建团队，不建飞书群。</small> : null}
            </div>
          </>
        ) : null}

        {error ? <div className="team-setup-error">{error}</div> : null}

        <div className="team-setup-actions">
          {step > 1 ? <button type="button" className="secondary-setting" disabled={busy} onClick={() => setStep((s) => (s - 1) as WizardStep)}>上一步</button> : <span />}
          <div className="team-setup-actions-right">
            {step < 3 ? (
              <button type="button" className="primary-setting" disabled={step === 1 ? !canNext1 : false} onClick={() => setStep((s) => (s + 1) as WizardStep)}>下一步</button>
            ) : (
              <button type="button" className="primary-setting" disabled={busy} onClick={() => void submit()}>{busy ? "创建中…" : "创建团队"}</button>
            )}
          </div>
        </div>
      </div>
    </SettingsDialog>
  );
}
