/**
 * 团队花名册的主进程侧：读 `harness-teams.json` 的群（TeamGroup）→ 派生花名册 → 刷新各智能体
 * `CONTACTS.md` 的自动段；也给渠道入站（飞书）注入「团队意识」片段。
 * ⛔ 不落盘第二份关系（真源是 TeamGroup 的 leadId / members[].managerId）；⛔ 模块顶层不取 app.getPath（【91】）。
 */
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { buildTeamRoster, contactsAutoBlock, teamRosterInjection, type TeamRosterEntry } from "../src/lib/team-roster.mjs";
import { updateContactsAutoBlock } from "./agent-files";

function teamsFile(): string {
  return path.join(app.getPath("userData"), "harness-teams.json");
}

/** 读全部 TeamGroup（坏文件/缺失回空数组，不抛错）。 */
export async function readTeamGroups(): Promise<Record<string, unknown>[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(teamsFile(), "utf8"));
    const groups = (parsed as { groups?: unknown })?.groups;
    return Array.isArray(groups) ? (groups as Record<string, unknown>[]) : [];
  } catch {
    return [];
  }
}

/** 汇总所有团队的花名册（按 agentId 索引）。 */
export async function readTeamRoster(): Promise<Record<string, TeamRosterEntry>> {
  return buildTeamRoster(await readTeamGroups());
}

/** 刷新花名册里各智能体的 CONTACTS.md 自动段（缺文件先按模板建）；`onlyAgentIds` 限定只刷这些。返回刷新的 agentId。 */
export async function refreshContactsAutoBlocks(onlyAgentIds?: string[]): Promise<string[]> {
  const roster = await readTeamRoster();
  const only = onlyAgentIds ? new Set(onlyAgentIds) : null;
  const done: string[] = [];
  for (const [agentId, entry] of Object.entries(roster)) {
    if (only && !only.has(agentId)) continue;
    await updateContactsAutoBlock(agentId, entry.name, contactsAutoBlock(entry));
    done.push(agentId);
  }
  return done;
}

function baseNameAgentId(agentId: string): string {
  const id = String(agentId ?? "").trim();
  return id.startsWith("agent:") ? id.slice("agent:".length) : id;
}

/**
 * 某智能体的「团队意识」注入片段（飞书群协作）：找到它所在的团队（可按 chatId 收窄），
 * 用 `teamRosterInjection` 生成「负责人 / 我的上下级 / 成员花名册（含机器人名）」。
 * `botNameOf` 由调用方给（按 agentId 查它名下的飞书机器人名）；没有团队返回空串。
 */
export async function teamInjectionForAgent(agentId: string, options: { chatId?: string; botNameOf?: (id: string) => string } = {}): Promise<string> {
  const want = baseNameAgentId(agentId);
  if (!want) return "";
  const groups = await readTeamGroups();
  const hit = groups.find((group) => {
    const members = Array.isArray(group?.members) ? (group.members as Record<string, unknown>[]) : [];
    const inGroup = members.some((m) => String(m?.targetKind ?? "") === "agent" && baseNameAgentId(String(m?.targetKey ?? "")) === want);
    if (!inGroup) return false;
    if (!options.chatId) return true;
    const feishu = (group?.feishu as { chatIds?: unknown } | undefined)?.chatIds;
    return Array.isArray(feishu) && feishu.map((v) => String(v)).includes(options.chatId);
  });
  if (!hit) return "";
  /* teamRosterInjection 以 agentId 匹配成员；成员 targetKey 可能带/不带 `agent:` 前缀，两种都试。 */
  const direct = teamRosterInjection(hit, agentId, { botNameOf: options.botNameOf });
  const prefixed = teamRosterInjection(hit, `agent:${want}`, { botNameOf: options.botNameOf });
  return direct || prefixed;
}
