/**
 * 项目协同 · 个人项目可视化看板（12-30）：
 *   · 读取当前项目的统一时间线（本地 Git 提交 + 开发时间线 + AI 维护事件/每日摘要/审查标记）；
 *   · AI / 工具维护入口：归类事件、更新每日摘要、同步审查标记（与看板同一份 store 数据）；
 *   · 引擎（harness_tools）与 CLI 智能体（原生 MCP）经 project_timeline 工具共用本文件。
 *
 * Git 读取只在只读通道做（本地仓库路径来自项目设置的主体来源 repo 或项目工作区 workspace 中存在 .git）；
 * 未关联仓库 / 读不到时由纯规则层返回「暂无 Git 提交记录」，只出开发时间线。
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { actorHasApiScope } from "../src/lib/project-hub.mjs";
import type { Project, ProjectHubStore, TimelineEvent, TimelineReviewMark, TimelineSummary } from "../src/lib/project-hub.mjs";
import {
  TIMELINE_EMPTY_GIT_HINT,
  buildProjectTimeline,
  dayOfMs,
  normalizeDay,
  normalizeTimelineCategory,
  parseGitLog,
  timelineCategoryLabel,
  type ProjectTimeline,
} from "../src/lib/project-timeline.mjs";
import { bundledGit } from "./toolchain";
import {
  errText,
  logActivity,
  op,
  projectHubGetState,
  requireProject,
  str,
  uid,
  type Actor,
  type Input,
  type OpResult,
} from "./project-hub-core";

const execFileAsync = promisify(execFile);

const GIT_LOG_ARGS = (limit: number) => [
  "-c", "core.quotepath=false", "log", "-n", String(limit), "--date=iso-strict", "--name-only",
  "--pretty=format:@@C@@%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D",
];

type GitInfo = { linked: boolean; readable: boolean; path: string; error: string };

/** 解析项目可用本地 Git 仓库：主体来源是本地路径，或项目工作区里存在 .git（linked 只认 repo 是否已填）。 */
function resolveGitForProject(project: Project): GitInfo {
  const repo = str(project.repo);
  const linked = Boolean(repo);
  const candidates: string[] = [];
  if (repo && !/^(https?|ssh|git|file):\/\//i.test(repo) && !/^[\w.-]+@[\w.-]+:/.test(repo)) candidates.push(repo);
  const ws = str(project.workspace);
  if (ws) candidates.push(ws);
  for (const cand of candidates) {
    try {
      if (existsSync(cand) && existsSync(path.join(cand, ".git"))) return { linked, readable: true, path: cand, error: "" };
    } catch { /* 候选路径不可读继续下一个 */ }
  }
  return {
    linked,
    readable: false,
    path: "",
    error: linked ? "已关联 Git 仓库地址，但本机未找到对应本地仓库（把克隆目录填到项目工作区，或在「项目设置 → 主体来源」填本地路径）" : "",
  };
}

/** 读本地仓库提交（本机自带的 git；空仓库 / 无 HEAD 不算错误，只返回空列表）。 */
async function readGitCommits(dir: string, limit = 200): Promise<{ commits: ReturnType<typeof parseGitLog>; error: string }> {
  try {
    const out = await execFileAsync(bundledGit() || "git", GIT_LOG_ARGS(limit), { cwd: dir, timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
    return { commits: parseGitLog(out.stdout), error: "" };
  } catch (error: unknown) {
    const e = error as { stderr?: string; message?: string };
    const text = `${String(e?.stderr ?? "")} ${String(e?.message ?? "")}`;
    if (/does not have any commits|bad default revision|unknown revision|Needs a single revision|ambiguous argument 'HEAD'/i.test(text)) {
      return { commits: [], error: "" };
    }
    const first = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
    return { commits: [], error: `读取 Git 提交失败：${first.slice(0, 160) || "未知错误"}` };
  }
}

/** 读取项目统一时间线（IPC / 看板 / project_timeline(action=view) 共用）。 */
export async function projectHubReadTimeline(input: Input): Promise<{ ok: boolean; timeline?: ProjectTimeline; error?: string }> {
  try {
    const snapshot = await projectHubGetState();
    if ("ok" in snapshot && snapshot.ok === false) return { ok: false, error: String((snapshot as { error?: string }).error ?? "读取项目协同数据失败") };
    const project = snapshot.projects.find((p) => p.id === str(input?.projectId));
    if (!project) return { ok: false, error: "项目不存在或你没有访问权限" };
    const git = resolveGitForProject(project);
    let commits: ReturnType<typeof parseGitLog> = [];
    if (git.readable) {
      const res = await readGitCommits(git.path);
      commits = res.commits;
      if (res.error) git.error = res.error;
    }
    const timeline = buildProjectTimeline({
      project,
      git,
      commits,
      devRecords: snapshot.devRecords,
      events: snapshot.timelineEvents,
      summaries: snapshot.timelineSummaries,
      reviewMarks: snapshot.reviewMarks,
      submissions: snapshot.submissions,
    });
    return { ok: true, timeline };
  } catch (error) {
    return { ok: false, error: `读取时间线失败：${errText(error).slice(0, 200)}` };
  }
}

/** 写操作统一前置校验：令牌需 record.write；观察员只读。返回项目与访问权限。 */
function requireTimelineWriter(store: ProjectHubStore, actor: Actor, projectId: string) {
  if (!actorHasApiScope(actor, "record.write")) throw new Error("令牌缺少权限：维护项目时间线（record.write）");
  const { project, access } = requireProject(store, actor, projectId);
  if (access.isObserver) throw new Error("观察员（只读）不能维护时间线");
  return { project, access };
}

/** 新增 / 更正一条时间线事件（AI 归类：分类 + 标题 + 归属开发者 + 日期）。 */
export async function projectHubTimelineUpsertEvent(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project } = requireTimelineWriter(store, actor, str(input?.projectId));
    const title = str(input?.title).slice(0, 160);
    if (!title) throw new Error("时间线事件标题不能为空");
    const developer = (str(input?.developer) || actor.name || "未署名").slice(0, 80);
    const day = normalizeDay(input?.day) || dayOfMs(Number(input?.at) || Date.now());
    if (!day) throw new Error("日期格式应为 YYYY-MM-DD");
    const atRaw = Number(input?.at);
    const at = Number.isFinite(atRaw) && atRaw > 0 ? Math.floor(atRaw) : Date.parse(`${day}T12:00:00`);
    const refId = str(input?.id);
    const existing = refId ? store.timelineEvents.find((e) => e.id === refId && e.projectId === project.id) : null;
    if (existing) {
      existing.day = day;
      existing.at = Number.isFinite(at) ? at : existing.at;
      existing.developer = developer;
      existing.category = normalizeTimelineCategory(input?.category);
      existing.title = title;
      existing.detail = str(input?.detail).slice(0, 2000);
      existing.ref = str(input?.ref).slice(0, 200);
      existing.updatedAt = Date.now();
      logActivity(store, project.id, actor, "timeline", `更新时间线事件「${title}」`, { type: "timelineEvent", id: existing.id });
      return { id: existing.id, updated: true };
    }
    const record: TimelineEvent = {
      id: uid("tle"),
      projectId: project.id,
      day,
      at: Number.isFinite(at) ? at : Date.now(),
      developer,
      category: normalizeTimelineCategory(input?.category),
      title,
      detail: str(input?.detail).slice(0, 2000),
      ...(str(input?.ref) ? { ref: str(input.ref).slice(0, 200) } : {}),
      source: str(input?.source) === "tool" ? "tool" : str(input?.source) === "user" ? "user" : "ai",
      createdAt: Date.now(),
    };
    store.timelineEvents.push(record);
    const own = store.timelineEvents.filter((e) => e.projectId === project.id);
    if (own.length > 2000) {
      const keep = new Set(own.slice(-2000).map((e) => e.id));
      store.timelineEvents = store.timelineEvents.filter((e) => e.projectId !== project.id || keep.has(e.id));
    }
    logActivity(store, project.id, actor, "timeline", `记录时间线事件「${title}」`, { type: "timelineEvent", id: record.id });
    return { id: record.id, updated: false };
  });
}

/** 更新每日摘要（developer 省略 / 空串 = 全天摘要；summary 为空 = 清除该条摘要）。 */
export async function projectHubTimelineSetSummary(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project } = requireTimelineWriter(store, actor, str(input?.projectId));
    const day = normalizeDay(input?.day);
    if (!day) throw new Error("day 必填，格式 YYYY-MM-DD");
    const developer = str(input?.developer).slice(0, 80);
    const summary = str(input?.summary).slice(0, 2000);
    const idx = store.timelineSummaries.findIndex((s) => s.projectId === project.id && s.day === day && str(s.developer) === developer);
    if (!summary) {
      if (idx >= 0) store.timelineSummaries.splice(idx, 1);
      logActivity(store, project.id, actor, "timeline", `清除 ${day} 每日摘要`, { type: "timelineSummary", id: day });
      return { day, developer, cleared: true };
    }
    if (idx >= 0) {
      store.timelineSummaries[idx].summary = summary;
      store.timelineSummaries[idx].updatedBy = actor.name;
      store.timelineSummaries[idx].updatedAt = Date.now();
    } else {
      const rec: TimelineSummary = {
        id: uid("tls"), projectId: project.id, day, ...(developer ? { developer } : {}),
        summary, updatedBy: actor.name, updatedAt: Date.now(),
      };
      store.timelineSummaries.push(rec);
    }
    const own = store.timelineSummaries.filter((s) => s.projectId === project.id);
    if (own.length > 1000) {
      const keep = new Set(own.slice(-1000).map((s) => s.id));
      store.timelineSummaries = store.timelineSummaries.filter((s) => s.projectId !== project.id || keep.has(s.id));
    }
    logActivity(store, project.id, actor, "timeline", `更新 ${day} 每日摘要${developer ? `（${developer}）` : ""}`, { type: "timelineSummary", id: day });
    return { day, developer, cleared: false };
  });
}

/** 同步审查标记（needs_review / reviewed / ignored；none = 删除标记回到启发式）。 */
export async function projectHubTimelineMarkReview(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project } = requireTimelineWriter(store, actor, str(input?.projectId));
    const targetType = str(input?.targetType);
    if (!["commit", "event", "submission", "devRecord"].includes(targetType)) throw new Error("targetType 须为 commit / event / submission / devRecord");
    const targetId = str(input?.targetId).slice(0, 200);
    if (!targetId) throw new Error("targetId 不能为空");
    const status = str(input?.status);
    if (!["needs_review", "reviewed", "ignored", "none"].includes(status)) throw new Error("status 须为 needs_review / reviewed / ignored / none");
    const idx = store.reviewMarks.findIndex((m) => m.projectId === project.id && m.targetType === targetType && m.targetId === targetId);
    if (status === "none") {
      if (idx >= 0) store.reviewMarks.splice(idx, 1);
      logActivity(store, project.id, actor, "timeline", `移除审查标记 ${targetType}:${targetId.slice(0, 12)}`, { type: "reviewMark", id: targetId });
      return { targetType, targetId, status: "none" };
    }
    const note = str(input?.note).slice(0, 500);
    if (idx >= 0) {
      store.reviewMarks[idx].status = status as TimelineReviewMark["status"];
      store.reviewMarks[idx].note = note;
      store.reviewMarks[idx].updatedBy = actor.name;
      store.reviewMarks[idx].updatedAt = Date.now();
    } else {
      const mark: TimelineReviewMark = {
        projectId: project.id,
        targetType: targetType as TimelineReviewMark["targetType"],
        targetId,
        status: status as TimelineReviewMark["status"],
        ...(note ? { note } : {}),
        updatedBy: actor.name,
        updatedAt: Date.now(),
      };
      store.reviewMarks.push(mark);
    }
    const own = store.reviewMarks.filter((m) => m.projectId === project.id);
    if (own.length > 4000) {
      const keep = new Set(own.slice(-4000).map((m) => `${m.targetType}:${m.targetId}`));
      store.reviewMarks = store.reviewMarks.filter((m) => m.projectId !== project.id || keep.has(`${m.targetType}:${m.targetId}`));
    }
    logActivity(store, project.id, actor, "timeline", `审查标记 ${targetType}:${targetId.slice(0, 12)} → ${status}`, { type: "reviewMark", id: targetId });
    return { targetType, targetId, status };
  });
}

/** 把时间线压成给模型看的文本摘要（项目/统计/需审查/按天分组，⛔ 控制长度）。 */
function timelineDigest(project: Project, timeline: ProjectTimeline): string {
  const lines: string[] = [];
  lines.push(`项目：${project.name}（${project.code}，id:${project.id}）`);
  lines.push(timeline.hasGitTimeline
    ? `Git 仓库：已关联并读取到 ${timeline.stats.commits} 次提交（本地仓库 ${timeline.git.path}）`
    : `Git 仓库：${timeline.git.hint || TIMELINE_EMPTY_GIT_HINT}`);
  lines.push(`统计：Git 提交 ${timeline.stats.commits} · 开发记录 ${timeline.stats.devRecords} · 时间线事件 ${timeline.stats.events} · 待审提交 ${timeline.stats.submissions} · 参与 ${timeline.stats.developers} 人 · 需审查 ${timeline.stats.reviewNeeded} 项`);
  if (timeline.reviewNeeded.length) {
    lines.push(`【需审查 ${timeline.reviewNeeded.length} 项】`);
    for (const item of timeline.reviewNeeded.slice(0, 12)) {
      const ref = item.shortRef || (item.ref ? String(item.ref).slice(0, 10) : item.id);
      lines.push(`- [${item.kind}] ${item.title}（${ref}${item.developer ? ` · ${item.developer}` : ""}）原因：${item.reviewReasons.join("；") || "手动标记"}`);
    }
    if (timeline.reviewNeeded.length > 12) lines.push(`…还有 ${timeline.reviewNeeded.length - 12} 项`);
  }
  lines.push("");
  for (const day of timeline.days.slice(0, 14)) {
    lines.push(`## ${day.day}｜${day.summarySource === "ai" ? "AI 摘要" : "自动汇总"}：${day.summary}`);
    for (const dev of day.developers.slice(0, 8)) {
      lines.push(`- ${dev.developer}（${dev.summary}）`);
      for (const item of dev.items.slice(0, 8)) {
        const flag = item.reviewStatus === "needs_review" ? ` ⚠需审查（${item.reviewReasons.join("；") || "手动标记"}）` : item.reviewStatus === "reviewed" ? " ✓已审查" : "";
        const ref = item.shortRef || (item.kind === "commit" && item.ref ? String(item.ref).slice(0, 7) : "");
        lines.push(`  · [${timelineCategoryLabel(item.category)}] ${item.title}${ref ? `（${ref}）` : ""}${flag}`);
      }
    }
  }
  if (timeline.days.length > 14) lines.push(`…还有 ${timeline.days.length - 14} 天未列出（看板可看全部）`);
  return lines.join("\n").slice(0, 7000);
}

/** project_timeline 工具执行端（引擎 / CLI 共用）：view 读时间线；add_event / set_summary / mark_review 维护时间轴。 */
export async function runProjectTimelineTool(input: {
  project: Project;
  args?: Record<string, unknown>;
}): Promise<{ ok: boolean; output?: string; error?: string }> {
  const project = input.project;
  const args = input.args && typeof input.args === "object" ? input.args : {};
  const action = str(args.action) || "view";
  try {
    if (action === "view") {
      const res = await projectHubReadTimeline({ projectId: project.id });
      if (!res.ok || !res.timeline) return { ok: false, error: res.error || "读取时间线失败" };
      return { ok: true, output: timelineDigest(project, res.timeline) };
    }
    if (action === "add_event") {
      const saved = await projectHubTimelineUpsertEvent({ ...args, projectId: project.id, source: str(args.source) || "tool" });
      if (!saved.ok) return { ok: false, error: saved.error || "写入时间线事件失败" };
      const r = (saved.result ?? {}) as { id?: string; updated?: boolean };
      return { ok: true, output: `${r.updated ? "已更新" : "已新增"}时间线事件${r.id ? `（id:${r.id}）` : ""}：${str(args.title)}；分类 ${normalizeTimelineCategory(args.category)}，日期 ${normalizeDay(args.day) || dayOfMs(Date.now())}。` };
    }
    if (action === "set_summary") {
      const saved = await projectHubTimelineSetSummary({ ...args, projectId: project.id });
      if (!saved.ok) return { ok: false, error: saved.error || "更新每日摘要失败" };
      return { ok: true, output: `已更新 ${str(args.day)} 的每日摘要${str(args.developer) ? `（${str(args.developer)}）` : "（全天）"}。` };
    }
    if (action === "mark_review") {
      const saved = await projectHubTimelineMarkReview({ ...args, projectId: project.id });
      if (!saved.ok) return { ok: false, error: saved.error || "更新审查标记失败" };
      return { ok: true, output: `已同步审查标记：${str(args.targetType)}:${str(args.targetId)} → ${str(args.status)}${str(args.note) ? `（备注：${str(args.note)}）` : ""}。` };
    }
    return { ok: false, error: `不支持的动作「${action}」。可用：view / add_event / set_summary / mark_review` };
  } catch (error) {
    return { ok: false, error: `时间线工具执行失败：${errText(error).slice(0, 300)}` };
  }
}
