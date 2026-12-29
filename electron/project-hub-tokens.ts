/**
 * 项目 API 令牌（12-29）：给容器智能体 / 远程脚本 / 局域网客户端用的项目级凭据。
 *
 * 令牌形态 `phb_<64位hex>`；落盘只存 sha256 hash（在项目主档 apiTokens 里，快照只返回公开字段）。
 * 用令牌调用 Hub HTTP 项目 API 时，身份被收窄到「该令牌绑定的项目 + 绑定角色/厂家」（projectAccessOf 里判定），
 * 不是系统管理员、看不到别的项目；吊销立即失效。⛔ 原值只在创建时返回一次。
 */
import crypto from "node:crypto";
import { logActivity, op, readProjectHubStore, requireProject, str, uid, withStore, type Actor, type Input, type OpResult } from "./project-hub-core";
import { PROJECT_API_SCOPE_IDS, PROJECT_ROLES, normalizeApiScopes, projectRoleMeta, templateApiScopes } from "../src/lib/project-hub.mjs";
import type { ProjectApiToken } from "../src/lib/project-hub.mjs";

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** 生成项目 API 令牌（仅甲方负责人/管理员；原值只在本次返回值里出现一次）。 */
export async function projectHubCreateToken(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const { project, access } = requireProject(store, actor, str(input?.projectId));
    if (!access.canManageMembers) throw new Error("只有甲方项目负责人（或系统管理员）可以创建项目 API 令牌");
    const role = str(input?.role) || "vendor_member";
    const meta = projectRoleMeta(role);
    if (!meta || !PROJECT_ROLES.some((r) => r.id === role)) throw new Error("未知的项目角色");
    let companyId = str(input?.companyId);
    if (meta.group === "vendor") {
      if (!companyId) companyId = access.isVendor ? access.companyId : "";
      if (!companyId) throw new Error("厂家角色的令牌必须指定所属厂家单位（companyId）");
      const company = store.companies.find((c) => c.id === companyId);
      const vendors = new Set(project.subsystems.map((s) => s.vendorCompanyId));
      if (!company || !vendors.has(companyId)) {
        throw new Error("令牌绑定的厂家单位不在该项目里（需是承接子系统的厂家）");
      }
    } else {
      companyId = "";
    }
    const label = str(input?.label).slice(0, 60) || `${meta.label}令牌`;
    /* 12-29 权限化 + 审查修正：支持 template=custom；显式 scopes 必须是数组；null/非数组一律拒绝，模板不存在报错。
     * 模板与勾选同时给出且不一致时按勾选保存（desktop token 不落 template 字段，无审计歧义）。 */
    const tplRaw = str(input?.template);
    const templateScopes = tplRaw && tplRaw !== "custom" ? templateApiScopes(tplRaw) : null;
    if (tplRaw && tplRaw !== "custom" && !templateScopes) throw new Error("未知的令牌权限模板");
    let scopes: string[];
    if (input?.scopes !== undefined) {
      if (!Array.isArray(input.scopes)) throw new Error("权限列表必须是接口权限 id 数组");
      scopes = normalizeApiScopes(input.scopes);
      if (scopes.length === 0) throw new Error("至少授予一项接口权限");
    } else if (templateScopes) {
      scopes = templateScopes;
    } else if (tplRaw === "custom") {
      throw new Error("自定义权限需至少勾选一项接口权限");
    } else {
      scopes = [...PROJECT_API_SCOPE_IDS];
    }
    /* 到期时间：支持 expiresAt（毫秒时间戳）或 expiresInDays（天数，0 = 永不过期）。 */
    const now = Date.now();
    let expiresAt = 0;
    if (input?.expiresAt !== undefined && input.expiresAt !== null && input.expiresAt !== "") expiresAt = Number(input.expiresAt) || 0;
    else if (input?.expiresInDays !== undefined) expiresAt = Math.max(0, Number(input.expiresInDays) || 0) > 0 ? now + Math.max(0, Number(input.expiresInDays)) * 86400000 : 0;
    if (expiresAt && expiresAt <= now) throw new Error("令牌到期时间必须晚于当前时间");
    const raw = `phb_${crypto.randomBytes(24).toString("hex")}`;
    const activeCount = store.apiTokens.filter((t) => t.projectId === project.id && !t.revokedAt).length;
    const token: ProjectApiToken = {
      id: uid("tok"), projectId: project.id, label: label || `令牌-${activeCount + 1}`, hash: sha256(raw), role: role as ProjectApiToken["role"],
      scopes,
      ...(expiresAt ? { expiresAt } : {}),
      ...(str(input?.note) ? { note: str(input?.note).slice(0, 200) } : {}),
      ...(companyId ? { companyId } : {}), createdBy: actor.id, createdByName: actor.name, createdAt: now,
    };
    store.apiTokens.push(token);
    logActivity(store, project.id, actor, "token", `创建项目 API 令牌「${token.label}」（${meta.label}，${scopes.length} 项权限${expiresAt ? `，${new Date(expiresAt).toLocaleDateString()} 到期` : ""}）`, { type: "token", id: token.id });
    /* ⛔ 原值只出现在 result.token（一次性）；快照里只有公开字段。 */
    return { id: token.id, label: token.label, role: token.role, companyId: token.companyId ?? "", scopes, expiresAt: expiresAt || 0, token: raw };
  });
}

/** 吊销项目 API 令牌（立即失效；仅甲方负责人/管理员）。 */
export async function projectHubRevokeToken(input: Input): Promise<OpResult> {
  return op(({ store, actor }) => {
    const tokenId = str(input?.tokenId) || str(input?.id);
    if (!tokenId) throw new Error("缺少要吊销的令牌 id");
    const token = store.apiTokens.find((t) => t.id === tokenId);
    if (!token) throw new Error("令牌不存在");
    const { project, access } = requireProject(store, actor, token.projectId);
    if (!access.canManageMembers) throw new Error("只有甲方项目负责人（或系统管理员）可以吊销项目 API 令牌");
    if (token.revokedAt) return { id: token.id, alreadyRevoked: true };
    token.revokedAt = Date.now();
    logActivity(store, project.id, actor, "token", `吊销项目 API 令牌「${token.label}」`, { type: "token", id: token.id });
    return { id: token.id };
  });
}

/** 校验项目 API 令牌并返回受限 actor（不存在/吊销/格式错返回 null）；限频回写 lastUsedAt。 */
export async function resolveProjectTokenActor(rawToken: string): Promise<Actor | null> {
  const raw = String(rawToken ?? "").trim();
  if (!raw.startsWith("phb_")) return null;
  const hash = sha256(raw);
  const store = await readProjectHubStore();
  const hit = store.apiTokens.find((t) => t.hash === hash && !t.revokedAt);
  if (!hit) return null;
  /* 12-29 权限化：过期令牌按无效处理（与吊销同一口径）。 */
  if (hit.expiresAt && Number(hit.expiresAt) <= Date.now()) return null;
  if (!hit.lastUsedAt || Date.now() - hit.lastUsedAt > 60_000) {
    void withStore((s) => {
      const target = s.apiTokens.find((t) => t.id === hit.id && !t.revokedAt);
      if (target) target.lastUsedAt = Date.now();
    }).catch(() => undefined);
  }
  return {
    id: `token:${hit.id}`, name: `令牌:${hit.label}`, username: `token:${hit.id}`,
    isHubAdmin: false, mode: "token",
    projectRole: hit.role, companyId: hit.companyId ?? "", projectId: hit.projectId,
    /* 12-29 审查：缺 scopes 的旧令牌不再自动获得新增的高敏权限（record.write / baseline.read），
     * 只保留改造前已有的四类能力；需要新权限时由管理员重新签发。 */
    tokenScopes: Array.isArray(hit.scopes) ? normalizeApiScopes(hit.scopes) : ["project.read", "submission.write", "record.read", "memory.write"],
  };
}
