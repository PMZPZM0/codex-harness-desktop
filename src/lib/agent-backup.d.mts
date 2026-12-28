export const AGENT_BACKUP_FORMAT: string;
export const AGENT_BACKUP_VERSION: number;

export type AgentBackupModuleId = "agents" | "skills" | "memory" | "sessions" | "bots" | "models";
export type AgentBackupMode = "full" | "partial";

export type AgentBackupModuleDef = {
  id: AgentBackupModuleId;
  label: string;
  desc: string;
  sensitive: boolean;
  partialDefault: boolean;
};

export type AgentBackupMeta = {
  format: string;
  version: number;
  id: string;
  name: string;
  description: string;
  createdAt: number;
  appVersion: string;
  mode: AgentBackupMode;
  modules: AgentBackupModuleId[];
  agents: string[];
  agentNames: Record<string, string>;
  sensitive: boolean;
};

export const AGENT_BACKUP_MODULES: AgentBackupModuleDef[];
export function agentBackupModule(id: unknown): AgentBackupModuleDef | null;
export function defaultModulesForMode(mode: unknown): AgentBackupModuleId[];
export function normalizeModuleIds(input: unknown): AgentBackupModuleId[];
export function cleanBackupName(input: unknown): string;
export function cleanBackupDescription(input: unknown): string;
export function normalizeAgentIdList(input: unknown): string[];
export function backupStamp(date?: Date): string;
export function makeBackupId(version: unknown, date?: Date, randomHex?: unknown): string;
export function isSafeBackupId(id: unknown): boolean;
export function normalizeBackupOptions(input: unknown): { ok: true; options: { mode: AgentBackupMode; modules: AgentBackupModuleId[]; agents: string[]; name: string; description: string } } | { ok: false; error: string };
export function validateBackupMeta(raw: unknown): AgentBackupMeta | null;
export function formatBackupSize(bytes: unknown): string;
export function moduleLabels(ids: unknown): string[];
