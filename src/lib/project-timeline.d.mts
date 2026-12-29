/** project-timeline.mjs 类型声明（个人项目可视化看板：Git 解析 / 归类 / 审查标记 / 统一时间线合并）。 */
export const TIMELINE_CATEGORIES: ReadonlyArray<{ id: string; label: string }>;
export const TIMELINE_CATEGORY_LABELS: Record<string, string>;
export const TIMELINE_REVIEW_STATUS: Record<string, string>;
export const TIMELINE_EMPTY_GIT_HINT: string;
export function normalizeTimelineCategory(raw: unknown): string;
export function timelineCategoryLabel(raw: unknown): string;
export function classifyCommitCategory(subject: unknown): string;
export interface TimelineCommit {
  hash: string; shortHash: string; author: string; email: string; at: number; day: string;
  subject: string; refs: string[]; files: string[];
}
export function parseGitLog(raw: unknown): TimelineCommit[];
export function dayOfMs(ms: unknown, fallbackIso?: string): string;
export function normalizeDay(raw: unknown): string;
export function reviewReasonsForCommit(commit: Partial<TimelineCommit> | null | undefined): string[];
export function autoDaySummary(items: unknown): string;
export function autoDeveloperSummary(items: unknown): string;
export type TimelineItemKind = "commit" | "event" | "record" | "submission";
export type TimelineReviewStatus = "none" | "needs_review" | "reviewed" | "ignored";
export interface TimelineItem {
  id: string;
  kind: TimelineItemKind;
  day: string;
  at: number;
  developer: string;
  category: string;
  title: string;
  detail: string;
  files?: string[];
  tags?: string[];
  ref?: string;
  shortRef?: string;
  reviewStatus: TimelineReviewStatus;
  reviewReasons: string[];
  reviewNote: string;
  source: string;
}
export interface TimelineDay {
  day: string;
  summary: string;
  summarySource: "ai" | "auto";
  developers: Array<{
    developer: string; items: TimelineItem[]; commits: number; records: number; events: number;
    reviewNeeded: number; summary: string; summarySource: "ai" | "auto";
  }>;
  totals: { items: number; commits: number; records: number; events: number; submissions: number; reviewNeeded: number; reviewed: number };
}
export interface ProjectTimeline {
  projectId: string;
  generatedAt: number;
  git: { linked: boolean; readable: boolean; hasCommits: boolean; hasGitTimeline: boolean; path: string; error: string; hint: string };
  hasGitTimeline: boolean;
  gitCommits: TimelineCommit[];
  days: TimelineDay[];
  items: TimelineItem[];
  reviewNeeded: TimelineItem[];
  stats: { commits: number; devRecords: number; events: number; submissions: number; developers: number; days: number; reviewNeeded: number };
}
export function buildProjectTimeline(input: {
  project?: { id?: string; name?: string; code?: string } | null;
  git?: { linked?: boolean; readable?: boolean; path?: string; error?: string } | null;
  commits?: TimelineCommit[];
  devRecords?: unknown[];
  events?: unknown[];
  summaries?: unknown[];
  reviewMarks?: unknown[];
  submissions?: unknown[];
}): ProjectTimeline;
