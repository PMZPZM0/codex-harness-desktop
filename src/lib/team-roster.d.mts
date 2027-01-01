/** team-roster.mjs 的类型声明（团队花名册 / 上下级派生 / CONTACTS 自动段）。 */

export type TeamRosterReport = { agentId: string; name: string; memberId: string };
export type TeamRosterEntryTeam = {
  groupId: string;
  groupName: string;
  memberId: string;
  isLead: boolean;
  managerId: string;
  managerName: string;
  managerAgentId: string;
  reports: TeamRosterReport[];
  canDelegate: string[];
};
export type TeamRosterEntry = { agentId: string; name: string; teams: TeamRosterEntryTeam[] };

export const CONTACTS_AUTO_START: string;
export const CONTACTS_AUTO_END: string;

/** 群成员的智能体预设 id（仅 kind=bot 且 targetKind=agent）；否则空串。 */
export function agentIdOfTeamMember(member: unknown): string;
/** 从所有 TeamGroup 汇总花名册（按 agentId 索引）。 */
export function buildTeamRoster(groups: unknown): Record<string, TeamRosterEntry>;
/** 上下级树文本行（按团队分组，根是负责人）。 */
export function teamOrgTreeLines(group: unknown): string[];
/** CONTACTS.md 自动段文本。 */
export function contactsAutoBlock(entry: TeamRosterEntry | unknown): string;
/** 替换 CONTACTS.md 里的自动段（保留手写段）。 */
export function replaceContactsAutoBlock(text: unknown, block: string): string;
/** 飞书群「团队意识」注入片段（团队名 / 上下级 / 花名册 / 机器人名）。 */
export function teamRosterInjection(group: unknown, viewerAgentId: unknown, options?: { botNameOf?: (agentId: string) => string }): string;
