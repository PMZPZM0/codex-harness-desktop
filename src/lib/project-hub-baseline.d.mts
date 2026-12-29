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
export function isPublishableMasterKnowledge(entry: Partial<KnowledgeEntry> | null | undefined): boolean;
/** 导出选项：vendorCompanyId 非空时只导出该厂家承接的子系统/交付物（厂家令牌导出用）。 */
export type BaselineBuildOptions = { knowledge?: KnowledgeEntry[]; exportedBy?: string; now?: number; vendorCompanyId?: string };
export function buildBaselineManifest(
  project: Partial<Project> | null | undefined,
  options?: BaselineBuildOptions,
): BaselineManifest;
export function buildBaselinePackage(
  project: Partial<Project> | null | undefined,
  options?: BaselineBuildOptions,
): { filename: string; manifest: BaselineManifest; bytes: Uint8Array };
