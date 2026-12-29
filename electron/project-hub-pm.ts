/**
 * 外部厂家 PM 系统适配器（12-29）：标准桥接协议（Bridge）+ Jira REST API v2。
 *
 * 只做协议转换与 HTTP 调用（经 guardedFetch：Electron net、超时 20s、同源串行）；
 * 合并/冲突/字段所有权全部在 `src/lib/project-hub-sync.mjs` 纯函数里。
 * ⛔ 令牌只从 pm-secrets.json 读，绝不写日志、不进返回给渲染层的任何字段。
 * 协议说明见 docs/PM-BRIDGE-PROTOCOL.md。
 */
import { guardedFetch } from "./net-guard";
import { buildBridgePushPayload, normalizePmUrl, parseBridgePushResponse, parseBridgePullResponse, parseJiraIssues, pickJiraTransition } from "../src/lib/project-hub-sync.mjs";
import type { ExternalSyncItem, PushPlanItem } from "../src/lib/project-hub-sync.mjs";
import type { ExternalPmMapping } from "../src/lib/project-hub.mjs";

export type PmSecret = { token: string };
export type PmPushResult = { clientId: string; externalId: string; updatedAt?: number; error?: string; warning?: string };

const TIMEOUT_MS = 20_000;
const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json" };

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 统一 HTTP JSON 请求：网络错误转中文；非 2xx 抛出带状态码与响应摘要的错误。 */
async function requestJson(url: string, init: RequestInit, label: string): Promise<any> {
  let response: Response;
  try {
    response = await guardedFetch(url, init, { timeoutMs: TIMEOUT_MS });
  } catch (error) {
    throw new Error(`无法连接外部 PM 系统（${label}）：${errText(error).slice(0, 200)}`);
  }
  const text = await response.text().catch(() => "");
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (response.status < 200 || response.status >= 300) {
    const detail = String(data?.error ?? data?.errorMessages?.[0] ?? data?.message ?? text ?? "").trim().slice(0, 240);
    const hint = response.status === 401 || response.status === 403 ? "（请检查访问令牌/账号权限）" : "";
    throw new Error(`${label}失败（HTTP ${response.status}）${hint}${detail ? `：${detail}` : ""}`);
  }
  if (data && data.ok === false) {
    throw new Error(`${label}失败：${String(data.error ?? data.message ?? "外部系统返回 ok=false").slice(0, 240)}`);
  }
  return data;
}

function baseUrl(pm: ExternalPmMapping): string {
  const url = normalizePmUrl(pm.url);
  if (!url) throw new Error("外部 PM 系统地址缺失或不是 http/https 地址");
  return url;
}

function bridgeHeaders(secret: PmSecret): Record<string, string> {
  return { ...JSON_HEADERS, ...(secret.token ? { Authorization: `Bearer ${secret.token}` } : {}) };
}

/** Jira 认证：填了用户名 ⇒ Basic（邮箱 + API Token，Jira Cloud 常用）；没填 ⇒ Bearer（PAT，数据中心常用）。 */
function jiraHeaders(secret: PmSecret, username?: string): Record<string, string> {
  const user = String(username ?? "").trim();
  const auth = user
    ? `Basic ${Buffer.from(`${user}:${secret.token}`, "utf8").toString("base64")}`
    : `Bearer ${secret.token}`;
  return { ...JSON_HEADERS, Authorization: auth };
}

/* ── 标准桥接协议（Bridge） ─────────────────────────────────────────────── */

function bridgeItemsUrl(pm: ExternalPmMapping, sinceMs?: number): string {
  const query = new URLSearchParams({ project: String(pm.externalProjectId ?? "") });
  if (sinceMs && sinceMs > 0) query.set("since", String(Math.floor(sinceMs)));
  return `${baseUrl(pm)}/api/harness-pm/v1/items?${query.toString()}`;
}

/* ── 对外统一入口 ───────────────────────────────────────────────────────── */

/** 测试连接：Bridge 调 ping；Jira 调 /rest/api/2/myself（返回当前登录账号名）。 */
export async function pmPing(pm: ExternalPmMapping, secret: PmSecret): Promise<{ ok: true; message: string }> {
  if (pm.adapter === "bridge") {
    const data = await requestJson(`${baseUrl(pm)}/api/harness-pm/v1/ping`, { headers: bridgeHeaders(secret) }, "桥接 ping");
    const name = String(data?.name ?? data?.system ?? "").trim();
    return { ok: true, message: `桥接服务可用${name ? `：${name}` : ""}` };
  }
  if (pm.adapter === "jira") {
    const data = await requestJson(`${baseUrl(pm)}/rest/api/2/myself`, { headers: jiraHeaders(secret, pm.username) }, "Jira 身份校验");
    const who = String(data?.displayName ?? data?.name ?? data?.emailAddress ?? data?.accountId ?? "").trim();
    return { ok: true, message: `Jira 连接正常${who ? `（${who}）` : ""}` };
  }
  throw new Error("未选择连接器协议（仅支持标准桥接协议 / Jira）");
}

/** 拉取外部条目（统一形状；里程碑条目会被合并层忽略）。 */
export async function pmPull(pm: ExternalPmMapping, secret: PmSecret, sinceMs?: number): Promise<ExternalSyncItem[]> {
  if (pm.adapter === "bridge") {
    const data = await requestJson(bridgeItemsUrl(pm, sinceMs), { headers: bridgeHeaders(secret) }, "桥接拉取");
    const items = parseBridgePullResponse(data);
    if (items.length === 0 && data && typeof data === "object" && !Array.isArray(data.items) && !Array.isArray(data)) {
      throw new Error("桥接拉取响应缺少 items 数组（需按协议返回 { ok, items: [...] }）");
    }
    return items;
  }
  if (pm.adapter === "jira") {
    const base = baseUrl(pm);
    const key = String(pm.externalProjectId ?? "").replace(/"/g, "").trim();
    if (!key) throw new Error("缺少 Jira 项目 Key");
    const jql = `project = "${key}" ORDER BY updated ASC`;
    const all: ExternalSyncItem[] = [];
    let startAt = 0;
    for (let page = 0; page < 6; page += 1) {
      const params = new URLSearchParams({
        jql, startAt: String(startAt), maxResults: "100",
        fields: "summary,status,duedate,assignee,updated,description,priority,issuetype",
      });
      const data = await requestJson(`${base}/rest/api/2/search?${params.toString()}`, { headers: jiraHeaders(secret, pm.username) }, "Jira 拉取");
      const issues = Array.isArray(data?.issues) ? data.issues : [];
      all.push(...parseJiraIssues({ issues }));
      const total = Number(data?.total) || 0;
      startAt += issues.length;
      if (issues.length === 0 || startAt >= total || all.length >= 400) break;
    }
    return all;
  }
  throw new Error("未选择连接器协议（仅支持标准桥接协议 / Jira）");
}

/** 推送本地条目：新增/更新；Jira 的更新按字段所有权只写本地权威字段，状态转移按工作流匹配。 */
export async function pmPush(pm: ExternalPmMapping, secret: PmSecret, items: PushPlanItem[]): Promise<PmPushResult[]> {
  if (items.length === 0) return [];
  if (pm.adapter === "bridge") {
    const payload = buildBridgePushPayload(items);
    const url = `${bridgeItemsUrl(pm)}`;
    const data = await requestJson(url, { method: "POST", headers: bridgeHeaders(secret), body: JSON.stringify({ project: String(pm.externalProjectId ?? ""), items: payload }) }, "桥接推送");
    const receipts = parseBridgePushResponse(data);
    return items.map((item) => {
      const hit = receipts.find((r) => r.clientId === item.localId);
      return hit
        ? { clientId: item.localId, externalId: hit.externalId, updatedAt: hit.updatedAt || 0, ...(hit.error ? { error: hit.error } : {}) }
        : { clientId: item.localId, externalId: "", error: "桥接响应缺少该条目的回执" };
    });
  }
  if (pm.adapter === "jira") {
    const base = baseUrl(pm);
    const projectKey = String(pm.externalProjectId ?? "").trim();
    const results: PmPushResult[] = [];
    for (const item of items) {
      const headers = jiraHeaders(secret, pm.username);
      const issueKind = item.type === "milestone" ? "milestone" : "deliverable";
      let key = item.externalId;
      let warning = "";
      try {
        if (item.create) {
          const fields: Record<string, unknown> = {
            project: { key: projectKey },
            summary: item.name.slice(0, 250),
            issuetype: { name: "Task" },
          };
          const desc = item.type === "milestone" ? item.note : (item.acceptanceCriteria || item.note);
          if (desc) fields.description = desc.slice(0, 30000);
          if (item.dueDate) fields.duedate = item.dueDate;
          const created = await requestJson(`${base}/rest/api/2/issue`, { method: "POST", headers, body: JSON.stringify({ fields }) }, "Jira 新建 Issue");
          key = String(created?.key ?? created?.id ?? "").trim();
          if (!key) throw new Error("Jira 新建未返回 Issue Key");
        } else {
          const fields: Record<string, unknown> = { summary: item.name.slice(0, 250) };
          if (item.type === "deliverable" && item.acceptanceCriteria) fields.description = item.acceptanceCriteria.slice(0, 30000);
          if (item.type === "milestone" && item.dueDate) fields.duedate = item.dueDate;
          await requestJson(`${base}/rest/api/2/issue/${encodeURIComponent(key)}`, { method: "PUT", headers, body: JSON.stringify({ fields }) }, "Jira 更新 Issue");
        }
        const shouldTransition = item.type === "milestone" || item.flags?.statusChanged || item.create;
        if (key && shouldTransition && item.status) {
          warning = await jiraTransition(base, headers, key, item.status, issueKind);
        }
        results.push({ clientId: item.localId, externalId: key, updatedAt: Date.now(), ...(warning ? { warning } : {}) });
      } catch (error) {
        results.push({ clientId: item.localId, externalId: key || "", error: errText(error).slice(0, 240) });
      }
    }
    return results;
  }
  throw new Error("未选择连接器协议（仅支持标准桥接协议 / Jira）");
}

/** 尝试把 Jira Issue 转到与本地状态匹配的列；返回空串=成功/无需转，非空=提示文本。 */
async function jiraTransition(base: string, headers: Record<string, string>, key: string, localStatus: string, kind: string): Promise<string> {
  try {
    const data = await requestJson(`${base}/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, { headers }, "Jira 查询工作流转移");
    const id = pickJiraTransition(data?.transitions, localStatus, kind);
    if (!id) return `Jira 工作流里没有匹配「${localStatus}」的目标状态，已跳过状态变更`;
    await requestJson(`${base}/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, { method: "POST", headers, body: JSON.stringify({ transition: { id } }) }, "Jira 执行状态转移");
    return "";
  } catch (error) {
    return `Jira 状态变更未生效：${errText(error).slice(0, 160)}`;
  }
}
