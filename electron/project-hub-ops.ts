/**
 * 项目协同主进程操作层（12-29）：单位/项目/成员、子系统/里程碑/交付物/风险、提交审核状态机、
 * 会议/决议/待办、记忆治理、同步对账、通用删除。存储与 actor/快照在 project-hub-core.ts。
 */
import path from "node:path";
import type {
  ActionItem, AgendaItem, Company, Decision, Deliverable, KnowledgeEntry, KnowledgeScope, Meeting,
  MeetingParticipant, Milestone, Project, ProjectHubStore, ProjectMember, Risk, Submission,
  SubmissionAttachment, Subsystem, SyncLog,
} from "../src/lib/project-hub.mjs";
import {
  ACTION_STATUS_LABELS, KNOWLEDGE_AUTHORITY_LABELS, KNOWLEDGE_SCOPE_LABELS, KNOWLEDGE_SCOPES,
  PROJECT_ROLE_LABELS, SUBMISSION_ACTION_LABELS, decisionAllowedActions, knowledgeTitleKey,
  knowledgeWriteAllowed, meetingAllowedActions, meetingPublishPlan, meetingTransitionOf, nextCode,
  projectAccessOf, projectRoleMeta, submissionAllowedActions, submissionTransitionOf, validateProjectInput,
  validateSubmissionInput,
} from "../src/lib/project-hub.mjs";
import { normalizePmConfig } from "../src/lib/project-hub-sync.mjs";
import { hubBootState } from "./hub/runtime-state";
import { defaultProjectWorkspace } from "./project-hub-paths";
import { removePmSecret } from "./project-hub-secrets";
import { ensureProjectLayout, exportProjectMemory, removeSubmissionArtifacts, syncSubmissionToWorkspace } from "./project-hub-workspace";
import {
  arr, bool, errText, hubUserOptions, logActivity, op, recordSubmissionHistory, requireProject,
  safeAgenda, safeAttachments, safeParticipants, str, uid,
  type Access, type Actor, type Input, type OpResult,
} from "./project-hub-core";

/* ── 工作区 / 提交文件 / 收件箱联动小工具 ─────────────────────────────────── */

/** 工作区入参：非绝对路径拒绝；空值回落现有或默认目录。 */
function normalizeWorkspaceInput(raw: unknown, fallback: string): string {
  const value = str(raw);
  if (!value) return fallback;
  if (!path.isAbsolute(value)) throw new Error("项目工作区必须是绝对路径");
  return path.resolve(value);
}

/** 把提交同步进项目工作区（阶段目录 + submission.md + 复制附件）；失败降级为 warnings，不影响主数据落盘。 */
function syncSubmissionFiles(project: Project, submission: Submission, files: string[]): { warnings: string[]; workspacePath: string } {
  try {
    const res = syncSubmissionToWorkspace(project, submission, files);
    submission.attachments = res.attachments;
    submission.workspacePath = res.workspacePath;
    return { warnings: res.warnings, workspacePath: res.workspacePath };
  } catch (error) {
    return { warnings: [`工作区文件写入失败：${errText(error)}`], workspacePath: "" };
  }
}

/** 项目记忆导出到工作区（只导出主档/接口共享，⛔ 不含厂家私有记忆）。 */
function refreshWorkspaceMemory(project: Project, store: ProjectHubStore): void {
  try {
    const entries = store.knowledge.filter((k) => k.projectId === project.id && k.scope !== "vendor" && k.authority !== "superseded");
    exportProjectMemory(project, entries);
  } catch { /* 导出失败不影响主数据 */ }
}

/** 项目协同审批消息写入收件箱（失败不阻断业务操作）。 */
async function notifyAsync(input: Parameters<typeof import("./project-hub-notify").notifyProjectEvent>[0]): Promise<void> {
  try {
    /* 总开关关闭时不产生收件箱审批通知（关闭态不打扰正常对话）。 */
    const { isProjectHubEnabledSync } = await import("./project-hub-prefs");
    if (!isProjectHubEnabledSync()) return;
    const mod = await import("./project-hub-notify");
    await mod.notifyProjectEvent(input);
  } catch { /* 收件箱写入失败不影响提交状态流转 */ }
}

/* ── 单位 / 项目 / 成员 ─────────────────────────────────────────────────── */

/** 新建或修改参与单位（甲方 / 厂家 / 监理等）；名称必填。 */
export async function projectHubSaveCompany(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const name = str(input?.name);
    if (!name) throw new Error("单位名称不能为空");
    const kind = ["client", "vendor", "supervisor", "other"].includes(str(input?.kind)) ? str(input.kind) as Company["kind"] : "vendor";
    const id = str(input?.id) || uid("co");
    const existing = store.companies.find((c) => c.id === id);
    if (existing && !actor.isHubAdmin) {
      const manages = store.projects.some((p) => p.clientCompanyId === existing.id || p.subsystems.some((sys) => sys.vendorCompanyId === existing.id))
        && store.projects.some((p) => projectAccessOf(actor, p)?.canManageProject && (p.clientCompanyId === existing.id || p.subsystems.some((sys) => sys.vendorCompanyId === existing.id)));
      if (!manages) throw new Error("只有系统管理员或该单位相关项目的甲方负责人可以修改单位信息");
    }
    if (!existing && !actor.isHubAdmin && !store.projects.some((p) => projectAccessOf(actor, p)?.canManageProject)) {
      throw new Error("只有系统管理员或甲方项目负责人可以新增参与单位");
    }
    if (existing) {
      existing.name = name.slice(0, 120);
      existing.shortName = str(input?.shortName).slice(0, 40);
      existing.kind = kind;
      existing.contact = str(input?.contact).slice(0, 120);
      existing.updatedAt = Date.now();
      return { id };
    }
    store.companies.push({ id, name: name.slice(0, 120), shortName: str(input?.shortName).slice(0, 40), kind, contact: str(input?.contact).slice(0, 120), createdAt: Date.now(), updatedAt: Date.now() });
    for (const project of store.projects) {
      const access = projectAccessOf(actor, project);
      if (access?.canManageProject) logActivity(store, project.id, actor, "company", `新增参与单位「${name}」`);
    }
    return { id };
  });
}

/** 打开/关闭项目协同总开关（默认关闭；仅系统管理员；须先开通团队模式；团队模式下存在共享主档里全员生效）。 */
export async function projectHubSetEnabled(enabled: boolean): Promise<OpResult> {
  return op(({ store, actor }) => {
    if (!actor.isHubAdmin) throw new Error("只有系统管理员可以开关项目协同");
    const next = enabled === true;
    /* 12-29 用户令：团队项目开关必须先开通团队模式才能开启（关闭不受限，随时可关）。 */
    if (next && hubBootState().mode !== "team") throw new Error("请先到「登录与团队」开通团队模式，再开启项目协同开关");
    store.prefs = { ...(store.prefs ?? { enabled: false }), enabled: next };
    /* 开启时顺手确保所有项目工作区目录/说明就绪（幂等；失败不阻断开关）。 */
    if (next) {
      for (const project of store.projects) {
        try { ensureProjectLayout(project); } catch { /* 单个项目目录不可写不阻断 */ }
      }
    }
    return { enabled: next };
  });
}

/** 新建或修改项目主档（新项目自动把创建人登记为甲方项目负责人）。 */
export async function projectHubSaveProject(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const id = str(input?.id);
    if (!id) {
      if (!actor.isHubAdmin) throw new Error("只有系统管理员可以新建项目（项目内配置由甲方项目负责人维护）");
      const error = validateProjectInput(input);
      if (error) throw new Error(error);
      const projectId = uid("prj");
      const project: Project = {
        id: projectId,
        name: str(input?.name).slice(0, 160),
        code: str(input?.code).toUpperCase().slice(0, 40),
        clientCompanyId: str(input?.clientCompanyId),
        description: str(input?.description).slice(0, 4000),
        workspace: normalizeWorkspaceInput(input?.workspace, defaultProjectWorkspace(projectId)),
        repo: str(input?.repo).slice(0, 300),
        baselineVersion: str(input?.baselineVersion).slice(0, 40),
        extensions: str(input?.extensions).slice(0, 8000),
        status: "active",
        startDate: str(input?.startDate),
        targetDate: str(input?.targetDate),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        createdBy: actor.id,
        members: [{ id: uid("mem"), userId: actor.id, name: actor.name, companyId: str(input?.clientCompanyId), role: "client_pm", title: "项目发起人" }],
        subsystems: [], milestones: [], deliverables: [],
      };
      store.projects.push(project);
      ensureProjectLayout(project);
      logActivity(store, projectId, actor, "project", `创建项目「${project.name}」`, { type: "project", id: projectId });
      return { id: projectId, workspace: project.workspace };
    }
    const { project, access } = requireProject(store, actor, id);
    if (!access.canManageProject) throw new Error("只有甲方项目负责人（或系统管理员）可以修改项目设置");
    const error = validateProjectInput(input);
    if (error) throw new Error(error);
    project.name = str(input?.name).slice(0, 160);
    project.code = str(input?.code).toUpperCase().slice(0, 40);
    project.clientCompanyId = str(input?.clientCompanyId);
    project.description = str(input?.description).slice(0, 4000);
    project.status = ["active", "on_hold", "closed"].includes(str(input?.status)) ? str(input.status) as Project["status"] : project.status;
    project.startDate = str(input?.startDate);
    project.targetDate = str(input?.targetDate);
    project.workspace = normalizeWorkspaceInput(input?.workspace, project.workspace || defaultProjectWorkspace(project.id));
    /* 12-29 团队协作：项目主体来源 / 基线版本 / 扩展点约定（编辑主档时按字段覆盖，允许清空）。 */
    if (input?.repo !== undefined) project.repo = str(input.repo).slice(0, 300);
    if (input?.baselineVersion !== undefined) project.baselineVersion = str(input.baselineVersion).slice(0, 40);
    if (input?.extensions !== undefined) project.extensions = str(input.extensions).slice(0, 8000);
    ensureProjectLayout(project);
    project.updatedAt = Date.now();
    logActivity(store, id, actor, "project", `更新项目设置「${project.name}」`, { type: "project", id });
    return { id, workspace: project.workspace };
  });
}

/** 删除项目（仅甲方负责人/管理员；级联删除本项目的提交/会议/决议/待办/风险/知识/日志）。 */
export async function projectHubDeleteProject(projectId: string): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, projectId);
    if (!access.canManageProject) throw new Error("只有甲方项目负责人（或系统管理员）可以删除项目");
    const id = project.id;
    for (const sys of project.subsystems) removePmSecret(sys.id);
    store.projects = store.projects.filter((p) => p.id !== id);
    store.submissions = store.submissions.filter((s) => s.projectId !== id);
    store.meetings = store.meetings.filter((m) => m.projectId !== id);
    store.decisions = store.decisions.filter((d) => d.projectId !== id);
    store.actions = store.actions.filter((a) => a.projectId !== id);
    store.risks = store.risks.filter((r) => r.projectId !== id);
    store.knowledge = store.knowledge.filter((k) => k.projectId !== id);
    store.syncLogs = store.syncLogs.filter((l) => l.projectId !== id);
    store.syncLinks = store.syncLinks.filter((l) => l.projectId !== id);
    store.devRecords = store.devRecords.filter((r) => r.projectId !== id);
    store.timelineEvents = store.timelineEvents.filter((e) => e.projectId !== id);
    store.timelineSummaries = store.timelineSummaries.filter((s) => s.projectId !== id);
    store.reviewMarks = store.reviewMarks.filter((m) => m.projectId !== id);
    store.activity = store.activity.filter((a) => a.projectId !== id);
    return { deleted: id };
  });
}

/** 新增/修改项目成员（可绑定 Hub 账号决定登录权限；未绑定账号的成员只用于记录署名）。 */
export async function projectHubSaveMember(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (!access.canManageMembers) throw new Error("只有甲方项目负责人（或系统管理员）可以管理项目成员");
    const roleId = str(input?.role);
    if (!projectRoleMeta(roleId)) throw new Error("未知的项目角色");
    const name = str(input?.name);
    if (!name) throw new Error("成员姓名不能为空");
    const companyId = str(input?.companyId);
    const userId = str(input?.userId);
    if (userId && userId !== actor.id && !actor.isHubAdmin) {
      const users = hubUserOptions(actor).map((u) => u.id);
      if (!users.includes(userId)) throw new Error("只能绑定当前系统里已存在的账户");
    }
    const id = str(input?.id);
    if (id) {
      const member = project.members.find((m) => m.id === id);
      if (!member) throw new Error("成员不存在");
      const wasClientPm = member.role === "client_pm";
      if (wasClientPm && roleId !== "client_pm" && project.members.filter((m) => m.role === "client_pm").length <= 1) {
        throw new Error("项目至少需要保留一名甲方项目负责人");
      }
      member.name = name.slice(0, 60);
      member.userId = userId;
      member.companyId = companyId;
      member.role = roleId as ProjectMember["role"];
      member.title = str(input?.title).slice(0, 80);
      member.email = str(input?.email).slice(0, 120);
      logActivity(store, project.id, actor, "member", `更新成员「${member.name}」（${PROJECT_ROLE_LABELS[roleId] ?? roleId}）`, { type: "member", id });
      return { id: member.id };
    }
    const member: ProjectMember = {
      id: uid("mem"), userId, name: name.slice(0, 60), companyId, role: roleId as ProjectMember["role"],
      title: str(input?.title).slice(0, 80), email: str(input?.email).slice(0, 120),
    };
    project.members.push(member);
    logActivity(store, project.id, actor, "member", `添加成员「${member.name}」（${PROJECT_ROLE_LABELS[roleId] ?? roleId}）`, { type: "member", id: member.id });
    return { id: member.id };
  });
}

/** 移除项目成员（最后一名甲方项目负责人不可移除）。 */
export async function projectHubRemoveMember(projectId: string, memberId: string): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, projectId);
    if (!access.canManageMembers) throw new Error("只有甲方项目负责人（或系统管理员）可以管理项目成员");
    const member = project.members.find((m) => m.id === memberId);
    if (!member) return { removed: memberId };
    if (member.role === "client_pm" && project.members.filter((m) => m.role === "client_pm").length <= 1) {
      throw new Error("项目至少需要保留一名甲方项目负责人");
    }
    project.members = project.members.filter((m) => m.id !== memberId);
    logActivity(store, project.id, actor, "member", `移除成员「${member.name}」`, { type: "member", id: memberId });
    return { removed: memberId };
  });
}

/* ── 子系统 / 里程碑 / 交付物 / 风险 ─────────────────────────────────────── */

export function assertVendorScope(project: Project, access: Access, subsystemId: string | undefined): void {
  if (access.visibleAllVendorKnowledge || access.isObserver) return;
  const sys = project.subsystems.find((s) => s.id === subsystemId);
  if (!sys || !access.companyId || sys.vendorCompanyId !== access.companyId) {
    throw new Error("厂家成员只能操作本厂家负责的子系统与交付物");
  }
}

/** 新建/修改子系统（含厂家归属与外部 PM 系统映射）。 */
export async function projectHubSaveSubsystem(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (!access.canManageSchedule) throw new Error("只有甲方负责人或厂家项目经理可以维护子系统");
    const id = str(input?.id);
    const existing = id ? project.subsystems.find((s) => s.id === id) : undefined;
    if (id && !existing) throw new Error("子系统不存在");
    if (access.isVendor) {
      if (existing && existing.vendorCompanyId !== access.companyId) throw new Error("只能维护本厂家的子系统");
      const nextVendor = str(input?.vendorCompanyId) || access.companyId;
      if (nextVendor !== access.companyId) throw new Error("厂家成员不能把子系统转给其他厂家");
    }
    const name = str(input?.name);
    const vendorCompanyId = str(input?.vendorCompanyId) || existing?.vendorCompanyId || "";
    if (!name) throw new Error("子系统名称不能为空");
    if (!vendorCompanyId) throw new Error("请选择子系统承接厂家");
    /* 12-29：外部 PM 配置统一走 normalizePmConfig（保留连接器字段与运行状态，不丢 adapter/方向/定时）。 */
    const pmRaw = input?.externalPm && typeof input.externalPm === "object" ? input.externalPm as Record<string, unknown> : {};
    const externalPm = normalizePmConfig(pmRaw, existing?.externalPm) as Subsystem["externalPm"];
    const status = ["planned", "in_progress", "delivered", "accepted", "blocked"].includes(str(input?.status)) ? str(input.status) as Subsystem["status"] : existing?.status ?? "planned";
    if (existing) {
      Object.assign(existing, {
        name: name.slice(0, 120), code: str(input?.code).slice(0, 40), vendorCompanyId,
        description: str(input?.description).slice(0, 2000), ownerName: str(input?.ownerName).slice(0, 60),
        dueDate: str(input?.dueDate), status, externalPm, updatedAt: Date.now(),
      });
      logActivity(store, project.id, actor, "subsystem", `更新子系统「${existing.name}」`, { type: "subsystem", id: existing.id });
      return { id: existing.id };
    }
    const sys: Subsystem = {
      id: uid("sys"), name: name.slice(0, 120), code: str(input?.code).slice(0, 40), vendorCompanyId,
      description: str(input?.description).slice(0, 2000), ownerName: str(input?.ownerName).slice(0, 60),
      dueDate: str(input?.dueDate), status, externalPm, createdAt: Date.now(), updatedAt: Date.now(),
    };
    project.subsystems.push(sys);
    logActivity(store, project.id, actor, "subsystem", `新增子系统「${sys.name}」`, { type: "subsystem", id: sys.id });
    return { id: sys.id };
  });
}

/** 新建/修改里程碑。 */
export async function projectHubSaveMilestone(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (!access.canManageSchedule) throw new Error("只有甲方负责人或厂家项目经理可以维护里程碑");
    const id = str(input?.id);
    const existing = id ? project.milestones.find((m) => m.id === id) : undefined;
    if (id && !existing) throw new Error("里程碑不存在");
    const subsystemId = str(input?.subsystemId) || existing?.subsystemId || "";
    if (subsystemId) assertVendorScope(project, access, subsystemId);
    const name = str(input?.name);
    if (!name) throw new Error("里程碑名称不能为空");
    const status = ["planned", "in_progress", "done", "blocked"].includes(str(input?.status)) ? str(input.status) as Milestone["status"] : existing?.status ?? "planned";
    if (existing) {
      Object.assign(existing, { name: name.slice(0, 120), subsystemId, dueDate: str(input?.dueDate), status, note: str(input?.note).slice(0, 2000) });
      logActivity(store, project.id, actor, "milestone", `更新里程碑「${existing.name}」`, { type: "milestone", id: existing.id });
      return { id: existing.id };
    }
    const ms: Milestone = { id: uid("ms"), name: name.slice(0, 120), subsystemId, dueDate: str(input?.dueDate), status, note: str(input?.note).slice(0, 2000) };
    project.milestones.push(ms);
    logActivity(store, project.id, actor, "milestone", `新增里程碑「${ms.name}」`, { type: "milestone", id: ms.id });
    return { id: ms.id };
  });
}

/** 新建/修改交付物（可关联里程碑；提交审核通过并纳入基线时状态转已验收）。 */
export async function projectHubSaveDeliverable(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (!access.canManageSchedule) throw new Error("只有甲方负责人或厂家项目经理可以维护交付物");
    const id = str(input?.id);
    const existing = id ? project.deliverables.find((d) => d.id === id) : undefined;
    if (id && !existing) throw new Error("交付物不存在");
    const subsystemId = str(input?.subsystemId) || existing?.subsystemId || "";
    if (!subsystemId) throw new Error("请选择所属子系统");
    assertVendorScope(project, access, subsystemId);
    const name = str(input?.name);
    if (!name) throw new Error("交付物名称不能为空");
    const milestoneId = str(input?.milestoneId);
    if (milestoneId && !project.milestones.some((m) => m.id === milestoneId)) throw new Error("关联的里程碑不存在");
    const status = ["planned", "in_progress", "submitted", "accepted", "rejected"].includes(str(input?.status)) ? str(input.status) as Deliverable["status"] : existing?.status ?? "planned";
    if (existing) {
      Object.assign(existing, {
        name: name.slice(0, 140), subsystemId, milestoneId, dueDate: str(input?.dueDate), ownerName: str(input?.ownerName).slice(0, 60),
        status, acceptanceCriteria: str(input?.acceptanceCriteria).slice(0, 2000), note: str(input?.note).slice(0, 2000),
      });
      logActivity(store, project.id, actor, "deliverable", `更新交付物「${existing.name}」`, { type: "deliverable", id: existing.id });
      return { id: existing.id };
    }
    const del: Deliverable = {
      id: uid("del"), name: name.slice(0, 140), subsystemId, milestoneId, dueDate: str(input?.dueDate),
      ownerName: str(input?.ownerName).slice(0, 60), status, acceptanceCriteria: str(input?.acceptanceCriteria).slice(0, 2000), note: str(input?.note).slice(0, 2000),
    };
    project.deliverables.push(del);
    logActivity(store, project.id, actor, "deliverable", `新增交付物「${del.name}」`, { type: "deliverable", id: del.id });
    return { id: del.id };
  });
}

/** 新建/修改风险与问题项（高风险会呈现在总览「需关注」与子系统矩阵）。 */
export async function projectHubSaveRisk(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (access.isObserver) throw new Error("观察员为只读角色，不能新增或修改风险");
    const id = str(input?.id);
    const existing = id ? store.risks.find((r) => r.id === id && r.projectId === project.id) : undefined;
    if (id && !existing) throw new Error("风险项不存在");
    if (existing?.subsystemId) assertVendorScope(project, access, existing.subsystemId);
    const subsystemId = str(input?.subsystemId) || existing?.subsystemId || "";
    if (subsystemId) assertVendorScope(project, access, subsystemId);
    const title = str(input?.title);
    if (!title) throw new Error("风险标题不能为空");
    const severity = ["low", "medium", "high", "critical"].includes(str(input?.severity)) ? str(input.severity) as Risk["severity"] : existing?.severity ?? "medium";
    const status = ["open", "mitigating", "closed"].includes(str(input?.status)) ? str(input.status) as Risk["status"] : existing?.status ?? "open";
    if (existing) {
      Object.assign(existing, {
        subsystemId, title: title.slice(0, 140), description: str(input?.description).slice(0, 2000), severity, status,
        ownerName: str(input?.ownerName).slice(0, 60), dueDate: str(input?.dueDate), mitigation: str(input?.mitigation).slice(0, 2000), updatedAt: Date.now(),
      });
      logActivity(store, project.id, actor, "risk", `更新风险「${existing.title}」（${severity}）`, { type: "risk", id: existing.id });
      return { id: existing.id };
    }
    const risk: Risk = {
      id: uid("risk"), code: nextCode(store.risks.filter((r) => r.projectId === project.id), "RISK"), projectId: project.id,
      subsystemId, title: title.slice(0, 140), description: str(input?.description).slice(0, 2000), severity, status,
      ownerName: str(input?.ownerName).slice(0, 60), dueDate: str(input?.dueDate), mitigation: str(input?.mitigation).slice(0, 2000),
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    store.risks.push(risk);
    logActivity(store, project.id, actor, "risk", `登记风险 ${risk.code}「${risk.title}」`, { type: "risk", id: risk.id });
    return { id: risk.id };
  });
}

/* ── 提交与审核（核心流程） ─────────────────────────────────────────────── */

/** 新建提交草稿或修改草稿/已退回提交（保留完整历史；版本号由「修改并重提」递增）。 */
export async function projectHubSaveSubmission(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    const error = validateSubmissionInput(input);
    if (error) throw new Error(error);
    const subsystemId = str(input?.subsystemId);
    const sys = project.subsystems.find((s) => s.id === subsystemId);
    if (!sys) throw new Error("所属子系统不存在");
    if (access.isVendor) assertVendorScope(project, access, subsystemId);
    if (!access.canCreateSubmission) throw new Error("观察员为只读角色，不能提交交付物");
    const id = str(input?.id);
    const existing = id ? store.submissions.find((s) => s.id === id && s.projectId === project.id) : undefined;
    if (id && !existing) throw new Error("提交不存在");
    const typeRaw = str(input?.type);
    const type = (["requirement", "design", "deliverable", "report", "issue", "change"].includes(typeRaw) ? typeRaw : "deliverable") as Submission["type"];
    const fileInputs = arr<unknown>(input?.files).map((v) => str(v)).filter(Boolean);
    const baseFields = {
      title: str(input?.title).slice(0, 160),
      type,
      description: str(input?.description).slice(0, 4000),
      content: str(input?.content).slice(0, 20000),
      attachments: safeAttachments(input?.attachments),
      dueDate: str(input?.dueDate),
      deliverableId: str(input?.deliverableId),
      subsystemId,
      companyId: sys.vendorCompanyId,
      updatedAt: Date.now(),
    };
    if (existing) {
      const allowed = submissionAllowedActions(actor, project, existing);
      if (!allowed.includes("edit")) throw new Error("当前状态或权限不允许修改这条提交（已提交/已入基线的需走审核或变更流程）");
      if (baseFields.deliverableId && !project.deliverables.some((d) => d.id === baseFields.deliverableId)) throw new Error("关联的交付物不存在");
      const before = existing.status;
      Object.assign(existing, baseFields);
      const synced = syncSubmissionFiles(project, existing, fileInputs);
      recordSubmissionHistory(existing, actor, access.roleLabel, "edit", before, before, str(input?.comment) || undefined);
      logActivity(store, project.id, actor, "submission", `修改提交 ${existing.code}「${existing.title}」`, { type: "submission", id: existing.id });
      return { id: existing.id, code: existing.code, workspacePath: synced.workspacePath, warnings: synced.warnings };
    }
    if (baseFields.deliverableId && !project.deliverables.some((d) => d.id === baseFields.deliverableId)) throw new Error("关联的交付物不存在");
    const sub: Submission = {
      id: uid("sub"), code: nextCode(store.submissions.filter((s) => s.projectId === project.id), "SUB"),
      projectId: project.id, ...baseFields, version: 1, status: "draft",
      authorId: actor.id, authorName: actor.name, authorRole: access.roleLabel, createdAt: Date.now(), history: [],
    };
    recordSubmissionHistory(sub, actor, access.roleLabel, "create", "", "draft");
    store.submissions.push(sub);
    const syncedNew = syncSubmissionFiles(project, sub, fileInputs);
    logActivity(store, project.id, actor, "submission", `创建提交 ${sub.code}「${sub.title}」`, { type: "submission", id: sub.id });
    return { id: sub.id, code: sub.code, workspacePath: syncedNew.workspacePath, warnings: syncedNew.warnings };
  });
}

/** 执行提交工作流动作：submit / start_review / approve / return / resubmit / baseline / change / delete。 */
export async function projectHubSubmissionAction(input: Input): Promise<OpResult> {
  return op(async ({ store, actor }) => {
    const sub = store.submissions.find((s) => s.id === str(input?.id));
    if (!sub) throw new Error("提交不存在");
    const { project, access } = requireProject(store, actor, sub.projectId);
    const action = str(input?.action);
    const comment = str(input?.comment).slice(0, 4000);
    const allowed = submissionAllowedActions(actor, project, sub);
    if (!allowed.includes(action)) throw new Error("当前角色或状态不能执行这个操作");
    const sysNameOf = (subsystemId?: string) => project.subsystems.find((s) => s.id === subsystemId)?.name ?? "";
    if (action === "delete") {
      store.submissions = store.submissions.filter((s) => s.id !== sub.id);
      removeSubmissionArtifacts(project, sub);
      logActivity(store, project.id, actor, "submission", `删除草稿 ${sub.code}「${sub.title}」`, { type: "submission", id: sub.id });
      return { deleted: sub.id };
    }
    if (action === "change") {
      const newId = uid("sub");
      const nextSubCode = nextCode(store.submissions.filter((s) => s.projectId === project.id), "SUB");
      const change: Submission = {
        ...sub, id: newId, code: nextSubCode, version: Number(sub.version || 1) + 1, status: "draft",
        title: (str(input?.title) || `变更：${sub.title}`).slice(0, 160),
        type: "change", description: str(input?.description) || sub.description,
        content: str(input?.content), attachments: safeAttachments(input?.attachments),
        authorId: actor.id, authorName: actor.name, authorRole: access.roleLabel,
        createdAt: Date.now(), updatedAt: Date.now(), changeOfId: sub.id, supersedesId: sub.id,
        submittedAt: undefined, submittedBy: undefined, submittedByName: undefined,
        reviewerId: undefined, reviewerName: undefined, reviewedAt: undefined,
        baselinedAt: undefined, baselinedBy: undefined, baselinedByName: undefined,
        supersededById: undefined, history: [],
      };
      recordSubmissionHistory(change, actor, access.roleLabel, "change", "", "draft", comment || `基于基线条目 ${sub.code} 发起变更`);
      store.submissions.push(change);
      const syncedChange = syncSubmissionFiles(project, change, arr<unknown>(input?.files).map((v) => str(v)).filter(Boolean));
      logActivity(store, project.id, actor, "submission", `基于 ${sub.code} 发起变更 ${change.code}`, { type: "submission", id: newId });
      await notifyAsync({
        event: "change", projectId: project.id, projectName: project.name, submissionId: change.id, submissionCode: change.code,
        title: change.title, fromName: actor.name, toName: "甲方评审人", subsystemName: sysNameOf(change.subsystemId),
        version: change.version, comment: comment || `基于 ${sub.code} 发起变更`, workspacePath: syncedChange.workspacePath,
      });
      return { id: newId, code: change.code, workspacePath: syncedChange.workspacePath, warnings: syncedChange.warnings };
    }
    const transition = submissionTransitionOf(action, sub);
    if (!transition.ok) throw new Error(transition.reason || "状态转移不合法");
    if (action === "return" && !comment) throw new Error("退回必须填写退回原因/修改意见");
    const before = sub.status;
    const now = Date.now();
    sub.status = transition.to as Submission["status"];
    sub.updatedAt = now;
    if (action === "submit" || action === "resubmit") {
      if (action === "resubmit") sub.version = Number(sub.version || 1) + 1;
      sub.submittedAt = now; sub.submittedBy = actor.id; sub.submittedByName = actor.name;
      sub.reviewerId = undefined; sub.reviewerName = undefined; sub.reviewedAt = undefined;
    }
    if (action === "start_review") { sub.reviewerId = actor.id; sub.reviewerName = actor.name; }
    if (action === "approve" || action === "return") {
      sub.reviewerId = actor.id; sub.reviewerName = actor.name; sub.reviewedAt = now;
    }
    if (action === "baseline") {
      sub.baselinedAt = now; sub.baselinedBy = actor.id; sub.baselinedByName = actor.name;
      if (sub.supersedesId) {
        const old = store.submissions.find((s) => s.id === sub.supersedesId);
        if (old) old.supersededById = sub.id;
      }
      if (sub.deliverableId) {
        const del = project.deliverables.find((d) => d.id === sub.deliverableId);
        if (del) del.status = "accepted";
      }
    }
    recordSubmissionHistory(sub, actor, access.roleLabel, action, before, sub.status, comment || undefined);
    /* 状态流转后同步工作区目录（草稿/待审核/已入基线）并刷新 submission.md。 */
    const synced = syncSubmissionFiles(project, sub, []);
    const verb = SUBMISSION_ACTION_LABELS[action] ?? action;
    logActivity(store, project.id, actor, "submission", `${verb}：${sub.code}「${sub.title}」${comment ? `（${comment.slice(0, 80)}）` : ""}`, { type: "submission", id: sub.id });
    /* 收件箱联动：提交/重提/发起变更 → 通知评审人；退回/通过/入基线 → 通知提交人。 */
    if (action === "submit" || action === "resubmit") {
      await notifyAsync({
        event: action === "resubmit" ? "resubmitted" : "submitted", projectId: project.id, projectName: project.name,
        submissionId: sub.id, submissionCode: sub.code, title: sub.title, fromName: actor.name, toName: "甲方评审人",
        subsystemName: sysNameOf(sub.subsystemId), version: sub.version, comment: sub.description?.slice(0, 200), workspacePath: synced.workspacePath,
      });
    } else if (action === "return" || action === "approve" || action === "baseline") {
      await notifyAsync({
        event: action === "return" ? "returned" : action === "approve" ? "approved" : "baselined", projectId: project.id, projectName: project.name,
        submissionId: sub.id, submissionCode: sub.code, title: sub.title, fromName: actor.name, toName: sub.authorName || "提交人",
        subsystemName: sysNameOf(sub.subsystemId), version: sub.version, comment, workspacePath: synced.workspacePath,
      });
    }
    return { id: sub.id, status: sub.status, version: sub.version, workspacePath: synced.workspacePath, warnings: synced.warnings };
  });
}

/* ── 会议 / 决议 / 待办 ─────────────────────────────────────────────────── */

/** 新建/修改会议（议程、参会人、纪要草稿、逐字稿）；closed 之后仅甲方负责人可改。 */
export async function projectHubSaveMeeting(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (!access.canManageSchedule) throw new Error("只有甲方负责人或厂家项目经理可以维护会议");
    const id = str(input?.id);
    const existing = id ? store.meetings.find((m) => m.id === id && m.projectId === project.id) : undefined;
    if (id && !existing) throw new Error("会议不存在");
    if (existing && existing.status === "closed" && !access.canManageProject) throw new Error("已归档会议只有甲方项目负责人可以修改");
    const title = str(input?.title);
    if (!title) throw new Error("会议标题不能为空");
    const type = (["regular", "review", "kickoff", "interface", "other"].includes(str(input?.type)) ? str(input.type) : "regular") as Meeting["type"];
    const fields = {
      title: title.slice(0, 160), type, startsAt: str(input?.startsAt), durationMin: Number(input?.durationMin) || 60,
      location: str(input?.location).slice(0, 300), agenda: safeAgenda(input?.agenda),
      participants: safeParticipants(input?.participants), transcript: str(input?.transcript).slice(0, 80000),
      minutes: str(input?.minutes).slice(0, 40000), updatedAt: Date.now(),
    };
    if (existing) {
      Object.assign(existing, fields);
      logActivity(store, project.id, actor, "meeting", `更新会议 ${existing.code}「${existing.title}」`, { type: "meeting", id: existing.id });
      return { id: existing.id };
    }
    const meeting: Meeting = {
      id: uid("mtg"), code: nextCode(store.meetings.filter((m) => m.projectId === project.id), "MTG"),
      projectId: project.id, ...fields, status: "planned", organizerId: actor.id, organizerName: actor.name, createdAt: Date.now(),
    };
    store.meetings.push(meeting);
    logActivity(store, project.id, actor, "meeting", `创建会议 ${meeting.code}「${meeting.title}」`, { type: "meeting", id: meeting.id });
    return { id: meeting.id, code: meeting.code };
  });
}

/** 推进会议状态；publish（发布纪要）会把会上待确认决议确认为甲方负责人确认并写入主档记忆。 */
export async function projectHubMeetingAction(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const meeting = store.meetings.find((m) => m.id === str(input?.id));
    if (!meeting) throw new Error("会议不存在");
    const { project, access } = requireProject(store, actor, meeting.projectId);
    const action = str(input?.action);
    const allowed = meetingAllowedActions(actor, project, meeting);
    if (!allowed.includes(action)) throw new Error("当前角色或会议状态不能执行这个操作");
    const transition = meetingTransitionOf(action, meeting);
    if (!transition.ok) throw new Error(transition.reason || "会议状态转移不合法");
    const before = meeting.status;
    meeting.status = transition.to as Meeting["status"];
    meeting.updatedAt = Date.now();
    let confirmedDecisions = 0;
    let promotedKnowledge = 0;
    if (action === "publish") {
      meeting.publishedAt = Date.now();
      meeting.publishedBy = actor.name;
      const plan = meetingPublishPlan(meeting, store.decisions, store.actions);
      for (const decisionId of plan.confirmDecisionIds) {
        const decision = store.decisions.find((d) => d.id === decisionId);
        if (!decision) continue;
        decision.status = "confirmed";
        decision.confirmedBy = actor.id;
        decision.confirmedByName = actor.name;
        decision.confirmedAt = Date.now();
        decision.updatedAt = Date.now();
        confirmedDecisions += 1;
        if (!decision.knowledgeId || !store.knowledge.some((k) => k.id === decision.knowledgeId)) {
          const entry: KnowledgeEntry = {
            id: uid("kn"), code: nextCode(store.knowledge.filter((k) => k.projectId === project.id), "KN"),
            projectId: project.id, scope: "master", companyId: project.clientCompanyId,
            title: decision.title.slice(0, 140), body: decision.text.slice(0, 4000), authority: "authoritative",
            source: "meeting", evidence: `会议 ${meeting.code} / 决议 ${decision.code}`,
            tags: ["会议决议"], createdBy: actor.id, createdByName: actor.name,
            createdAt: Date.now(), updatedAt: Date.now(), confirmedBy: actor.id, confirmedAt: Date.now(),
          };
          store.knowledge.push(entry);
          decision.knowledgeId = entry.id;
          promotedKnowledge += 1;
        }
      }
    }
    logActivity(store, project.id, actor, "meeting", `${MEETING_ACTION_TEXT[action] ?? action}：${meeting.code}「${meeting.title}」${confirmedDecisions ? `（确认 ${confirmedDecisions} 条决议、写入主档 ${promotedKnowledge} 条）` : ""}`, { type: "meeting", id: meeting.id });
    refreshWorkspaceMemory(project, store);
    return { id: meeting.id, status: meeting.status, from: before, confirmedDecisions, promotedKnowledge };
  });
}

const MEETING_ACTION_TEXT: Record<string, string> = { start: "开始会议", finish: "会议结束（纪要待确认）", publish: "发布会议纪要", close: "归档会议", reopen: "重新打开会议" };

/** 新建/修改决议（待确认状态可由会议参与者提出，确认/替代/废止需甲方负责人掌握）。 */
export async function projectHubSaveDecision(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    const id = str(input?.id);
    const existing = id ? store.decisions.find((d) => d.id === id && d.projectId === project.id) : undefined;
    if (id && !existing) throw new Error("决议不存在");
    const canPropose = access.canManageSchedule || access.canReview || access.canManageProject;
    if (!canPropose) throw new Error("只有项目负责人/评审人或厂家项目经理可以起草决议");
    if (existing && existing.status !== "proposed" && !access.canManageKnowledgeMaster) throw new Error("已确认/已替代/已废止的决议只有甲方负责人可以修改");
    const title = str(input?.title);
    const text = str(input?.text);
    if (!title || !text) throw new Error("决议标题与内容不能为空");
    const meetingId = str(input?.meetingId);
    if (meetingId && !store.meetings.some((m) => m.id === meetingId && m.projectId === project.id)) throw new Error("关联的会议不存在");
    const fields = { meetingId, title: title.slice(0, 160), text: text.slice(0, 6000), rationale: str(input?.rationale).slice(0, 3000), impact: str(input?.impact).slice(0, 2000), updatedAt: Date.now() };
    if (existing) {
      Object.assign(existing, fields);
      logActivity(store, project.id, actor, "decision", `更新决议 ${existing.code}「${existing.title}」`, { type: "decision", id: existing.id });
      return { id: existing.id };
    }
    const decision: Decision = {
      id: uid("dec"), code: nextCode(store.decisions.filter((d) => d.projectId === project.id), "DEC"),
      projectId: project.id, ...fields, status: "proposed", authorId: actor.id, authorName: actor.name, createdAt: Date.now(),
    };
    store.decisions.push(decision);
    logActivity(store, project.id, actor, "decision", `起草决议 ${decision.code}「${decision.title}」`, { type: "decision", id: decision.id });
    return { id: decision.id, code: decision.code };
  });
}

/** 决议动作：confirm（确认并写入主档）/ supersede（替代：旧决议作废+新决议确认）/ deprecate（废止）。 */
export async function projectHubDecisionAction(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const decision = store.decisions.find((d) => d.id === str(input?.id));
    if (!decision) throw new Error("决议不存在");
    const { project, access } = requireProject(store, actor, decision.projectId);
    const action = str(input?.action);
    if (!decisionAllowedActions(actor, project, decision).includes(action)) throw new Error("只有甲方项目负责人可以确认/替代/废止决议");
    const now = Date.now();
    if (action === "confirm") {
      decision.status = "confirmed";
      decision.confirmedBy = actor.id; decision.confirmedByName = actor.name; decision.confirmedAt = now; decision.updatedAt = now;
      if (!decision.knowledgeId || !store.knowledge.some((k) => k.id === decision.knowledgeId)) {
        const entry = createMasterKnowledge(store, project, actor, decision, "authoritative");
        decision.knowledgeId = entry.id;
      }
    } else if (action === "deprecate") {
      decision.status = "deprecated"; decision.updatedAt = now;
      if (decision.knowledgeId) {
        const entry = store.knowledge.find((k) => k.id === decision.knowledgeId);
        if (entry) { entry.authority = "superseded"; entry.updatedAt = now; }
      }
    } else if (action === "supersede") {
      const title = str(input?.title) || decision.title;
      const text = str(input?.text) || decision.text;
      if (!text) throw new Error("请填写新决议内容");
      const next: Decision = {
        id: uid("dec"), code: nextCode(store.decisions.filter((d) => d.projectId === project.id), "DEC"),
        projectId: project.id, meetingId: decision.meetingId, title: title.slice(0, 160), text: text.slice(0, 6000),
        rationale: str(input?.rationale).slice(0, 3000), impact: str(input?.impact).slice(0, 2000),
        status: "confirmed", authorId: actor.id, authorName: actor.name,
        confirmedBy: actor.id, confirmedByName: actor.name, confirmedAt: now, supersedesId: decision.id, createdAt: now, updatedAt: now,
      };
      store.decisions.push(next);
      decision.status = "superseded"; decision.supersededById = next.id; decision.updatedAt = now;
      if (decision.knowledgeId) {
        const old = store.knowledge.find((k) => k.id === decision.knowledgeId);
        if (old) { old.authority = "superseded"; old.supersededById = ""; old.updatedAt = now; }
      }
      const entry = createMasterKnowledge(store, project, actor, next, "authoritative");
      entry.supersedesId = decision.knowledgeId || undefined;
      if (decision.knowledgeId) {
        const old = store.knowledge.find((k) => k.id === decision.knowledgeId);
        if (old) old.supersededById = entry.id;
      }
      next.knowledgeId = entry.id;
      logActivity(store, project.id, actor, "decision", `以 ${next.code} 替代决议 ${decision.code}`, { type: "decision", id: next.id });
      refreshWorkspaceMemory(project, store);
      return { id: next.id, code: next.code, superseded: decision.id };
    }
    logActivity(store, project.id, actor, "decision", `${action === "confirm" ? "确认决议" : "废止决议"} ${decision.code}「${decision.title}」`, { type: "decision", id: decision.id });
    refreshWorkspaceMemory(project, store);
    return { id: decision.id, status: decision.status, knowledgeId: decision.knowledgeId };
  });
}

function createMasterKnowledge(store: ProjectHubStore, project: Project, actor: Actor, decision: Decision, authority: KnowledgeEntry["authority"]): KnowledgeEntry {
  const entry: KnowledgeEntry = {
    id: uid("kn"), code: nextCode(store.knowledge.filter((k) => k.projectId === project.id), "KN"),
    projectId: project.id, scope: "master", companyId: project.clientCompanyId,
    title: decision.title.slice(0, 140), body: decision.text.slice(0, 4000), authority,
    source: "meeting", evidence: `决议 ${decision.code}${decision.meetingId ? `（会议 ${store.meetings.find((m) => m.id === decision.meetingId)?.code ?? ""}）` : ""}`,
    tags: ["决议"], createdBy: actor.id, createdByName: actor.name,
    createdAt: Date.now(), updatedAt: Date.now(), confirmedBy: actor.id, confirmedByName: actor.name, confirmedAt: Date.now(),
  };
  store.knowledge.push(entry);
  return entry;
}

/** 新建/修改待办行动项（负责人/截止/状态/优先级；会议与决议都可关联）。 */
export async function projectHubSaveAction(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (access.isObserver) throw new Error("观察员为只读角色，不能维护待办");
    const id = str(input?.id);
    const existing = id ? store.actions.find((a) => a.id === id && a.projectId === project.id) : undefined;
    if (id && !existing) throw new Error("待办项不存在");
    if (existing?.subsystemId) assertVendorScope(project, access, existing.subsystemId);
    const title = str(input?.title);
    if (!title) throw new Error("待办标题不能为空");
    const subsystemId = str(input?.subsystemId) || existing?.subsystemId || "";
    if (subsystemId) assertVendorScope(project, access, subsystemId);
    const meetingId = str(input?.meetingId);
    if (meetingId && !store.meetings.some((m) => m.id === meetingId && m.projectId === project.id)) throw new Error("关联的会议不存在");
    const decisionId = str(input?.decisionId);
    if (decisionId && !store.decisions.some((d) => d.id === decisionId && d.projectId === project.id)) throw new Error("关联的决议不存在");
    const status = (["open", "in_progress", "done", "cancelled"].includes(str(input?.status)) ? str(input.status) : existing?.status ?? "open") as ActionItem["status"];
    const priority = (["low", "normal", "high"].includes(str(input?.priority)) ? str(input.priority) : existing?.priority ?? "normal") as ActionItem["priority"];
    const fields = {
      subsystemId, meetingId, decisionId, title: title.slice(0, 160), ownerName: str(input?.ownerName).slice(0, 60),
      ownerCompanyId: str(input?.ownerCompanyId), dueDate: str(input?.dueDate), status, priority,
      note: str(input?.note).slice(0, 2000), updatedAt: Date.now(),
      ...(status === "done" ? { completedAt: existing?.completedAt ?? Date.now() } : { completedAt: undefined }),
    };
    if (existing) {
      Object.assign(existing, fields);
      logActivity(store, project.id, actor, "action", `更新待办 ${existing.code}「${existing.title}」（${ACTION_STATUS_LABELS[status] ?? status}）`, { type: "action", id: existing.id });
      return { id: existing.id };
    }
    const action: ActionItem = {
      id: uid("actn"), code: nextCode(store.actions.filter((a) => a.projectId === project.id), "ACT"),
      projectId: project.id, ...fields, createdBy: actor.id, createdByName: actor.name, createdAt: Date.now(),
    };
    store.actions.push(action);
    logActivity(store, project.id, actor, "action", `新增待办 ${action.code}「${action.title}」`, { type: "action", id: action.id });
    return { id: action.id, code: action.code };
  });
}

/* ── 项目记忆治理（master / vendor / interface） ─────────────────────────── */

/** 新建/编辑记忆条目：按作用域鉴权；同域同名不同内容自动标记 conflictOf（待人工确认，不静默覆盖）。 */
export async function projectHubSaveKnowledge(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    const id = str(input?.id);
    const existing = id ? store.knowledge.find((k) => k.id === id && k.projectId === project.id) : undefined;
    if (id && !existing) throw new Error("知识条目不存在");
    const scopeRaw = str(input?.scope);
    const scope: KnowledgeScope = existing?.scope ?? ((KNOWLEDGE_SCOPES as readonly string[]).includes(scopeRaw) ? scopeRaw as KnowledgeScope : "master");
    let companyId = existing?.companyId ?? str(input?.companyId);
    if (scope === "vendor") {
      if (!companyId && access.isVendor) companyId = access.companyId;
      if (!companyId) throw new Error("厂家私有记忆必须指定归属厂家");
    }
    const write = knowledgeWriteAllowed(actor, project, { scope, companyId });
    if (!write.ok) throw new Error(write.reason || "无权写入这个记忆作用域");
    if (existing && existing.authority !== "proposed" && !access.canManageKnowledgeMaster) {
      throw new Error("已确认/权威条目不可直接覆盖，请使用「取代」生成新版本");
    }
    const title = str(input?.title);
    const body = str(input?.body);
    if (!title || !body) throw new Error("记忆标题与正文不能为空");
    const subsystemId = str(input?.subsystemId);
    if (subsystemId) assertVendorScope(project, access, subsystemId);
    const requestedAuthority = str(input?.authority);
    const canAuthority = access.canManageKnowledgeMaster || (scope === "vendor" && access.canWriteVendorKnowledge(companyId) && access.role === "vendor_pm");
    let authority: KnowledgeEntry["authority"] = existing?.authority ?? "proposed";
    const allowedAuthorities = scope === "vendor" ? ["proposed", "confirmed"] : ["proposed", "confirmed", "authoritative"];
    if (canAuthority && allowedAuthorities.includes(requestedAuthority)) authority = requestedAuthority as KnowledgeEntry["authority"];
    const sourceRaw = str(input?.source);
    const source = (["manual", "meeting", "submission", "requirement", "import"].includes(sourceRaw) ? sourceRaw : existing?.source ?? "manual") as KnowledgeEntry["source"];
    const tags = arr<unknown>(input?.tags).map((t) => str(t).slice(0, 30)).filter(Boolean).slice(0, 12);
    const fields = {
      title: title.slice(0, 160), body: body.slice(0, 8000), authority,
      source, evidence: str(input?.evidence).slice(0, 1000), tags: tags.length ? tags : existing?.tags ?? [],
      subsystemId, updatedAt: Date.now(),
    };
    if (existing) {
      Object.assign(existing, fields);
      const conflict = findKnowledgeConflict(store, project.id, { id: existing.id, scope, companyId, title, body });
      existing.conflictOf = conflict?.id;
      logActivity(store, project.id, actor, "knowledge", `更新记忆 ${existing.code}「${existing.title}」（${KNOWLEDGE_SCOPE_LABELS[scope]}）`, { type: "knowledge", id: existing.id });
      refreshWorkspaceMemory(project, store);
      return { id: existing.id, conflictOf: existing.conflictOf };
    }
    const conflict = findKnowledgeConflict(store, project.id, { scope, companyId, title, body });
    const entry: KnowledgeEntry = {
      id: uid("kn"), code: nextCode(store.knowledge.filter((k) => k.projectId === project.id), "KN"),
      projectId: project.id, scope, companyId, ...fields,
      ...(conflict ? { conflictOf: conflict.id } : {}),
      createdBy: actor.id, createdByName: actor.name, createdAt: Date.now(),
      ...(authority !== "proposed" ? { confirmedBy: actor.id, confirmedAt: Date.now() } : {}),
    };
    store.knowledge.push(entry);
    logActivity(store, project.id, actor, "knowledge", `新增${KNOWLEDGE_SCOPE_LABELS[scope]}记忆 ${entry.code}「${entry.title}」${conflict ? "（检测到同名冲突）" : ""}`, { type: "knowledge", id: entry.id });
    refreshWorkspaceMemory(project, store);
    return { id: entry.id, code: entry.code, conflictOf: entry.conflictOf };
  });
}

function findKnowledgeConflict(store: ProjectHubStore, projectId: string, candidate: { id?: string; scope: string; companyId?: string; title: string; body: string }): KnowledgeEntry | null {
  const key = knowledgeTitleKey(candidate.title);
  if (!key) return null;
  return store.knowledge.find((k) =>
    k.projectId === projectId
    && k.id !== candidate.id
    && k.scope === candidate.scope
    && (candidate.scope !== "vendor" || str(k.companyId) === str(candidate.companyId))
    && k.authority !== "superseded"
    && knowledgeTitleKey(k.title) === key
    && k.body.replace(/\s+/g, "") !== candidate.body.replace(/\s+/g, "")
  ) ?? null;
}

/** 记忆条目动作：confirm（确认/权威，仅甲方负责人或本厂家 PM）/ supersede（新增版本取代旧条目）。 */
export async function projectHubKnowledgeAction(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const entry = store.knowledge.find((k) => k.id === str(input?.id));
    if (!entry) throw new Error("知识条目不存在");
    const { project, access } = requireProject(store, actor, entry.projectId);
    const action = str(input?.action);
    const canConfirm = entry.scope === "vendor"
      ? (access.canWriteVendorKnowledge(str(entry.companyId)) && (access.role === "vendor_pm" || access.canManageProject))
      : access.canManageKnowledgeMaster;
    if (!canConfirm) throw new Error("没有权限确认这个记忆条目");
    const now = Date.now();
    if (action === "confirm") {
      const requested = str(input?.authority);
      entry.authority = requested === "authoritative" ? "authoritative" : "confirmed";
      entry.conflictOf = undefined; entry.confirmedBy = actor.id; entry.confirmedByName = actor.name; entry.confirmedAt = now; entry.updatedAt = now;
      logActivity(store, project.id, actor, "knowledge", `确认${KNOWLEDGE_SCOPE_LABELS[entry.scope]}记忆 ${entry.code}「${entry.title}」为${KNOWLEDGE_AUTHORITY_LABELS[entry.authority]}`, { type: "knowledge", id: entry.id });
      refreshWorkspaceMemory(project, store);
      return { id: entry.id, authority: entry.authority };
    }
    if (action === "supersede") {
      const title = str(input?.title) || entry.title;
      const body = str(input?.body);
      if (!body) throw new Error("请填写新版本正文");
      if (entry.authority === "superseded") throw new Error("该条目已被替代");
      const next: KnowledgeEntry = {
        id: uid("kn"), code: nextCode(store.knowledge.filter((k) => k.projectId === project.id), "KN"),
        projectId: project.id, scope: entry.scope, companyId: entry.companyId, subsystemId: entry.subsystemId,
        title: title.slice(0, 160), body: body.slice(0, 8000),
        authority: entry.scope === "vendor"
          ? "confirmed"
          : (["confirmed", "authoritative"].includes(str(input?.authority))
            ? str(input.authority) as KnowledgeEntry["authority"]
            : (entry.authority === "authoritative" ? "authoritative" as const : "confirmed" as const)),
        source: "manual", evidence: str(input?.evidence) || `取代 ${entry.code}`, tags: entry.tags ?? [],
        supersedesId: entry.id, createdBy: actor.id, createdByName: actor.name, createdAt: now, updatedAt: now, confirmedBy: actor.id, confirmedByName: actor.name, confirmedAt: now,
      };
      store.knowledge.push(next);
      entry.authority = "superseded"; entry.supersededById = next.id; entry.updatedAt = now;
      logActivity(store, project.id, actor, "knowledge", `以 ${next.code} 取代记忆 ${entry.code}「${entry.title}」`, { type: "knowledge", id: next.id });
      refreshWorkspaceMemory(project, store);
      return { id: next.id, code: next.code, superseded: entry.id };
    }
    throw new Error("不支持的记忆操作");
  });
}

/* ── 外部 PM 系统同步记录 ───────────────────────────────────────────────── */

/** 记录一次外部 PM 系统映射/对账结果（更新子系统 lastSyncAt 并追加同步日志）。 */
export async function projectHubSaveSync(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (!access.canManageSchedule) throw new Error("只有甲方负责人或厂家项目经理可以登记外部系统同步");
    const subsystemId = str(input?.subsystemId);
    if (!subsystemId) throw new Error("请选择要同步的子系统");
    const sys = project.subsystems.find((s) => s.id === subsystemId);
    if (!sys) throw new Error("子系统不存在");
    if (access.isVendor) assertVendorScope(project, access, subsystemId);
    const summary = str(input?.summary);
    if (!summary) throw new Error("请填写同步摘要");
    const direction = (["pull", "push", "manual"].includes(str(input?.direction)) ? str(input.direction) : "manual") as SyncLog["direction"];
    const status = (["ok", "warning", "error"].includes(str(input?.status)) ? str(input.status) : "ok") as SyncLog["status"];
    const log: SyncLog = { id: uid("sync"), projectId: project.id, subsystemId, at: Date.now(), actorName: actor.name, direction, summary: summary.slice(0, 300), status, detail: str(input?.detail).slice(0, 2000) };
    store.syncLogs.push(log);
    sys.externalPm = { ...(sys.externalPm ?? {}), lastSyncAt: log.at };
    logActivity(store, project.id, actor, "sync", `登记外部系统${directionToText(direction)}：${summary.slice(0, 80)}`, { type: "sync", id: log.id });
    return { id: log.id };
  });
}

function directionToText(direction: string): string {
  return direction === "pull" ? "拉取" : direction === "push" ? "推送" : "对账";
}

/* ── 通用删除 ───────────────────────────────────────────────────────────── */

/** 按实体类型删除条目（逐类鉴权；被引用的子系统/里程碑/交付物会拒绝删除，避免孤儿）。 */
export async function projectHubRemoveEntity(entityType: string, entityId: string): Promise<OpResult> {
  return op(({ store, actor }) => {
    const type = str(entityType);
    const id = str(entityId);
    if (!type || !id) throw new Error("缺少要删除的对象");
    if (type === "subsystem") {
      const owner = store.projects.find((p) => p.subsystems.some((s) => s.id === id));
      if (!owner) throw new Error("子系统不存在");
      const { project, access } = requireProject(store, actor, owner.id);
      if (!access.canManageProject) throw new Error("只有甲方项目负责人可以删除子系统");
      if (store.submissions.some((s) => s.projectId === project.id && s.subsystemId === id) || project.deliverables.some((d) => d.subsystemId === id)) {
        throw new Error("该子系统下还有提交或交付物，请先迁移或清理后再删除");
      }
      project.subsystems = project.subsystems.filter((s) => s.id !== id);
      removePmSecret(id);
      store.syncLinks = store.syncLinks.filter((l) => l.subsystemId !== id);
      project.milestones.forEach((m) => { if (m.subsystemId === id) m.subsystemId = ""; });
      store.actions.forEach((a) => { if (a.projectId === project.id && a.subsystemId === id) a.subsystemId = ""; });
      store.risks.forEach((r) => { if (r.projectId === project.id && r.subsystemId === id) r.subsystemId = ""; });
      logActivity(store, project.id, actor, "subsystem", `删除子系统「${owner.subsystems.find((s) => s.id === id)?.name ?? id}」`, { type: "subsystem", id });
      return { removed: id };
    }
    if (type === "milestone") {
      const owner = store.projects.find((p) => p.milestones.some((m) => m.id === id));
      if (!owner) throw new Error("里程碑不存在");
      const { project, access } = requireProject(store, actor, owner.id);
      if (!access.canManageSchedule) throw new Error("没有权限删除里程碑");
      project.deliverables.forEach((d) => { if (d.milestoneId === id) d.milestoneId = ""; });
      project.milestones = project.milestones.filter((m) => m.id !== id);
      logActivity(store, project.id, actor, "milestone", "删除里程碑", { type: "milestone", id });
      return { removed: id };
    }
    if (type === "deliverable") {
      const owner = store.projects.find((p) => p.deliverables.some((d) => d.id === id));
      if (!owner) throw new Error("交付物不存在");
      const { project, access } = requireProject(store, actor, owner.id);
      if (!access.canManageSchedule) throw new Error("没有权限删除交付物");
      const del = project.deliverables.find((d) => d.id === id);
      if (del) assertVendorScope(project, access, del.subsystemId);
      if (store.submissions.some((s) => s.projectId === project.id && s.deliverableId === id)) throw new Error("该交付物已有提交记录，不能删除（可改为关闭/调整状态）");
      project.deliverables = project.deliverables.filter((d) => d.id !== id);
      store.syncLinks = store.syncLinks.filter((l) => !(l.type === "deliverable" && l.localId === id));
      logActivity(store, project.id, actor, "deliverable", `删除交付物「${del?.name ?? id}」`, { type: "deliverable", id });
      return { removed: id };
    }
    if (type === "submission") {
      const sub = store.submissions.find((s) => s.id === id);
      if (!sub) throw new Error("提交不存在");
      const { project, access } = requireProject(store, actor, sub.projectId);
      if (!submissionAllowedActions(actor, project, sub).includes("delete")) throw new Error("只有草稿/已退回提交可删除，且需有对应权限");
      store.submissions = store.submissions.filter((s) => s.id !== id);
      logActivity(store, project.id, actor, "submission", `删除提交 ${sub.code}「${sub.title}」`, { type: "submission", id });
      return { removed: id };
    }
    if (type === "meeting") {
      const meeting = store.meetings.find((m) => m.id === id);
      if (!meeting) throw new Error("会议不存在");
      const { project, access } = requireProject(store, actor, meeting.projectId);
      if (!access.canManageProject) throw new Error("只有甲方项目负责人可以删除会议");
      store.meetings = store.meetings.filter((m) => m.id !== id);
      store.decisions.forEach((d) => { if (d.meetingId === id) d.meetingId = ""; });
      store.actions.forEach((a) => { if (a.meetingId === id) a.meetingId = ""; });
      logActivity(store, project.id, actor, "meeting", `删除会议 ${meeting.code}「${meeting.title}」`, { type: "meeting", id });
      return { removed: id };
    }
    if (type === "decision") {
      const decision = store.decisions.find((d) => d.id === id);
      if (!decision) throw new Error("决议不存在");
      const { project, access } = requireProject(store, actor, decision.projectId);
      if (!access.canManageKnowledgeMaster) throw new Error("只有甲方项目负责人可以删除决议");
      store.decisions = store.decisions.filter((d) => d.id !== id);
      logActivity(store, project.id, actor, "decision", `删除决议 ${decision.code}「${decision.title}」`, { type: "decision", id });
      return { removed: id };
    }
    if (type === "action") {
      const item = store.actions.find((a) => a.id === id);
      if (!item) throw new Error("待办不存在");
      const { project, access } = requireProject(store, actor, item.projectId);
      if (access.isObserver) throw new Error("观察员不能删除待办");
      store.actions = store.actions.filter((a) => a.id !== id);
      logActivity(store, project.id, actor, "action", `删除待办 ${item.code}「${item.title}」`, { type: "action", id });
      return { removed: id };
    }
    if (type === "risk") {
      const risk = store.risks.find((r) => r.id === id);
      if (!risk) throw new Error("风险不存在");
      const { project, access } = requireProject(store, actor, risk.projectId);
      if (access.isObserver) throw new Error("观察员不能删除风险");
      if (risk.subsystemId) assertVendorScope(project, access, risk.subsystemId);
      store.risks = store.risks.filter((r) => r.id !== id);
      store.syncLinks = store.syncLinks.filter((l) => !(l.type === "risk" && l.localId === id));
      logActivity(store, project.id, actor, "risk", `删除风险 ${risk.code}「${risk.title}」`, { type: "risk", id });
      return { removed: id };
    }
    if (type === "knowledge") {
      const entry = store.knowledge.find((k) => k.id === id);
      if (!entry) throw new Error("记忆条目不存在");
      const { project, access } = requireProject(store, actor, entry.projectId);
      const canDelete = entry.scope === "vendor" ? access.canWriteVendorKnowledge(str(entry.companyId)) : access.canManageKnowledgeMaster;
      if (!canDelete) throw new Error("没有权限删除这条记忆");
      if (entry.authority === "authoritative") throw new Error("权威口径不能直接删除，请使用「取代」或先废止");
      store.knowledge = store.knowledge.filter((k) => k.id !== id);
      logActivity(store, project.id, actor, "knowledge", `删除记忆 ${entry.code}「${entry.title}」`, { type: "knowledge", id });
      return { removed: id };
    }
    throw new Error(`不支持删除类型：${type}`);
  });
}

