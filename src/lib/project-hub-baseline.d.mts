/** 项目主体基线包纯规则声明（12-29 团队协作改造）。 */
import type { KnowledgeEntry, Project } from "./project-hub.mjs";

export type BaselineManifest = {
  format: "codex-harness-baseline@1";
  exportedAt: string;
  exportedBy: string;
  project: {
    id: string; code: string; name: string; description: string; repo: string;
    baselineVersion: string; extensions: string; startDate: string; targetDate: string;
  };
  subsystems: Array<{ id: string; name: string; vendorCompanyId: string }>;
  deliverables: Array<{ id: string; name: string; status: string; subsystemId: string }>;
  masterKnowledge: Array<{ title: string; content: string; authority: string }>;
  files: string[];
};

export function buildStoreZip(entries: Array<{ name: string; data: string | Uint8Array }>): Uint8Array;
export function bytesToBase64(bytes: string | Uint8Array): string;
export function base64ToBytes(base64: string): Uint8Array;
export function buildBaselineManifest(
  project: Partial<Project> | null | undefined,
  options?: { knowledge?: KnowledgeEntry[]; exportedBy?: string; now?: number },
): BaselineManifest;
export function buildBaselinePackage(
  project: Partial<Project> | null | undefined,
  options?: { knowledge?: KnowledgeEntry[]; exportedBy?: string; now?: number },
): { filename: string; manifest: BaselineManifest; bytes: Uint8Array };
