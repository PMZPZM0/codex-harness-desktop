/**
 * 项目协同（project-hub）纯规则层：角色/权限、状态机、编号、看板指标、记忆作用域可见性。
 *
 * 借鉴开源项目的数据模型（不是照搬代码）：
 *   · OpenProject：统一 work package + 按角色/类型的工作流状态转移 + Meetings 议程 outcomes；
 *   · Plane：统一 work item + 看板/列表/时间线多视图；
 *   · Leantime：公司角色与项目角色分离、项目级可见开关；
 *   · Doorstop / StrictDoc：可追溯条目（每条带归属/关联）；
 *   · ADR 决策登记册：只增不改、supersedes 链、权威等级。
 *
 * ⛔ 纯函数（不碰 fs / electron / React）—— 渲染层与主进程共用同一份判定；主进程永远再校验一次。
 * ⛔ 角色是「在项目里」的权限，不来自登录账号的 admin/user（Hub admin 仅作为系统管理员兜底）。
 */
export const PROJECT_ROLES = Object.freeze([
  { id: "client_pm", label: "甲方项目负责人", group: "client", hint: "管项目/成员/子系统/里程碑；可评审、通过、纳入基线；管甲方主档与接口记忆" },
  { id: "client_reviewer", label: "甲方评审人", group: "client", hint: "可查看全部厂家交付、评审提交（通过/退回/审核中），不能管项目基础配置" },
  { id: "vendor_pm", label: "厂家项目经理", group: "vendor", hint: "管本厂家子系统/交付物/成员；可提交、起草会议与厂家私有记忆" },
  { id: "vendor_member", label: "厂家成员", group: "vendor", hint: "提交本厂家交付物、维护本厂家私有记忆、参与会议" },
  { id: "observer", label: "观察员（只读）", group: "observer", hint: "可查看项目主档、接口区与自身可见范围，不能写入" },
]);

export const PROJECT_ROLE_LABELS = Object.freeze(Object.fromEntries(PROJECT_ROLES.map((r) => [r.id, r.label])));

export const PROJECT_STATUS_LABELS = Object.freeze({ active: "进行中", on_hold: "暂停", closed: "已关闭" });
export const SUBSYSTEM_STATUS_LABELS = Object.freeze({ planned: "未启动", in_progress: "实施中", delivered: "已交付", accepted: "已验收", blocked: "受阻" });
export const MILESTONE_STATUS_LABELS = Object.freeze({ planned: "计划中", in_progress: "进行中", done: "已完成", blocked: "延期/受阻" });
export const DELIVERABLE_STATUS_LABELS = Object.freeze({ planned: "未开始", in_progress: "进行中", submitted: "已提交", accepted: "已验收", rejected: "已退回" });
export const SUBMISSION_STATUS_LABELS = Object.freeze({ draft: "草稿", submitted: "待审核", reviewing: "审核中", approved: "已通过", returned: "已退回", baselined: "已入基线" });
export const SUBMISSION_STATUS_ORDER = Object.freeze(["draft", "submitted", "reviewing", "approved", "returned", "baselined"]);
export const SUBMISSION_TYPE_LABELS = Object.freeze({ requirement: "需求应答", design: "设计方案", deliverable: "交付物", report: "测试/验收报告", issue: "问题与整改", change: "变更申请" });
export const SUBMISSION_ACTION_LABELS = Object.freeze({
  create: "创建草稿", edit: "修改草稿", submit: "提交审核", start_review: "开始审核", approve: "审核通过", return: "退回修改",
  resubmit: "修改并重提", baseline: "纳入基线", change: "发起变更", delete: "删除",
});
export const MEETING_STATUS_LABELS = Object.freeze({ planned: "待召开", in_progress: "进行中", minutes_pending: "纪要待确认", published: "纪要已发布", closed: "已归档" });
export const MEETING_TYPE_LABELS = Object.freeze({ regular: "多方例会", review: "评审会", kickoff: "启动会", interface: "接口协调会", other: "其他" });
export const DECISION_STATUS_LABELS = Object.freeze({ proposed: "待确认", confirmed: "已确认", superseded: "已被替代", deprecated: "已废止" });
export const ACTION_STATUS_LABELS = Object.freeze({ open: "待办", in_progress: "进行中", done: "已完成", cancelled: "已取消" });
export const RISK_SEVERITY_LABELS = Object.freeze({ low: "低", medium: "中", high: "高", critical: "严重" });
export const RISK_STATUS_LABELS = Object.freeze({ open: "待处理", mitigating: "化解中", closed: "已关闭" });
export const KNOWLEDGE_SCOPES = Object.freeze(["master", "vendor", "interface"]);
export const KNOWLEDGE_SCOPE_LABELS = Object.freeze({ master: "甲方主档", vendor: "厂家私有", interface: "接口共享区" });
export const KNOWLEDGE_SCOPE_HINTS = Object.freeze({
  master: "甲方项目主档：基线、决议、统一口径；厂家只读，只有甲方负责人确认才写入",
  vendor: "厂家/子系统私有记忆：只有本厂家可见，别家与甲方普通成员读不到",
  interface: "跨厂家接口约定：涉及多方可见，改动需甲方确认，不覆盖只追加/取代",
});
export const KNOWLEDGE_AUTHORITY_LABELS = Object.freeze({ proposed: "建议/待确认", confirmed: "已确认", authoritative: "权威口径", superseded: "已被替代" });
export const SYNC_DIRECTIONS = Object.freeze({ both: "双向同步", pull: "拉取", push: "推送", manual: "人工对账" });
export const SYNC_STATUS_LABELS = Object.freeze({ ok: "正常", warning: "有差异", error: "失败" });
export const SYNC_MODE_LABELS = Object.freeze({ manual: "人工对账", api: "API 连接器", import: "文件导入" });

/** 角色元数据；未知角色回 undefined（调用方按无权限处理）。 */
export function projectRoleMeta(roleId) {
  return PROJECT_ROLES.find((entry) => entry.id === String(roleId ?? "")) ?? null;
}

/** 当前登录者在该项目里的成员记录（按 userId 匹配；无成员记录返回 null）。 */
export function projectMembershipOf(project, actor) {
  const uid = String(actor?.id ?? "").trim();
  if (!uid || !project || !Array.isArray(project.members)) return null;
  return project.members.find((m) => String(m?.userId ?? "").trim() === uid) ?? null;
}

/**
 * 计算某人在某项目里的可用权限（核心 RBAC 唯一判定）。
 * 返回 null = 不是项目成员且不是系统管理员 ⇒ 项目不可见。
 */
export function projectAccessOf(actor, project) {
  if (!actor || !project) return null;
  /* 项目 API 令牌（容器 / 远程智能体）：只在其绑定的项目上按令牌角色生效，不算系统管理员。 */
  const tokenRole = String(actor.projectRole ?? "").trim();
  if (tokenRole) {
    if (String(actor.projectId ?? "").trim() && String(actor.projectId) !== String(project.id ?? "")) return null;
    const tokenMeta = projectRoleMeta(tokenRole);
    if (!tokenMeta) return null;
    const fakeMembership = { id: `token:${String(actor.id ?? "")}`, userId: "", name: String(actor.name ?? "项目令牌"), companyId: String(actor.companyId ?? ""), role: tokenRole };
    return buildAccess(tokenRole, fakeMembership, project, false);
  }
  const isAdmin = Boolean(actor.isHubAdmin);
  const membership = projectMembershipOf(project, actor);
  const roleId = String(membership?.role ?? (isAdmin ? "client_pm" : "")).trim();
  if (!roleId) return null;
  return buildAccess(roleId, membership, project, isAdmin);
}

function buildAccess(roleId, membership, project, isAdmin) {
  const meta = projectRoleMeta(roleId);
  if (!meta) return null;
  const isClient = meta.group === "client" || isAdmin;
  const isVendor = meta.group === "vendor";
  const companyId = String(membership?.companyId ?? (isAdmin ? project.clientCompanyId ?? "" : "")).trim();
  return {
    role: roleId,
    roleLabel: meta.label,
    group: meta.group,
    membership,
    companyId,
    isAdmin,
    isClient,
    isVendor,
    isObserver: meta.group === "observer",
    canManageProject: isAdmin || roleId === "client_pm",
    canManageMembers: isAdmin || roleId === "client_pm",
    canReview: isAdmin || roleId === "client_pm" || roleId === "client_reviewer",
    canBaseline: isAdmin || roleId === "client_pm",
    canManageSchedule: isAdmin || roleId === "client_pm" || roleId === "vendor_pm",
    canCreateSubmission: meta.group !== "observer",
    canManageKnowledgeMaster: isAdmin || roleId === "client_pm",
    visibleAllVendorKnowledge: isAdmin || isClient,
    canWriteVendorKnowledge: (companyIdToCheck) => isAdmin || (isVendor && companyIdToCheck && companyIdToCheck === companyIdOfMembership(membership)),
  };
}

function companyIdOfMembership(membership) {
  return String(membership?.companyId ?? "").trim();
}

/** 项目列表按可见性过滤（管理员可见全部；普通用户仅见自己参与的项目）。 */
export function visibleProjects(projects, actor) {
  return (Array.isArray(projects) ? projects : []).filter((project) => Boolean(projectAccessOf(actor, project)));
}

/** 生成项目内流水号：前缀-001（按已有最大号+1；删过也不回退）。 */
export function nextCode(items, prefix, width = 3) {
  const head = `${String(prefix ?? "").toUpperCase()}-`;
  let max = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const code = String(item?.code ?? "").toUpperCase();
    if (!code.startsWith(head)) continue;
    const n = Number(code.slice(head.length));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${head}${String(max + 1).padStart(width, "0")}`;
}

/** 提交状态机的合法转移（权限校验在 submissionAllowedActions 里；这里只管状态图）。 */
const SUBMISSION_TRANSITIONS = Object.freeze({
  submit: { from: ["draft"], to: "submitted" },
  start_review: { from: ["submitted"], to: "reviewing" },
  approve: { from: ["submitted", "reviewing"], to: "approved" },
  return: { from: ["submitted", "reviewing"], to: "returned" },
  resubmit: { from: ["returned"], to: "submitted" },
  baseline: { from: ["approved"], to: "baselined" },
});

/** 校验提交状态转移是否合法；返回 { ok, from, to, reason? }。 */
export function submissionTransitionOf(action, submission) {
  const rule = SUBMISSION_TRANSITIONS[String(action ?? "")];
  const from = String(submission?.status ?? "");
  if (!rule) return { ok: false, from, to: from, reason: "不支持的操作" };
  if (!rule.from.includes(from)) {
    return { ok: false, from, to: from, reason: `状态「${SUBMISSION_STATUS_LABELS[from] ?? from}」不能执行「${SUBMISSION_ACTION_LABELS[action] ?? action}」` };
  }
  return { ok: true, from, to: rule.to };
}

/**
 * 某人在某条提交上能做的动作（前后端共用；⛔ 前端只用来显隐按钮，主进程必须再判一次）。
 * 返回动作名数组，属于 SUBMISSION_ACTION_LABELS 的键。
 */
export function submissionAllowedActions(actor, project, submission) {
  const access = projectAccessOf(actor, project);
  if (!access || !submission) return [];
  const actorId = String(actor?.id ?? "");
  const isAuthor = actorId && actorId === String(submission.authorId ?? "");
  const canManage = access.canManageProject;
  const status = String(submission.status ?? "");
  const out = [];
  if ((status === "draft" || status === "returned") && (isAuthor || canManage)) out.push("edit");
  if (status === "draft" && (isAuthor || canManage)) out.push("submit");
  if (status === "submitted" && access.canReview) out.push("start_review");
  if ((status === "submitted" || status === "reviewing") && access.canReview) out.push("approve", "return");
  if (status === "returned" && (isAuthor || canManage)) out.push("resubmit");
  if (status === "approved" && access.canBaseline) out.push("baseline");
  if (status === "baselined" && (isAuthor || canManage)) out.push("change");
  if ((status === "draft" || status === "returned") && (isAuthor || canManage)) out.push("delete");
  return out;
}

/** 会议动作的合法状态图（start/finish/publish/close）。 */
const MEETING_TRANSITIONS = Object.freeze({
  start: { from: ["planned"], to: "in_progress" },
  finish: { from: ["in_progress"], to: "minutes_pending" },
  publish: { from: ["minutes_pending"], to: "published" },
  close: { from: ["published"], to: "closed" },
  reopen: { from: ["minutes_pending", "published", "closed"], to: "in_progress" },
});

/** 校验会议状态转移；返回 { ok, from, to, reason? }。 */
export function meetingTransitionOf(action, meeting) {
  const rule = MEETING_TRANSITIONS[String(action ?? "")];
  const from = String(meeting?.status ?? "");
  if (!rule) return { ok: false, from, to: from, reason: "不支持的会议操作" };
  if (!rule.from.includes(from)) return { ok: false, from, to: from, reason: `会议状态「${MEETING_STATUS_LABELS[from] ?? from}」不能执行该操作` };
  return { ok: true, from, to: rule.to };
}

/** 某人在某场会议上可执行的动作（发起/结束/确认纪要/归档；确认纪要与归档仅甲方负责人）。 */
export function meetingAllowedActions(actor, project, meeting) {
  const access = projectAccessOf(actor, project);
  if (!access || !meeting) return [];
  const status = String(meeting.status ?? "");
  const out = [];
  const canEditSchedule = access.canManageSchedule;
  if (status === "planned" && canEditSchedule) out.push("start");
  if (status === "in_progress" && canEditSchedule) out.push("finish");
  if (status === "minutes_pending" && access.canManageKnowledgeMaster) out.push("publish");
  if (status === "published" && access.canManageKnowledgeMaster) out.push("close");
  if (status === "closed" && access.canManageKnowledgeMaster) out.push("reopen");
  return out;
}

/** 某人在某条决议上可执行的动作（确认/替代/废止仅甲方负责人）。 */
export function decisionAllowedActions(actor, project, decision) {
  const access = projectAccessOf(actor, project);
  if (!access || !decision) return [];
  const status = String(decision.status ?? "");
  const out = [];
  if (status === "proposed" && access.canManageKnowledgeMaster) out.push("confirm");
  if ((status === "proposed" || status === "confirmed") && access.canManageKnowledgeMaster) out.push("supersede", "deprecate");
  return out;
}

/** 知识条目的标题归一键（用于同域同名冲突检测）：忽略空白与标点、转小写。 */
export function knowledgeTitleKey(title) {
  return String(title ?? "")
    .replace(/\s+/g, "")
    .replace(/[，。、；：！？,.;:!?"'“”‘’（）()【】[\]—…·]/g, "")
    .toLowerCase()
    .slice(0, 120);
}

/**
 * 某条知识对当前用户是否可见（列表过滤与读取的唯一口径）。
 * 甲方成员/系统管理员可见全部；厂家成员只读 master/interface + 本公司 vendor；观察员只读 master/interface。
 */
export function knowledgeVisibleTo(actor, project, entry) {
  const access = projectAccessOf(actor, project);
  if (!access || !entry || String(entry.projectId ?? "") !== String(project?.id ?? "")) return false;
  const scope = String(entry.scope ?? "");
  if (scope === "master" || scope === "interface") return true;
  if (scope !== "vendor") return false;
  if (access.visibleAllVendorKnowledge) return true;
  return Boolean(access.companyId) && String(entry.companyId ?? "") === access.companyId;
}

/** 某人在某知识作用域上能否新建/修改（vendor 仅本厂家；master/interface 仅甲方负责人/管理员）。 */
export function knowledgeWriteAllowed(actor, project, input) {
  const access = projectAccessOf(actor, project);
  if (!access) return { ok: false, reason: "无权访问该项目" };
  const scope = String(input?.scope ?? "master");
  if (scope === "master" || scope === "interface") {
    if (!access.canManageKnowledgeMaster) return { ok: false, reason: "甲方主档与接口共享区只有甲方项目负责人可以确认/写入" };
    return { ok: true };
  }
  if (scope === "vendor") {
    if (!access.canWriteVendorKnowledge(String(input?.companyId ?? ""))) {
      return { ok: false, reason: "厂家私有记忆只能由本厂家成员写入" };
    }
    return { ok: true };
  }
  return { ok: false, reason: "未知的记忆作用域" };
}

/** 会议纪要发布时：把会上提出的决议与待办转成可确认的状态（纯函数：只给建议，不写盘）。 */
export function meetingPublishPlan(meeting, decisions, actions) {
  const mid = String(meeting?.id ?? "");
  const pendingDecisions = (Array.isArray(decisions) ? decisions : [])
    .filter((d) => String(d?.meetingId ?? "") === mid && String(d?.status ?? "") === "proposed")
    .map((d) => String(d.id));
  const openActions = (Array.isArray(actions) ? actions : [])
    .filter((a) => String(a?.meetingId ?? "") === mid && ["open", "in_progress"].includes(String(a?.status ?? "")))
    .map((a) => String(a.id));
  return { confirmDecisionIds: pendingDecisions, openActionIds: openActions };
}

/** 项目健康度指标（总览仪表盘与复盘共用一份算术；⛔ 不用假值）。 */
export function projectMetrics(project, submissions, actions, decisions, risks, meetings, deliverables) {
  const pid = String(project?.id ?? "");
  const subs = (Array.isArray(submissions) ? submissions : []).filter((s) => String(s?.projectId ?? "") === pid);
  const acts = (Array.isArray(actions) ? actions : []).filter((a) => String(a?.projectId ?? "") === pid);
  const decs = (Array.isArray(decisions) ? decisions : []).filter((d) => String(d?.projectId ?? "") === pid);
  const rsks = (Array.isArray(risks) ? risks : []).filter((r) => String(r?.projectId ?? "") === pid);
  const meets = (Array.isArray(meetings) ? meetings : []).filter((m) => String(m?.projectId ?? "") === pid);
  const dels = (Array.isArray(deliverables) ? deliverables : []).filter((d) => String(d?.projectId ?? "") === pid);
  const statusCounts = Object.fromEntries(SUBMISSION_STATUS_ORDER.map((s) => [s, 0]));
  for (const sub of subs) {
    const st = String(sub?.status ?? "draft");
    if (st in statusCounts) statusCounts[st] += 1;
  }
  const now = Date.now();
  const overdueActions = acts.filter((a) => ["open", "in_progress"].includes(String(a?.status ?? "")) && a?.dueDate && new Date(a.dueDate).getTime() < now);
  const openRisks = rsks.filter((r) => String(r?.status ?? "") !== "closed");
  const pendingDecisions = decs.filter((d) => String(d?.status ?? "") === "proposed");
  const deliverableDone = dels.filter((d) => String(d?.status ?? "") === "accepted").length;
  const deliverableProgress = dels.length ? Math.round((dels.reduce((sum, d) => sum + deliverableWeight(d?.status), 0) / dels.length) * 100) : 0;
  const submissionProgress = subs.length
    ? Math.round((subs.reduce((sum, s) => sum + submissionWeight(s?.status), 0) / subs.length) * 100) : 0;
  const progressPct = Math.round((deliverableProgress * 0.6) + (submissionProgress * 0.4));
  return {
    progressPct,
    deliverableProgress,
    submissionProgress,
    submissionCount: subs.length,
    statusCounts,
    pendingReview: (statusCounts.submitted + statusCounts.reviewing),
    baselined: statusCounts.baselined,
    returned: statusCounts.returned,
    openActions: acts.filter((a) => ["open", "in_progress"].includes(String(a?.status ?? ""))).length,
    overdueActions: overdueActions.length,
    doneActions: acts.filter((a) => String(a?.status ?? "") === "done").length,
    pendingDecisions: pendingDecisions.length,
    confirmedDecisions: decs.filter((d) => String(d?.status ?? "") === "confirmed").length,
    openRisks: openRisks.length,
    criticalRisks: rsks.filter((r) => String(r?.status ?? "") !== "closed" && ["high", "critical"].includes(String(r?.severity ?? ""))).length,
    upcomingMeetings: meets.filter((m) => ["planned", "in_progress"].includes(String(m?.status ?? ""))).length,
    minutesPending: meets.filter((m) => String(m?.status ?? "") === "minutes_pending").length,
  };
}

function deliverableWeight(status) {
  switch (String(status ?? "")) {
    case "accepted": return 1;
    case "submitted": return 0.65;
    case "in_progress": return 0.35;
    case "rejected": return 0.2;
    default: return 0;
  }
}

function submissionWeight(status) {
  switch (String(status ?? "")) {
    case "baselined": return 1;
    case "approved": return 0.85;
    case "reviewing": return 0.6;
    case "submitted": return 0.45;
    case "returned": return 0.2;
    default: return 0.05;
  }
}

/** 子系统交付矩阵行：清单进度、待审/已入基线提交、开放的待办与风险。 */
export function subsystemMatrix(project, submissions, actions, risks, deliverables) {
  const subsystems = Array.isArray(project?.subsystems) ? project.subsystems : [];
  const pid = String(project?.id ?? "");
  return subsystems.map((sys) => {
    const sid = String(sys?.id ?? "");
    const subs = (Array.isArray(submissions) ? submissions : []).filter((s) => String(s?.projectId ?? "") === pid && String(s?.subsystemId ?? "") === sid);
    const dels = (Array.isArray(deliverables) ? deliverables : []).filter((d) => String(d?.projectId ?? "") === pid && String(d?.subsystemId ?? "") === sid);
    const acts = (Array.isArray(actions) ? actions : []).filter((a) => String(a?.projectId ?? "") === pid && String(a?.subsystemId ?? "") === sid);
    const rsks = (Array.isArray(risks) ? risks : []).filter((r) => String(r?.projectId ?? "") === pid && String(r?.subsystemId ?? "") === sid);
    const acceptedDeliverables = dels.filter((d) => String(d?.status ?? "") === "accepted").length;
    const pct = dels.length ? Math.round((dels.reduce((n, d) => n + deliverableWeight(d?.status), 0) / dels.length) * 100) : 0;
    const openSubs = subs.filter((s) => ["draft", "submitted", "reviewing", "returned"].includes(String(s?.status ?? "")));
    return {
      ...sys,
      submissionsTotal: subs.length,
      pendingReview: subs.filter((s) => ["submitted", "reviewing"].includes(String(s?.status ?? ""))).length,
      baselined: subs.filter((s) => String(s?.status ?? "") === "baselined").length,
      deliverablesTotal: dels.length,
      acceptedDeliverables,
      progressPct: pct,
      openActions: acts.filter((a) => ["open", "in_progress"].includes(String(a?.status ?? ""))).length,
      openRisks: rsks.filter((r) => String(r?.status ?? "") !== "closed").length,
      needsAttention: openSubs.some((s) => String(s?.status ?? "") === "returned") || rsks.some((r) => String(r?.status ?? "") !== "closed" && ["high", "critical"].includes(String(r?.severity ?? ""))),
    };
  });
}

/** 看板/列表筛选提交（纯函数：状态 + 子系统 + 关键词）。 */
export function filterSubmissions(submissions, filters) {
  const status = String(filters?.status ?? "");
  const subsystemId = String(filters?.subsystemId ?? "");
  const q = String(filters?.query ?? "").trim().toLowerCase();
  return (Array.isArray(submissions) ? submissions : []).filter((s) => {
    if (status && String(s?.status ?? "") !== status) return false;
    if (subsystemId && String(s?.subsystemId ?? "") !== subsystemId) return false;
    if (!q) return true;
    return [s?.code, s?.title, s?.authorName, s?.description, s?.companyId].some((v) => String(v ?? "").toLowerCase().includes(q));
  });
}

/** 校验项目基本输入的必填项；返回可读错误（空串 = 通过）。 */
export function validateProjectInput(input) {
  if (!String(input?.name ?? "").trim()) return "项目名称不能为空";
  if (!String(input?.code ?? "").trim()) return "项目编号不能为空";
  if (!String(input?.clientCompanyId ?? "").trim()) return "请选择甲方单位";
  return "";
}

/** 提交内容必填校验（草稿也要有标题；正文可后补）。 */
export function validateSubmissionInput(input) {
  if (!String(input?.title ?? "").trim()) return "提交标题不能为空";
  if (!String(input?.subsystemId ?? "").trim()) return "请选择所属子系统/厂家";
  return "";
}

/* ── 项目 API 令牌权限（12-29 团队协作改造）：管理员生成接口、管理员决定权限 ── */

/** 项目 API 可授予的接口权限目录（粗粒度：项目/读写/基线；管理员按令牌勾选或选模板）。 */
export const PROJECT_API_SCOPES = Object.freeze([
  { id: "project.read", label: "读取项目状态与上下文", desc: "读取项目快照、主档、扩展点、交付物与记忆（按角色与厂家裁剪）" },
  { id: "submission.write", label: "提交与评审", desc: "新建/修改提交、送审、评审通过/退回/入基线；维护计划、会议、风险、待办" },
  { id: "record.read", label: "查看开发记录", desc: "读取 append-only 开发记录" },
  { id: "record.write", label: "上传开发记录", desc: "追加开发记录（只增不改）" },
  { id: "memory.write", label: "写入项目记忆", desc: "写入/确认/设权威/取代/废止项目记忆条目" },
  { id: "baseline.read", label: "下载项目主体基线", desc: "导出项目主体基线包与 manifest" },
]);

/** 全部权限 id（顺序即目录顺序）。 */
export const PROJECT_API_SCOPE_IDS = Object.freeze(PROJECT_API_SCOPES.map((s) => s.id));

/** 令牌权限角色模板（管理员建令牌时选一套，可再微调勾选）。 */
export const API_TOKEN_TEMPLATES = Object.freeze([
  { id: "readonly", label: "只读（问答 / 检索）", scopes: ["project.read", "record.read"] },
  { id: "ai_extension", label: "AI 拓展助手", scopes: ["project.read", "record.read", "record.write", "submission.write", "memory.write"] },
  { id: "external_team", label: "外部团队（下载基线 + 提交 + 记录）", scopes: ["project.read", "submission.write", "record.read", "record.write", "memory.write", "baseline.read"] },
  { id: "full", label: "全部权限", scopes: [...PROJECT_API_SCOPE_IDS] },
]);

/** 归一权限列表：缺省/非数组 = 全部权限（向后兼容旧令牌）；只保留目录内 id 并按目录顺序去重。 */
export function normalizeApiScopes(raw) {
  if (!Array.isArray(raw)) return [...PROJECT_API_SCOPE_IDS];
  const set = new Set(raw.map((item) => String(item ?? "").trim()).filter(Boolean));
  return PROJECT_API_SCOPE_IDS.filter((id) => set.has(id));
}

/** 按模板 id 取权限列表（未知模板返回 null）。 */
export function templateApiScopes(templateId) {
  const hit = API_TOKEN_TEMPLATES.find((t) => t.id === String(templateId ?? "").trim());
  return hit ? [...hit.scopes] : null;
}

/** 判断权限令牌 actor 是否拥有某接口权限（非令牌 actor 恒 true：会话身份走角色 RBAC；令牌缺 scopes 一律无权限 = fail-closed）。 */
export function actorHasApiScope(actor, scope) {
  if (!actor || actor.mode !== "token") return true;
  const scopes = Array.isArray(actor.tokenScopes) ? actor.tokenScopes : [];
  return scopes.includes(String(scope ?? ""));
}
