/**
 * 项目协同 · 外部厂家 PM 系统自动双向同步引擎（12-29）。
 *
 * 流程（单子系统）：读配置与令牌 → 网络拉取（不加锁）→ 锁内合并拉取并规划推送 → 网络推送（不加锁）
 *   → 锁内落盘推送回执、更新连接器状态、写同步日志与项目动态。⛔ 网络调用绝不在文件锁里做。
 * 定时：主进程每分钟检查到期子系统（autoSync && adapter && syncMode=api，距上次尝试 ≥ intervalMin），
 *   触发者记为「系统自动同步」；失败也写日志并推进 lastAttemptAt，避免每分钟重锤外部系统。
 * 手动：测试连接 / 立即同步（单子系统）/ 全部同步（项目内已配置连接器的子系统）。
 * ⛔ 权限全在主进程判（actor 取自登录态）；令牌只在 pm-secrets.json，返回渲染层的只有 hasToken。
 */
import { broadcastHarnessEvent } from "./features/window-bus";
import { isProjectHubEnabledSync } from "./project-hub-prefs";
import { hubBootState } from "./hub/runtime-state";
import { pmPull, pmPush, pmPing, type PmPushResult } from "./project-hub-pm";
import { pmConnectorReady, normalizePmConfig, normalizePmUrl, planPushItems, applyPushResults, pullExternalItems, PM_SYNC_LIMITS } from "../src/lib/project-hub-sync.mjs";
import type { ExternalSyncItem, PushPlanItem } from "../src/lib/project-hub-sync.mjs";
import type { ExternalPmMapping, Project, ProjectHubSnapshot, ProjectHubStore, Subsystem, SyncLog } from "../src/lib/project-hub.mjs";
import {
  assertVendorScope,
} from "./project-hub-ops";
import {
  buildSnapshot, currentActor, errText, logActivity, op, readProjectHubStore, requireProject, str, uid, withStore,
  type Actor, type Input, type OpResult,
} from "./project-hub-core";
import { pmHasSecret, pmSecretOf, removePmSecret, setPmSecret } from "./project-hub-secrets";

const SYSTEM_ACTOR: Actor = { id: "system:pm-sync", name: "系统自动同步", username: "system", isHubAdmin: true, mode: "auto" };
const AUTO_TICK_MS = 60_000;
const AUTO_FIRST_DELAY_MS = 15_000;
const inFlight = new Set<string>();

export type SyncCounts = {
  pulled: number;
  created: number;
  updated: number;
  deleted: number;
  unlinked: number;
  pushed: number;
  pushFailed: number;
  conflicts: number;
  warnings: string[];
};

export type SyncRunResult = {
  ok: boolean;
  status: "ok" | "warning" | "error";
  summary: string;
  error?: string;
  counts: SyncCounts;
  state?: ProjectHubSnapshot;
};

function emptyCounts(): SyncCounts {
  return { pulled: 0, created: 0, updated: 0, deleted: 0, unlinked: 0, pushed: 0, pushFailed: 0, conflicts: 0, warnings: [] };
}

/** 在 store 里按子系统 id 定位所属项目与子系统（找不到返回 null）。 */
function locateSubsystem(store: ProjectHubStore, subsystemId: string): { project: Project; subsystem: Subsystem } | null {
  for (const project of store.projects) {
    const subsystem = project.subsystems.find((s) => s.id === subsystemId);
    if (subsystem) return { project, subsystem };
  }
  return null;
}

function pmOf(subsystem: Subsystem): ExternalPmMapping {
  return normalizePmConfig(subsystem.externalPm ?? {}, subsystem.externalPm) as ExternalPmMapping;
}

/** 取子系统同步租约（store 级，跨窗口/进程防同一条目被并发推送成重复单；5 分钟自动过期）。 */
async function acquireSyncLease(subsystemId: string, runId: string): Promise<"ok" | "busy" | "missing"> {
  return withStore((store) => {
    const loc = locateSubsystem(store, subsystemId);
    if (!loc) return "missing" as const;
    const pm = loc.subsystem.externalPm;
    const now = Date.now();
    if (pm?.syncLeaseUntil && Number(pm.syncLeaseUntil) > now && pm.syncLeaseOwner && pm.syncLeaseOwner !== runId) return "busy" as const;
    loc.subsystem.externalPm = { ...(pm ?? {}), syncLeaseOwner: runId, syncLeaseUntil: now + 5 * 60_000 } as Subsystem["externalPm"];
    return "ok" as const;
  });
}

/** 释放自己持有的同步租约（成功/失败/异常都释放；过期后被别人接管的租约不动）。 */
async function releaseSyncLease(subsystemId: string, runId: string): Promise<void> {
  try {
    await withStore((store) => {
      const loc = locateSubsystem(store, subsystemId);
      if (!loc || loc.subsystem.externalPm?.syncLeaseOwner !== runId) return;
      const next = { ...loc.subsystem.externalPm };
      delete next.syncLeaseOwner;
      delete next.syncLeaseUntil;
      loc.subsystem.externalPm = next;
    });
  } catch { /* 释放失败等过期自动清理 */ }
}

/** 写一次失败同步日志并更新连接器状态字段（任何环节抛错都走这里，返回给调用方原始错误）。 */
async function recordSyncFailure(args: {
  subsystemId: string; actor: Actor; trigger: "manual" | "auto"; error: string;
  includeState: boolean;
}): Promise<{ state?: ProjectHubSnapshot }> {
  const { subsystemId, actor, trigger, error, includeState } = args;
  let state: ProjectHubSnapshot | undefined;
  try {
    await withStore((store) => {
      const loc = locateSubsystem(store, subsystemId);
      if (!loc) return;
      const { project, subsystem } = loc;
      const now = Date.now();
      subsystem.externalPm = {
        ...(subsystem.externalPm ?? {}),
        lastAttemptAt: now,
        lastSyncStatus: "error",
        lastSyncError: error.slice(0, 300),
        lastSummary: `${trigger === "auto" ? "自动" : "手动"}同步失败`.slice(0, 200),
      } as Subsystem["externalPm"];
      const dir = subsystem.externalPm?.direction;
      const log: SyncLog = {
        id: uid("sync"), projectId: project.id, subsystemId, at: now, actorName: actor.name,
        direction: dir === "pull" ? "pull" : dir === "push" ? "push" : "both",
        summary: `${trigger === "auto" ? "自动" : "手动"}同步失败：${error}`.slice(0, 300),
        status: "error", detail: error.slice(0, 2000), trigger,
      };
      store.syncLogs.push(log);
      logActivity(store, project.id, actor, "sync", `外部 PM 同步失败：${error}`.slice(0, 160), { type: "sync", id: log.id });
      if (includeState) state = buildSnapshot(store, actor);
    });
  } catch {
    /* 记录失败日志本身出错不掩盖原始错误 */
  }
  return { state };
}

/** 已创建项目的连接器配置是否就绪（快照给 UI 与自动同步共用，纯读）。 */
export function pmConnectorStateOf(subsystem: Subsystem): { ready: boolean; reason: string; hasToken: boolean } {
  const pm = pmOf(subsystem);
  const hasToken = pmHasSecret(subsystem.id);
  const ready = pmConnectorReady(pm, hasToken);
  return { ready: ready.ok, reason: ready.reason, hasToken };
}

/**
 * 执行一次子系统同步（手动 / 自动共用）：内部已处理错误日志，不向外抛错。
 * includeState = true 时（手动）返回按 actor 裁剪的新快照。
 */
async function runSubsystemSync(args: {
  subsystemId: string; actor: Actor; trigger: "manual" | "auto"; includeState: boolean;
}): Promise<SyncRunResult> {
  const { subsystemId, actor, trigger, includeState } = args;
  if (!subsystemId) return { ok: false, status: "error", summary: "", error: "缺少子系统", counts: emptyCounts() };
  if (inFlight.has(subsystemId)) {
    return { ok: false, status: "error", summary: "", error: "该子系统正在同步中，请稍候再试", counts: emptyCounts() };
  }
  inFlight.add(subsystemId);
  const runId = uid("run");
  let leased = false;
  const startedAt = Date.now();
  const counts = emptyCounts();
  try {
    const lease = await acquireSyncLease(subsystemId, runId);
    if (lease === "missing") throw new Error("子系统不存在（可能已被删除）");
    if (lease === "busy") {
      return { ok: false, status: "error", summary: "", error: "该子系统正在被其它窗口同步，请稍候再试", counts };
    }
    leased = true;
    const store0 = await readProjectHubStore();
    const loc0 = locateSubsystem(store0, subsystemId);
    if (!loc0) throw new Error("子系统不存在（可能已被删除）");
    const pm = pmOf(loc0.subsystem);
    const secret = pmSecretOf(subsystemId);
    const ready = pmConnectorReady(pm, Boolean(secret.token));
    if (!ready.ok) throw new Error(`连接器未就绪：${ready.reason}`);
    const dir: "both" | "pull" | "push" = pm.direction === "pull" ? "pull" : pm.direction === "push" ? "push" : "both";

    /* ① 网络拉取（锁外） */
    let pulledItems: ExternalSyncItem[] = [];
    if (dir !== "push") {
      const since = Number(pm.lastPullAt) > 0 ? Math.max(0, Number(pm.lastPullAt) - 60_000) : undefined;
      pulledItems = await pmPull(pm, secret, since);
    }
    counts.pulled = pulledItems.length;

    /* ② 锁内：合并拉取 + 规划推送 */
    let planItems: PushPlanItem[] = [];
    await withStore((store) => {
      const loc = locateSubsystem(store, subsystemId);
      if (!loc) throw new Error("子系统不存在（可能已被删除）");
      if (dir !== "push") {
        const pullSummary = pullExternalItems({
          project: loc.project, subsystem: loc.subsystem, items: pulledItems, links: store.syncLinks,
          submissions: store.submissions.filter((s) => s.projectId === loc.project.id), risks: store.risks, now: startedAt, newId: uid,
        });
        counts.created = pullSummary.created;
        counts.updated = pullSummary.updated;
        counts.deleted = pullSummary.deleted;
        counts.unlinked = pullSummary.unlinked;
        counts.conflicts = pullSummary.conflicts.length;
        counts.warnings.push(...pullSummary.conflicts, ...pullSummary.warnings);
      }
      if (dir !== "pull") {
        planItems = planPushItems({ project: loc.project, subsystem: loc.subsystem, links: store.syncLinks, now: startedAt })
          .items.slice(0, PM_SYNC_LIMITS.maxItemsPerRun);
      }
    });

    /* ③ 网络推送（锁外） */
    let results: PmPushResult[] = [];
    if (dir !== "pull" && planItems.length > 0) results = await pmPush(pm, secret, planItems);

    /* ④ 锁内：应用推送回执 + 写日志/状态 */
    let state: ProjectHubSnapshot | undefined;
    let outcome: { status: SyncRunResult["status"]; summary: string } = { status: "ok", summary: "" };
    await withStore((store) => {
      const loc = locateSubsystem(store, subsystemId);
      if (!loc) throw new Error("子系统不存在（可能已被删除）");
      const { project, subsystem } = loc;
      if (dir !== "pull" && planItems.length > 0) {
        const pushSummary = applyPushResults({ project, subsystem, links: store.syncLinks, items: planItems, results, now: Date.now(), newId: uid });
        counts.pushed = pushSummary.applied;
        counts.pushFailed = pushSummary.failed;
        counts.warnings.push(...pushSummary.warnings);
      }
      const status: SyncRunResult["status"] = counts.warnings.length > 0 || counts.conflicts > 0 || counts.pushFailed > 0 ? "warning" : "ok";
      const dirWord = dir === "both" ? "双向同步" : dir === "pull" ? "拉取同步" : "推送同步";
      const summary = `${trigger === "auto" ? "自动" : "手动"}${dirWord}：拉取 ${counts.pulled} 条（新增 ${counts.created} / 更新 ${counts.updated} / 删除 ${counts.deleted}），推送 ${counts.pushed}/${planItems.length} 条${counts.conflicts ? `，冲突 ${counts.conflicts} 条` : ""}`;
      const now = Date.now();
      subsystem.externalPm = {
        ...(subsystem.externalPm ?? {}),
        lastAttemptAt: now,
        ...(dir !== "push" ? { lastPullAt: now } : {}),
        ...(dir !== "pull" ? { lastPushAt: now } : {}),
        lastSyncAt: now,
        lastSyncStatus: status,
        lastSyncError: counts.warnings.length ? counts.warnings[0].slice(0, 300) : "",
        lastSummary: summary.slice(0, 200),
      } as Subsystem["externalPm"];
      const log: SyncLog = {
        id: uid("sync"), projectId: project.id, subsystemId, at: now, actorName: actor.name,
        direction: dir, summary: summary.slice(0, 300), status,
        detail: counts.warnings.slice(0, 12).join("；").slice(0, 2000), trigger,
      };
      store.syncLogs.push(log);
      logActivity(store, project.id, actor, "sync", summary.slice(0, 160), { type: "sync", id: log.id });
      outcome = { status, summary };
      if (includeState) state = buildSnapshot(store, actor);
    });
    return { ok: true, status: outcome.status, summary: outcome.summary, counts, ...(state ? { state } : {}) };
  } catch (error) {
    const message = errText(error).slice(0, 300);
    const { state } = await recordSyncFailure({ subsystemId, actor, trigger, error: message, includeState });
    return { ok: false, status: "error", summary: "", error: message, counts, ...(state ? { state } : {}) };
  } finally {
    inFlight.delete(subsystemId);
    if (leased) await releaseSyncLease(subsystemId, runId);
  }
}

/* ── 手动 IPC 操作 ──────────────────────────────────────────────────────── */

/** 保存子系统连接器配置（协议 / 地址 / 外部项目 / 方向 / 自动定时 / 用户名 / 令牌）。 */
export async function projectHubSavePmConnector(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const subsystemId = str(input?.subsystemId);
    if (!subsystemId) throw new Error("缺少子系统");
    const loc = locateSubsystem(store, subsystemId);
    if (!loc) throw new Error("子系统不存在");
    const { project, subsystem } = loc;
    const { access } = requireProject(store, actor, project.id);
    if (!access.canManageSchedule) throw new Error("只有甲方负责人或厂家项目经理可以配置外部 PM 连接器");
    assertVendorScope(project, access, subsystem.id);
    const raw = input?.config && typeof input.config === "object" && !Array.isArray(input.config)
      ? input.config as Record<string, unknown>
      : input ?? {};
    const next = normalizePmConfig(raw, subsystem.externalPm) as ExternalPmMapping;
    if (input?.clearToken === true) removePmSecret(subsystem.id);
    else if (str(input?.token)) setPmSecret(subsystem.id, str(input.token));
    subsystem.externalPm = next;
    logActivity(
      store, project.id, actor, "sync",
      next.adapter ? `配置外部 PM 连接器「${subsystem.name}」（${next.adapter}${next.autoSync ? ` · 每 ${next.intervalMin ?? PM_SYNC_LIMITS.intervalMin} 分钟自动` : " · 手动触发"}）` : `关闭外部 PM 连接器「${subsystem.name}」`,
      { type: "subsystem", id: subsystem.id },
    );
    return { id: subsystem.id, hasToken: pmHasSecret(subsystem.id), adapter: next.adapter ?? "" };
  });
}

/** 测试连接器连通性与凭据（Bridge ping / Jira myself）；不写库、不写同步日志。 */
export async function projectHubTestPmConnector(input: Input): Promise<{ ok: true; result: { message: string } } | { ok: false; error: string }> {
  try {
    const actor = currentActor();
    const subsystemId = str(input?.subsystemId);
    if (!subsystemId) throw new Error("缺少子系统");
    const store = await readProjectHubStore();
    const loc = locateSubsystem(store, subsystemId);
    if (!loc) throw new Error("子系统不存在");
    const { project, subsystem } = loc;
    const { access } = requireProject(store, actor, project.id);
    if (!access.canManageSchedule) throw new Error("只有甲方负责人或厂家项目经理可以测试连接");
    assertVendorScope(project, access, subsystem.id);
    const pm = pmOf(subsystem);
    const secret = pmSecretOf(subsystem.id);
    const ready = pmConnectorReady(pm, Boolean(secret.token));
    if (!ready.ok) throw new Error(`连接器未就绪：${ready.reason}`);
    const res = await pmPing(pm, secret);
    return { ok: true, result: { message: res.message } };
  } catch (error) {
    return { ok: false, error: errText(error) };
  }
}

/** 手动立即同步单个子系统（按连接器方向拉取/推送/双向）。 */
export async function projectHubSyncSubsystem(input: Input): Promise<OpResult> {
  try {
    const actor = currentActor();
    const subsystemId = str(input?.subsystemId);
    if (!subsystemId) return { ok: false, error: "缺少子系统" };
    const store = await readProjectHubStore();
    const loc = locateSubsystem(store, subsystemId);
    if (!loc) return { ok: false, error: "子系统不存在" };
    const { project, subsystem } = loc;
    const { access } = requireProject(store, actor, project.id);
    if (!access.canManageSchedule) return { ok: false, error: "只有甲方负责人或厂家项目经理可以触发同步" };
    if (access.isVendor) assertVendorScope(project, access, subsystem.id);
    if (!pmOf(subsystem).adapter) return { ok: false, error: "该子系统还没有配置外部 PM 连接器" };
    const res = await runSubsystemSync({ subsystemId, actor, trigger: "manual", includeState: true });
    if (!res.ok || !res.state) return { ok: false, error: res.error || "同步失败", ...(res.state ? { state: res.state } : {}) };
    return { ok: true, state: res.state, result: { status: res.status, summary: res.summary, counts: res.counts } };
  } catch (error) {
    return { ok: false, error: errText(error) };
  }
}

/** 手动同步一个项目里所有已配置连接器的子系统（厂家只能同步本厂家的，其它跳过）。 */
export async function projectHubSyncProject(input: Input): Promise<OpResult> {
  try {
    const actor = currentActor();
    const projectId = str(input?.projectId);
    if (!projectId) return { ok: false, error: "缺少项目" };
    const store = await readProjectHubStore();
    const { project, access } = requireProject(store, actor, projectId);
    if (!access.canManageSchedule) return { ok: false, error: "只有甲方负责人或厂家项目经理可以批量同步" };
    const targets = project.subsystems.filter((sys) => Boolean(sys.externalPm?.adapter));
    if (targets.length === 0) return { ok: false, error: "还没有配置外部 PM 连接器的子系统" };
    let okCount = 0;
    const failed: string[] = [];
    const skipped: string[] = [];
    const summaries: string[] = [];
    for (const sys of targets.slice(0, 8)) {
      if (access.isVendor && sys.vendorCompanyId !== access.companyId) { skipped.push(sys.name); continue; }
      const res = await runSubsystemSync({ subsystemId: sys.id, actor, trigger: "manual", includeState: false });
      if (res.ok) { okCount += 1; summaries.push(`${sys.name}：${res.summary}`); }
      else failed.push(`${sys.name}：${res.error || "同步失败"}`);
    }
    const state = await readProjectHubStore();
    const src = state.projects.find((p) => p.id === projectId);
    if (!src) return { ok: false, error: "项目不存在（可能已被删除）" };
    const message = `同步完成：成功 ${okCount} 个${failed.length ? `，失败 ${failed.length} 个` : ""}${skipped.length ? `，跳过 ${skipped.length} 个（非本厂家）` : ""}`;
    return {
      ok: true,
      state: buildSnapshot(state, actor),
      result: { message, okCount, failed, skipped, summaries: summaries.slice(0, 8) },
    };
  } catch (error) {
    return { ok: false, error: errText(error) };
  }
}

/* ── 自动同步调度 ───────────────────────────────────────────────────────── */

/** 找出到期子系统（已配置协议 + 自动同步 + API 模式 + 已到间隔 + 不在进行中）。 */
function dueSubsystems(store: ProjectHubStore, now: number): Array<{ subsystemId: string; projectId: string }> {
  const due: Array<{ subsystemId: string; projectId: string }> = [];
  for (const project of store.projects) {
    for (const sys of project.subsystems) {
      const pm = sys.externalPm;
      if (!pm?.adapter || !pm.autoSync || pm.syncMode !== "api") continue;
      if (!normalizePmUrl(pm.url) || !str(pm.externalProjectId)) continue;
      if (inFlight.has(sys.id)) continue;
      if (pm.syncLeaseUntil && Number(pm.syncLeaseUntil) > now) continue;
      const ready = pmConnectorReady(pm, pmHasSecret(sys.id));
      if (!ready.ok) continue;
      const interval = Math.max(PM_SYNC_LIMITS.minIntervalMin, Number(pm.intervalMin) || PM_SYNC_LIMITS.intervalMin) * 60_000;
      if (now - Number(pm.lastAttemptAt || 0) < interval) continue;
      due.push({ subsystemId: sys.id, projectId: project.id });
    }
  }
  return due;
}

async function autoSyncTick(): Promise<void> {
  if (!isProjectHubEnabledSync()) return;
  const boot = hubBootState();
  if (boot.mode === "team" && !boot.authenticated) return;
  let store: ProjectHubStore;
  try { store = await readProjectHubStore(); } catch { return; }
  const due = dueSubsystems(store, Date.now()).slice(0, 4);
  for (const item of due) {
    const res = await runSubsystemSync({ subsystemId: item.subsystemId, actor: SYSTEM_ACTOR, trigger: "auto", includeState: false });
    broadcastHarnessEvent({ type: "projecthub-sync", projectId: item.projectId, subsystemId: item.subsystemId, ok: res.ok, status: res.status, at: Date.now() } as never);
  }
}

/** 启动自动同步定时器（域 setup 调用；返回停止函数交给 ctx.effect 释放）。 */
export function startProjectHubAutoSync(): () => void {
  let ticking = false;
  const tick = () => {
    if (ticking) return;
    ticking = true;
    void autoSyncTick().catch(() => undefined).finally(() => { ticking = false; });
  };
  const first = setTimeout(tick, AUTO_FIRST_DELAY_MS);
  const timer = setInterval(tick, AUTO_TICK_MS);
  if (typeof timer.unref === "function") timer.unref();
  if (typeof first.unref === "function") first.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
