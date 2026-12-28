/**
 * CLI 直跑的「群 / 团调度工具」（12-29 用户令：CLI 智能体也要支持调度工作伙伴群成员，专家团也是一样）。
 *
 * 通道：CLI 子进程经原生 MCP `/mcp?caller=…` 或 `harness-tool` `/rpc` 调回主进程，这里按宿主登记的
 * caller 身份（`cli-scope-registry`，⛔ 不看模型自报的群 id / 团 id）给出工具面并执行：
 *   · 工作伙伴群成员 → group_say / group_read / group_members（与引擎会话同一份 `runGroupTalkTool`）；
 *   · 专家团主理人 → team_member_invoke / team_phase_invoke / team_plan / team_status
 *     （同步等成员交回结果，再交回 CLI 汇总；独立团会话的同步口径）。
 * ⛔ 普通 CLI 会话 / 普通成员不登记这些身份 ⇒ tools/list 里不会多出这些工具。
 * ⛔ 团队归属只认宿主登记 + `invokeTeamMemberCore` 自己的 `teamRunStore` 主理人校验；
 *    主理人的 CLI 身份用固定虚拟会话 id `cli-team-lead:<teamId>` 登记为主理人线程（与引擎主理人同一条硬闸）。
 */
import { lookupCliRunScope, type CliRunScope } from "./cli-scope-registry";
import { buildGroupTalkTools, runGroupTalkTool } from "./features/group-talk/02-tools";
import { buildTeamPhaseTool, buildTeamPlanTool, buildTeamStatusTool, buildTeamTools, readUsableExpertTeams } from "./expert-teams";
import { invokeTeamMemberCore, type InvokeMemberResult } from "./team-invoke";
import { appendMemberOutputToGroup, groupOfTeam, recentGroupMessages } from "./team-group-bridge";
import { teamRunStore, threadCwd } from "./runtime-refs";
import { dedupeTeamPhaseTasks } from "../src/lib/team-phase.mjs";
import { teamAuthorIdOf } from "../src/lib/team-models.mjs";

type ScopeToolResult = { ok: boolean; output?: string; error?: string };
type ToolLike = { type?: string; name?: string; description?: string; inputSchema?: unknown };

const GROUP_TOOL_NAMES = ["group_say", "group_read", "group_members"];
const TEAM_TOOL_NAMES = ["team_member_invoke", "team_phase_invoke", "team_plan", "team_status"];

/** 主理人 CLI 身份登记的虚拟会话 id（同一团共用，成员线程复用键也按它）。 */
function cliTeamLeadOwnerId(teamId: string): string {
  return `cli-team-lead:${String(teamId ?? "")}`;
}

function toMcpTool(tool: ToolLike): { name: string; description: string; inputSchema: Record<string, unknown> } {
  return {
    name: String(tool?.name ?? ""),
    description: String(tool?.description ?? ""),
    inputSchema: (tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} }) as Record<string, unknown>,
  };
}

function scopeToMcpTools(scope: CliRunScope, team: { teamId?: string; displayName?: { zh?: string }; members?: unknown[]; lead?: unknown } | null): { name: string; description: string; inputSchema: Record<string, unknown> }[] {
  const defs: ToolLike[] = [];
  if (scope.group) defs.push(...(buildGroupTalkTools() as ToolLike[]));
  if (scope.teamLead && team) {
    defs.push(
      buildTeamTools(team as never) as ToolLike,
      buildTeamPhaseTool(team as never) as ToolLike,
      buildTeamPlanTool() as ToolLike,
      buildTeamStatusTool() as ToolLike,
    );
  }
  return defs.map(toMcpTool).filter((tool) => tool.name);
}

/** 查这个 caller 当前能拿到的 CLI 调度工具定义（MCP tools/list 追加用）；不是登记身份返回空数组。 */
export async function cliScopeToolDefs(callerId: string): Promise<{ name: string; description: string; inputSchema: Record<string, unknown> }[]> {
  const scope = lookupCliRunScope(callerId);
  if (!scope || (!scope.group && !scope.teamLead)) return [];
  const team = scope.teamLead ? await readTeamOf(scope.teamLead.teamId) : null;
  return scopeToMcpTools(scope, team);
}

/** 给 `harness-tool list` / `@catalog` 用的文字版调度工具目录（垫片 CLI 也能发现）；无登记返回空串。 */
export async function cliScopeCatalogText(callerId: string): Promise<string> {
  const defs = await cliScopeToolDefs(callerId);
  if (!defs.length) return "";
  return "\n\n── 本轮可用的群 / 专家团调度工具（宿主已登记你的身份）──\n"
    + defs.map((tool) => `【${tool.name}】${tool.description}\n参数：${JSON.stringify(tool.inputSchema)}`).join("\n\n");
}

async function readTeamOf(teamId: string): Promise<{ teamId?: string; displayName?: { zh?: string }; members?: unknown[]; lead?: unknown } | null> {
  const id = String(teamId ?? "");
  if (!id) return null;
  const teams = await readUsableExpertTeams().catch(() => []);
  return (teams.find((entry) => String(entry.teamId) === id) ?? null) as { teamId?: string; displayName?: { zh?: string }; members?: unknown[]; lead?: unknown } | null;
}

function memberResultText(result: InvokeMemberResult): string {
  return `[专家团成员 ${result.profession || result.name} 的执行结果]\n${result.output}`;
}

function failureText(error: unknown): string {
  return `[成员调度失败]\n${error instanceof Error ? error.message : String(error)}`;
}

function requireScopeError(text: string): ScopeToolResult {
  return { ok: false, output: text, error: text };
}

/** 准备专家团主理人身份：把虚拟主理人线程登记进 teamRunStore（执行端唯一认的团队归属来源）。 */
function ensureCliTeamLead(teamId: string, cwd?: string): string {
  const owner = cliTeamLeadOwnerId(teamId);
  teamRunStore.setThreadTeam(owner, teamId);
  teamRunStore.setThreadLead(owner);
  const dir = String(cwd ?? "").trim();
  if (dir) threadCwd.set(owner, dir);
  return owner;
}

async function runTeamScopeTool(
  scope: CliRunScope,
  name: string,
  args: Record<string, unknown>,
): Promise<ScopeToolResult> {
  const lead = scope.teamLead!;
  const teamId = String(lead.teamId ?? "").trim();
  const team = await readTeamOf(teamId);
  if (!team) return requireScopeError(`专家团「${teamId}」不存在或已停用`);
  const owner = ensureCliTeamLead(teamId, scope.cwd);
  const gid = groupOfTeam(teamId) || String(lead.groupId ?? "").trim();

  if (name === "team_plan") {
    const goal = String(args?.goal ?? "").trim();
    const steps = Array.isArray(args?.steps) ? args.steps : [];
    const leadAuthor = teamAuthorIdOf(teamId, String((team.lead as { id?: string } | undefined)?.id ?? lead.leadId ?? ""));
    if (!gid || !leadAuthor || !goal || !steps.length) {
      return requireScopeError("计划没发出去：缺目标或步骤，或这个团没绑定工作伙伴群（可直接把计划写在最终回复里）。");
    }
    const body = ["【计划】" + goal, ...steps.map((step: Record<string, unknown>, i: number) =>
      String(i + 1) + ". @" + String(step?.memberName ?? "") + "：" + String(step?.task ?? ""))].join("\n");
    const written = await appendMemberOutputToGroup(gid, {
      id: "team-plan:" + String(Date.now()) + ":" + Math.random().toString(36).slice(2, 6),
      authorId: leadAuthor,
      authorKind: "bot",
      senderKind: "member",
      threadId: owner,
      text: body,
      at: Date.now(),
    });
    if (!written.ok) return requireScopeError(`计划没发出去：${written.error || "群消息没存上"}`);
    return { ok: true, output: "计划已发进群。现在按顺序派第 1 步（用 team_member_invoke 等成员交回）。" };
  }

  if (name === "team_status") {
    if (!gid) return { ok: true, output: "这个专家团没绑定工作伙伴群，没有群进展可查；成员产出会直接作为工具结果返回。" };
    const rows = recentGroupMessages(gid).slice(-40);
    const text = rows.length
      ? rows.map((row) => {
        const at = Number(row?.at ?? 0);
        const hhmm = at ? new Date(at).toTimeString().slice(0, 5) : "";
        return hhmm + " " + String(row?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
      }).join("\n")
      : "群里还没有消息。";
    return { ok: true, output: text };
  }

  const base = {
    teamId,
    leadThreadId: owner,
    cwd: String(scope.cwd ?? "").trim() || threadCwd.get(owner) || undefined,
    ...(gid ? { groupId: gid } : {}),
  };

  if (name === "team_member_invoke") {
    const result = await invokeTeamMemberCore({ ...base, memberId: String(args?.memberId ?? ""), query: String(args?.query ?? "") });
    return { ok: true, output: memberResultText(result) };
  }

  /* team_phase_invoke：并行阶段一次提交（宿主并发跑完一起回）。 */
  const tasks = dedupeTeamPhaseTasks(args?.tasks);
  if (!tasks.length) return requireScopeError("team_phase_invoke 需要至少一个成员任务（tasks 为空）");
  const settled = await Promise.allSettled(tasks.map((task: { memberId?: unknown; query?: unknown }) =>
    invokeTeamMemberCore({ ...base, memberId: String(task?.memberId ?? ""), query: String(task?.query ?? "") })));
  const parts = settled.map((entry) => (entry.status === "fulfilled" ? memberResultText(entry.value) : failureText(entry.reason)));
  const anyOk = settled.some((entry) => entry.status === "fulfilled");
  const text = parts.join("\n\n---\n\n");
  return anyOk ? { ok: true, output: text } : { ok: false, output: text, error: text };
}

/** 执行一次 CLI 发起的群 / 团调度工具；不是调度工具或没登记身份返回 null（调用方回落普通宿主工具）。 */
export async function runCliScopeTool(callerId: string, name: unknown, args: Record<string, unknown>): Promise<ScopeToolResult | null> {
  const tool = String(name ?? "");
  if (!GROUP_TOOL_NAMES.includes(tool) && !TEAM_TOOL_NAMES.includes(tool)) return null;
  const scope = lookupCliRunScope(callerId);
  if (!scope) return null;
  try {
    if (GROUP_TOOL_NAMES.includes(tool)) {
      if (!scope.group) return requireScopeError(`「${tool}」只能在已登记的工作伙伴群成员身份下使用`);
      const res = await runGroupTalkTool({
        identity: scope.group,
        tool,
        args: args ?? {},
        threadId: `cli:${scope.group.groupId}:${scope.group.memberId}`,
      });
      return res.ok ? { ok: true, output: res.text } : { ok: false, output: res.text, error: res.text };
    }
    if (!scope.teamLead) return requireScopeError(`「${tool}」只能由专家团主理人使用`);
    return await runTeamScopeTool(scope, tool, args ?? {});
  } catch (error) {
    const text = failureText(error);
    return { ok: false, output: text, error: text };
  }
}
