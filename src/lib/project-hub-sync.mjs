/**
 * 项目协同 · 外部厂家 PM 系统同步纯规则（12-29）。
 *
 * 目标：把厂家自己的 PM 系统（Jira / 自建 / 禅道经桥接等）与甲方项目主档做**自动双向同步**。
 * 所有权是硬规则（避免双方互改互相覆盖）：
 *   · 里程碑：甲方主档权威（只推不拉，本地字段不被外部覆盖）；
 *   · 交付物：本地权威 = 名称 / 验收标准；外部权威 = 执行状态 / 截止日期 / 负责人 / 备注；
 *     甲方验收结论（accepted / rejected）作为本地决定优先回写到厂家系统；
 *   · 风险：外部权威 = 标题 / 严重程度 / 状态；本地权威 = 描述 / 缓解措施。
 * 冲突：同一条目在两次同步之间本地与外部都改过 ⇒ 标记冲突（写日志/动态），按上面的所有权逐字段合并，
 * 而不是静默整条覆盖。外部删除 ⇒ 解除关联；本地创建的条目若已无提交引用则一并删除，否则保留本地并提示。
 *
 * ⛔ 纯函数（不碰 fs / 网络 / electron）：主进程同步引擎与渲染层共用；主进程仍在校验与落盘时兜底。
 * ⛔ 适配器协议文档见 docs/PM-BRIDGE-PROTOCOL.md。
 */
import { nextCode } from "./project-hub.mjs";

export const PM_ADAPTERS = Object.freeze([
  { id: "bridge", label: "标准桥接协议（Bridge）", hint: "厂家侧提供 3 个 JSON 接口（ping / items 拉取 / items 推送），任何 PM 系统都能对接" },
  { id: "jira", label: "Jira（Cloud / 数据中心）", hint: "Jira REST API v2：Issue ↔ 交付物/风险；Basic（邮箱+API Token）或 Bearer（PAT）" },
]);
export const PM_ADAPTER_LABELS = Object.freeze(Object.fromEntries(PM_ADAPTERS.map((a) => [a.id, a.label])));
export const PM_DIRECTIONS = Object.freeze({
  both: "双向同步（拉取 + 推送）",
  pull: "仅拉取（厂家系统 → 甲方主档）",
  push: "仅推送（甲方主档 → 厂家系统）",
});
export const PM_SYNC_LIMITS = Object.freeze({ intervalMin: 15, minIntervalMin: 5, maxIntervalMin: 1440, maxItemsPerRun: 400 });

/** 字段所有权（界面与文档共用同一份说明，⛔ 别在 UI 另写一套）。 */
export const PM_FIELD_OWNERSHIP = Object.freeze([
  { object: "里程碑", local: "名称 / 截止日期 / 状态（甲方主档权威）", external: "不覆盖本地（只接收本地推送）" },
  { object: "交付物", local: "名称 / 验收标准；甲方验收结论（通过/退回）优先回写", external: "执行状态 / 截止日期 / 负责人 / 备注" },
  { object: "风险", local: "描述 / 缓解措施", external: "标题 / 严重程度 / 状态（来自外部缺陷单）" },
]);

const str = (value) => String(value ?? "").trim();
const clampNum = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
};

/** 缺省 id 生成器（纯函数环境/测试用；主进程会注入 randomUUID 版本）。 */
function defaultId(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

/** 统一外部传入 URL：去尾部斜杠；只接受 http/https（其余返回空串）。 */
export function normalizePmUrl(raw) {
  const text = str(raw).replace(/\/+$/, "");
  if (!text) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return text.slice(0, 400);
  } catch {
    return "";
  }
}

/**
 * 归一子系统 externalPm 配置（保存路径与同步引擎共用）。
 * ⛔ 只保留配置字段；`hasToken` 等快照派生字段不进库；last* 运行状态只从 existing 继承（不信入参）。
 */
export function normalizePmConfig(raw, existing) {
  const input = raw && typeof raw === "object" ? raw : {};
  const prev = existing && typeof existing === "object" ? existing : {};
  const has = (key) => Object.prototype.hasOwnProperty.call(input, key);
  const pick = (key, fallback) => (has(key) ? input[key] : fallback);
  const adapterRaw = str(pick("adapter", prev.adapter));
  const adapter = PM_ADAPTERS.some((a) => a.id === adapterRaw) ? adapterRaw : "";
  const directionRaw = str(pick("direction", prev.direction));
  const direction = ["both", "pull", "push"].includes(directionRaw) ? directionRaw : "both";
  const url = has("url") || has("adapter") ? normalizePmUrl(pick("url", prev.url)) : normalizePmUrl(prev.url);
  const syncModeRaw = str(pick("syncMode", prev.syncMode));
  const syncMode = adapter ? "api" : (["manual", "api", "import"].includes(syncModeRaw) ? syncModeRaw : "manual");
  const out = {
    systemName: str(pick("systemName", prev.systemName)).slice(0, 80),
    url,
    externalProjectId: str(pick("externalProjectId", prev.externalProjectId)).slice(0, 120),
    syncMode,
    note: str(pick("note", prev.note)).slice(0, 1000),
    ...(adapter ? { adapter } : {}),
    ...(adapter ? { direction } : {}),
    ...(adapter ? { autoSync: Boolean(pick("autoSync", prev.autoSync)) } : {}),
    ...(adapter ? { intervalMin: clampNum(pick("intervalMin", prev.intervalMin), PM_SYNC_LIMITS.minIntervalMin, PM_SYNC_LIMITS.maxIntervalMin, PM_SYNC_LIMITS.intervalMin) } : {}),
    ...(str(pick("username", prev.username)) ? { username: str(pick("username", prev.username)).slice(0, 120) } : {}),
    ...(Number(prev.lastSyncAt) > 0 ? { lastSyncAt: Number(prev.lastSyncAt) } : {}),
    ...(Number(prev.lastAttemptAt) > 0 ? { lastAttemptAt: Number(prev.lastAttemptAt) } : {}),
    ...(Number(prev.lastPullAt) > 0 ? { lastPullAt: Number(prev.lastPullAt) } : {}),
    ...(Number(prev.lastPushAt) > 0 ? { lastPushAt: Number(prev.lastPushAt) } : {}),
    ...(prev.lastSyncStatus ? { lastSyncStatus: prev.lastSyncStatus } : {}),
    ...(prev.lastSyncError ? { lastSyncError: String(prev.lastSyncError).slice(0, 300) } : {}),
    ...(prev.lastSummary ? { lastSummary: String(prev.lastSummary).slice(0, 200) } : {}),
    ...(prev.syncLeaseOwner && Number(prev.syncLeaseUntil) > 0 ? { syncLeaseOwner: String(prev.syncLeaseOwner), syncLeaseUntil: Number(prev.syncLeaseUntil) } : {}),
  };
  return out;
}

/** 连接器配置是否具备运行条件；返回 { ok, reason }（缺失项逐条写清楚）。 */
export function pmConnectorReady(externalPm, hasToken) {
  const pm = externalPm && typeof externalPm === "object" ? externalPm : {};
  if (!pm.adapter) return { ok: false, reason: "未选择连接器协议" };
  if (!PM_ADAPTERS.some((a) => a.id === pm.adapter)) return { ok: false, reason: "不支持的连接器协议" };
  if (!normalizePmUrl(pm.url)) return { ok: false, reason: "系统地址缺失或不是 http/https 地址" };
  if (!str(pm.externalProjectId)) {
    return { ok: false, reason: pm.adapter === "jira" ? "缺少 Jira 项目 Key（如 PROJ）" : "缺少外部项目编号" };
  }
  if (pm.adapter === "jira" && !hasToken) return { ok: false, reason: "Jira 连接器需要访问令牌（API Token 或 PAT）" };
  return { ok: true, reason: "" };
}

/* ── 状态 / 严重程度映射（双向） ─────────────────────────────────────────── */

const DELIVERABLE_KEYWORDS = [
  ["accepted", ["accepted", "done", "completed", "complete", "closed", "resolved", "released", "已验收", "已通过", "已完成", "完成", "已关闭"]],
  ["rejected", ["rejected", "returned", "reopen", "reopened", "退回", "已退回", "打回", "驳回"]],
  ["submitted", ["submitted", "in review", "reviewing", "review", "testing", "qa", "待审核", "审核中", "评审中", "已提交", "提测"]],
  ["in_progress", ["in progress", "doing", "developing", "active", "started", "进行中", "开发中", "处理中", "实施中"]],
  ["planned", ["planned", "to do", "todo", "open", "new", "backlog", "未开始", "计划", "待办", "待开发"]],
];

/** 外部状态文本 → 本地交付物状态（先精确再包含；带否定词「未」的不按正向词命中）。 */
export function mapExternalDeliverableStatus(rawStatus, category) {
  const raw = str(typeof rawStatus === "object" && rawStatus ? (rawStatus.name ?? rawStatus.value ?? "") : rawStatus).toLowerCase();
  const cat = str(typeof category === "object" && category ? (category.key ?? category.name ?? "") : category).toLowerCase();
  for (const [status, words] of DELIVERABLE_KEYWORDS) {
    if (words.some((w) => raw === w)) return status;
  }
  if (!/未|not|un/.test(raw)) {
    for (const [status, words] of DELIVERABLE_KEYWORDS) {
      if (words.some((w) => raw.includes(w))) return status;
    }
  }
  if (cat === "done") return "accepted";
  if (cat === "new") return "planned";
  if (cat === "indeterminate") return "in_progress";
  return "in_progress";
}

/** 外部状态文本 → 本地风险状态。 */
export function mapExternalRiskStatus(rawStatus) {
  const raw = str(typeof rawStatus === "object" && rawStatus ? (rawStatus.name ?? rawStatus.value ?? "") : rawStatus).toLowerCase();
  if (!raw) return "open";
  if (/closed|done|resolved|关闭|已关闭|已解决|完成/.test(raw) && !/未|not/.test(raw)) return "closed";
  if (/mitigating|in progress|doing|处理中|化解中|进行中|解决中/.test(raw)) return "mitigating";
  return "open";
}

/** 外部优先级/严重程度文本 → 本地风险等级。 */
export function mapExternalSeverity(raw) {
  const text = str(raw).toLowerCase();
  if (!text) return "medium";
  if (/critical|blocker|highest|紧急|致命|最高|严重|p0|p1/.test(text)) return "critical";
  if (/high|major|高|p2/.test(text)) return "high";
  if (/low|minor|trivial|低|轻微|p4/.test(text)) return "low";
  return "medium";
}

/** Jira 固定状态映射候选词（本地状态 → 目标列名/类别候选；用于从 transitions 里选转移）。 */
export function jiraStatusTargets(localStatus, kind = "deliverable") {
  const key = kind === "milestone"
    ? ({ done: "accepted", blocked: "in_progress", in_progress: "in_progress", planned: "planned" }[localStatus] ?? "planned")
    : localStatus;
  switch (key) {
    case "accepted": return { names: ["done", "complete", "completed", "resolved", "closed", "完成", "已完成", "已解决", "关闭"], category: "done" };
    case "rejected": return { names: ["rejected", "returned", "reopen", "reopened", "退回", "打回", "驳回"], category: "" };
    case "submitted": return { names: ["in review", "review", "reviewing", "testing", "待审核", "审核中", "评审中", "提测"], category: "indeterminate" };
    case "in_progress": return { names: ["in progress", "doing", "started", "开发中", "进行中", "处理中"], category: "indeterminate" };
    default: return { names: ["to do", "todo", "open", "backlog", "未开始", "待办"], category: "new" };
  }
}

/** 从 Jira 工作流可用转移里挑一个匹配本地状态的目标；没有匹配返回空串（跳过状态变更不报错）。 */
export function pickJiraTransition(transitions, localStatus, kind = "deliverable") {
  const list = Array.isArray(transitions) ? transitions : [];
  if (!list.length) return "";
  const target = jiraStatusTargets(localStatus, kind);
  const nameOf = (t) => str(t?.to?.name ?? t?.name ?? "").toLowerCase();
  const catOf = (t) => str(t?.to?.statusCategory?.key ?? "").toLowerCase();
  for (const t of list) {
    if (target.names.some((w) => nameOf(t) === w)) return str(t?.id);
  }
  for (const t of list) {
    if (target.names.some((w) => nameOf(t).includes(w))) return str(t?.id);
  }
  if (target.category) {
    for (const t of list) {
      if (catOf(t) === target.category) return str(t?.id);
    }
  }
  return "";
}

/* ── 指纹（判断「本地自上次同步后有没有改」） ───────────────────────────── */

export function deliverableLocalFingerprint(d) {
  return JSON.stringify([str(d?.name), str(d?.acceptanceCriteria)]);
}
export function milestoneLocalFingerprint(m) {
  return JSON.stringify([str(m?.name), str(m?.dueDate), str(m?.status)]);
}
/** 风险「本地会不会与外部打架」的指纹：只看外部权威字段（标题/严重程度/状态）。 */
export function riskOwnedFingerprint(r) {
  return JSON.stringify([str(r?.title), str(r?.severity), str(r?.status)]);
}

/* ── 外部条目归一（Bridge / Jira 响应 → 统一形状） ───────────────────────── */

function normalizeExternalItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const item = raw;
  const externalId = str(item.externalId ?? item.id ?? item.key);
  const typeRaw = str(item.type).toLowerCase();
  const type = typeRaw === "milestone" ? "milestone" : typeRaw === "risk" ? "risk" : typeRaw === "deliverable" ? "deliverable" : "";
  if (!externalId || !type) return null;
  const updatedRaw = item.updatedAt ?? item.updated ?? 0;
  const updatedAt = typeof updatedRaw === "number" ? updatedRaw : (Date.parse(str(updatedRaw)) || 0);
  return {
    externalId, type,
    name: str(item.name ?? item.title ?? item.summary).slice(0, 200),
    status: str(item.status).slice(0, 80),
    dueDate: str(item.dueDate ?? item.duedate ?? item.due_date).slice(0, 20),
    ownerName: str(item.ownerName ?? item.owner ?? item.assignee).slice(0, 80),
    note: item.note === undefined ? undefined : str(item.note).slice(0, 1000),
    acceptanceCriteria: item.acceptanceCriteria === undefined ? undefined : str(item.acceptanceCriteria).slice(0, 2000),
    severity: item.severity === undefined ? undefined : mapExternalSeverity(item.severity),
    updatedAt: Number(updatedAt) || 0,
    deleted: Boolean(item.deleted),
  };
}

/** 解析标准桥接协议的拉取响应 → 统一外部条目数组（最多 PM_SYNC_LIMITS.maxItemsPerRun 条）。 */
export function parseBridgePullResponse(body) {
  const raw = Array.isArray(body) ? body : (Array.isArray(body?.items) ? body.items : []);
  return raw.map(normalizeExternalItem).filter(Boolean).slice(0, PM_SYNC_LIMITS.maxItemsPerRun);
}

/** 解析标准桥接协议的推送响应 → 每条的回执（按 clientId 对应）。 */
export function parseBridgePushResponse(body) {
  const raw = Array.isArray(body?.items) ? body.items : (Array.isArray(body) ? body : []);
  return raw.map((item) => ({
    clientId: str(item?.clientId ?? item?.client_id),
    externalId: str(item?.externalId ?? item?.id ?? item?.key),
    updatedAt: Number(item?.updatedAt ?? item?.updated ?? 0) || 0,
    error: str(item?.error),
  })).filter((r) => r.clientId);
}

/** 解析 Jira search 响应（/rest/api/2/search）→ 统一外部条目（Bug 归风险，其余归交付物）。 */
export function parseJiraIssues(body) {
  const issues = Array.isArray(body?.issues) ? body.issues : [];
  const out = [];
  for (const issue of issues.slice(0, PM_SYNC_LIMITS.maxItemsPerRun)) {
    const key = str(issue?.key);
    if (!key) continue;
    const fields = issue?.fields ?? {};
    const issueType = str(fields?.issuetype?.name ?? "");
    const isBug = /bug|缺陷|故障|问题/i.test(issueType);
    const type = isBug ? "risk" : "deliverable";
    const statusObj = fields?.status ?? {};
    const statusName = str(statusObj?.name ?? "");
    const status = isBug ? mapExternalRiskStatus(statusObj) : mapExternalDeliverableStatus(statusObj, statusObj?.statusCategory?.key);
    const updatedAt = Date.parse(str(fields?.updated)) || 0;
    const desc = typeof fields?.description === "string" ? fields.description : "";
    out.push({
      externalId: key, type,
      name: str(fields?.summary).slice(0, 200) || key,
      status,
      dueDate: str(fields?.duedate).slice(0, 20),
      ownerName: str(fields?.assignee?.displayName ?? fields?.assignee?.name).slice(0, 80),
      note: desc ? desc.slice(0, 1000) : undefined,
      acceptanceCriteria: type === "deliverable" ? desc.slice(0, 2000) : undefined,
      severity: isBug ? mapExternalSeverity(fields?.priority?.name) : undefined,
      updatedAt,
      deleted: false,
    });
  }
  return out;
}

/* ── 拉取合并（外部条目 → 本地交付物 / 风险） ────────────────────────────── */

/**
 * 把一次拉取到的外部条目合并进项目（原地修改 project.deliverables / project.risks / links）。
 * 返回合并摘要：created / updated / deleted / conflicts / warnings。
 * ⛔ 不处理里程碑（甲方主档权威，只推不拉）；外部里程碑条目直接忽略。
 */
export function pullExternalItems(opts) {
  const { project, subsystem, items = [], links = [], submissions = [], risks = [], now = Date.now() } = opts;
  /* ⛔ 风险存 store.risks（store 级，带 projectId），不在 project 上；交付物/里程碑在 project 上。 */
  const riskPool = Array.isArray(risks) ? risks : [];
  const newId = typeof opts.newId === "function" ? opts.newId : defaultId;
  const summary = { created: 0, updated: 0, deleted: 0, unlinked: 0, conflicts: [], warnings: [] };
  if (!project || !subsystem) return summary;
  if (!Array.isArray(project.deliverables)) project.deliverables = [];
  const pid = String(project.id ?? "");
  const sid = String(subsystem.id ?? "");
  const linkAt = (type, externalId) => links.find((l) => l.subsystemId === sid && l.type === type && l.externalId === externalId);
  const linkedIds = new Set(links.filter((l) => l.subsystemId === sid).map((l) => `${l.type}:${l.localId}`));

  const removeLink = (link) => {
    const idx = links.indexOf(link);
    if (idx >= 0) links.splice(idx, 1);
  };

  for (const item of items.slice(0, PM_SYNC_LIMITS.maxItemsPerRun)) {
    if (!item || !item.externalId) continue;
    if (item.type === "milestone") continue; // 甲方主档权威，忽略外部里程碑改动

    if (item.deleted) {
      const link = linkAt(item.type, item.externalId);
      if (!link) continue;
      removeLink(link);
      const pool = item.type === "deliverable" ? project.deliverables : riskPool;
      const idx = pool.findIndex((x) => x.id === link.localId);
      if (idx < 0) { summary.unlinked += 1; continue; }
      const blocked = item.type === "deliverable" && submissions.some((s) => s.deliverableId === link.localId);
      if (link.origin === "external" && !blocked) {
        pool.splice(idx, 1);
        summary.deleted += 1;
      } else {
        summary.unlinked += 1;
        summary.warnings.push(`${item.type === "deliverable" ? "交付物" : "风险"}「${pool[idx].name ?? pool[idx].title ?? link.localId}」在外部已删除${blocked ? "（已有提交引用）" : "（本地创建）"}，已保留本地并解除关联`);
      }
      continue;
    }

    if (item.type === "deliverable") {
      let link = linkAt("deliverable", item.externalId);
      let local = link ? project.deliverables.find((d) => d.id === link.localId) : null;
      if (link && !local) { removeLink(link); link = undefined; }
      const extUpdatedAt = Number(item.updatedAt) || now;
      const mappedStatus = mapExternalDeliverableStatus(item.status);
      if (!local) {
        // 名字相同的未关联本地交付物：认领为同一条，避免重复建档
        const same = project.deliverables.find((d) => d.subsystemId === sid && str(d.name) === item.name && !linkedIds.has(`deliverable:${d.id}`));
        if (same) {
          local = same;
          link = {
            id: newId("lnk"), projectId: pid, subsystemId: sid, type: "deliverable", localId: same.id, externalId: item.externalId,
            externalUpdatedAt: extUpdatedAt, localFingerprint: deliverableLocalFingerprint(same), pushedStatus: same.status,
            origin: "local", lastSyncedAt: now,
          };
          links.push(link);
          linkedIds.add(`deliverable:${same.id}`);
        } else {
          const created = {
            id: newId("del"), name: item.name || `外部交付物 ${item.externalId}`, subsystemId: sid, milestoneId: "",
            dueDate: item.dueDate || "", ownerName: item.ownerName || "", status: mappedStatus,
            acceptanceCriteria: item.acceptanceCriteria || "", note: item.note || "",
            createdAt: now, updatedAt: now,
          };
          project.deliverables.push(created);
          links.push({
            id: newId("lnk"), projectId: pid, subsystemId: sid, type: "deliverable", localId: created.id, externalId: item.externalId,
            externalUpdatedAt: extUpdatedAt, localFingerprint: deliverableLocalFingerprint(created), pushedStatus: mappedStatus,
            origin: "external", lastSyncedAt: now,
          });
          linkedIds.add(`deliverable:${created.id}`);
          summary.created += 1;
          continue;
        }
      }
      // 已有本地交付物 + 关联
      const friendly = local.name || item.name || item.externalId;
      const localFp = deliverableLocalFingerprint(local);
      const localOwnedChanged = Boolean(link.localFingerprint) && link.localFingerprint !== localFp;
      /* 本地的甲方验收结论（accepted/rejected）且尚未回写 ⇒ 视为本地决定，不被外部状态覆盖、推送阶段再回写。 */
      const statusDecidedLocally = (local.status === "accepted" || local.status === "rejected") && link.pushedStatus !== local.status;
      const localChanged = localOwnedChanged || statusDecidedLocally;
      const externalChanged = !link.externalUpdatedAt || extUpdatedAt > Number(link.externalUpdatedAt);
      const clientDecided = statusDecidedLocally && local.status !== mappedStatus;
      if (localChanged && externalChanged) {
        summary.conflicts.push(`交付物「${friendly}」本地与外部都有改动：保留本地名称/验收标准${clientDecided ? "与甲方验收结论" : ""}，合并外部执行状态/截止/负责人`);
      }
      let touched = false;
      if (!clientDecided && local.status !== mappedStatus) { local.status = mappedStatus; touched = true; }
      if (item.dueDate !== undefined && String(local.dueDate ?? "") !== item.dueDate) { local.dueDate = item.dueDate; touched = true; }
      if (item.ownerName !== undefined && String(local.ownerName ?? "") !== item.ownerName) { local.ownerName = item.ownerName; touched = true; }
      if (item.note !== undefined && String(local.note ?? "") !== item.note) { local.note = item.note; touched = true; }
      if (touched) { local.updatedAt = now; summary.updated += 1; }
      link.externalUpdatedAt = extUpdatedAt;
      link.lastSyncedAt = now;
      if (!clientDecided) link.pushedStatus = local.status;
      if (!localOwnedChanged) link.localFingerprint = localFp;
      continue;
    }

    // 风险（外部缺陷单）
    let link = linkAt("risk", item.externalId);
    let local = link ? riskPool.find((r) => r.id === link.localId && String(r.projectId ?? "") === pid) : null;
    if (link && !local) { removeLink(link); link = undefined; }
    const extUpdatedAt = Number(item.updatedAt) || now;
    const severity = item.severity || mapExternalSeverity(item.status);
    const riskStatus = mapExternalRiskStatus(item.status);
    if (!local) {
      const created = {
        id: newId("risk"), code: nextCode(riskPool.filter((r) => String(r.projectId ?? "") === pid), "RISK"),
        projectId: pid, subsystemId: sid, title: (item.name || `外部缺陷 ${item.externalId}`).slice(0, 140),
        description: item.note || "", severity, status: riskStatus, ownerName: item.ownerName || "", dueDate: item.dueDate || "",
        mitigation: "", createdAt: now, updatedAt: now,
      };
      riskPool.push(created);
      links.push({
        id: newId("lnk"), projectId: pid, subsystemId: sid, type: "risk", localId: created.id, externalId: item.externalId,
        externalUpdatedAt: extUpdatedAt, localFingerprint: riskOwnedFingerprint(created), origin: "external", lastSyncedAt: now,
      });
      summary.created += 1;
      continue;
    }
    const riskExternalChanged = !link.externalUpdatedAt || extUpdatedAt > Number(link.externalUpdatedAt);
    const riskLocalChanged = Boolean(link.localFingerprint) && link.localFingerprint !== riskOwnedFingerprint(local);
    if (riskLocalChanged && riskExternalChanged) {
      summary.conflicts.push(`风险「${local.title}」本地与外部都有改动：外部标题/严重程度/状态已合并，本地描述/缓解措施保留`);
    }
    if (item.name && local.title !== item.name) { local.title = item.name.slice(0, 140); local.updatedAt = now; }
    if (local.severity !== severity) { local.severity = severity; local.updatedAt = now; }
    if (local.status !== riskStatus) { local.status = riskStatus; local.updatedAt = now; }
    if (item.ownerName !== undefined && str(local.ownerName) !== item.ownerName) { local.ownerName = item.ownerName; local.updatedAt = now; }
    if (item.dueDate !== undefined && str(local.dueDate) !== item.dueDate) { local.dueDate = item.dueDate; local.updatedAt = now; }
    link.externalUpdatedAt = extUpdatedAt;
    link.localFingerprint = riskOwnedFingerprint(local);
    link.lastSyncedAt = now;
    summary.updated += 1;
  }
  return summary;
}

/* ── 推送计划（本地条目 → 外部系统） ─────────────────────────────────────── */

/** 需要推送到厂家系统的条目（新条目 + 本地权威字段有改动 + 甲方验收结论回写）。 */
export function planPushItems({ project, subsystem, links = [], now = Date.now() }) {
  const items = [];
  if (!project || !subsystem) return { items };
  const sid = String(subsystem.id ?? "");
  const linkOf = (type, localId) => links.find((l) => l.subsystemId === sid && l.type === type && l.localId === localId);
  for (const ms of Array.isArray(project.milestones) ? project.milestones : []) {
    if (String(ms.subsystemId ?? "") !== sid) continue;
    const link = linkOf("milestone", ms.id);
    const name = str(ms.name);
    if (!name) continue;
    const fp = milestoneLocalFingerprint(ms);
    if (!link) {
      items.push({
        type: "milestone", localId: ms.id, externalId: "", create: true, name, status: ms.status || "planned",
        dueDate: ms.dueDate || "", ownerName: "", note: ms.note || "", acceptanceCriteria: "",
        flags: { localChanged: true, statusChanged: true },
      });
    } else if (link.localFingerprint !== fp) {
      items.push({
        type: "milestone", localId: ms.id, externalId: link.externalId, create: false, name, status: ms.status || "planned",
        dueDate: ms.dueDate || "", ownerName: "", note: ms.note || "", acceptanceCriteria: "",
        flags: { localChanged: true, statusChanged: true },
      });
    }
  }
  for (const del of Array.isArray(project.deliverables) ? project.deliverables : []) {
    if (String(del.subsystemId ?? "") !== sid) continue;
    const link = linkOf("deliverable", del.id);
    const name = str(del.name);
    if (!name) continue;
    const fp = deliverableLocalFingerprint(del);
    if (!link) {
      items.push({
        type: "deliverable", localId: del.id, externalId: "", create: true, name, status: del.status || "planned",
        dueDate: del.dueDate || "", ownerName: del.ownerName || "", note: del.note || "",
        acceptanceCriteria: del.acceptanceCriteria || "",
        flags: { localChanged: true, statusChanged: true },
      });
      continue;
    }
    const localChanged = link.localFingerprint !== fp;
    const statusDecision = (del.status === "accepted" || del.status === "rejected") && link.pushedStatus !== del.status;
    if (!localChanged && !statusDecision) continue;
    items.push({
      type: "deliverable", localId: del.id, externalId: link.externalId, create: false, name, status: del.status || "planned",
      dueDate: del.dueDate || "", ownerName: del.ownerName || "", note: del.note || "",
      acceptanceCriteria: del.acceptanceCriteria || "",
      flags: { localChanged, statusChanged: statusDecision },
    });
  }
  return { items };
}

/** 推送后的回执合并：建立/更新链接并推进本地指纹（失败项保留旧链接以便下次重试）。 */
export function applyPushResults({ project, subsystem, links = [], items = [], results = [], now = Date.now(), newId = defaultId }) {
  const summary = { applied: 0, failed: 0, warnings: [] };
  if (!project || !subsystem) return summary;
  const pid = String(project.id ?? "");
  const sid = String(subsystem.id ?? "");
  const byClient = new Map(results.map((r) => [String(r.clientId ?? ""), r]));
  for (const item of items) {
    const result = byClient.get(String(item.localId));
    if (!result || result.error || !result.externalId) {
      summary.failed += 1;
      summary.warnings.push(`推送${item.type === "milestone" ? "里程碑" : "交付物"}「${item.name}」失败：${result?.error || "外部系统未返回 externalId"}`);
      continue;
    }
    if (result.warning) summary.warnings.push(`推送「${item.name}」提示：${result.warning}`);
    const pool = item.type === "milestone" ? project.milestones : project.deliverables;
    const local = (pool ?? []).find((x) => x.id === item.localId);
    const fingerprint = item.type === "milestone" ? milestoneLocalFingerprint(local) : deliverableLocalFingerprint(local);
    let link = links.find((l) => l.subsystemId === sid && l.type === item.type && l.localId === item.localId);
    if (!link) {
      link = { id: newId("lnk"), projectId: pid, subsystemId: sid, type: item.type, localId: item.localId, externalId: result.externalId, origin: "local", lastSyncedAt: now };
      links.push(link);
    }
    link.externalId = result.externalId;
    link.externalUpdatedAt = Number(result.updatedAt) || now;
    link.lastSyncedAt = now;
    if (item.type === "deliverable") {
      link.localFingerprint = fingerprint ?? link.localFingerprint;
      link.pushedStatus = local?.status ?? item.status;
    } else {
      link.localFingerprint = fingerprint ?? link.localFingerprint;
    }
    summary.applied += 1;
  }
  return summary;
}

/** 推送条目转桥接协议请求体（更新时只带本地权威字段，避免覆盖厂家系统的执行状态）。 */
export function buildBridgePushPayload(items = []) {
  return items.map((item) => {
    const base = { clientId: item.localId, externalId: item.externalId || undefined, type: item.type, updatedAt: Date.now() };
    if (item.create) {
      return {
        ...base, name: item.name, status: item.status, dueDate: item.dueDate || "", ownerName: item.ownerName || "",
        note: item.note || "", acceptanceCriteria: item.acceptanceCriteria || "",
      };
    }
    if (item.type === "milestone") {
      return { ...base, name: item.name, status: item.status, dueDate: item.dueDate || "", note: item.note || "" };
    }
    const out = { ...base, name: item.name, acceptanceCriteria: item.acceptanceCriteria || "" };
    if (item.flags?.statusChanged) out.status = item.status;
    return out;
  });
}
