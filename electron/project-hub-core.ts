/**
 * 项目协同主进程存储与操作（project-hub，12-29）。
 *
 * 数据位置：
 *   · 个人模式：<userData>/project-hub/store.json
 *   · 团队模式（shared / isolated 都一样）：<hubRoot>/project-hub/store.json
 *     ⇒ 项目主档与提交/会议/知识在团队内共享（甲方主档），每个用户自己的会话/私有记忆仍在各自运行时根。
 *
 * 权限：actor 只从主进程 hubBootState 取（⛔ 不信渲染层传参）；RBAC / 状态机 / 记忆可见性规则在
 * `src/lib/project-hub.mjs`（两侧共用，主进程每次再校验一次）。
 * 写入：store.lock 原子锁 + 临时文件 rename；每次返回按当前 actor 过滤后的快照（厂家看不到别家私有记忆/提交）。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { hubBootState } from "./hub/runtime-state";
import { publicUsers } from "./hub/store";
import { defaultProjectWorkspace, projectHubStoreFile } from "./project-hub-paths";
import { pmHasSecret } from "./project-hub-secrets";
import type {
  ActionItem,
  ActivityEntry,
  AgendaItem,
  Company,
  Decision,
  Deliverable,
  DevRecord,
  HubActor,
  HubUserOption,
  KnowledgeEntry,
  KnowledgeScope,
  Meeting,
  MeetingParticipant,
  Milestone,
  Project,
  ProjectApiToken,
  ProjectHubSnapshot,
  ProjectHubStore,
  ProjectMember,
  Risk,
  Submission,
  SubmissionAttachment,
  Subsystem,
  SyncLink,
  SyncLog,
  TimelineEvent,
  TimelineReviewMark,
  TimelineSummary,
} from "../src/lib/project-hub.mjs";
import {
  ACTION_STATUS_LABELS,
  KNOWLEDGE_AUTHORITY_LABELS,
  KNOWLEDGE_SCOPE_LABELS,
  KNOWLEDGE_SCOPES,
  PROJECT_ROLE_LABELS,
  SUBMISSION_ACTION_LABELS,
  decisionAllowedActions,
  knowledgeTitleKey,
  knowledgeVisibleTo,
  knowledgeWriteAllowed,
  meetingAllowedActions,
  meetingPublishPlan,
  meetingTransitionOf,
  nextCode,
  projectAccessOf,
  projectRoleMeta,
  submissionAllowedActions,
  submissionTransitionOf,
  validateProjectInput,
  validateSubmissionInput,
  visibleProjects,
} from "../src/lib/project-hub.mjs";

/* ── 基础工具 ───────────────────────────────────────────────────────────── */

export type Actor = HubActor & { isHubAdmin: boolean; mode: string };
export type Access = NonNullable<ReturnType<typeof projectAccessOf>>;
export type Input = Record<string, unknown>;

/** 入参取字符串并去首尾空白（null/undefined 变空串）。 */
export const str = (value: unknown): string => String(value ?? "").trim();
/** 入参转布尔（认 true / "true" / 1）。 */
export const bool = (value: unknown): boolean => value === true || value === "true" || value === 1;
/** 入参不是数组时返回空数组（安全遍历外部 JSON）。 */
export const arr = <T = unknown>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
/** 生成带前缀的短唯一 id（8 位随机十六进制，够项目内展示/关联用）。 */
export const uid = (prefix: string): string => `${prefix}_${randomUUID().slice(0, 8)}`;
/** 异常转可读中文文本（Error.message 或 String）。 */
export const errText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** HTTP / 远程请求作用域内的 actor 覆盖（⛔ 仅由已鉴权的服务端调用 runWithActorContext 写入，不暴露给渲染层）。 */
const actorOverride = new AsyncLocalStorage<Actor>();

/** 在指定身份下执行一段异步逻辑（Hub HTTP 请求 / 项目 API 令牌用；退出后恢复）。 */
export function runWithActorContext<T>(actor: Actor, fn: () => Promise<T> | T): Promise<T> {
  return Promise.resolve(actorOverride.run(actor, fn));
}

/** 当前登录者（个人模式 = 本机管理员；团队模式 = 主进程记录的登录用户，⛔ 不信渲染层；HTTP 请求可被 runWithActorContext 覆盖）。 */
export function currentActor(): Actor {
  const scoped = actorOverride.getStore();
  if (scoped) return scoped;
  const state = hubBootState();
  if (state.mode === "team") {
    if (!state.authenticated || !state.user) throw new Error("请先登录（团队模式下需要登录后使用项目协同）");
    const user = state.user;
    return {
      id: String(user.id),
      name: String((user as { displayName?: string }).displayName ?? "") || String(user.username),
      username: String(user.username),
      isHubAdmin: user.role === "admin",
      mode: "team",
    };
  }
  return { id: "local", name: "本机管理员", username: "local", isHubAdmin: true, mode: "personal" };
}

/** Hub 可分配成员列表（团队模式只返回公开字段；个人模式只有本机管理员）。 */
export function hubUserOptions(actor: Actor): HubUserOption[] {
  if (actor.mode !== "team") return [{ id: "local", username: "local", name: "本机管理员", role: "admin" }];
  return publicUsers()
    .filter((user) => user.enabled !== false)
    .map((user) => ({
      id: String(user.id),
      username: String(user.username),
      name: String((user as { displayName?: string }).displayName ?? "") || String(user.username),
      role: String(user.role ?? "user"),
    }));
}

/* ── 存储路径与读写 ─────────────────────────────────────────────────────── */

/** 项目协同数据文件路径（设置页会展示给用户，便于备份/排障）。 */
export function projectHubStorePath(): string {
  return projectHubStoreFile();
}

function emptyStore(): ProjectHubStore {
  return {
    version: 1, updatedAt: Date.now(),
    companies: [], projects: [], submissions: [], meetings: [], decisions: [],
    actions: [], risks: [], knowledge: [], syncLogs: [], syncLinks: [], apiTokens: [], devRecords: [], timelineEvents: [], timelineSummaries: [], reviewMarks: [], prefs: { enabled: false }, activity: [],
  };
}

function normalizeStore(raw: unknown): ProjectHubStore {
  const base = emptyStore();
  if (!raw || typeof raw !== "object") return base;
  const doc = raw as Partial<ProjectHubStore>;
  base.updatedAt = Number(doc.updatedAt) || Date.now();
  base.companies = arr<Company>(doc.companies);
  base.projects = arr<Project>(doc.projects).map((p) => ({
    ...p,
    workspace: str(p.workspace) || defaultProjectWorkspace(String(p.id ?? "")),
    members: arr<ProjectMember>(p.members),
    subsystems: arr<Subsystem>(p.subsystems),
    milestones: arr<Milestone>(p.milestones),
    deliverables: arr<Deliverable>(p.deliverables),
  }));
  base.submissions = arr<Submission>(doc.submissions).map((s) => ({ ...s, attachments: arr<SubmissionAttachment>(s.attachments), history: arr(s.history) as Submission["history"] }));
  base.meetings = arr<Meeting>(doc.meetings).map((m) => ({ ...m, participants: arr<MeetingParticipant>(m.participants), agenda: arr<AgendaItem>(m.agenda) }));
  base.decisions = arr<Decision>(doc.decisions);
  base.actions = arr<ActionItem>(doc.actions);
  base.risks = arr<Risk>(doc.risks);
  base.knowledge = arr<KnowledgeEntry>(doc.knowledge).map((k) => ({ ...k, tags: arr<string>(k.tags) }));
  base.syncLogs = arr<SyncLog>(doc.syncLogs);
  base.syncLinks = arr<SyncLink>(doc.syncLinks);
  base.apiTokens = arr<ProjectApiToken>(doc.apiTokens);
  base.devRecords = arr<DevRecord>(doc.devRecords).map((r) => ({
    ...r,
    tags: arr<string>(r.tags),
    title: str(r.title).slice(0, 160),
    content: str(r.content).slice(0, 20000),
    source: r.source === "api" || r.source === "team" ? r.source : "desktop",
  }));
  base.timelineEvents = arr<TimelineEvent>(doc.timelineEvents).map((e) => ({
    ...e,
    id: str(e.id) || uid("tle"),
    day: str(e.day).slice(0, 10),
    developer: str(e.developer).slice(0, 80),
    category: str(e.category) || "other",
    title: str(e.title).slice(0, 200),
    detail: str(e.detail).slice(0, 2000),
    ref: str(e.ref).slice(0, 200),
    source: e.source === "tool" || e.source === "user" ? e.source : "ai",
  }));
  base.timelineSummaries = arr<TimelineSummary>(doc.timelineSummaries).map((s) => ({
    id: str(s.id) || uid("tls"),
    projectId: str(s.projectId),
    day: str(s.day).slice(0, 10),
    ...(str(s.developer) ? { developer: str(s.developer).slice(0, 80) } : {}),
    summary: str(s.summary).slice(0, 2000),
    updatedBy: str(s.updatedBy).slice(0, 80),
    updatedAt: Number(s.updatedAt) || 0,
  }));
  base.reviewMarks = arr<TimelineReviewMark>(doc.reviewMarks).filter((m) => m && str(m.projectId) && str(m.targetId)).map((m) => ({
    projectId: str(m.projectId),
    targetType: (["commit", "event", "submission", "devRecord"].includes(str(m.targetType)) ? m.targetType : "commit") as TimelineReviewMark["targetType"],
    targetId: str(m.targetId).slice(0, 200),
    status: (["needs_review", "reviewed", "ignored"].includes(str(m.status)) ? m.status : "needs_review") as TimelineReviewMark["status"],
    note: str(m.note).slice(0, 500),
    updatedBy: str(m.updatedBy).slice(0, 80),
    updatedAt: Number(m.updatedAt) || 0,
  }));
  base.prefs = { enabled: doc.prefs?.enabled === true };
  base.activity = arr<ActivityEntry>(doc.activity);
  return base;
}

async function loadStore(): Promise<ProjectHubStore> {
  try {
    const raw = JSON.parse(await fs.readFile(projectHubStorePath(), "utf8"));
    return normalizeStore(raw);
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "ENOENT") return emptyStore();
    throw new Error(`项目协同数据文件读取失败：${errText(error)}`);
  }
}

async function saveStore(store: ProjectHubStore): Promise<void> {
  store.updatedAt = Date.now();
  const file = projectHubStorePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  await fs.rename(tmp, file);
}

/** 跨进程写锁：同目录 lock 文件（团队模式下多个运行时进程共享同一 store）。 */
async function acquireLock(): Promise<() => Promise<void>> {
  const lock = path.join(path.dirname(projectHubStorePath()), "store.lock");
  await fs.mkdir(path.dirname(lock), { recursive: true });
  for (let i = 0; i < 80; i += 1) {
    try {
      const handle = await fs.open(lock, "wx");
      await handle.writeFile(String(Date.now()));
      await handle.close();
      return async () => { try { await fs.unlink(lock); } catch { /* 已被清掉 */ } };
    } catch (error) {
      if ((error as { code?: string })?.code !== "EEXIST") throw error;
      try {
        const stat = await fs.stat(lock);
        if (Date.now() - stat.mtimeMs > 8000) { await fs.unlink(lock).catch(() => undefined); continue; }
      } catch { /* 锁刚被释放 */ }
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  }
  throw new Error("项目协同数据正被其他窗口写入，请稍后重试");
}

/** 在文件锁内读→改→原子落盘（同步引擎用它做锁内合并/回执；网络请求⛔不要放进回调）。 */
export async function withStore<T>(fn: (store: ProjectHubStore) => Promise<T> | T): Promise<T> {
  const release = await acquireLock();
  try {
    const store = await loadStore();
    const result = await fn(store);
    await saveStore(store);
    return result;
  } finally {
    await release();
  }
}

/* ── 可见性过滤与快照 ───────────────────────────────────────────────────── */

/** 提交对当前操作者是否可见（甲方/观察员/作者本人/同厂家；厂家之间互相隔离）。 */
export function canSeeSubmission(project: Project, access: Access, actor: Actor, sub: Submission): boolean {
  if (access.visibleAllVendorKnowledge || access.isObserver) return true;
  if (String(sub.authorId ?? "") === actor.id) return true;
  const sys = project.subsystems.find((s) => s.id === sub.subsystemId);
  const company = str(sub.companyId) || str(sys?.vendorCompanyId);
  return Boolean(access.companyId) && company === access.companyId;
}

/** 按当前 actor 裁剪后的完整快照（厂家只看到自己公司的提交、vendor 记忆与同步记录；连接器令牌只给 hasToken）。 */
export function buildSnapshot(store: ProjectHubStore, actor: Actor): ProjectHubSnapshot {
  const visible = visibleProjects(store.projects, actor);
  /* 管理类信息（Hub 账户列表、管理路径、API 令牌、成员绑定账号/邮箱）只给系统管理员或某项目的甲方负责人。 */
  const canManageAnything = actor.isHubAdmin || visible.some((p) => projectAccessOf(actor, p)?.canManageProject);
  const projects = visible.map((p) => {
    const acc = projectAccessOf(actor, p);
    const canManageMembers = Boolean(acc?.canManageMembers || acc?.canManageProject);
    /* 厂家视角：只保留本厂家子系统的外部 PM 配置、交付物/里程碑/风险/待办；别家子系统只在协作场景保留名称。 */
    const vendorOwn = acc?.isVendor ? new Set(p.subsystems.filter((sys) => sys.vendorCompanyId === acc.companyId).map((sys) => sys.id)) : null;
    return {
      ...p,
      subsystems: p.subsystems.map((sys) => {
        if (sys.externalPm && (!vendorOwn || vendorOwn.has(sys.id))) return { ...sys, externalPm: { ...sys.externalPm, hasToken: pmHasSecret(sys.id) } };
        if (sys.externalPm) {
          const { externalPm: _pm, ...rest } = sys;
          return rest;
        }
        return sys;
      }),
      deliverables: vendorOwn ? p.deliverables.filter((d) => Boolean(d.subsystemId && vendorOwn.has(d.subsystemId))) : p.deliverables,
      milestones: vendorOwn ? p.milestones.filter((m) => !m.subsystemId || vendorOwn.has(m.subsystemId)) : p.milestones,
      members: canManageMembers ? p.members : p.members.map((m) => ({ ...m, userId: "", email: "" })),
    };
  });
  const byId = new Map(projects.map((p) => [p.id, p]));
  const pids = new Set(projects.map((p) => p.id));
  const accessOf = (projectId: string): Access | null => {
    const project = byId.get(projectId);
    return project ? projectAccessOf(actor, project) : null;
  };
  const scopedByVendor = <T extends { projectId: string; subsystemId?: string }>(rows: T[]): T[] => rows.filter((row) => {
    if (!pids.has(row.projectId)) return false;
    const acc = accessOf(row.projectId);
    if (!acc || !acc.isVendor) return true;
    if (!row.subsystemId) return true;
    return Boolean(byId.get(row.projectId)?.subsystems.some((sys) => sys.id === row.subsystemId && sys.vendorCompanyId === acc.companyId));
  });
  const submissions = store.submissions.filter((s) => pids.has(s.projectId) && (() => {
    const project = byId.get(s.projectId);
    const access = project ? projectAccessOf(actor, project) : null;
    return Boolean(project && access && canSeeSubmission(project, access, actor, s));
  })());
  const syncLogs = store.syncLogs.filter((log) => {
    if (!pids.has(log.projectId)) return false;
    const access = accessOf(log.projectId);
    if (!access || access.visibleAllVendorKnowledge || access.isObserver) return true;
    if (!log.subsystemId) return true;
    const sys = byId.get(log.projectId)?.subsystems.find((s) => s.id === log.subsystemId);
    return !sys || !access.companyId || sys.vendorCompanyId === access.companyId;
  });
  /* 同步关联：按可见子系统裁剪（厂家只看到自己公司子系统的关联）。 */
  const visibleSysIds = new Set<string>();
  for (const p of projects) {
    const acc = projectAccessOf(actor, p);
    for (const sys of p.subsystems) {
      if (!acc || !acc.isVendor || sys.vendorCompanyId === acc.companyId) visibleSysIds.add(sys.id);
    }
  }
  const syncLinks = store.syncLinks.filter((l) => pids.has(l.projectId) && visibleSysIds.has(l.subsystemId));
  const state = hubBootState();
  return {
    ok: true,
    /* 12-29 用户令：团队项目开关只在团队模式下生效（个人模式即使旧数据 enabled 也按关闭展示）。 */
    enabled: store.prefs?.enabled === true && state.mode === "team",
    actor,
    hubMode: state.mode,
    teamMode: state.teamMode,
    hubUsers: canManageAnything ? hubUserOptions(actor) : [],
    storePath: canManageAnything ? projectHubStorePath() : "",
    companies: store.companies,
    projects,
    submissions,
    meetings: store.meetings.filter((m) => pids.has(m.projectId)),
    decisions: store.decisions.filter((d) => pids.has(d.projectId)),
    actions: scopedByVendor(store.actions),
    risks: scopedByVendor(store.risks),
    knowledge: store.knowledge.filter((k) => knowledgeVisibleTo(actor, byId.get(k.projectId) ?? null, k)),
    syncLogs,
    syncLinks,
    /* 项目 API 令牌：只给有权管理该项目成员的角色、公开字段（⛔ hash 永不出主进程）。 */
    projectTokens: store.apiTokens.filter((t) => {
      const p = byId.get(t.projectId);
      const acc = p ? projectAccessOf(actor, p) : null;
      return Boolean(p && acc?.canManageMembers);
    }).map(({ hash: _hash, ...rest }) => rest),
    /* 开发记录（append-only）：厂家只看到本厂家与甲方记录，别家内部记录不外泄。 */
    devRecords: store.devRecords.filter((r) => pids.has(r.projectId) && (() => {
      const acc = accessOf(r.projectId);
      if (!acc || !acc.isVendor) return true;
      if (String(r.authorId ?? "") === actor.id) return true;
      const company = str(r.companyId);
      const project = byId.get(r.projectId);
      const own = new Set((project?.subsystems ?? []).filter((sys) => sys.vendorCompanyId === acc.companyId).map((sys) => sys.id));
      /* 12-29 审查：companyId 缺失时按子系统判定，均缺失则对厂家不可见（fail-closed），不放行给所有厂家。 */
      if (company) return company === acc.companyId || company === str(project?.clientCompanyId) || (r.subsystemId ? own.has(r.subsystemId) : false);
      return r.subsystemId ? own.has(r.subsystemId) : false;
    })()),
    /* 个人看板时间线（12-30）：事件 / 每日摘要 / 审查标记（按可见项目裁剪）。 */
    timelineEvents: store.timelineEvents.filter((e) => pids.has(e.projectId)),
    timelineSummaries: store.timelineSummaries.filter((s) => pids.has(s.projectId)),
    reviewMarks: store.reviewMarks.filter((m) => pids.has(m.projectId)),
    /* 最近动态：厂家只看到本厂家与甲方产生的动态，别家内部活动不外泄。 */
    activity: store.activity.filter((a) => pids.has(a.projectId) && (() => {
      const acc = accessOf(a.projectId);
      if (!acc || !acc.isVendor) return true;
      const cid = str(a.actorCompanyId);
      return !cid || cid === acc.companyId || cid === str(byId.get(a.projectId)?.clientCompanyId);
    })()).slice(-300),
  };
}

/** 追加项目动态（上限 2000 条；actorCompanyId 取自成员表，缺失按甲方单位兜底）。 */
export function logActivity(store: ProjectHubStore, projectId: string, actor: Actor, type: string, summary: string, entity?: { type: string; id: string }): void {
  if (!projectId) return;
  const project = store.projects.find((p) => p.id === projectId);
  const membership = project?.members.find((m) => m.userId && m.userId === actor.id);
  store.activity.push({
    id: uid("act"), projectId, at: Date.now(), actorId: actor.id, actorName: actor.name,
    actorCompanyId: membership?.companyId ?? (actor.isHubAdmin && project ? project.clientCompanyId : ""),
    type, entityType: entity?.type, entityId: entity?.id, summary,
  });
  if (store.activity.length > 2000) store.activity.splice(0, store.activity.length - 2000);
}

/** 取项目并校验当前 actor 是成员（否则抛可读错误）。 */
export function requireProject(store: ProjectHubStore, actor: Actor, projectId: string): { project: Project; access: Access } {
  const project = store.projects.find((p) => p.id === str(projectId));
  if (!project) throw new Error("项目不存在（可能已被删除）");
  const access = projectAccessOf(actor, project);
  if (!access) throw new Error("你不是这个项目的成员，无法访问");
  return { project, access };
}

/** 追加提交流转历史（谁/何时/动作/状态前后/意见）。 */
export function recordSubmissionHistory(sub: Submission, actor: Actor, role: string, action: string, from: string, to: string, comment?: string): void {
  sub.history.push({
    id: uid("h"), at: Date.now(), actorId: actor.id, actorName: actor.name, actorRole: role,
    action, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(comment ? { comment } : {}),
  });
}

/** 归一外部传入附件（最多 30 个；kind 只认 file/link；空值过滤）。 */
export function safeAttachments(raw: unknown): SubmissionAttachment[] {
  return arr<Record<string, unknown>>(raw).slice(0, 30).map((item) => ({
    id: str(item?.id) || uid("att"),
    name: str(item?.name).slice(0, 120) || "附件",
    kind: item?.kind === "link" ? "link" as const : "file" as const,
    value: str(item?.value).slice(0, 1000),
  })).filter((item) => item.value || item.name);
}

/** 归一会议议程项（最多 60 项；outcomeType 白名单）。 */
export function safeAgenda(raw: unknown): AgendaItem[] {
  return arr<Record<string, unknown>>(raw).slice(0, 60).map((item) => ({
    id: str(item?.id) || uid("ag"),
    title: str(item?.title).slice(0, 160) || "议题",
    presenter: str(item?.presenter).slice(0, 60),
    notes: str(item?.notes).slice(0, 2000),
    outcomeType: ["decision", "action", "question", "note"].includes(str(item?.outcomeType)) ? (str(item?.outcomeType) as AgendaItem["outcomeType"]) : "note",
    outcomeText: str(item?.outcomeText).slice(0, 3000),
  }));
}

/** 归一会议参会人（最多 80 人；只保留展示字段）。 */
export function safeParticipants(raw: unknown): MeetingParticipant[] {
  return arr<Record<string, unknown>>(raw).slice(0, 80).map((item) => ({
    id: str(item?.id) || uid("pt"),
    name: str(item?.name).slice(0, 60) || "参会人",
    companyId: str(item?.companyId),
    role: str(item?.role).slice(0, 40),
    attended: bool(item?.attended),
  }));
}

/* ── 操作包装 ───────────────────────────────────────────────────────────── */

export type OpResult = { ok: true; state: ProjectHubSnapshot; result?: unknown } | { ok: false; error: string; state?: ProjectHubSnapshot };

/** 写操作包装：锁内读→改→落盘，并返回按 actor 裁剪的新快照；异常收敛成 { ok:false, error }。 */
export async function op<T = unknown>(fn: (ctx: { store: ProjectHubStore; actor: Actor }) => Promise<T> | T): Promise<OpResult> {
  try {
    const actor = currentActor();
    return await withStore(async (store) => {
      const result = await fn({ store, actor });
      return { ok: true as const, state: buildSnapshot(store, actor), ...(result === undefined ? {} : { result }) };
    });
  } catch (error) {
    return { ok: false, error: errText(error) };
  }
}

/** 读原始 store（不加锁、只读快照；写入一律经 withStore 持锁）。自动同步调度用它挑到期子系统。 */
export function readProjectHubStore(): Promise<ProjectHubStore> {
  return loadStore();
}

/** 读取当前用户可见的项目协同快照（列表/详情/权限全在里面）。 */
export async function projectHubGetState(): Promise<ProjectHubSnapshot | { ok: false; error: string }> {
  try {
    const actor = currentActor();
    return buildSnapshot(await loadStore(), actor);
  } catch (error) {
    return { ok: false, error: errText(error) };
  }
}

