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
import { readSubAgents } from "../../main/09-agents-plugins";
import { memberRosterLines } from "../../expert-teams/06-team-tools";
import { agentPresetPersonaPrompt, findExpertSource, type AgentPreset } from "../../../src/lib/agent-presets.mjs";
import { readAgentFilesInjection } from "../../agent-files";
import { teamInjectionForAgent } from "../../team-roster";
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
  let base = "";
  if (preset.type === "expert") {
    const teams = await readUsableExpertTeams().catch(() => []);
    const hit = findExpertSource(teams, preset.expertSource);
    /* `findExpertSource` 的声明只列展示字段；真实专家团成员还带 role prompt（systemPrompt）。 */
    const role = String((hit?.member as { systemPrompt?: string } | undefined)?.systemPrompt ?? "").trim();
    if (role) base = role;
  }
  if (!base) base = agentPresetPersonaPrompt(preset);
  /* 12-31：个人档案（SOUL/AGENTS/PROFILE）+ 团队意识（花名册/上下级）。失败不阻塞人设。 */
  const files = await readAgentFilesInjection(preset.id).catch(() => "");
  const team = await teamInjectionForAgent(preset.id).catch(() => "");
  return [base, files, team].filter(Boolean).join("\n\n");
}

/** 群成员执行身份：在 partner + 座位 之上补「角色设定」（智能体预设）与团主理人工具标注。 */
export async function buildTalkMemberBase(input: {
  partner: TalkMember;
  seatSelf?: TalkMember | null;
  isLeadSeat: boolean;
  groupTeam?: { teamId?: string; displayName?: { zh?: string } } | null;
  toolNames?: string[];
  /** 12-28：群级引擎覆盖（memberEngines 解析结果）—— planTalkCli 据此决定走 CLI 还是引擎会话。 */
  engineCliId?: string;
}): Promise<TalkMember> {
  const { partner, seatSelf, isLeadSeat, groupTeam, toolNames, engineCliId } = input;
  const preset = await findTalkAgentPreset(partner);
  const rolePrompt = preset ? await talkAgentPersona(preset) : "";
  const tools = Array.isArray(toolNames) ? toolNames : [];
  const engine = String(engineCliId ?? "").trim();
  return {
    ...partner,
    ...(seatSelf ?? {}),
    id: partner.id,
    name: partner.name,
    /* 12-28 审查修复：派生团成员的 roster 座位 targetKey 是裸 memberId，而派活目标 partner 的
       targetKey 是 `<teamId>:<memberId>`（解析角色默认引擎/人设要用完整键）—— 执行身份以 partner 为准。 */
    ...(partner.targetKind !== undefined ? { targetKind: partner.targetKind } : seatSelf?.targetKind !== undefined ? { targetKind: seatSelf.targetKind } : {}),
    ...(partner.targetKey !== undefined ? { targetKey: partner.targetKey } : seatSelf?.targetKey !== undefined ? { targetKey: seatSelf.targetKey } : {}),
    ...(rolePrompt ? { rolePrompt } : {}),
    ...(engine ? { engineCliId: engine } : {}),
    ...(isLeadSeat && groupTeam
      ? { teamRole: "lead" as const, teamName: String(groupTeam.displayName?.zh ?? ""), teamId: String(groupTeam.teamId ?? "") }
      : {}),
    ...(tools.length ? { dispatchTools: tools, harnessGateway: true } : {}),
  };
}

/** 一次派活的执行目标解析：角色默认引擎（空=Codex）+ CLI 用的人设前缀。 */
export type TalkTargetEngineInfo = { cliId: string; rolePrompt: string; missingPreset?: boolean };

/**
 * 解析群成员（智能体预设 / 专家 / 团主理人 / 团成员 / 子智能体）的**默认**执行引擎与角色提示词。
 * 12-28 用户令：工作伙伴里的智能体、专家、专家团成员都能切换 CLI 引擎（默认 Codex）。
 * ⛔ 只读配置，不判断群级覆盖（覆盖=priority 在 planTalkCli 里先处理）。
 */
export async function resolveTalkTargetEngine(member: Pick<TalkMember, "targetKind" | "targetKey"> | null | undefined): Promise<TalkTargetEngineInfo> {
  const kind = String(member?.targetKind ?? "");
  const key = String(member?.targetKey ?? "").trim();
  if (kind === "agent") {
    const preset = await findTalkAgentPreset(member);
    if (!preset) return { cliId: "", rolePrompt: "", missingPreset: true };
    const engine = String(preset.engine ?? "").trim();
    return { cliId: engine && engine !== "codex" ? engine : "", rolePrompt: await talkAgentPersona(preset) };
  }
  if (kind === "cli") return { cliId: key, rolePrompt: "" };
  if (kind === "subagent") {
    const subs = await readSubAgents().catch(() => []);
    const sub = subs.find((entry) => String((entry as { id?: unknown }).id ?? "") === key) as { cliAgentId?: string; systemPrompt?: string } | undefined;
    if (!sub) return { cliId: "", rolePrompt: "" };
    const engine = String(sub.cliAgentId ?? "").trim();
    return { cliId: engine && engine !== "codex" ? engine : "", rolePrompt: String(sub.systemPrompt ?? "") };
  }
  if (kind === "team" || kind === "expert" || kind === "member") {
    const teams = await readUsableExpertTeams().catch(() => []);
    let teamId = key;
    let memberId = "";
    if (key.includes(":")) {
      const cut = key.indexOf(":");
      teamId = key.slice(0, cut);
      memberId = key.slice(cut + 1);
    }
    const team = teams.find((entry) => String(entry.teamId) === teamId);
    if (!team) return { cliId: "", rolePrompt: "" };
    const hasMembers = Array.isArray(team.members) && team.members.length > 0;
    const leadPrompt = () => [
      String(team.lead?.systemPrompt ?? ""),
      hasMembers ? `## 团队成员\n${memberRosterLines(team as never, { withLead: true })}` : "",
      hasMembers && team.sop ? `## 标准工作流程（SOP）\n${team.sop}` : "",
      /* 12-29：主理人 CLI 引擎经 MCP 调度身份拿得到 team_member_invoke 等工具 ⇒ 提示词写明用法。 */
      hasMembers ? "## 调度工具\n调度本团成员用 team_member_invoke(memberId, query)（memberId 用上面名册里的 id）；同一阶段互不依赖的多个任务用 team_phase_invoke 并行；发计划用 team_plan；查进度用 team_status。经 MCP 工具直接调用；没有原生 MCP 时用 shell 的 `harness-tool list` 查看、`harness-tool <工具名> '<JSON>'` 调用。" : "",
    ].filter(Boolean).join("\n\n");
    const role = !memberId || kind === "team"
      ? team.lead
      : [team.lead, ...(hasMembers ? team.members : [])].find((entry) => String(entry?.id ?? "") === memberId);
    if (!role) return { cliId: "", rolePrompt: "" };
    const engine = String(role.cliAgentId ?? "").trim();
    const isLeadRole = !memberId || kind === "team" || String(role.id ?? "") === String(team.lead?.id ?? "");
    return {
      cliId: engine && engine !== "codex" ? engine : "",
      rolePrompt: isLeadRole && hasMembers ? leadPrompt() : String(role.systemPrompt ?? ""),
    };
  }
  return { cliId: "", rolePrompt: "" };
}
