/** team-shared.mjs 的类型声明（团队共享文件夹：路径安全 / 通配 / ACL 判定 / 模板）。 */

export type TeamSharedActionName = "read" | "edit" | "use";
export type TeamSharedAclActions = Partial<Record<TeamSharedActionName, boolean>>;
export type TeamSharedAclRule = { path: string; subject: string; actions: TeamSharedAclActions };
export type TeamSharedAclDefault = { subject: string; actions: TeamSharedAclActions };
export type TeamSharedAcl = { version: 1; default: TeamSharedAclDefault[]; rules: TeamSharedAclRule[] };

export const TEAM_SHARED_PATH_MAX: number;
export const TEAM_SHARED_BODY_MAX: number;
export const TEAM_SHARED_ACTIONS: readonly TeamSharedActionName[];

/** 默认 ACL（成员默认可读不可改；norms/SOP 可 use；user 恒最高，lead 恒可）。 */
export function defaultTeamSharedAcl(): TeamSharedAcl;
/** 归一 + 校验共享文件相对路径；不合法返回 null。 */
export function safeTeamSharedRelPath(raw: unknown): string | null;
/** 通配匹配：`**` 跨目录、`*` 段内、`?` 单字符。 */
export function matchTeamSharedPattern(pattern: unknown, rel: unknown): boolean;
/** 归一 ACL 对象（坏字段丢弃）。 */
export function normalizeTeamSharedAcl(raw: unknown): TeamSharedAcl;
/** ACL 判定：subject 对 rel 的 action 是否允许（路径更具体优先；同具体度 deny 优先；user/lead 恒可）。 */
export function teamSharedAclAllows(acl: TeamSharedAcl | unknown, rel: unknown, subject: unknown, action: string): boolean;
/** 默认模板（键 = 相对路径）。 */
export function teamSharedTemplate(teamName: unknown): Record<string, string>;
/** 给 subject 自动带入上下文的共享文件摘要行。 */
export function teamSharedUseSummaries(entries: unknown, acl: TeamSharedAcl | unknown, subject: unknown): { path: string; summary: string; body: string }[];
