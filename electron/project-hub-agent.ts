/**
 * 项目协同 · 模型侧工具执行端（12-29）：project_status / project_submit / project_submission_action / project_knowledge。
 *
 * 调用身份：主进程当前登录者（或 HTTP 请求的 actor 上下文 / 项目 API 令牌身份），⛔ 不信任模型传的 actor/role。
 * 项目判定：优先显式 projectId（必须是该身份可见项目）→ 会话工作目录落在哪个项目工作区 → 唯一可见项目。
 * 权限：所有写操作直接走 project-hub ops（同界面同一套 RBAC 与状态机校验），这里只做参数归一与可读输出。
 */
import { canSeeSubmission, currentActor, errText, readProjectHubStore, str, type Actor } from "./project-hub-core";
import { knowledgeVisibleTo, projectAccessOf, visibleProjects } from "../src/lib/project-hub.mjs";
import type { Project, ProjectHubStore, Submission, Subsystem } from "../src/lib/project-hub.mjs";
import { projectHubSaveKnowledge, projectHubSaveSubmission, projectHubSubmissionAction } from "./project-hub";
import { runProjectTimelineTool } from "./project-hub-timeline";
import { findProjectByCwd } from "./project-hub-context";
import { isPersonalBoardAvailableSync, isProjectHubEnabledSync } from "./project-hub-prefs";
import { ensureProjectLayout, projectFilesRootOf, projectWorkspaceOf } from "./project-hub-workspace";

type ToolResult = { ok: boolean; output?: string; error?: string };
type Access = NonNullable<ReturnType<typeof projectAccessOf>>;
type Resolved = { store: ProjectHubStore; actor: Actor; project: Project; access: Access };

const SUBMISSION_STATUS_TEXT: Record<string, string> = { draft: "草稿", submitted: "待审核", reviewing: "审核中", approved: "已通过", returned: "已退回", baselined: "已入基线" };

function argStr(value: unknown): string {
  return str(value);
}

function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => str(v)).filter(Boolean) : [];
}

async function resolveProject(args: Record<string, unknown>, ctx: { cwd?: string }): Promise<Resolved | { error: string }> {
  const actor = currentActor();
  const store = await readProjectHubStore();
  const visible = visibleProjects(store.projects, actor);
  const listHint = visible.map((p) => `${p.name}（${p.code}，projectId=${p.id}）`).join("；");
  const pid = argStr(args.projectId);
  if (pid) {
    const project = visible.find((p) => String(p.id) === pid);
    if (!project) return { error: `找不到项目 ${pid} 或你没有访问权限。${listHint ? `可用项目：${listHint}` : "当前身份不属于任何项目"}` };
    return { store, actor, project, access: projectAccessOf(actor, project)! };
  }
  const byCwd = findProjectByCwd({ projects: visible }, String(ctx.cwd ?? ""));
  if (byCwd) return { store, actor, project: byCwd, access: projectAccessOf(actor, byCwd)! };
  if (visible.length === 1) return { store, actor, project: visible[0], access: projectAccessOf(actor, visible[0])! };
  if (!visible.length) {
    return { error: "当前身份不属于任何项目：请项目负责人在「项目协同 → 项目设置 → 成员与项目权限」把你加入项目（或使用项目 API 令牌）。" };
  }
  return { error: `当前工作目录没有绑定到项目工作区，请传 projectId。可用项目：${listHint}` };
}

function findSubsystem(project: Project, raw: unknown): Subsystem | null {
  const q = argStr(raw).toLowerCase();
  if (!q) return null;
  return project.subsystems.find((s) => [s.id, s.code, s.name].some((v) => String(v ?? "").toLowerCase() === q))
    ?? project.subsystems.find((s) => String(s.name ?? "").toLowerCase().includes(q))
    ?? null;
}

/** 当前操作者在项目里可见的提交（厂家只看到本厂家/自己提交的，与快照同一口径）。 */
function visibleSubmissionsInProject(res: Pick<Resolved, "project" | "store" | "actor" | "access">): Submission[] {
  return res.store.submissions.filter((s) => s.projectId === res.project.id && canSeeSubmission(res.project, res.access, res.actor, s));
}

function findSubmissionInProject(project: Project, store: ProjectHubStore, ref: unknown, scope?: { actor: Actor; access: Access }): Submission | null {
  const key = argStr(ref);
  if (!key) return null;
  const upper = key.toUpperCase();
  return store.submissions.find((s) =>
    s.projectId === project.id
    && (s.id === key || String(s.code ?? "").toUpperCase() === upper)
    && (!scope || canSeeSubmission(project, scope.access, scope.actor, s))
  ) ?? null;
}

function findSubmissionAcross(res: Resolved, ref: unknown): Submission | null {
  return findSubmissionInProject(res.project, res.store, ref, { actor: res.actor, access: res.access });
}

function submissionLine(s: Submission, project: Project): string {
  const sys = project.subsystems.find((x) => x.id === s.subsystemId)?.name ?? "—";
  return `- ${s.code}「${s.title}」[${SUBMISSION_STATUS_TEXT[s.status] ?? s.status}] 作者:${s.authorName || "—"} V${s.version ?? 1} 子系统:${sys} id:${s.id}${s.workspacePath ? ` 文件:${s.workspacePath}` : ""}`;
}

function projectStatusText(res: Resolved, args: Record<string, unknown>): string {
  const { project, access, store, actor } = res;
  /* 厂家视角：进度/子系统/里程碑/交付物/风险/待办只列本厂家可见范围（与快照同一裁剪口径）。 */
  const ownSysIds = access.isVendor ? new Set(project.subsystems.filter((s) => s.vendorCompanyId === access.companyId).map((s) => s.id)) : null;
  const visibleSubsystems = ownSysIds ? project.subsystems.filter((s) => ownSysIds.has(s.id)) : project.subsystems;
  const visibleMilestones = ownSysIds ? project.milestones.filter((m) => !m.subsystemId || ownSysIds.has(m.subsystemId)) : project.milestones;
  const visibleDeliverables = ownSysIds ? project.deliverables.filter((d) => Boolean(d.subsystemId && ownSysIds.has(d.subsystemId))) : project.deliverables;
  const visibleRisks = ownSysIds ? store.risks.filter((r) => r.projectId === project.id && r.status !== "closed" && (!r.subsystemId || ownSysIds.has(r.subsystemId))) : store.risks.filter((r) => r.projectId === project.id && r.status !== "closed");
  const visibleActions = ownSysIds ? store.actions.filter((a) => a.projectId === project.id && (a.status === "open" || a.status === "in_progress") && (!a.subsystemId || ownSysIds.has(a.subsystemId))) : store.actions.filter((a) => a.projectId === project.id && (a.status === "open" || a.status === "in_progress"));
  const lines: string[] = [];
  lines.push(`项目：${project.name}（${project.code}，id: ${project.id}）｜我的角色：${access.roleLabel}｜工作区：${projectWorkspaceOf(project)}`);
  lines.push(`提交文件目录：${projectFilesRootOf(project)}/submissions/{drafts,pending,baselined}/<编号>/（附 submission.md 与附件）`);
  lines.push(`权限：可提交=${access.canCreateSubmission} 可评审=${access.canReview} 可入基线=${access.canBaseline} 可管项目=${access.canManageProject}`);

  const submissions = visibleSubmissionsInProject(res);
  const pendingReview = submissions.filter((s) => s.status === "submitted" || s.status === "reviewing");
  const myDrafts = submissions.filter((s) => s.authorId === actor.id && (s.status === "draft" || s.status === "returned"));
  const recentDone = submissions.filter((s) => s.status === "approved" || s.status === "baselined").slice(-5);
  lines.push("");
  lines.push(`【待审核提交 ${pendingReview.length} 条】${access.canReview ? "（你可以开始审核/通过/退回）" : "（仅甲方评审人/负责人可处理）"}`);
  for (const s of pendingReview.slice(0, 10)) lines.push(submissionLine(s, project));
  if (pendingReview.length > 10) lines.push(`…还有 ${pendingReview.length - 10} 条（用 project_status submissionId 查详情）`);
  lines.push(`【我的草稿/被退回 ${myDrafts.length} 条】`);
  for (const s of myDrafts.slice(0, 10)) lines.push(submissionLine(s, project));
  if (recentDone.length) {
    lines.push("【最近通过/基线】");
    for (const s of recentDone) lines.push(submissionLine(s, project));
  }

  const ref = argStr(args.submissionId);
  if (ref) {
    const sub = findSubmissionAcross(res, ref);
    if (!sub) lines.push(`\n（未找到提交 ${ref}）`);
    else {
      const sys = project.subsystems.find((x) => x.id === sub.subsystemId)?.name ?? "—";
      lines.push("");
      lines.push(`【提交详情 ${sub.code}】${sub.title}`);
      lines.push(`状态：${SUBMISSION_STATUS_TEXT[sub.status] ?? sub.status}｜版本：V${sub.version ?? 1}｜作者：${sub.authorName || "—"}｜子系统：${sys}｜评审人：${sub.reviewerName || "—"}`);
      lines.push(`id: ${sub.id}${sub.workspacePath ? `｜文件目录：${sub.workspacePath}` : ""}`);
      if (sub.description) lines.push(`摘要：${sub.description.slice(0, 400)}`);
      if (sub.content) lines.push(`正文：${sub.content.slice(0, 1200)}`);
      if (sub.attachments?.length) lines.push(`附件：${sub.attachments.map((a) => `${a.name}(${a.kind}:${a.value})`).join("；")}`);
      const history = (sub.history ?? []).slice(-5);
      if (history.length) lines.push(`最近流转：${history.map((h) => `${h.actorName || "—"} ${h.action}${h.from ? ` ${h.from}→${h.to}` : ""}${h.comment ? `（${h.comment.slice(0, 60)}）` : ""}`).join("；")}`);
    }
  }

  lines.push("");
  lines.push(`【子系统 ${visibleSubsystems.length} 个${ownSysIds ? "（本厂家）" : ""}】`);
  for (const sys of visibleSubsystems.slice(0, 12)) lines.push(`- ${sys.name}${sys.code ? `（${sys.code}）` : ""} id:${sys.id} 状态:${sys.status}`);
  lines.push(`【里程碑 ${visibleMilestones.length}】${visibleMilestones.slice(0, 8).map((m) => `${m.name}(${m.status}${m.dueDate ? ` ${m.dueDate}` : ""})`).join("；")}`);
  lines.push(`【交付物 ${visibleDeliverables.length}】未验收：${visibleDeliverables.filter((d) => d.status !== "accepted").slice(0, 8).map((d) => `${d.name}(${d.status})`).join("；") || "无"}`);
  const risks = visibleRisks;
  const actions = visibleActions;
  lines.push(`【未关闭风险 ${risks.length}】${risks.slice(0, 6).map((r) => `${r.title}(${r.severity}/${r.status})`).join("；") || "无"}`);
  lines.push(`【未完成待办 ${actions.length}】${actions.slice(0, 6).map((a) => `${a.title}(${a.status}${a.dueDate ? ` ${a.dueDate}` : ""})`).join("；") || "无"}`);

  if (args.includeKnowledge) {
    const visibleEntries = store.knowledge.filter((k) => k.projectId === project.id && knowledgeVisibleTo(actor, project, k)).slice(-15);
    lines.push(`【项目记忆 ${visibleEntries.length} 条】`);
    for (const k of visibleEntries) lines.push(`- ${k.code} [${k.scope}/${k.authority}] ${k.title}`);
  }
  return lines.join("\n").slice(0, 8000);
}

function toolStatus(res: Resolved, args: Record<string, unknown>): ToolResult {
  try { ensureProjectLayout(res.project); } catch { /* 工作区落盘失败不阻断只读查询 */ }
  return { ok: true, output: projectStatusText(res, args) };
}

async function toolSubmit(res: Resolved, args: Record<string, unknown>): Promise<ToolResult> {
  const { project, access } = res;
  /* 厂家只能向本厂家子系统提交（与 ops assertVendorScope 同口径，提前在可选列表里收窄）。 */
  const availableSubsystems = access.isVendor ? project.subsystems.filter((s) => s.vendorCompanyId === access.companyId) : project.subsystems;
  const files = strList(args.files);
  const refId = argStr(args.submissionId);
  let existing: Submission | null = null;
  if (refId) {
    existing = findSubmissionAcross(res, refId);
    if (!existing) return { ok: false, error: `找不到提交 ${refId}` };
  }
  let subsystemId = "";
  if (argStr(args.subsystem)) {
    const given = argStr(args.subsystem).toLowerCase();
    const sys = availableSubsystems.find((s) => [s.id, s.code, s.name].some((v) => String(v ?? "").toLowerCase() === given))
      ?? availableSubsystems.find((s) => String(s.name ?? "").toLowerCase().includes(given));
    if (!sys) return { ok: false, error: `找不到子系统「${argStr(args.subsystem)}」。可用：${availableSubsystems.map((s) => `${s.name}(id:${s.id}${s.code ? `, ${s.code}` : ""})`).join("；") || "（无）"}` };
    subsystemId = sys.id;
  } else if (existing) {
    subsystemId = existing.subsystemId;
  } else if (availableSubsystems.length === 1) {
    subsystemId = availableSubsystems[0].id;
  } else {
    return { ok: false, error: `请指定子系统（subsystem）。可用：${availableSubsystems.map((s) => `${s.name}(id:${s.id}${s.code ? `, ${s.code}` : ""})`).join("；") || "（无）"}` };
  }
  const title = argStr(args.title) || existing?.title || "";
  if (!title) return { ok: false, error: "请填写提交标题 title" };
  const saveInput: Record<string, unknown> = {
    projectId: project.id,
    ...(existing ? { id: existing.id } : {}),
    subsystemId,
    title,
    type: argStr(args.type) || existing?.type || "deliverable",
    description: args.description !== undefined ? argStr(args.description) : (existing?.description ?? ""),
    content: args.content !== undefined ? argStr(args.content) : (existing?.content ?? ""),
    deliverableId: args.deliverableId !== undefined ? argStr(args.deliverableId) : (existing?.deliverableId ?? ""),
    attachments: existing?.attachments ?? [],
    files,
  };
  const saved = await projectHubSaveSubmission(saveInput);
  if (!saved.ok) return { ok: false, error: saved.error || "保存提交失败" };
  const result = (saved.result ?? {}) as { id?: string; code?: string; workspacePath?: string; warnings?: string[] };
  const id = String(result.id ?? existing?.id ?? "");
  const code = String(result.code ?? existing?.code ?? "");
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];
  const lines = [`提交 ${code || id} 已保存（项目 ${project.code}，子系统 ${project.subsystems.find((s) => s.id === subsystemId)?.name ?? subsystemId}）`];
  if (result.workspacePath) lines.push(`文件目录：${result.workspacePath}`);
  if (warnings.length) lines.push(`提示：${warnings.join("；")}`);

  const wantSubmit = args.submit === true || String(args.submit ?? "") === "true" || String(args.submit ?? "") === "1";
  if (wantSubmit && id) {
    const currentStatus = existing?.status ?? "draft";
    const action = currentStatus === "returned" ? "resubmit" : currentStatus === "draft" ? "submit" : "";
    if (!action) {
      lines.push(`当前状态（${SUBMISSION_STATUS_TEXT[currentStatus] ?? currentStatus}）不能再次提交；已保存本次修改。`);
    } else {
      const acted = await projectHubSubmissionAction({ id, action });
      if (!acted.ok) {
        lines.push(`草稿已保存，但提交审核失败：${acted.error || "未知错误"}（可稍后用 project_submission_action 重试 ${action}）`);
        return { ok: false, error: lines.join("\n") };
      }
      const ar = (acted.result ?? {}) as { status?: string; workspacePath?: string; warnings?: string[] };
      lines.push(`已提交审核，当前状态：${SUBMISSION_STATUS_TEXT[String(ar.status ?? "submitted")] ?? ar.status}`);
      if (ar.workspacePath) lines.push(`文件已移至：${ar.workspacePath}`);
      if (Array.isArray(ar.warnings) && ar.warnings.length) lines.push(`提示：${ar.warnings.join("；")}`);
      lines.push("下一步：等待甲方评审人/负责人处理（收件箱已收到待审核通知）。");
    }
  } else if (id) {
    lines.push("当前为草稿/已退回状态；需要送审请再次调用 project_submit（可传 submissionId 与 submit=true）或 project_submission_action(action=submit/resubmit)。");
  }
  return { ok: true, output: lines.join("\n") };
}

async function toolAction(res: Resolved, args: Record<string, unknown>): Promise<ToolResult> {
  const ref = argStr(args.submissionId);
  if (!ref) return { ok: false, error: "请提供 submissionId（提交 id 或编号如 SUB-001）" };
  const sub = findSubmissionAcross(res, ref);
  if (!sub) return { ok: false, error: `找不到提交 ${ref}` };
  const action = argStr(args.action);
  const allowedActions = ["submit", "start_review", "approve", "return", "resubmit", "baseline", "change", "delete"];
  if (!allowedActions.includes(action)) return { ok: false, error: `不支持的动作「${action}」。可用：${allowedActions.join(" / ")}` };
  const acted = await projectHubSubmissionAction({
    id: sub.id, action, comment: argStr(args.comment),
    ...(action === "change" ? { title: argStr(args.title), description: argStr(args.description), content: argStr(args.content) } : {}),
  });
  if (!acted.ok) return { ok: false, error: acted.error || "操作失败" };
  const r = (acted.result ?? {}) as { id?: string; code?: string; status?: string; version?: number; deleted?: string; workspacePath?: string; superseded?: string; warnings?: string[] };
  const label = action === "change" ? `已发起变更 ${r.code ?? r.id ?? ""}（草稿）` : action === "delete" ? `已删除草稿 ${sub.code}` : `${sub.code} 执行 ${action} 成功，当前状态：${SUBMISSION_STATUS_TEXT[String(r.status ?? "")] ?? r.status ?? "—"}`;
  const lines = [label];
  if (r.workspacePath) lines.push(`文件目录：${r.workspacePath}`);
  if (Array.isArray(r.warnings) && r.warnings.length) lines.push(`提示：${r.warnings.join("；")}`);
  return { ok: true, output: lines.join("\n") };
}

function toolKnowledge(res: Resolved, args: Record<string, unknown>): Promise<ToolResult> {
  const { project, access, actor, store } = res;
  const action = argStr(args.action) || "list";
  if (action === "save") {
    const title = argStr(args.title);
    const body = argStr(args.body);
    if (!title || !body) return Promise.resolve({ ok: false, error: "action=save 需要 title 与 body" });
    const scopeRaw = argStr(args.scope);
    const scope = ["master", "vendor", "interface"].includes(scopeRaw) ? scopeRaw : (access.isVendor ? "vendor" : "master");
    const companyId = scope === "vendor" ? (argStr(args.companyId) || access.companyId) : undefined;
    return projectHubSaveKnowledge({
      projectId: project.id, scope, ...(companyId ? { companyId } : {}),
      title, body, evidence: argStr(args.evidence), source: "manual",
      tags: strList(args.tags), ...(argStr(args.authority) ? { authority: argStr(args.authority) } : {}),
    }).then((saved) => {
      if (!saved.ok) return { ok: false, error: saved.error || "写入项目记忆失败" };
      const r = (saved.result ?? {}) as { id?: string; code?: string; conflictOf?: string; scope?: string; authority?: string };
      const lines = [`已写入项目记忆 ${r.code ?? r.id ?? ""}（作用域：${scope}，权威：${r.authority ?? "proposed"}）`];
      if (r.conflictOf) lines.push("检测到同作用域同名但内容不同的条目，已标记冲突，请项目负责人在「项目协同 → 记忆治理」确认。");
      return { ok: true, output: lines.join("\n") };
    });
  }
  const q = argStr(args.query).toLowerCase();
  const entries = store.knowledge
    .filter((k) => k.projectId === project.id && knowledgeVisibleTo(actor, project, k))
    .filter((k) => !q || [k.code, k.title, k.body, ...(k.tags ?? [])].some((v) => String(v ?? "").toLowerCase().includes(q)))
    .slice()
    .sort((a, b) => Number(b.updatedAt ?? b.createdAt ?? 0) - Number(a.updatedAt ?? a.createdAt ?? 0))
    .slice(0, 20);
  if (!entries.length) return Promise.resolve({ ok: true, output: `没有匹配的项目记忆（项目 ${project.code}${q ? `，关键词 ${q}` : ""}）。` });
  const lines = [`项目 ${project.code} 的记忆（${entries.length} 条，仅列可见范围）：`];
  for (const k of entries) lines.push(`- ${k.code} [${k.scope}/${k.authority}] ${k.title}\n  ${String(k.body ?? "").slice(0, 240).replace(/\s+/g, " ")}`);
  return Promise.resolve({ ok: true, output: lines.join("\n").slice(0, 6000) });
}

/** 执行一个项目协同工具调用（dispatch-rpc / CLI MCP 共用）。 */
export async function runProjectAgentTool(input: {
  name: string;
  args?: Record<string, unknown>;
  cwd?: string;
}): Promise<ToolResult> {
  try {
    const name = String(input.name ?? "");
    /* 12-30：个人看板（project_timeline）是个人能力，个人模式下不依赖团队模式 / 登录 / 项目协同开关；
       其余项目工具与团队模式下的关闭态仍按总开关闸住。 */
    if (!isProjectHubEnabledSync() && !(name === "project_timeline" && isPersonalBoardAvailableSync())) {
      return { ok: false, error: "项目协同未开启：请到 设置 →「团队与项目」→「项目协同」右上角打开项目协同开关后再使用项目工具（个人模式下的个人看板 project_timeline 不受此限制）。" };
    }
    const args = input.args && typeof input.args === "object" ? input.args : {};
    if (name === "project_submission_action") {
      /* 动作工具允许不传 projectId：跨可见项目按提交 id/编号定位。 */
      const actor = currentActor();
      const store = await readProjectHubStore();
      const pid = argStr(args.projectId);
      const visible = visibleProjects(store.projects, actor);
      if (pid) {
        const resolved = await resolveProject(args, { cwd: input.cwd });
        if ("error" in resolved) return { ok: false, error: resolved.error };
        return await toolAction(resolved, args);
      }
      const ref = argStr(args.submissionId);
      for (const project of visible) {
        const access = projectAccessOf(actor, project);
        if (!access) continue;
        const sub = findSubmissionInProject(project, store, ref, { actor, access });
        if (sub) {
          const res = { store, actor, project, access } as Resolved;
          return await toolAction(res, args);
        }
      }
      return { ok: false, error: `找不到提交 ${ref || "（未填 submissionId）"}，或你没有访问权限` };
    }
    const resolved = await resolveProject(args, { cwd: input.cwd });
    if ("error" in resolved) return { ok: false, error: resolved.error };
    if (name === "project_status") return toolStatus(resolved, args);
    if (name === "project_submit") return await toolSubmit(resolved, args);
    if (name === "project_knowledge") return await toolKnowledge(resolved, args);
    if (name === "project_timeline") return await runProjectTimelineTool({ project: resolved.project, args });
    return { ok: false, error: `未知的项目协同工具：${name}` };
  } catch (error) {
    return { ok: false, error: `项目协同工具执行失败：${errText(error).slice(0, 300)}` };
  }
}
