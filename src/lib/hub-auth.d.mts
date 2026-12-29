/** hub-auth.mjs 的类型声明（Hub 鉴权与多用户纯规则）。 */

export const HUB_MODES: string[];
export const HUB_TEAM_MODES: string[];
export const HUB_ROLES: string[];
export const HUB_PASSWORD_MIN: number;
export const HUB_PASSWORD_MAX: number;
export const HUB_SESSION_TTL_MS: number;
export const HUB_LAUNCH_TTL_MS: number;
export const HUB_LOGIN_LIMIT: { max: number; windowMs: number; blockMs: number };
export const HUB_DEFAULT_SERVER_PORT: number;
export const HUB_ACCOUNT_FEATURES: readonly HubAccountFeature[];
export const HUB_ACCOUNT_PERMISSIONS: readonly HubAccountFeature[];
export function normalizeAccountPolicy(raw: unknown): AccountPolicy;
export function effectiveAccountAccess(config: unknown, user: unknown): EffectiveAccountAccess;

export type HubMode = "personal" | "team";
export type HubTeamMode = "shared" | "isolated";
export type HubRole = "admin" | "user";

export type AccountControlConfig = { enabled: boolean };
export type HubConfig = {
  version: number;
  mode: HubMode;
  teamMode: HubTeamMode;
  server: { enabled: boolean; host: string; port: number };
  accountControl: AccountControlConfig;
  updatedAt: number;
};

export type HubAccountFeature = { id: string; label: string; desc: string };
export type AccountPolicy = { features: string[]; permissions: string[] };
export type EffectiveAccountAccess = { managed: boolean; features: string[]; permissions: string[] };

export type HubPasswordRecord = { algo: string; salt: string; hash: string };

export type StoredHubUser = {
  id: string;
  username: string;
  displayName: string;
  role: HubRole;
  enabled: boolean;
  password: HubPasswordRecord;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number;
  policy: AccountPolicy;
};

export type PublicHubUser = {
  id: string;
  username: string;
  displayName: string;
  role: HubRole;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number;
  policy: AccountPolicy;
};

export function normalizeHubConfig(raw: unknown): HubConfig;
export function normalizeUsername(raw: unknown): string;
export function validatePassword(raw: unknown): { ok: boolean; error: string };
export function hashPassword(password: unknown, salt?: string): HubPasswordRecord;
export function verifyPassword(password: unknown, record: unknown): boolean;
export function createSessionToken(): string;
export function hashToken(token: unknown): string;
export function publicUser(user: unknown): PublicHubUser;
export function sanitizeStoredUser(raw: unknown): StoredHubUser;
export function evaluateLoginLimit(entry: unknown, now?: number): { blocked: boolean; retryAfterMs: number; reset: boolean };
export function nextLoginLimit(entry: unknown, ok: boolean, now?: number): { failures: number; windowStart: number; blockedUntil: number };
export function isPathInside(root: unknown, target: unknown): boolean;
export function effectiveRuntimeRoot(input: { baseUserData: string; controlRoot: string; config: HubConfig; username?: string }): string;
export function runtimePathAccess(input: { targetPath: string; controlRoot?: string; runtimeRoot?: string }): { allowed: boolean; reason: string };
export function adminDeniedReason(actor: unknown): string;
export function applyUserPolicy(users: unknown, actorId: unknown, targetId: unknown, patch: unknown): { ok: boolean; users: StoredHubUser[]; error: string };
export function auditEntry(action: unknown, detail: unknown, actor: unknown, now?: number): { at: number; action: string; actor: string; detail: string };
