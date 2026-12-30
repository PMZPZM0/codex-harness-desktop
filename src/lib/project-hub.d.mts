/** 项目协同（project-hub）共享类型与纯规则声明（两侧共用；实现见同目录 project-hub.mjs）。 */

export type ProjectRoleId = "client_pm" | "client_reviewer" | "vendor_pm" | "vendor_member" | "observer";
export type ProjectRoleMeta = { id: ProjectRoleId; label: string; group: "client" | "vendor" | "observer"; hint: string };

export type HubActor = {
  id: string; name: string; username?: string; isHubAdmin?: boolean; mode?: string;
  /** 项目 API 令牌（容器 / 远程智能体）带上的受限身份：只在本项目按指定角色生效。 */
  projectRole?: ProjectRoleId; companyId?: string; projectId?: string;
  /** 令牌被授予的接口权限（缺省=全部；仅 mode === "token" 时有意义）。 */
  tokenScopes?: string[];
};

export type CompanyKind = "client" | "vendor" | "supervisor" | "other";
export type Company = { id: string; name: string; shortName?: string; kind: CompanyKind; contact?: string; createdAt: number; updatedAt?: number };

export type ProjectMember = {
  id: string;
  userId?: string;
  name: string;
  companyId: string;
  role: ProjectRoleId;
  title?: string;
  email?: string;
};

export type ExternalPmMapping = {
  systemName?: string;
  url?: string;
  externalProjectId?: string;
  syncMode?: "manual" | "api" | "import";
  note?: string;
  lastSyncAt?: number;
  /* 12-29 自动双向同步连接器：协议 / 方向 / 定时 / 认证用户名（令牌存加密密钥文件，⛔ 不进库） */
  adapter?: "bridge" | "jira";
  direction?: "both" | "pull" | "push";
  autoSync?: boolean;
  intervalMin?: number;
  username?: string;
  /* 以下为快照派生 / 运行状态，不在配置表单里编辑 */
  hasToken?: boolean;
  lastAttemptAt?: number;
  lastPullAt?: number;
  lastPushAt?: number;
  lastSyncStatus?: "ok" | "warning" | "error";
  lastSyncError?: string;
  lastSummary?: string;
  /* 多窗口/多进程同步租约（主进程内部字段；过期 5 分钟自动可被接管） */
  syncLeaseOwner?: string;
  syncLeaseUntil?: number;
};

export type Subsystem = {
  id: string;
  name: string;
  code?: string;
  vendorCompanyId: string;
  description?: string;
  ownerName?: string;
  dueDate?: string;
  status: "planned" | "in_progress" | "delivered" | "accepted" | "blocked";
  externalPm?: ExternalPmMapping;
  createdAt?: number;
  updatedAt?: number;
};

export type Milestone = {
  id: string;
  name: string;
  subsystemId?: string;
  dueDate?: string;
  status: "planned" | "in_progress" | "done" | "blocked";
  note?: string;
};

export type Deliverable = {
  id: string;
  name: string;
  subsystemId: string;
  milestoneId?: string;
  dueDate?: string;
  ownerName?: string;
  status: "planned" | "in_progress" | "submitted" | "accepted" | "rejected";
  acceptanceCriteria?: string;
  note?: string;
};

export type Project = {
  id: string;
  name: string;
  code: string;
  /** 项目工作区（绝对路径）：项目文件与提交文件落在这里的 .codex-harness/project/ 下。 */
  workspace?: string;
  /** 项目主体来源说明（仓库地址 / 基线包来源，团队协作分发用）。 */
  repo?: string;
  /** 项目主体基线版本（如 v1.0；导出基线包时写入 manifest 与文件名）。 */
  baselineVersion?: string;
  /** 扩展点与接口约定说明（给外部团队 / AI 看：在哪里扩展、哪些接口可改、禁止改什么）。 */
  extensions?: string;
  /** 12-30：载入示例生成的项目（可用「退出示例」一键清除）。 */
  demo?: boolean;
  clientCompanyId: string;
  description?: string;
  status: "active" | "on_hold" | "closed";
  startDate?: string;
  targetDate?: string;
  createdAt: number;
  updatedAt?: number;
  createdBy?: string;
  members: ProjectMember[];
  subsystems: Subsystem[];
  milestones: Milestone[];
  deliverables: Deliverable[];
};

export type SubmissionStatus = "draft" | "submitted" | "reviewing" | "approved" | "returned" | "baselined";
export type SubmissionType = "requirement" | "design" | "deliverable" | "report" | "issue" | "change";
export type SubmissionAttachment = { id: string; name: string; kind: "file" | "link"; value: string; size?: number };

export type SubmissionHistory = {
  id: string;
  at: number;
  actorId: string;
  actorName: string;
  actorRole?: string;
  action: string;
  from?: string;
  to?: string;
  comment?: string;
};

export type Submission = {
  id: string;
  code: string;
  projectId: string;
  subsystemId: string;
  deliverableId?: string;
  companyId?: string;
  title: string;
  type: SubmissionType;
  description?: string;
  content?: string;
  attachments: SubmissionAttachment[];
  version: number;
  status: SubmissionStatus;
  authorId: string;
  authorName: string;
  authorRole?: string;
  createdAt: number;
  updatedAt?: number;
  submittedAt?: number;
  submittedBy?: string;
  submittedByName?: string;
  reviewerId?: string;
  reviewerName?: string;
  reviewedAt?: number;
  baselinedAt?: number;
  baselinedBy?: string;
  baselinedByName?: string;
  dueDate?: string;
  changeOfId?: string;
  supersedesId?: string;
  /** 本次提交在项目工作区的落盘目录（相对工作区：.codex-harness/project/submissions/<stage>/<code>）。 */
  workspacePath?: string;
  supersededById?: string;
  history: SubmissionHistory[];
};

export type MeetingParticipant = { id: string; name: string; companyId?: string; role?: string; attended?: boolean };
export type AgendaItem = {
  id: string;
  title: string;
  presenter?: string;
  notes?: string;
  outcomeType?: "decision" | "action" | "question" | "note";
  outcomeText?: string;
};

export type Meeting = {
  id: string;
  code: string;
  projectId: string;
  title: string;
  type: "regular" | "review" | "kickoff" | "interface" | "other";
  startsAt: string;
  durationMin?: number;
  location?: string;
  status: "planned" | "in_progress" | "minutes_pending" | "published" | "closed";
  organizerId: string;
  organizerName: string;
  participants: MeetingParticipant[];
  agenda: AgendaItem[];
  transcript?: string;
  minutes?: string;
  publishedAt?: number;
  publishedBy?: string;
  createdAt: number;
  updatedAt?: number;
};

export type Decision = {
  id: string;
  code: string;
  projectId: string;
  meetingId?: string;
  title: string;
  text: string;
  rationale?: string;
  impact?: string;
  status: "proposed" | "confirmed" | "superseded" | "deprecated";
  authorId?: string;
  authorName?: string;
  confirmedBy?: string;
  confirmedByName?: string;
  confirmedAt?: number;
  knowledgeId?: string;
  supersedesId?: string;
  supersededById?: string;
  createdAt: number;
  updatedAt?: number;
};

export type ActionItem = {
  id: string;
  code: string;
  projectId: string;
  subsystemId?: string;
  meetingId?: string;
  decisionId?: string;
  submissionId?: string;
  title: string;
  ownerName?: string;
  ownerCompanyId?: string;
  dueDate?: string;
  status: "open" | "in_progress" | "done" | "cancelled";
  priority?: "low" | "normal" | "high";
  note?: string;
  createdBy?: string;
  createdByName?: string;
  createdAt: number;
  updatedAt?: number;
  completedAt?: number;
};

export type Risk = {
  id: string;
  code: string;
  projectId: string;
  subsystemId?: string;
  title: string;
  description?: string;
  severity: "low" | "medium" | "high" | "critical";
  status: "open" | "mitigating" | "closed";
  ownerName?: string;
  dueDate?: string;
  mitigation?: string;
  createdAt: number;
  updatedAt?: number;
};

export type KnowledgeScope = "master" | "vendor" | "interface";
export type KnowledgeAuthority = "proposed" | "confirmed" | "authoritative" | "superseded";

export type KnowledgeEntry = {
  id: string;
  code: string;
  projectId: string;
  scope: KnowledgeScope;
  companyId?: string;
  subsystemId?: string;
  title: string;
  body: string;
  authority: KnowledgeAuthority;
  source?: "manual" | "meeting" | "submission" | "requirement" | "import";
  evidence?: string;
  tags?: string[];
  supersedesId?: string;
  supersededById?: string;
  conflictOf?: string;
  createdBy?: string;
  createdByName?: string;
  createdAt: number;
  updatedAt?: number;
  confirmedBy?: string;
  confirmedByName?: string;
  confirmedAt?: number;
};

export type SyncLog = {
  id: string;
  projectId: string;
  subsystemId?: string;
  at: number;
  actorName?: string;
  direction: "pull" | "push" | "manual" | "both";
  summary: string;
  status: "ok" | "warning" | "error";
  detail?: string;
  trigger?: "manual" | "auto";
};

/** 外部 PM 条目 ↔ 本地对象关联（同一子系统内按 externalId 对账，避免重复建档/覆盖）。 */
export type SyncLink = {
  id: string;
  projectId: string;
  subsystemId: string;
  type: "milestone" | "deliverable" | "risk";
  localId: string;
  externalId: string;
  externalUpdatedAt?: number;
  localFingerprint?: string;
  pushedStatus?: string;
  origin?: "local" | "external";
  lastSyncedAt: number;
};

export type ActivityEntry = {
  id: string;
  projectId: string;
  at: number;
  actorId?: string;
  actorName?: string;
  actorCompanyId?: string;
  type: string;
  entityType?: string;
  entityId?: string;
  summary: string;
};

export type ProjectHubActivity = ActivityEntry;

export type ProjectApiToken = {
  id: string;
  projectId: string;
  label: string;
  /** 令牌 sha256（⛔ 原值只在创建时返回一次，快照永不返回 hash）。 */
  hash: string;
  role: ProjectRoleId;
  companyId?: string;
  /** 管理员授予的接口权限（缺省/旧令牌 = 全部权限）。 */
  scopes?: string[];
  /** 到期时间（毫秒时间戳；缺省 = 永不过期）。 */
  expiresAt?: number;
  note?: string;
  createdBy?: string;
  createdByName?: string;
  createdAt: number;
  lastUsedAt?: number;
  revokedAt?: number;
};
export type PublicProjectToken = Omit<ProjectApiToken, "hash">;

/** 个人项目看板 · 时间线事件（AI / 工具维护：事件归类；append-only 语义 + 可按 id 更正）。 */
export type TimelineEvent = {
  id: string;
  projectId: string;
  /** YYYY-MM-DD（本地日；按天分组的唯一口径）。 */
  day: string;
  at: number;
  developer: string;
  /** feature / fix / refactor / docs / test / chore / review / other。 */
  category: string;
  title: string;
  detail?: string;
  /** 关联线索（提交 hash / 提交编号 / 记录 id 等，可选）。 */
  ref?: string;
  source: "ai" | "tool" | "user";
  createdAt: number;
  updatedAt?: number;
};

/** 个人项目看板 · 每日摘要（developer 省略/空串 = 全天摘要；AI 持续维护）。 */
export type TimelineSummary = {
  id: string;
  projectId: string;
  day: string;
  developer?: string;
  summary: string;
  updatedBy?: string;
  updatedAt: number;
};

/** 个人项目看板 · 审查标记（targetType：commit / event / submission / devRecord）。 */
export type TimelineReviewMark = {
  projectId: string;
  targetType: "commit" | "event" | "submission" | "devRecord";
  targetId: string;
  status: "needs_review" | "reviewed" | "ignored";
  note?: string;
  updatedBy?: string;
  updatedAt: number;
};

/** 开发记录（append-only，只增不改；开发过程中上传到项目主档）。 */
export type DevRecord = {
  id: string;
  projectId: string;
  subsystemId?: string;
  companyId?: string;
  title: string;
  content: string;
  tags: string[];
  /** desktop = 桌面端录入 / api = 接口写入 / team = 外部团队上报。 */
  source: "desktop" | "api" | "team";
  authorId?: string;
  authorName: string;
  createdAt: number;
};

export type ProjectHubStore = {
  version: number;
  updatedAt: number;
  companies: Company[];
  projects: Project[];
  submissions: Submission[];
  meetings: Meeting[];
  decisions: Decision[];
  actions: ActionItem[];
  risks: Risk[];
  knowledge: KnowledgeEntry[];
  syncLogs: SyncLog[];
  syncLinks: SyncLink[];
  apiTokens: ProjectApiToken[];
  /** 开发记录（append-only；只增不改不删）。 */
  devRecords: DevRecord[];
  /** 个人看板时间线：AI / 工具维护的事件（归类）、每日摘要与审查标记（12-30）。 */
  timelineEvents: TimelineEvent[];
  timelineSummaries: TimelineSummary[];
  reviewMarks: TimelineReviewMark[];
  /** 全局开关（默认关闭：开启后才向智能体注入项目上下文/工具、写收件箱审批通知）。 */
  prefs: { enabled: boolean };
  activity: ActivityEntry[];
};

export type HubUserOption = { id: string; username: string; name: string; role?: string };

export type ProjectHubSnapshot = {
  ok: true;
  /** 项目协同总开关（默认关闭，不影响正常对话）。 */
  enabled: boolean;
  actor: HubActor & { isHubAdmin: boolean; mode: string };
  hubMode: "personal" | "team";
  teamMode?: string;
  hubUsers: HubUserOption[];
  storePath: string;
  companies: Company[];
  projects: Project[];
  submissions: Submission[];
  meetings: Meeting[];
  decisions: Decision[];
  actions: ActionItem[];
  risks: Risk[];
  knowledge: KnowledgeEntry[];
  syncLogs: SyncLog[];
  syncLinks: SyncLink[];
  /** 项目 API 令牌（只给可见项目、公开字段；⛔ 不含 hash）。 */
  projectTokens: PublicProjectToken[];
  devRecords: DevRecord[];
  /** 个人看板：AI 维护的时间线事件 / 每日摘要 / 审查标记（按可见项目裁剪）。 */
  timelineEvents: TimelineEvent[];
  timelineSummaries: TimelineSummary[];
  reviewMarks: TimelineReviewMark[];
  activity: ActivityEntry[];
};

export type ProjectApiScope = { id: string; label: string; desc: string };
export type ApiTokenTemplate = { id: string; label: string; scopes: string[] };
export const PROJECT_API_SCOPES: readonly ProjectApiScope[];
export const PROJECT_API_SCOPE_IDS: readonly string[];
export const API_TOKEN_TEMPLATES: readonly ApiTokenTemplate[];
export function normalizeApiScopes(raw: unknown): string[];
export function templateApiScopes(templateId: unknown): string[] | null;
export function actorHasApiScope(actor: { mode?: string; tokenScopes?: string[] } | null | undefined, scope: string): boolean;

export type ProjectAccess = {
  role: ProjectRoleId;
  roleLabel: string;
  group: "client" | "vendor" | "observer";
  membership: ProjectMember | null;
  companyId: string;
  isAdmin: boolean;
  isClient: boolean;
  isVendor: boolean;
  isObserver: boolean;
  canManageProject: boolean;
  canManageMembers: boolean;
  canReview: boolean;
  canBaseline: boolean;
  canManageSchedule: boolean;
  canCreateSubmission: boolean;
  canManageKnowledgeMaster: boolean;
  visibleAllVendorKnowledge: boolean;
  canWriteVendorKnowledge: (companyId: string) => boolean;
};

export const PROJECT_ROLES: readonly ProjectRoleMeta[];
export const PROJECT_ROLE_LABELS: Record<string, string>;
export const PROJECT_STATUS_LABELS: Record<string, string>;
export const SUBSYSTEM_STATUS_LABELS: Record<string, string>;
export const MILESTONE_STATUS_LABELS: Record<string, string>;
export const DELIVERABLE_STATUS_LABELS: Record<string, string>;
export const SUBMISSION_STATUS_LABELS: Record<string, string>;
export const SUBMISSION_STATUS_ORDER: readonly string[];
export const SUBMISSION_TYPE_LABELS: Record<string, string>;
export const SUBMISSION_ACTION_LABELS: Record<string, string>;
export const MEETING_STATUS_LABELS: Record<string, string>;
export const MEETING_TYPE_LABELS: Record<string, string>;
export const DECISION_STATUS_LABELS: Record<string, string>;
export const ACTION_STATUS_LABELS: Record<string, string>;
export const RISK_SEVERITY_LABELS: Record<string, string>;
export const RISK_STATUS_LABELS: Record<string, string>;
export const KNOWLEDGE_SCOPES: readonly KnowledgeScope[];
export const KNOWLEDGE_SCOPE_LABELS: Record<string, string>;
export const KNOWLEDGE_SCOPE_HINTS: Record<string, string>;
export const KNOWLEDGE_AUTHORITY_LABELS: Record<string, string>;
export const SYNC_DIRECTIONS: Record<string, string>;
export const SYNC_STATUS_LABELS: Record<string, string>;
export const SYNC_MODE_LABELS: Record<string, string>;

export function projectRoleMeta(roleId: unknown): ProjectRoleMeta | null;
export function projectMembershipOf(project: Project, actor: HubActor): ProjectMember | null;
export function projectAccessOf(actor: HubActor | null | undefined, project: Project | null | undefined): ProjectAccess | null;
export function visibleProjects(projects: Project[], actor: HubActor): Project[];
export function nextCode(items: Array<{ code?: string }>, prefix: string, width?: number): string;
export function submissionTransitionOf(action: string, submission: Pick<Submission, "status">): { ok: boolean; from: string; to: string; reason?: string };
export function submissionAllowedActions(actor: HubActor, project: Project, submission: Pick<Submission, "status" | "authorId">): string[];
export function meetingTransitionOf(action: string, meeting: Pick<Meeting, "status">): { ok: boolean; from: string; to: string; reason?: string };
export function meetingAllowedActions(actor: HubActor, project: Project, meeting: Pick<Meeting, "status">): string[];
export function decisionAllowedActions(actor: HubActor, project: Project, decision: Pick<Decision, "status">): string[];
export function knowledgeTitleKey(title: unknown): string;
export function knowledgeVisibleTo(actor: HubActor, project: Project | null, entry: KnowledgeEntry): boolean;
export function knowledgeWriteAllowed(actor: HubActor, project: Project, input: { scope?: string; companyId?: string }): { ok: boolean; reason?: string };
export function meetingPublishPlan(meeting: Meeting | null | undefined, decisions: Decision[], actions: ActionItem[]): { confirmDecisionIds: string[]; openActionIds: string[] };
export function projectMetrics(project: Project, submissions: Submission[], actions: ActionItem[], decisions: Decision[], risks: Risk[], meetings: Meeting[], deliverables: Deliverable[]): {
  progressPct: number; deliverableProgress: number; submissionProgress: number; submissionCount: number;
  statusCounts: Record<string, number>; pendingReview: number; baselined: number; returned: number;
  openActions: number; overdueActions: number; doneActions: number; pendingDecisions: number; confirmedDecisions: number;
  openRisks: number; criticalRisks: number; upcomingMeetings: number; minutesPending: number;
};
export function subsystemMatrix(project: Project, submissions: Submission[], actions: ActionItem[], risks: Risk[], deliverables: Deliverable[]): Array<Subsystem & {
  submissionsTotal: number; pendingReview: number; baselined: number; deliverablesTotal: number; acceptedDeliverables: number;
  progressPct: number; openActions: number; openRisks: number; needsAttention: boolean;
}>;
export function filterSubmissions(submissions: Submission[], filters: { status?: string; subsystemId?: string; query?: string }): Submission[];
export function validateProjectInput(input: { name?: unknown; code?: unknown; clientCompanyId?: unknown } | null | undefined): string;
export function validateSubmissionInput(input: { title?: unknown; subsystemId?: unknown } | null | undefined): string;
