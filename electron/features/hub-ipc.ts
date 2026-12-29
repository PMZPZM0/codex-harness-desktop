/**
 * hub（域，12-28）—— 鉴权登录 / 个人模式与团队模式 / 团队账户管理 / 控制面 HTTP 服务设置。
 *
 * 通道（14 条）：
 *   hub:status / hub:setup-admin / hub:login / hub:logout / hub:get-remembered-login / hub:clear-remembered-login
 *   hub:list-users / hub:create-user / hub:update-user / hub:delete-user
 *   hub:set-mode / hub:set-server / hub:audit
 *   hub:set-account-control
 *
 * ⛔ 所有写操作只信主进程：角色校验（仅管理员可管理账户/切换模式/配置服务）、
 *   不能给自己降级或停用、最后一名管理员保护都在 src/lib/hub-auth.mjs 的 applyUserPolicy 与 store 里；
 *   渲染层只负责展示与收集输入。
 * ⛔ 登录 / 初始化成功 = 建会话 + 一次性启动票据 → 带 `--hub-launch=<ticket>` 重启进入对应运行时根；
 *   票据无效/过期则新进程停在 prelogin 登录页（fail-closed）。
 */
import fs from "node:fs";
import { HUB_MODES, HUB_TEAM_MODES, effectiveAccountAccess } from "../../src/lib/hub-auth.mjs";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import type { HostCaps } from "../runtime/seams";
import { hubHttpStatus, startHubHttpServer, stopHubHttpServer } from "../hub/http-server";
import { hubRememberedLoginFile } from "../hub/paths";
import { relaunchHubApp } from "../hub/relaunch";
import { hubBootState, hubIsAdmin, hubRuntimeLabel } from "../hub/runtime-state";
import { readSecretJson, writeSecretJson } from "../secure-state";
import {
  appendAudit,
  bootstrapAdmin,
  createLaunchTicket,
  createUser,
  deleteUserRecord,
  listSessionsPublic,
  listUsers,
  login,
  publicUsers,
  readAudit,
  readHubConfig,
  revokeSessionById,
  saveHubConfig,
  updateUserRecord,
} from "../hub/store";

const HUB_CHANNELS = [
  "hub:status", "hub:setup-admin", "hub:login", "hub:logout", "hub:get-remembered-login", "hub:clear-remembered-login",
  "hub:list-users", "hub:create-user", "hub:update-user", "hub:delete-user",
  "hub:set-mode", "hub:set-server", "hub:set-account-control", "hub:audit",
];

type Actor = { id: string; username: string; role: "admin" | "user"; enabled: boolean };

/* ── 记住登录账号密码（12-29）：safeStorage 加密落盘在 hub 根目录（密钥库不可用时 secure-state 自动回退明文并 warn）。
 *    ⛔ 只在登录门禁读写；重置密码 / 停用 / 删除账号时清掉对应记忆。 */
type RememberedLogin = { username: string; password: string };

function readRememberedLogin(): RememberedLogin {
  const data = readSecretJson<Partial<RememberedLogin>>(hubRememberedLoginFile());
  return {
    username: typeof data?.username === "string" ? data.username : "",
    password: typeof data?.password === "string" ? data.password : "",
  };
}

function saveRememberedLogin(username: string, password: string): void {
  if (!username || !password) return;
  try { writeSecretJson(hubRememberedLoginFile(), { username, password, savedAt: Date.now() }); } catch { /* 记忆失败不阻塞登录 */ }
}

function clearRememberedLogin(): void {
  try { fs.rmSync(hubRememberedLoginFile(), { force: true }); } catch { /* ignore */ }
}

/** 只清掉与指定用户名匹配的记忆（管理员重置/停用/删除别人时，不误伤当前操作者自己的记忆）。 */
function forgetRememberedFor(username: string): void {
  if (!username) return;
  try { if (readRememberedLogin().username === username) clearRememberedLogin(); } catch { /* ignore */ }
}

/** 读取当前登录态的管理员身份；不满足就抛中文原因（⛔ 权限判定只看主进程状态，不信渲染层参数）。 */
function requireAdminActor(): Actor {
  const state = hubBootState();
  if (state.mode !== "team") throw new Error("团队模式下才支持账户管理（当前是个人模式）");
  if (!state.authenticated || !state.user) throw new Error("请先登录");
  if (state.user.role !== "admin" || state.user.enabled === false) throw new Error("仅管理员可以执行此操作");
  return { id: state.user.id, username: state.user.username, role: "admin", enabled: true };
}

type HubStatusPayload = {
  mode: "personal" | "team";
  teamMode: "shared" | "isolated";
  bootstrapped: boolean;
  authenticated: boolean;
  needsLogin: boolean;
  user: ReturnType<typeof hubBootState>["user"];
  runtimeKind: string;
  runtimeLabel: string;
  canManage: boolean;
  /** 管理员管理普通账号的权限与功能展示（团队模式开关）。 */
  accountControl: { enabled: boolean };
  /** 当前登录用户生效的可见功能与操作权限（管理员/个人模式/开关关闭 = 全部允许）。 */
  accountAccess: { managed: boolean; features: string[]; permissions: string[] };
  server: { enabled: boolean; host: string; port: number; running: boolean; boundPort: number; error: string };
};

/** 当前 Hub 状态快照（登录门禁 / 设置页共用；⛔ 不含任何口令或哈希）。 */
function hubStatusPayload(): HubStatusPayload {
  const state = hubBootState();
  const config = readHubConfig();
  const users = listUsers();
  const http = hubHttpStatus();
  const isTeam = config.mode === "team";
  return {
    mode: config.mode,
    teamMode: config.teamMode,
    bootstrapped: users.length > 0,
    authenticated: isTeam ? state.authenticated : true,
    needsLogin: isTeam && !state.authenticated,
    user: state.user,
    runtimeKind: state.runtimeKind,
    runtimeLabel: hubRuntimeLabel(),
    canManage: hubIsAdmin(),
    accountControl: { enabled: config.accountControl.enabled !== false },
    accountAccess: effectiveAccountAccess(config, state.mode === "team" ? state.user : null),
    server: {
      enabled: isTeam && config.server.enabled,
      host: config.server.host,
      port: config.server.port,
      running: http.running,
      boundPort: http.port,
      error: http.error,
    },
  };
}

/** 登录 / 初始化成功后的统一收尾：建启动票据 → 审计 → 带票据重启进运行时。 */
function enterWithSession(userId: string, username: string, sessionId: string, action: string, detail: string): { ok: true; relaunching: true } {
  const ticket = createLaunchTicket(userId, sessionId);
  appendAudit(action, detail, username);
  relaunchHubApp([`--hub-launch=${ticket}`]);
  return { ok: true, relaunching: true };
}

export const hubFeature = defineFeature<null>({
  id: "hub",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("hub: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("hub:status", () => hubStatusPayload());

    ipcHost.handle("hub:setup-admin", (_event, input: { username?: string; password?: string; displayName?: string } = {}) => {
      const config = readHubConfig();
      if (config.mode !== "team") return { ok: false, error: "当前不是团队模式" };
      if (listUsers().length > 0) return { ok: false, error: "管理员账户已初始化，请直接登录" };
      const created = bootstrapAdmin({ username: String(input?.username ?? ""), password: String(input?.password ?? ""), displayName: String(input?.displayName ?? "") });
      if (!created.ok || !created.user) return { ok: false, error: created.error ?? "初始化失败" };
      const logged = login(String(input?.username ?? ""), String(input?.password ?? ""));
      if (!logged.ok || !logged.token || !logged.sessionId) return { ok: false, error: logged.error ?? "登录失败" };
      return enterWithSession(created.user.id, created.user.username, logged.sessionId, "setup-admin", `初始化管理员 ${created.user.username}`);
    });

    ipcHost.handle("hub:login", (_event, input: { username?: string; password?: string; remember?: boolean } = {}) => {
      const config = readHubConfig();
      if (config.mode !== "team") return { ok: false, error: "当前是个人模式，无需登录" };
      const result = login(String(input?.username ?? ""), String(input?.password ?? ""));
      if (!result.ok || !result.token || !result.user || !result.sessionId) {
        appendAudit("login-failed", `用户名 ${String(input?.username ?? "").trim().slice(0, 40) || "(空)"} 登录失败`, "anonymous");
        return { ok: false, error: result.error ?? "登录失败", retryAfterMs: result.retryAfterMs ?? 0 };
      }
      /* 12-29 记住账号密码：成功才写/清（在重启前同步落盘，避免渲染层竞态）；失败不动已有记忆。 */
      if (input?.remember === true) saveRememberedLogin(result.user.username, String(input?.password ?? ""));
      else clearRememberedLogin();
      return enterWithSession(result.user.id, result.user.username, result.sessionId, "login", "密码登录成功");
    });

    ipcHost.handle("hub:get-remembered-login", () => ({ ok: true, ...readRememberedLogin() }));

    /* 取消勾选「记住账号密码」时立即清掉已保存的记忆（不必等登录成功）。 */
    ipcHost.handle("hub:clear-remembered-login", () => {
      clearRememberedLogin();
      return { ok: true };
    });

    ipcHost.handle("hub:logout", () => {
      const state = hubBootState();
      if (state.mode !== "team") return { ok: false, error: "个人模式没有登录态" };
      if (state.authenticated && state.sessionId) {
        revokeSessionById(state.sessionId);
        appendAudit("logout", "退出登录", state.user?.username ?? "");
      }
      relaunchHubApp([]);
      return { ok: true, relaunching: true };
    });

    ipcHost.handle("hub:list-users", () => {
      requireAdminActor();
      const online = new Set(listSessionsPublic().map((session) => session.userId));
      return { ok: true, users: publicUsers().map((user) => ({ ...user, online: online.has(user.id) })) };
    });

    ipcHost.handle("hub:create-user", (_event, input: { username?: string; password?: string; displayName?: string; role?: string } = {}) => {
      const actor = requireAdminActor();
      const created = createUser({
        username: String(input?.username ?? ""),
        password: String(input?.password ?? ""),
        displayName: String(input?.displayName ?? ""),
        role: input?.role === "admin" ? "admin" : "user",
      });
      if (!created.ok || !created.user) return { ok: false, error: created.error ?? "创建失败" };
      appendAudit("user-create", `创建用户 ${created.user.username}（${created.user.role}）`, actor.username);
      return { ok: true, user: created.user };
    });

    ipcHost.handle("hub:update-user", (_event, input: { id?: string; role?: string; enabled?: boolean; displayName?: string; password?: string; policy?: { features?: string[]; permissions?: string[] } } = {}) => {
      const actor = requireAdminActor();
      /* 账号权限与功能展示由团队模式开关托管：关闭时不允许再单独改（已保存配置保留但不生效）。 */
      if (input?.policy !== undefined && readHubConfig().accountControl.enabled === false) {
        return { ok: false, error: "管理员管理普通账号的权限与功能展示已关闭：请先在团队模式里打开开关" };
      }
      const updated = updateUserRecord(actor.id, String(input?.id ?? ""), {
        role: input?.role,
        enabled: input?.enabled,
        displayName: input?.displayName,
        password: input?.password ? String(input.password) : undefined,
        ...(input?.policy !== undefined ? { policy: input.policy } : {}),
      });
      if (!updated.ok) return { ok: false, error: updated.error ?? "更新失败" };
      /* 重置密码 / 停用账号：清掉该用户名匹配的「记住账号密码」，避免下次自动填旧口令。 */
      if (input?.password !== undefined || input?.enabled === false) {
        const targetName = updated.user?.username ?? listUsers().find((u) => u.id === String(input?.id ?? ""))?.username ?? "";
        forgetRememberedFor(targetName);
      }
      appendAudit("user-update", `更新用户 ${updated.user?.username ?? input?.id ?? ""}${input?.policy !== undefined ? "（权限与功能展示）" : ""}`, actor.username);
      return { ok: true, user: updated.user };
    });

    /* 12-29：团队模式开关 —— 管理员管理普通账号的权限与功能展示（默认开启；关闭后普通账号统一按默认完整功能）。 */
    ipcHost.handle("hub:set-account-control", (_event, input: { enabled?: boolean } = {}) => {
      const actor = requireAdminActor();
      const next = saveHubConfig({ accountControl: { enabled: input?.enabled !== false } });
      appendAudit("account-control", `管理员管理普通账号的权限与功能展示：${next.accountControl.enabled ? "开启" : "关闭"}`, actor.username);
      return { ok: true, accountControl: { enabled: next.accountControl.enabled } };
    });

    ipcHost.handle("hub:delete-user", (_event, input: { id?: string } = {}) => {
      const actor = requireAdminActor();
      const targetId = String(input?.id ?? "");
      const targetName = listUsers().find((u) => u.id === targetId)?.username ?? "";
      const removed = deleteUserRecord(actor.id, targetId);
      if (!removed.ok) return { ok: false, error: removed.error ?? "删除失败" };
      forgetRememberedFor(targetName);
      appendAudit("user-delete", `删除用户 ${targetName || targetId}`, actor.username);
      return { ok: true };
    });

    ipcHost.handle("hub:set-mode", async (_event, input: { mode?: string; teamMode?: string } = {}) => {
      const mode = String(input?.mode ?? "");
      if (!HUB_MODES.includes(mode)) return { ok: false, error: "模式只能是 personal 或 team" };
      const current = readHubConfig();
      /* 个人模式：本机操作者就是设备主人，可自行启用团队模式；
         已在团队模式：改模式 / 换工作方式仅管理员可做（避免普通成员把隔离边界关掉）。 */
      if (current.mode === "team") {
        try {
          requireAdminActor();
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : "仅管理员可切换模式" };
        }
      }
      const nextTeamMode = input?.teamMode === undefined ? current.teamMode : String(input.teamMode);
      if (!HUB_TEAM_MODES.includes(nextTeamMode)) return { ok: false, error: "团队工作方式只能是 shared 或 isolated" };
      saveHubConfig({ mode: mode as "personal" | "team", teamMode: nextTeamMode as "shared" | "isolated" });
      appendAudit("mode-set", `模式切换为 ${mode}${mode === "team" ? `（${nextTeamMode === "isolated" ? "用户名独立文件" : "共享智能体"}）` : ""}`, hubBootState().user?.username ?? "local");
      if (mode !== "team") await stopHubHttpServer().catch(() => undefined);
      relaunchHubApp([]);
      return { ok: true, relaunching: true };
    });

    ipcHost.handle("hub:set-server", async (_event, input: { enabled?: boolean; host?: string; port?: number | string } = {}) => {
      let actor: Actor;
      try {
        actor = requireAdminActor();
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "仅管理员可配置服务" };
      }
      const current = readHubConfig();
      const host = input?.host === undefined ? current.server.host : String(input.host).trim();
      const portRaw = Number(input?.port ?? current.server.port);
      if (!host || !Number.isInteger(portRaw) || portRaw <= 0 || portRaw > 65535) {
        return { ok: false, error: "监听地址与端口不合法（端口 1~65535）" };
      }
      saveHubConfig({ server: { enabled: input?.enabled === true, host, port: portRaw } });
      appendAudit("server-config", `控制面 HTTP：${input?.enabled === true ? `启用 ${host}:${portRaw}` : "关闭"}`, actor.username);
      const status = await startHubHttpServer().catch(() => hubHttpStatus());
      return { ok: true, server: { enabled: readHubConfig().server.enabled, host, port: portRaw, running: status.running, boundPort: status.port, error: status.error } };
    });

    ipcHost.handle("hub:audit", (_event, input: { limit?: number } = {}) => {
      requireAdminActor();
      return { ok: true, entries: readAudit(Number(input?.limit) || 50) };
    });

    ctx.effect(() => {
      for (const ch of HUB_CHANNELS) ipcHost.removeHandler(ch);
    });
  },
});
