/**
 * 工作伙伴 · 伙伴行「连接飞书」（12-28）：每个智能体单独管理自己的机器人连接。
 *
 * 归属 id = partner:<groupId>:<memberId>；弹窗复用 AgentBotsDialog（默认选好飞书渠道）。
 * 删群 / 移成员时的机器人转交在 TeamModePanel 里做（reassignGroupMemberBots）。
 */
import { useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import type { TeamGroup, TeamMember } from "./01-team-types";
import { AgentBotsDialog, type AgentBotsContext, type AgentBotsTarget } from "../agent-bots";
import { botConnectionLabel, botConnectionStateOf, botsOfAgent, groupMemberAgentId } from "../../lib/agent-bots.mjs";

/** 一个伙伴的飞书连接按钮：状态来自全局机器人清单；点开弹窗只为这个成员增删改。 */
export function PartnerFeishuButton({ groupId, member, groups, fallbackGroup, kindLabel, botCtx }: {
  groupId: string;
  member: TeamMember;
  /** 全部工作伙伴群（生成 knownAgentIds / 占用提示里的归属名；缺省只看当前群）。 */
  groups?: TeamGroup[];
  fallbackGroup: TeamGroup;
  kindLabel: string;
  botCtx?: AgentBotsContext;
}) {
  const [open, setOpen] = useState<AgentBotsTarget | null>(null);
  /* 所有伙伴成员的机器人归属 id + 展示名：避免把别人的机器人误收容到默认智能体。 */
  const index = useMemo(() => {
    const ids: string[] = [];
    const names: Record<string, string> = {};
    for (const g of Array.isArray(groups) && groups.length ? groups : [fallbackGroup]) {
      for (const m of g.members) {
        if (m.kind !== "bot") continue;
        const id = groupMemberAgentId(g.id, m.id);
        if (!id) continue;
        if (!(id in names)) ids.push(id);
        names[id] = `${g.name} · ${m.name}`;
      }
    }
    return { ids, names };
  }, [groups, fallbackGroup]);

  if (!botCtx) return null;
  const agentId = groupMemberAgentId(groupId, member.id);
  const feishuBot = botsOfAgent(botCtx.bots, agentId, index.ids).find((bot) => bot.channel === "feishu") ?? null;
  const state = feishuBot ? botConnectionStateOf(feishuBot, botCtx.bots, botCtx.channelOnline) : "";
  return (
    <>
      <button
        type="button"
        className={`team-settings__mini team-settings__mini--feishu${state === "connected" ? " is-on" : ""}`}
        title={feishuBot ? `飞书机器人「${feishuBot.name}」：${botConnectionLabel(state)}；点开管理` : "为这个智能体单独连接飞书（不影响其他智能体）"}
        onClick={() => setOpen({ id: agentId, name: member.name, engineLabel: `${kindLabel} · 工作伙伴` })}
      >
        <Link2 size={11} />{state === "connected" ? "飞书已连接" : "连接飞书"}
      </button>
      {open ? (
        <AgentBotsDialog
          agent={open}
          knownAgentIds={index.ids}
          ctx={{ ...botCtx, agentNames: index.names }}
          initialChannel="feishu"
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  );
}
