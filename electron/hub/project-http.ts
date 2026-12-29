/**
 * 项目协同 HTTP API（12-29）—— 服务器部署 / 局域网 / 容器智能体接入（`/api/project-hub/*`）。
 *
 * 鉴权：① 项目 API 令牌 `Authorization: Bearer phb_...`（身份收窄到令牌绑定的项目+角色/厂家）；
 *       ② 或 Hub 登录会话（Bearer / Cookie，复用 `/api/hub/*` 同一套鉴权与 CSRF 检查）。
 * 门控：项目协同总开关默认关闭 ⇒ 未开启一律 403（不暴露项目数据）。
 * 端点（GET 只读；POST 体为 JSON ≤512KB）：
 *   GET  /api/project-hub/ping                  当前身份（是否令牌、项目/角色）
 *   GET  /api/project-hub/state                 当前身份可见的项目协同快照（已按角色/厂家裁剪）
 *   POST /api/project-hub/save-submission       建/改提交草稿（可带 files 项目工作区内路径；字段同 IPC）
 *   POST /api/project-hub/submission-action     提交审核/开始审核/通过/退回/重提/入基线/变更/删除
 *   POST /api/project-hub/save-knowledge        写项目记忆
 *   POST /api/project-hub/knowledge-action      记忆确认/设权威/取代/废止
 *   POST /api/project-hub/save-deliverable | save-milestone | save-risk | save-action | save-meeting | meeting-action
 * ⛔ 所有权限/状态机/可见性全复用项目协同 ops（同一套 RBAC）；这里只做鉴权、actor 上下文与路由。
 */
import { authenticateHubRequest, type HubHttpRequest, type HubHttpResponse } from "./http-api";
import { runWithActorContext, type Actor } from "../project-hub-core";
import { resolveProjectTokenActor } from "../project-hub-tokens";
import { isProjectHubEnabledSync } from "../project-hub-prefs";
import { accountAccessOfUser, accountFeatureAllowed } from "./account-access";
import {
  projectHubExportBaseline,
  projectHubGetState,
  projectHubKnowledgeAction,
  projectHubMeetingAction,
  projectHubSaveAction,
  projectHubSaveDeliverable,
  projectHubSaveDevRecord,
  projectHubSaveKnowledge,
  projectHubSaveMeeting,
  projectHubSaveMilestone,
  projectHubSaveRisk,
  projectHubSaveSubmission,
  projectHubSubmissionAction,
} from "../project-hub";
import { PROJECT_API_SCOPES, actorHasApiScope } from "../../src/lib/project-hub.mjs";

const PROJECT_PREFIX = "/api/project-hub";
const MAX_BODY_BYTES = 512 * 1024;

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

function parseBody(body: string | undefined): Record<string, unknown> | null {
  const text = String(body ?? "").trim();
  if (!text) return {};
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type OpInput = Record<string, unknown>;
const POST_ROUTES: Record<string, (input: OpInput) => Promise<unknown>> = {
  "save-submission": projectHubSaveSubmission,
  "submission-action": projectHubSubmissionAction,
  "save-knowledge": projectHubSaveKnowledge,
  "knowledge-action": projectHubKnowledgeAction,
  "save-deliverable": projectHubSaveDeliverable,
  "save-milestone": projectHubSaveMilestone,
  "save-risk": projectHubSaveRisk,
  "save-action": projectHubSaveAction,
  "save-meeting": projectHubSaveMeeting,
  "meeting-action": projectHubMeetingAction,
  /* 12-29 团队协作改造：开发记录（append-only）+ 项目主体基线包导出（令牌需 record.write / baseline.read）。 */
  "save-dev-record": projectHubSaveDevRecord,
  "export-baseline": projectHubExportBaseline,
};

/** 接口路由 → 所需令牌权限（12-29 权限化：管理员给令牌授权限，服务端逐接口校验；会话身份走角色 RBAC 不受限）。 */
const ROUTE_SCOPE: Record<string, string> = {
  "state": "project.read",
  "save-submission": "submission.write",
  "submission-action": "submission.write",
  "save-deliverable": "submission.write",
  "save-milestone": "submission.write",
  "save-risk": "submission.write",
  "save-action": "submission.write",
  "save-meeting": "submission.write",
  "meeting-action": "submission.write",
  "save-knowledge": "memory.write",
  "knowledge-action": "memory.write",
  "save-dev-record": "record.write",
  "export-baseline": "baseline.read",
};

async function resolveActor(req: HubHttpRequest): Promise<{ ok: true; actor: Actor } | { ok: false; response: HubHttpResponse }> {
  const bearer = bearerToken(req.headers);
  if (bearer.startsWith("phb_")) {
    const actor = await resolveProjectTokenActor(bearer);
    if (!actor) return { ok: false, response: json(401, { ok: false, error: "项目 API 令牌无效或已吊销" }) };
    return { ok: true, actor };
  }
  const auth = authenticateHubRequest(req);
  if (!auth.ok) return auth;
  const user = auth.user as { id?: unknown; username?: unknown; displayName?: unknown; role?: unknown };
  return {
    ok: true,
    actor: {
      id: String(user.id ?? ""), name: String(user.displayName ?? "").trim() || String(user.username ?? ""),
      username: String(user.username ?? ""), isHubAdmin: user.role === "admin", mode: "team",
    },
  };
}

/** 处理 `/api/project-hub/*` 请求；非本前缀返回 null（交回 `/api/hub/*` 处理）。 */
export async function handleProjectHubHttpRequest(req: HubHttpRequest): Promise<HubHttpResponse | null> {
  const pathname = String(req.path || "/").split("?")[0].replace(/\/+$/, "") || "/";
  if (pathname !== PROJECT_PREFIX && !pathname.startsWith(`${PROJECT_PREFIX}/`)) return null;
  const method = String(req.method || "GET").toUpperCase();
  if (!isProjectHubEnabledSync()) {
    return json(403, { ok: false, error: "项目协同未开启：请管理员先在 设置 →「团队与项目」→「项目协同」右上角打开开关" });
  }
  const auth = await resolveActor(req);
  if (!auth.ok) return auth.response;
  const actor = auth.actor;
  /* Hub 登录会话用户按普通账号「功能展示」校验；项目 API 令牌按令牌自身角色/功能放开。 */
  if (!actor.projectRole && !accountFeatureAllowed("project-hub", accountAccessOfUser(actor.id))) {
    return json(403, { ok: false, error: "项目协同未对你的账号开放（请联系管理员在 登录与团队 → 账号权限与功能展示 中开启）" });
  }
  const route = pathname.slice(PROJECT_PREFIX.length).replace(/^\/+/, "");

  /* 令牌权限校验（会话身份不受限）：缺权限直接 403，并告知缺哪一项。
   * 12-29 审查：令牌改默认拒绝 —— 未登记在 ROUTE_SCOPE 的端点对令牌一律 403（新增路由漏登记不会默认放行）；ping 仅返回自身身份，免 scope。 */
  const requiredScope = ROUTE_SCOPE[route];
  if (actor.mode === "token" && route !== "ping") {
    if (!requiredScope) return json(403, { ok: false, error: "该接口未登记令牌权限，默认拒绝（请联系管理员或升级后重试）" });
    if (!actorHasApiScope(actor, requiredScope)) {
      const label = PROJECT_API_SCOPES.find((s) => s.id === requiredScope)?.label ?? requiredScope;
      return json(403, { ok: false, error: `令牌缺少权限：${label}（${requiredScope}）` });
    }
  }

  return runWithActorContext(actor, async () => {
    if (route === "ping" && method === "GET") {
      return json(200, {
        ok: true, tokenScoped: Boolean(actor.projectRole),
        actor: { name: actor.name, role: actor.projectRole ?? (actor.isHubAdmin ? "admin" : "user"), projectId: actor.projectId ?? "" },
      });
    }
    if (route === "state") {
      if (method !== "GET") return json(405, { ok: false, error: "只支持 GET" });
      const state = await projectHubGetState();
      const ok = Boolean((state as { ok?: unknown })?.ok);
      return json(ok ? 200 : 400, state);
    }
    if (method === "POST" && route in POST_ROUTES) {
      const body = parseBody(req.body);
      if (!body) return json(400, { ok: false, error: "请求体必须是 JSON 对象（≤512KB）" });
      const result = await POST_ROUTES[route](body) as { ok?: boolean };
      return json(result && result.ok === false ? 400 : 200, result);
    }
    return json(404, { ok: false, error: `未知的项目协同端点：${method} ${pathname}` });
  });
}
