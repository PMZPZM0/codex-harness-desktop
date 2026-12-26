/**
 * 专家团成员 · 机器人连接区（12-26）：专家团里的每个智能体（主理人 + 每位成员）都可单独连接自己的机器人。
 *
 * 归属 id = `team:<teamId>:<memberId>`（`src/lib/agent-bots.mjs` 的 `teamMemberAgentId`）：
 *   · 机器人仍落盘同一份 `<userData>/bots.json`，只多一个可选 `agentId`；
 *   · 入站消息按渠道归属机器人找到该成员（`electron/agent-bots.ts`）→ 注入该成员的角色设定（systemPrompt）；
 *   · 与智能体预设的机器人互不影响：同一渠道同一时间仍只允许一个启用中的机器人占用（`channelOccupantFor`）。
 * 同一组件给「智能体管理」页与「专家团预览弹窗」共用（传 `teams` 为全部专家团或单个团）。
 */
import { useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import { AgentAvatar } from "../../components/AgentAvatar";
import { AgentBotsDialog, type AgentBotsContext, type AgentBotsTarget } from "./AgentBotsDialog";
import {
  BUILTIN_AGENT_ID,
  BUILTIN_AGENT_NAME,
  botChannelLabel,
  botConnectionLabel,
  botConnectionStateOf,
  botsOfAgent,
  teamBotAgentsOf,
} from "../../lib/agent-bots.mjs";

export type AgentTeamBotsSectionProps = {
  /** 专家团清单（`listExpertTeams` 结果：含 teamId / displayName / lead / members）。 */
  teams: unknown[];
  botCtx: AgentBotsContext;
  /** 智能体预设 id（与成员一起进 `knownAgentIds`，避免把预设所属机器人误收容成孤儿）。 */
  presetAgentIds?: string[];
  /** 智能体预设 id → 名称（占用提示里写清归属）。 */
  presetNames?: Record<string, string>;
  /** 嵌在专家团预览弹窗里时隐藏大标题与团名分组头（只留角色行）。 */
  compact?: boolean;
};

/** 专家团成员机器人连接区：按团分组列出每位角色 + 状态 chips + 「机器人连接」弹窗。 */
export function AgentTeamBotsSection({ teams, botCtx, presetAgentIds, presetNames, compact = false }: AgentTeamBotsSectionProps) {
  const entries = useMemo(() => teamBotAgentsOf(teams), [teams]);
  const [botAgent, setBotAgent] = useState<AgentBotsTarget | null>(null);
  const allBots = botCtx.bots;
  const channelOnline = botCtx.channelOnline;
  const knownAgentIds = useMemo(
    () => [...(Array.isArray(presetAgentIds) ? presetAgentIds : []), ...entries.map((entry) => entry.agentId)],
    [presetAgentIds, entries],
  );
  const agentNames = useMemo(() => {
    const map: Record<string, string> = {
      [BUILTIN_AGENT_ID]: BUILTIN_AGENT_NAME,
      ...(botCtx.agentNames ?? {}),
      ...(presetNames ?? {}),
    };
    for (const entry of entries) map[entry.agentId] = entry.name;
    return map;
  }, [botCtx.agentNames, presetNames, entries]);
  const groups = useMemo(() => {
    const out: Array<{ teamId: string; teamName: string; rows: typeof entries }> = [];
    for (const entry of entries) {
      const last = out[out.length - 1];
      if (last && last.teamId === entry.teamId) last.rows.push(entry);
      else out.push({ teamId: entry.teamId, teamName: entry.teamName, rows: [entry] });
    }
    return out;
  }, [entries]);
  if (!entries.length) return null;
  return (
    <div className={"agent-team-bots" + (compact ? " is-compact" : "")}>
      {compact ? null : <div className="agent-bots-manage-head">
        <h3>专家团成员的机器人连接</h3>
        <p>专家团里的每个智能体（主理人 + 成员）都可以单独连接机器人：点角色行右侧「机器人连接」就能为该角色新增、修改或断开；不同成员、不同智能体之间互不影响。</p>
      </div>}
      {groups.map((group) => (
        <div className="agent-team-bots-group" key={group.teamId} data-team-id={group.teamId}>
          {compact ? null : (
            <div className="agent-team-bots-team">
              <strong>{group.teamName}</strong>
              <span>{group.rows.length} 位智能体</span>
            </div>
          )}
          <div className="agent-team-bots-rows">
            {group.rows.map((row) => {
              const bots = botsOfAgent(allBots, row.agentId, knownAgentIds);
              const role = row.isLead ? "主理人" : row.profession || "成员";
              return (
                <div className="agent-team-bots-row" key={row.agentId} data-agent-id={row.agentId}>
                  <AgentAvatar kind="expert" seed={row.memberId || row.name} lead={row.isLead} size={30} />
                  <div className="agent-team-bots-main">
                    <div className="agent-team-bots-name">
                      <strong title={row.name}>{row.name}</strong>
                      <span className="agent-preset-tag">{role}</span>
                    </div>
                    <div className="agent-preset-card-bots">
                      {bots.length ? bots.map((bot) => {
                        const state = botConnectionStateOf(bot, allBots, channelOnline);
                        return (
                          <span key={bot.id} className={"agent-bot-chip is-" + state} title={`${bot.name} · ${botConnectionLabel(state)}`}>
                            {botChannelLabel(bot.channel) || "未选渠道"} · {botConnectionLabel(state)}
                          </span>
                        );
                      }) : <span className="agent-preset-tag">未连接机器人</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="secondary-setting"
                    title={`为「${row.name}」配置机器人连接`}
                    onClick={() => setBotAgent({ id: row.agentId, name: row.name, engineLabel: `${row.teamName} · ${role}` })}
                  >
                    <Link2 size={12} />机器人连接
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {botAgent ? (
        <AgentBotsDialog agent={botAgent} knownAgentIds={knownAgentIds} ctx={{ ...botCtx, agentNames }} onClose={() => setBotAgent(null)} />
      ) : null}
    </div>
  );
}
