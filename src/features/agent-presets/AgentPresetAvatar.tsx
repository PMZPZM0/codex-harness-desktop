/**
 * 智能体预设头像（12-26 新建智能体）：
 *   · 专家智能体 → 头像**跟随专家中心**（按专家来源 teamId:memberId 实时解析；主理人加金圈）——
 *     专家中心里换人/改头像，这里自动同步（⛔ 不复制一张图、不存快照）；
 *   · Codex 引擎 / CLI 引擎智能体 → AgentAvatar(kind=subagent) 按 avatarSeed 取图（同 seed 同脸）。
 */
import { AgentAvatar } from "../../components/AgentAvatar";
import { findExpertSource, type AgentPreset } from "../../lib/agent-presets.mjs";

/** 智能体预设头像：专家型跟随专家中心（同 seed 同脸、主理人金圈），其余按 avatarSeed 取卡通头像。 */
export function AgentPresetAvatar({ agent, experts, size = 24, className }: {
  agent: Pick<AgentPreset, "id" | "type" | "avatarSeed"> & { expertSource?: AgentPreset["expertSource"] } | null | undefined;
  experts?: unknown[];
  size?: number;
  className?: string;
}) {
  if (agent?.type === "expert") {
    const hit = findExpertSource(experts, agent.expertSource);
    return <AgentAvatar kind="expert" seed={String(hit?.member?.id ?? agent.id ?? "expert")} lead={hit?.isLead === true} size={size} className={className} />;
  }
  return <AgentAvatar kind="subagent" seed={String(agent?.avatarSeed || agent?.id || "agent")} size={size} className={className} />;
}
