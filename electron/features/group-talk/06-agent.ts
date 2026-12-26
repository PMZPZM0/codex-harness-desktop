/**
 * 工作伙伴「智能体组合」（12-26）：群里 `targetKind === "agent"` 的成员 = 「新建智能体」预设
 * （`<userData>/agent-presets.json`：Codex 引擎 / 专家 / CLI 引擎三类）。
 *
 * 职责（群聊执行端共用，⛔ 不在 harness-team-ipc / 04-cli 各写一份预设解析）：
 *   · `findTalkAgentPreset` —— 按 targetKey（预设 id）读预设；
 *   · `talkAgentPersona`   —— 预设 → 人设提示词（专家型取专家中心成员的 systemPrompt；其余用预设名 + 描述）；
 *   · `buildTalkMemberBase` —— 群成员执行身份（座位 + 角色设定 + 团主理人团队工具标注）；
 *   · CLI 引擎型由 `planTalkCli`（04-cli.ts）读本模块路由到本机 CLI 直跑并带人设前缀；
 *   · Codex / 专家引擎型走群聊引擎会话，人设经 `TalkMember.rolePrompt` → `buildTalkInput` 注入。
 */
import { readAgentPresets } from "../../agent-presets";
import { readUsableExpertTeams } from "../../expert-teams";
import { agentPresetPersonaPrompt, findExpertSource, type AgentPreset } from "../../../src/lib/agent-presets.mjs";
import type { TalkMember } from "./01-channel";

/** 群成员对应的智能体预设（非 agent 成员 / 预设被删 返回 null）。 */
export async function findTalkAgentPreset(member: Pick<TalkMember, "targetKind" | "targetKey"> | null | undefined): Promise<AgentPreset | null> {
  if (String(member?.targetKind ?? "") !== "agent") return null;
  const id = String(member?.targetKey ?? "").trim();
  if (!id) return null;
  const list = await readAgentPresets().catch(() => [] as AgentPreset[]);
  return list.find((item) => String(item?.id ?? "") === id) ?? null;
}

/** 智能体预设 → 群聊人设提示词（专家型优先用专家中心该成员的完整角色定义 systemPrompt）。 */
export async function talkAgentPersona(preset: AgentPreset | null | undefined): Promise<string> {
  if (!preset) return "";
  if (preset.type === "expert") {
    const teams = await readUsableExpertTeams().catch(() => []);
    const hit = findExpertSource(teams, preset.expertSource);
    /* `findExpertSource` 的声明只列展示字段；真实专家团成员还带 role prompt（systemPrompt）。 */
    const role = String((hit?.member as { systemPrompt?: string } | undefined)?.systemPrompt ?? "").trim();
    if (role) return role;
  }
  return agentPresetPersonaPrompt(preset);
}

/** 群成员执行身份：在 partner + 座位 之上补「角色设定」（智能体预设）与团主理人工具标注。 */
export async function buildTalkMemberBase(input: {
  partner: TalkMember;
  seatSelf?: TalkMember | null;
  isLeadSeat: boolean;
  groupTeam?: { teamId?: string; displayName?: { zh?: string } } | null;
  toolNames?: string[];
}): Promise<TalkMember> {
  const { partner, seatSelf, isLeadSeat, groupTeam, toolNames } = input;
  const preset = await findTalkAgentPreset(partner);
  const rolePrompt = preset ? await talkAgentPersona(preset) : "";
  const tools = Array.isArray(toolNames) ? toolNames : [];
  return {
    ...partner,
    ...(seatSelf ?? {}),
    id: partner.id,
    name: partner.name,
    ...(rolePrompt ? { rolePrompt } : {}),
    ...(isLeadSeat && groupTeam
      ? { teamRole: "lead" as const, teamName: String(groupTeam.displayName?.zh ?? ""), teamId: String(groupTeam.teamId ?? "") }
      : {}),
    ...(tools.length ? { dispatchTools: tools, harnessGateway: true } : {}),
  };
}
