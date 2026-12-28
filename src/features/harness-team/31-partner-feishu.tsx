/**
 * 工作伙伴 · 伙伴行的飞书连接（12-28）：每个智能体单独管理自己的机器人连接。
 *
 * 归属 id：
 *   · 普通伙伴 = partner:<groupId>:<memberId>（本文件 PartnerFeishuButton）；
 *   · 专家团成员 = team:<teamId>:<memberId>（TeamPartnerMembers，与智能体管理页同一份身份）。
 * 弹窗复用 AgentBotsDialog（默认选好飞书渠道），删群/移成员的机器人转交在 TeamModePanel 里做。
 */
import { useEffect, useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import type { TeamGroup, TeamMember } from "./01-team-types";
import { AgentBotsDialog, type AgentBotsContext, type AgentBotsTarget } from "../agent-bots";
import { PartnerEngineSelect, useCliEngineOptions } from "./32-partner-engine";
import {
  botConnectionLabel,
  botConnectionStateOf,
  botsOfAgent,
  groupMemberAgentId,
  teamBotAgentsOf,
  type TeamBotAgent,
} from "../../lib/agent-bots.mjs";

/** 全部工作伙伴群成员的机器人归属 id + 展示名（占用提示写清归属，避免误收容）。 */
function buildBotIndex(groups: TeamGroup[] | undefined, fallback: TeamGroup, extra: TeamBotAgent[] = []) {
  const ids: string[] = [];
  const names: Record<string, string> = {};
  const add = (id: string, label: string) => {
    if (!id) return;
    if (!(id in names)) ids.push(id);
    names[id] = label;
  };
  for (const g of Array.isArray(groups) && groups.length ? groups : [fallback]) {
    for (const m of g.members) if (m.kind === "bot") add(groupMemberAgentId(g.id, m.id), `${g.name} · ${m.name}`);
  }
  for (const entry of extra) add(entry.agentId, `${entry.teamName} · ${entry.name}`);
  return { ids, names };
}

/** 单个「连接飞书 / 飞书已连接」按钮（状态来自全局机器人清单）。 */
function FeishuConnectButton({ agentId, botCtx, knownAgentIds, onOpen }: {
  agentId: string;
  botCtx: AgentBotsContext;
  knownAgentIds: string[];
  onOpen: () => void;
}) {
  const feishuBot = botsOfAgent(botCtx.bots, agentId, knownAgentIds).find((bot) => bot.channel === "feishu") ?? null;
  const state = feishuBot ? botConnectionStateOf(feishuBot, botCtx.bots, botCtx.channelOnline) : "";
  return (
    <button
      type="button"
      className={`team-settings__mini team-settings__mini--feishu${state === "connected" ? " is-on" : ""}`}
      title={feishuBot ? `飞书机器人「${feishuBot.name}」：${botConnectionLabel(state)}；点开管理` : "为这个智能体单独连接飞书（不影响其他智能体）"}
      onClick={onOpen}
    >
      <Link2 size={11} />{state === "connected" ? "飞书已连接" : "连接飞书"}
    </button>
  );
}

/** 普通伙伴行的「连接飞书」按钮。 */
export function PartnerFeishuButton({ groupId, member, groups, fallbackGroup, kindLabel, botCtx }: {
  groupId: string;
  member: TeamMember;
  groups?: TeamGroup[];
  fallbackGroup: TeamGroup;
  kindLabel: string;
  botCtx?: AgentBotsContext;
}) {
  const [open, setOpen] = useState<AgentBotsTarget | null>(null);
  const index = useMemo(() => buildBotIndex(groups, fallbackGroup), [groups, fallbackGroup]);
  if (!botCtx) return null;
  const agentId = groupMemberAgentId(groupId, member.id);
  return (
    <>
      <FeishuConnectButton
        agentId={agentId}
        botCtx={botCtx}
        knownAgentIds={index.ids}
        onOpen={() => setOpen({ id: agentId, name: member.name, engineLabel: `${kindLabel} · 工作伙伴` })}
      />
      {open ? (
        <AgentBotsDialog agent={open} knownAgentIds={index.ids} ctx={{ ...botCtx, agentNames: index.names }} initialChannel="feishu" onClose={() => setOpen(null)} />
      ) : null}
    </>
  );
}

/** 专家团伙伴下的成员行：每位成员（主理人 + 成员）各自单独切引擎、连接飞书、静音。 */
export function TeamPartnerMembers({ teamId, groups, fallbackGroup, botCtx, mutedIds, engines, busy = false, onToggleMute, onSetEngine }: {
  teamId: string;
  groups?: TeamGroup[];
  fallbackGroup: TeamGroup;
  botCtx?: AgentBotsContext;
  /** 已静音的派生成员合成 id 列表（group.mutedKids）。 */
  mutedIds?: string[];
  /** 12-28：群级引擎覆盖表（group.memberEngines，键 = team:<teamId>:<memberId>）。 */
  engines?: Record<string, string>;
  busy?: boolean;
  onToggleMute?: (memberId: string, next: boolean) => void;
  onSetEngine?: (memberId: string, engine: string) => void;
}) {
  const [entries, setEntries] = useState<TeamBotAgent[]>([]);
  const [open, setOpen] = useState<AgentBotsTarget | null>(null);
  const cliEngineOptions = useCliEngineOptions();
  /* 专家团成员清单来自主进程（与智能体管理页的「专家团成员的机器人连接」同一份数据）。 */
  useEffect(() => {
    let alive = true;
    window.codex.listExpertTeams()
      .then((teams) => { if (alive) setEntries(teamBotAgentsOf(teams).filter((entry) => entry.teamId === teamId)); })
      .catch(() => { if (alive) setEntries([]); });
    return () => { alive = false; };
  }, [teamId]);
  const index = useMemo(() => buildBotIndex(groups, fallbackGroup, entries), [groups, fallbackGroup, entries]);
  const teamName = entries[0]?.teamName ?? teamId;
  return (
    <div className="team-settings__teammates">
      <div className="team-settings__teammates-head">
        <span className="team-settings__teammates-title" title="每位成员可单独切换执行引擎（默认 Codex，可选本机 CLI）；主理人选 CLI 后由 CLI 直接回复，可调用调度工具派成员">专家团成员 · 可单独切换引擎 / 连接飞书 / 静音</span>
      </div>
      {entries.map((entry) => {
        const role = entry.isLead ? "主理人" : entry.profession || "成员";
        const muted = Boolean(mutedIds?.includes(entry.agentId));
        return (
          <div className="team-settings__teammate-row" key={entry.agentId}>
            <span className="team-settings__name">
              <span className="team-settings__name-text" title={entry.name}>{entry.name}</span>
              <em className="team-settings__tag">{role}</em>
              {muted ? <em className="team-settings__tag team-settings__tag--muted">已静音</em> : null}
            </span>
            {onSetEngine ? (
              <PartnerEngineSelect
                intrinsic={entry.cliAgentId || "codex"}
                override={engines?.[entry.agentId]}
                options={cliEngineOptions}
                onChange={(next) => onSetEngine(entry.agentId, next)}
                disabled={busy}
                ariaLabel={`${entry.name} 的执行引擎`}
                title={entry.isLead ? "切换主理人执行引擎（默认 Codex；选 CLI 后该成员由 CLI 直接回复，可调用调度工具派成员）" : "切换该成员执行引擎（默认 Codex，可选本机 CLI 智能体）"}
              />
            ) : null}
            {botCtx ? (
              <FeishuConnectButton
                agentId={entry.agentId}
                botCtx={botCtx}
                knownAgentIds={index.ids}
                onOpen={() => setOpen({ id: entry.agentId, name: entry.name, engineLabel: `${teamName} · ${role}` })}
              />
            ) : null}
            <button
              type="button"
              className="team-settings__mini"
              disabled={busy}
              title={muted ? "取消静音：恢复 @ 派活" : "静音：群里 @ 它也不派活"}
              onClick={() => onToggleMute?.(entry.agentId, !muted)}
            >
              {muted ? "取消静音" : "静音"}
            </button>
          </div>
        );
      })}
      {open && botCtx ? (
        <AgentBotsDialog agent={open} knownAgentIds={index.ids} ctx={{ ...botCtx, agentNames: index.names }} initialChannel="feishu" onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
}
