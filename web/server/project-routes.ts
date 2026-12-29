/**
 * 网页版项目协同 HTTP 路由（/api/project-hub/*）。
 *
 * 与桌面端 `electron/hub/project-http.ts` 同一套鉴权与门控口径，但把桌面 IPC 域 projecthub 的
 * **全部 29 个操作**都开放出来（桌面端 HTTP 只开放 12 条；网页版要覆盖项目设置/成员/令牌/连接器等页面）：
 *   GET  /api/project-hub/ping | state
 *   POST /api/project-hub/<op>   （op 见下方 OPS 表，体为 JSON 对象 ≤512KB）
 * 权限、状态机、可见性、快照裁剪全部复用 `electron/project-hub*.ts`（⛔ 这里只做鉴权、actor 上下文与路由）。
 * 鉴权：① 项目 API 令牌 Bearer `phb_...`（角色收窄到令牌绑定项目）；② Hub 登录会话（Bearer / Cookie + CSRF 头）。
 */
import type { HubHttpRequest, HubHttpResponse } from "../../electron/hub/http-api";
import { authenticateHubRequest } from "../../electron/hub/http-api";
import { runWithActorContext, type Actor } from "../../electron/project-hub-core";
import { resolveProjectTokenActor } from "../../electron/project-hub-tokens";
import { isProjectHubEnabledSync } from "../../electron/project-hub-prefs";
import { accountAccessOfUser, accountFeatureAllowed } from "../../electron/hub/account-access";
import {
  projectHubCreateDemo,
  projectHubCreateToken,
  projectHubDecisionAction,
  projectHubDeleteProject,
  projectHubKnowledgeAction,
  projectHubMeetingAction,
  projectHubRemoveEntity,
  projectHubRemoveMember,
  projectHubRevokeToken,
  projectHubSaveAction,
  projectHubSaveCompany,
  projectHubSaveDecision,
  projectHubSaveDeliverable,
  projectHubSaveKnowledge,
  projectHubSaveMeeting,
  projectHubSaveMember,
  projectHubSaveMilestone,
  projectHubSavePmConnector,
  projectHubSaveProject,
  projectHubSaveRisk,
  projectHubSaveSubmission,
  projectHubSaveSubsystem,
  projectHubSaveSync,
  projectHubSetEnabled,
  projectHubSubmissionAction,
  projectHubSyncProject,
  projectHubSyncSubsystem,
  projectHubTestPmConnector,
  projectHubGetState,
} from "../../electron/project-hub";

const PROJECT_PREFIX = "/api/project-hub";
const MAX_BODY_BYTES = 512 * 1024;

type Body = Record<string, unknown>;

function json(status: number, payload: unknown): HubHttpResponse {
  return {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    body: JSON.stringify(payload),
  };
}

function headerValue(headers: HubHttpRequest["headers"], name: string): string {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return String(raw[0] ?? "");
  return String(raw ?? "");
}

function bearerToken(headers: HubHttpRequest["headers"]): string {
  const hit = /^Bearer\s+(.+)$/i.exec(headerValue(headers, "authorization").trim());
  return hit ? hit[1].trim() : "";
}

function parseBody(body: string | undefined): Body | null {
  const text = String(body ?? "").trim();
  if (!text) return {};
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Body) : null;
  } catch {
    return null;
  }
}

const str = (value: unknown): string => String(value ?? "").trim();

/** 29 个 op 的 HTTP 映射（与 electron/features/projecthub-ipc.ts 一一对应）。 */
const OPS: Record<string, (body: Body) => Promise<unknown>> = {
  "save-company": (b) => projectHubSaveCompany(b),
  "save-project": (b) => projectHubSaveProject(b),
  "delete-project": (b) => projectHubDeleteProject(str(b.projectId ?? b.id)),
  "save-member": (b) => projectHubSaveMember(b),
  "remove-member": (b) => projectHubRemoveMember(str(b.projectId), str(b.memberId)),
  "save-subsystem": (b) => projectHubSaveSubsystem(b),
  "save-milestone": (b) => projectHubSaveMilestone(b),
  "save-deliverable": (b) => projectHubSaveDeliverable(b),
  "save-submission": (b) => projectHubSaveSubmission(b),
  "submission-action": (b) => projectHubSubmissionAction(b),
  "save-meeting": (b) => projectHubSaveMeeting(b),
  "meeting-action": (b) => projectHubMeetingAction(b),
  "save-decision": (b) => projectHubSaveDecision(b),
  "decision-action": (b) => projectHubDecisionAction(b),
  "save-action": (b) => projectHubSaveAction(b),
  "save-risk": (b) => projectHubSaveRisk(b),
  "save-knowledge": (b) => projectHubSaveKnowledge(b),
  "knowledge-action": (b) => projectHubKnowledgeAction(b),
  "save-sync": (b) => projectHubSaveSync(b),
  "remove-entity": (b) => projectHubRemoveEntity(str(b.entityType), str(b.entityId)),
  "create-demo": () => projectHubCreateDemo(),
  "save-pm-connector": (b) => projectHubSavePmConnector(b),
  "test-pm-connector": (b) => projectHubTestPmConnector(b),
  "sync-subsystem": (b) => projectHubSyncSubsystem(b),
  "sync-project": (b) => projectHubSyncProject(b),
  "set-enabled": (b) => projectHubSetEnabled(b.enabled === true),
  "create-token": (b) => projectHubCreateToken(b),
  "revoke-token": (b) => projectHubRevokeToken(b),
};

/** 解析请求身份：项目 API 令牌优先，其次 Hub 登录会话（Bearer / Cookie）。 */
async function resolveActor(req: HubHttpRequest): Promise<{ ok: true; actor: Actor } | { ok: false; response: HubHttpResponse }> {
  const bearer = bearerToken(req.headers);
  if (bearer.startsWith("phb_")) {
    const actor = await resolveProjectTokenActor(bearer);
    if (!actor) return { ok: false, response: json(401, { ok: false, error: "项目 API 令牌无效或已吊销" }) };
    return { ok: true, actor: actor as Actor };
  }
  const auth = authenticateHubRequest(req);
  if (!auth.ok) return auth;
  const user = auth.user as { id?: unknown; username?: unknown; displayName?: unknown; role?: unknown };
  return {
    ok: true,
    actor: {
      id: String(user.id ?? ""),
      name: String(user.displayName ?? "").trim() || String(user.username ?? ""),
      username: String(user.username ?? ""),
      isHubAdmin: user.role === "admin",
      mode: "team",
    },
  };
}

/** 处理 `/api/project-hub/*`；非本前缀返回 null。 */
export async function handleWebProjectHubRequest(req: HubHttpRequest): Promise<HubHttpResponse | null> {
  const pathname = String(req.path || "/").split("?")[0].replace(/\/+$/, "") || "/";
  if (pathname !== PROJECT_PREFIX && !pathname.startsWith(`${PROJECT_PREFIX}/`)) return null;
  const method = String(req.method || "GET").toUpperCase();
  const route = pathname.slice(PROJECT_PREFIX.length).replace(/^\/+/, "");
  /* 总开关关闭时写操作一律 403；但 state/ping 与 set-enabled 必须放行 ——
     前端要靠 state 渲染「项目协同开关」条（enabled:false），否则开关永远打不开。 */
  const readOnlyWhileDisabled = (route === "state" || route === "ping") && method === "GET";
  const toggleWhileDisabled = route === "set-enabled" && method === "POST";
  if (!isProjectHubEnabledSync() && !readOnlyWhileDisabled && !toggleWhileDisabled) {
    return json(403, { ok: false, error: "项目协同未开启：请管理员在「项目协同」右上角打开开关" });
  }
  const auth = await resolveActor(req);
  if (!auth.ok) return auth.response;
  const actor = auth.actor;
  /* Hub 登录会话用户按普通账号「功能展示」校验；项目 API 令牌按令牌自身角色/功能放开。 */
  if (!actor.projectRole && !accountFeatureAllowed("project-hub", accountAccessOfUser(actor.id))) {
    return json(403, { ok: false, error: "项目协同未对你的账号开放（请联系管理员在「账号与团队」中开启）" });
  }

  return runWithActorContext(actor, async () => {
    if (route === "ping" && method === "GET") {
      return json(200, {
        ok: true,
        tokenScoped: Boolean(actor.projectRole),
        actor: { name: actor.name, role: actor.projectRole ?? (actor.isHubAdmin ? "admin" : "user"), projectId: actor.projectId ?? "" },
      });
    }
    if (route === "state") {
      if (method !== "GET") return json(405, { ok: false, error: "只支持 GET" });
      const state = await projectHubGetState();
      const ok = Boolean((state as { ok?: unknown })?.ok);
      return json(ok ? 200 : 400, state);
    }
    const op = OPS[route];
    if (op && method === "POST") {
      const body = parseBody(req.body);
      if (!body) return json(400, { ok: false, error: "请求体必须是 JSON 对象（≤512KB）" });
      const result = (await op(body)) as { ok?: boolean };
      return json(result && result.ok === false ? 400 : 200, result);
    }
    return json(404, { ok: false, error: `未知的项目协同端点：${method} ${pathname}` });
  });
}
