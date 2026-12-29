/** 项目协同 · 外部厂家 PM 系统同步纯规则声明（实现见同目录 project-hub-sync.mjs）。 */
import type { Deliverable, Milestone, Project, ProjectHubStore, Risk, Submission, Subsystem, SyncLog } from "./project-hub.mjs";

export type PmAdapterId = "bridge" | "jira";
export type PmDirection = "both" | "pull" | "push";

export type PmAdapterMeta = { id: PmAdapterId; label: string; hint: string };
export type PmFieldOwnershipRow = { object: string; local: string; external: string };

export const PM_ADAPTERS: readonly PmAdapterMeta[];
export const PM_ADAPTER_LABELS: Record<string, string>;
export const PM_DIRECTIONS: Record<string, string>;
export const PM_SYNC_LIMITS: { intervalMin: number; minIntervalMin: number; maxIntervalMin: number; maxItemsPerRun: number };
export const PM_FIELD_OWNERSHIP: readonly PmFieldOwnershipRow[];

export function normalizePmUrl(raw: unknown): string;
export function normalizePmConfig(raw: unknown, existing?: unknown): Record<string, unknown>;
export function pmConnectorReady(externalPm: any, hasToken: boolean): { ok: boolean; reason: string };

export function mapExternalDeliverableStatus(rawStatus: unknown, category?: unknown): Deliverable["status"];
export function mapExternalRiskStatus(rawStatus: unknown): Risk["status"];
export function mapExternalSeverity(raw: unknown): Risk["severity"];
export function jiraStatusTargets(localStatus: string, kind?: string): { names: string[]; category: string };
export function pickJiraTransition(transitions: unknown, localStatus: string, kind?: string): string;

export function deliverableLocalFingerprint(d: Partial<Deliverable>): string;
export function milestoneLocalFingerprint(m: Partial<Milestone>): string;
export function riskOwnedFingerprint(r: Partial<Risk>): string;

export type ExternalSyncItem = {
  externalId: string;
  type: "milestone" | "deliverable" | "risk";
  name?: string;
  status?: string;
  dueDate?: string;
  ownerName?: string;
  note?: string;
  acceptanceCriteria?: string;
  severity?: Risk["severity"];
  updatedAt?: number;
  deleted?: boolean;
};

export function parseBridgePullResponse(body: unknown): ExternalSyncItem[];
export function parseBridgePushResponse(body: unknown): Array<{ clientId: string; externalId: string; updatedAt: number; error: string }>;
export function parseJiraIssues(body: unknown): ExternalSyncItem[];

export type SyncLinkType = "milestone" | "deliverable" | "risk";
export type SyncLink = {
  id: string;
  projectId: string;
  subsystemId: string;
  type: SyncLinkType;
  localId: string;
  externalId: string;
  externalUpdatedAt?: number;
  localFingerprint?: string;
  pushedStatus?: string;
  origin?: "local" | "external";
  lastSyncedAt: number;
};

export type PullSummary = {
  created: number;
  updated: number;
  deleted: number;
  unlinked: number;
  conflicts: string[];
  warnings: string[];
};

export function pullExternalItems(opts: {
  project: Project;
  subsystem: Subsystem;
  items: ExternalSyncItem[];
  links: SyncLink[];
  submissions?: Submission[];
  /** store.risks（风险在 store 级，带 projectId，不在 project 对象上） */
  risks?: Risk[];
  now?: number;
  newId?: (prefix: string) => string;
}): PullSummary;

export type PushPlanItem = {
  type: "milestone" | "deliverable";
  localId: string;
  externalId: string;
  create: boolean;
  name: string;
  status: string;
  dueDate: string;
  ownerName: string;
  note: string;
  acceptanceCriteria: string;
  flags: { localChanged: boolean; statusChanged: boolean };
};

export function planPushItems(opts: { project: Project; subsystem: Subsystem; links: SyncLink[]; now?: number }): { items: PushPlanItem[] };

export function applyPushResults(opts: {
  project: Project;
  subsystem: Subsystem;
  links: SyncLink[];
  items: PushPlanItem[];
  results: Array<{ clientId: string; externalId: string; updatedAt?: number; error?: string; warning?: string }>;
  now?: number;
  newId?: (prefix: string) => string;
}): { applied: number; failed: number; warnings: string[] };

export function buildBridgePushPayload(items: PushPlanItem[]): Array<Record<string, unknown>>;

export type PmSyncLogDirection = SyncLog["direction"];
export type PmStoreSlice = Pick<ProjectHubStore, "syncLinks">;
