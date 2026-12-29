/**
 * 项目协同上下文（12-29）：把当前项目/角色/工作区/操作入口整理成模型可读的一段文字。
 * 两条使用路径：
 *   · `projectContextForCwd(cwd)` —— CLI / 角色会话提示词前置（由工作目录匹配项目工作区）；
 *   · AGENTS.md 的项目协同块由 `project-conventions.ts` 同步生成（Codex 引擎原生读取）。
 */
import path from "node:path";
import { canSeeSubmission, currentActor, readProjectHubStore } from "./project-hub-core";
import { projectAccessOf, visibleProjects } from "../src/lib/project-hub.mjs";
import type { Project, ProjectHubStore } from "../src/lib/project-hub.mjs";
import { projectFilesRootOf, projectWorkspaceOf } from "./project-hub-workspace";
import { isProjectHubEnabledSync } from "./project-hub-prefs";

function comparable(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** 在 store 里按 cwd 找项目工作区（最长前缀匹配；cwd 等于或位于工作区内都算）。 */
export function findProjectByCwd(store: Pick<ProjectHubStore, "projects">, cwd: string): Project | null {
  const raw = String(cwd ?? "").trim();
  if (!raw) return null;
  const target = comparable(raw);
  let hit: Project | null = null;
  let hitLen = -1;
  for (const project of store.projects ?? []) {
    const ws = comparable(projectWorkspaceOf(project));
    if (target === ws || target.startsWith(`${ws}${path.sep}`)) {
      if (ws.length > hitLen) { hit = project; hitLen = ws.length; }
    }
  }
  return hit;
}

export type ProjectContextInput = {
  project: Project;
  actorName: string;
  roleLabel: string;
  isReviewer: boolean;
  isAuthor: boolean;
  pendingReview: number;
  myDrafts: number;
  baseUrl?: string;
};

/** 生成给模型看的项目上下文块（纯拼接；⛔ 不读盘）。 */
export function formatProjectContext(input: ProjectContextInput): string {
  const { project } = input;
  const workspace = projectWorkspaceOf(project);
  const filesRoot = projectFilesRootOf(project);
  return [
    "[项目协同 · 项目上下文]",
    `项目：${project.name}（${project.code}，id: ${project.id}）｜当前身份：${input.actorName}（项目角色：${input.roleLabel}）`,
    `项目工作区：${workspace}`,
    `项目文件/提交目录：${filesRoot}（submissions/drafts 草稿与退回、submissions/pending 待审核、submissions/baselined 已入基线；每条提交目录含 submission.md + 附件）`,
    `当前工作面：待审核 ${input.pendingReview} 条${input.isReviewer ? "（你可评审）" : ""}；我的草稿/退回 ${input.myDrafts} 条`,
    "可用工具（harness_tools 网关 / CLI 原生 MCP）：project_status（看项目/角色/待审核/详情）、project_submit（存草稿或提交审核，files 传工作区内路径）、project_submission_action（开始审核/通过/退回/重提/入基线/变更）、project_knowledge（查/写项目记忆）、project_timeline（个人看板时间轴：view 查看，add_event / set_summary / mark_review 维护事件归类、每日摘要与审查标记）。",
    "协作约定：先调 project_status 确认项目 id、你的角色与子系统；交付文件写在工作区内再提交；⛔ 权限由主进程按项目角色校验，被拒绝时如实转述，不要绕过或伪造他人操作。",
    "个人看板维护（AI 持续维护时间轴）：每次完成开发 / 提交 / 评审后，调 project_timeline：add_event 归类事件（feature/fix/refactor/docs/test/chore/review/other + 标题/开发者/日期），set_summary 刷新当日（或某开发者）每日摘要，mark_review 把需要代码审查的提交/变更标为 needs_review（已审完标 reviewed / ignored）。看板按天与开发者汇总、与工具同一份数据。",
  ].join("\n");
}

function contextOf(store: ProjectHubStore, project: Project): string {
  const actor = currentActor();
  const access = projectAccessOf(actor, project);
  if (!access) return "";
  const submissions = store.submissions.filter((s) => s.projectId === project.id && canSeeSubmission(project, access, actor, s));
  const pendingReview = submissions.filter((s) => s.status === "submitted" || s.status === "reviewing").length;
  const myDrafts = submissions.filter((s) => s.authorId === actor.id && (s.status === "draft" || s.status === "returned")).length;
  return formatProjectContext({
    project, actorName: actor.name, roleLabel: access.roleLabel,
    isReviewer: access.canReview, isAuthor: access.canCreateSubmission,
    pendingReview, myDrafts,
  });
}

/** 按项目 id 取上下文块（不可见/不存在返回空串）。 */
export async function projectContextForProjectId(projectId: string): Promise<string> {
  try {
    if (!isProjectHubEnabledSync()) return "";
    const store = await readProjectHubStore();
    const project = store.projects.find((p) => p.id === String(projectId ?? ""));
    return project ? contextOf(store, project) : "";
  } catch { return ""; }
}

/** 按工作目录取上下文块（cwd 在项目工作区内；否则再看可见项目是否只有一个）。 */
export async function projectContextForCwd(cwd: string | undefined): Promise<string> {
  try {
    if (!isProjectHubEnabledSync()) return "";
    const store = await readProjectHubStore();
    const actor = currentActor();
    let project = findProjectByCwd(store, String(cwd ?? ""));
    if (!project) {
      const visible = visibleProjects(store.projects, actor);
      if (visible.length === 1) project = visible[0];
    }
    return project ? contextOf(store, project) : "";
  } catch { return ""; }
}

/** CLI/角色会话提示词前置（没有项目上下文原样返回）。 */
export async function prependProjectContext(cwd: string | undefined, prompt: string): Promise<string> {
  const ctx = await projectContextForCwd(cwd);
  return ctx ? `${ctx}\n\n${prompt}` : prompt;
}
