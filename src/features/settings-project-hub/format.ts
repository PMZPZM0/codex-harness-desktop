/** 项目协同界面共用格式化与查表小函数（纯渲染层计算，不做权限判定）。 */
import type { Company, Project, Subsystem } from "../../lib/project-hub.mjs";
import {
  DELIVERABLE_STATUS_LABELS,
  KNOWLEDGE_AUTHORITY_LABELS,
  MEETING_STATUS_LABELS,
  PROJECT_STATUS_LABELS,
  RISK_SEVERITY_LABELS,
  SUBMISSION_STATUS_LABELS,
  SUBSYSTEM_STATUS_LABELS,
  SYNC_STATUS_LABELS,
} from "../../lib/project-hub.mjs";

export type Tone = "neutral" | "accent" | "green" | "amber" | "red" | "violet" | "cyan";

/** 毫秒时间戳 → 本地短日期时间（空值回 —）。 */
export function fmtDateTime(ms: number | undefined | null): string {
  const n = Number(ms ?? 0);
  if (!n) return "—";
  return new Date(n).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** 毫秒时间戳 → 本地日期（YYYY-MM-DD 风格，空值回 —）。 */
export function fmtDay(ms: number | undefined | null): string {
  const n = Number(ms ?? 0);
  if (!n) return "—";
  return new Date(n).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

/** 从 ISO 日期/时间字符串解析成时间戳（解析失败回 0）。 */
export function dateMs(value: string | undefined | null): number {
  const text = String(value ?? "").trim();
  if (!text) return 0;
  const n = new Date(text.length <= 10 ? `${text}T00:00:00` : text).getTime();
  return Number.isFinite(n) ? n : 0;
}

/** 是否已过期（有截止日期且早于现在）。 */
export function isOverdue(date: string | undefined | null): boolean {
  const ms = dateMs(date ?? "");
  return Boolean(ms) && ms < Date.now();
}

/** 单位 id → 展示名（找不到回原 id 或 —）。 */
export function companyName(companies: Company[], companyId: string | undefined): string {
  const id = String(companyId ?? "");
  if (!id) return "—";
  const hit = companies.find((c) => c.id === id);
  return hit ? (hit.shortName || hit.name) : id;
}

/** 子系统 id → 展示名。 */
export function subsystemName(project: Project | null | undefined, subsystemId: string | undefined): string {
  const id = String(subsystemId ?? "");
  if (!id) return "—";
  const hit = project?.subsystems?.find((s) => s.id === id);
  return hit ? hit.name : id;
}

/** 项目内某子系统对象。 */
export function subsystemOf(project: Project | null | undefined, subsystemId: string | undefined): Subsystem | null {
  return project?.subsystems?.find((s) => s.id === subsystemId) ?? null;
}

/** 提交状态 → 徽标色调。 */
export function submissionTone(status: string): Tone {
  switch (status) {
    case "submitted": return "amber";
    case "reviewing": return "violet";
    case "approved": return "green";
    case "returned": return "red";
    case "baselined": return "cyan";
    default: return "neutral";
  }
}

/** 会议状态 → 徽标色调。 */
export function meetingTone(status: string): Tone {
  switch (status) {
    case "in_progress": return "accent";
    case "minutes_pending": return "amber";
    case "published": return "green";
    case "closed": return "neutral";
    default: return "cyan";
  }
}

/** 风险等级 → 徽标色调。 */
export function severityTone(severity: string): Tone {
  switch (severity) {
    case "critical": return "red";
    case "high": return "amber";
    case "medium": return "violet";
    default: return "neutral";
  }
}

/** 项目状态 → 徽标色调。 */
export function projectStatusTone(status: string): Tone {
  return status === "active" ? "green" : status === "on_hold" ? "amber" : "neutral";
}

/** 记忆权威等级 → 徽标色调。 */
export function authorityTone(authority: string): Tone {
  switch (authority) {
    case "authoritative": return "green";
    case "confirmed": return "cyan";
    case "superseded": return "neutral";
    default: return "amber";
  }
}

/** 子系统状态 → 徽标色调。 */
export function subsystemTone(status: string): Tone {
  return status === "accepted" ? "green" : status === "blocked" ? "red" : status === "in_progress" ? "accent" : "neutral";
}

export const LABELS = {
  projectStatus: PROJECT_STATUS_LABELS,
  subsystemStatus: SUBSYSTEM_STATUS_LABELS,
  deliverableStatus: DELIVERABLE_STATUS_LABELS,
  submissionStatus: SUBMISSION_STATUS_LABELS,
  meetingStatus: MEETING_STATUS_LABELS,
  riskSeverity: RISK_SEVERITY_LABELS,
  knowledgeAuthority: KNOWLEDGE_AUTHORITY_LABELS,
  syncStatus: SYNC_STATUS_LABELS,
} as const;
