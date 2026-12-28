/**
 * Hub 运行时状态与启动解析（12-28）：决定本次进程的 userData（运行时根）与当前登录身份。
 *
 * 启动时序（必须在 main.ts 的 `app.setPath("userData", …)` **之前**调用 `initHubRuntime`）：
 *   · 个人模式：userData = 传入的 baseUserData（原有单用户数据，零迁移、零门禁）；
 *   · 团队模式 + 有效一次性启动票据（--hub-launch=<ticket>）：userData = 该用户的运行时根
 *       - 共享智能体模式：baseUserData（全员同一套智能体能力/配置/数据）；
 *       - 用户名独立文件模式：<hubRoot>/runtimes/<username>（每用户独立目录，互不可见）；
 *   · 团队模式 + 无票据 / 票据过期 / 账户停用 / 会话失效：userData = <hubRoot>/prelogin（隔离空目录）
 *       ⇒ 界面只显示登录门禁，⛔ 未认证时绝不把共享/个人真实数据目录挂给进程（fail-closed）。
 *
 * 跨用户访问边界：`assertHubPathAccess` 由 fs-ipc 等文件通道调用；规则在 src/lib/hub-auth.mjs 的 runtimePathAccess。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { effectiveRuntimeRoot, normalizeHubConfig, publicUser, runtimePathAccess, isPathInside } from "../../src/lib/hub-auth.mjs";
import type { HubConfig, PublicHubUser } from "../../src/lib/hub-auth.mjs";
import { ensureHubDir, hubControlRoot, hubRuntimesRoot } from "./paths";
import { appendAudit, consumeLaunchTicket, findUserById, readHubConfig, readLaunchArg, sessionAliveById } from "./store";

export type HubRuntimeKind = "personal" | "shared" | "isolated" | "prelogin";
export type HubBootState = {
  baseUserData: string;
  controlRoot: string;
  mode: "personal" | "team";
  teamMode: "shared" | "isolated";
  authenticated: boolean;
  user: PublicHubUser | null;
  userId: string;
  sessionId: string;
  runtimeRoot: string;
  runtimeKind: HubRuntimeKind;
};

let bootState: HubBootState | null = null;

/** 写运行时目录标记（每用户独立运行时根下的 runtime.json：证明归属，便于排查与备份时识别）。 */
function ensureRuntimeDir(root: string, username: string, config: HubConfig): void {
  ensureHubDir(root);
  const marker = path.join(root, "runtime.json");
  if (!fs.existsSync(marker)) {
    fs.writeFileSync(marker, `${JSON.stringify({ kind: "local", username, teamMode: config.teamMode, createdAt: Date.now() }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  }
}

/** 未登录时的隔离运行时根：<hubRoot>/prelogin；连它都建不了就退到系统临时目录（⛔ 绝不回退到共享/个人真实数据）。 */
function preloginRuntimeRoot(controlRoot: string, base: string, config: HubConfig): string {
  const primary = path.join(controlRoot, "prelogin");
  const candidates = [primary, path.join(os.tmpdir(), "codex-harness-hub-prelogin")];
  for (const dir of candidates) {
    try {
      ensureHubDir(dir);
      bootState = {
        baseUserData: base,
        controlRoot,
        mode: "team",
        teamMode: config.teamMode,
        authenticated: false,
        user: null,
        userId: "",
        sessionId: "",
        runtimeRoot: dir,
        runtimeKind: "prelogin",
      };
      return dir;
    } catch { /* 试下一个候选 */ }
  }
  /* 实在建不出来（磁盘只读等极端情况）：退到临时目录候选本身 —— ⛔ 仍绝不返回 base（团队模式未登录绝不挂真实数据）。 */
  const fallback = candidates[candidates.length - 1];
  bootState = { baseUserData: base, controlRoot, mode: "team", teamMode: config.teamMode, authenticated: false, user: null, userId: "", sessionId: "", runtimeRoot: fallback, runtimeKind: "prelogin" };
  return fallback;
}

/**
 * 启动时解析本次进程的 userData 并记录 Hub 运行时状态（同步；在 app.setPath 之前调用）。
 * 返回值必须作为新的 startupUserData 传给 `app.setPath("userData", …)`。
 */
export function initHubRuntime(baseUserData: string, argv: string[] = process.argv): string {
  const base = path.resolve(String(baseUserData || "."));
  const controlRoot = hubControlRoot();
  let config: HubConfig;
  try {
    config = readHubConfig();
  } catch {
    config = normalizeHubConfig({});
  }
  try {
    if (config.mode !== "team") {
      bootState = { baseUserData: base, controlRoot, mode: "personal", teamMode: config.teamMode, authenticated: true, user: null, userId: "", sessionId: "", runtimeRoot: base, runtimeKind: "personal" };
      return base;
    }
    const ticket = readLaunchArg(argv);
    const consumed = ticket ? consumeLaunchTicket(ticket) : null;
    if (consumed) {
      const user = findUserById(consumed.userId);
      if (user && user.enabled !== false && sessionAliveById(consumed.sessionId, user.id)) {
        const root = effectiveRuntimeRoot({ baseUserData: base, controlRoot, config, username: user.username });
        if (config.teamMode === "isolated") {
          const runtimesRoot = hubRuntimesRoot();
          if (!isPathInside(runtimesRoot, root)) throw new Error("独立运行时路径越界");
          ensureRuntimeDir(root, user.username, config);
        }
        bootState = {
          baseUserData: base,
          controlRoot,
          mode: "team",
          teamMode: config.teamMode,
          authenticated: true,
          user: publicUser(user),
          userId: user.id,
          sessionId: consumed.sessionId,
          runtimeRoot: root,
          runtimeKind: config.teamMode === "isolated" ? "isolated" : "shared",
        };
        appendAudit("runtime-launch", `进入运行时（${bootState.runtimeKind}）`, user.username);
        return root;
      }
      appendAudit("runtime-launch-denied", "启动票据无效或会话已失效", "system");
    }
    return preloginRuntimeRoot(controlRoot, base, config);
  } catch (error) {
    appendAudit("runtime-launch-error", String((error as { message?: unknown })?.message ?? error), "system");
    return preloginRuntimeRoot(controlRoot, base, config);
  }
}

/** 当前进程的 Hub 运行时状态（initHubRuntime 之前调用的降级结果：视为个人模式、不做拦截）。 */
export function hubBootState(): HubBootState {
  if (bootState) return bootState;
  return { baseUserData: "", controlRoot: "", mode: "personal", teamMode: "shared", authenticated: true, user: null, userId: "", sessionId: "", runtimeRoot: "", runtimeKind: "personal" };
}

/** 当前登录用户（未登录/个人模式返回 null）。 */
export function hubCurrentUser(): PublicHubUser | null {
  return hubBootState().user;
}

/** 当前用户是否是管理员（个人模式视为本机管理员，用于设置页入口展示）。 */
export function hubIsAdmin(): boolean {
  const state = hubBootState();
  if (state.mode !== "team") return true;
  return state.authenticated && state.user?.role === "admin";
}

/**
 * 文件访问边界断言（fs-ipc / 媒体协议等本地文件通道调用）：
 *   · 不在团队模式 → 直接放行（个人模式保持既有「任意路径可读写」口径）；
 *   · 团队模式 → 位于控制目录内但又不属于当前用户独立运行时根的路径一律拒绝（跨用户 / 控制数据），并写审计。
 */
export function assertHubPathAccess(targetPath: string): void {
  const state = bootState;
  if (!state || state.mode !== "team" || !state.controlRoot) return;
  const verdict = runtimePathAccess({ targetPath, controlRoot: state.controlRoot, runtimeRoot: state.runtimeRoot });
  if (verdict.allowed) return;
  appendAudit("path-denied", `${String(targetPath ?? "").slice(0, 200)}`, state.user?.username ?? "anonymous");
  throw new Error(verdict.reason || "拒绝访问：跨用户访问被禁止");
}

/** 供设置页展示的运行目录标签（不暴露其它用户目录细节）。 */
export function hubRuntimeLabel(): string {
  const state = hubBootState();
  if (state.runtimeKind === "personal") return "本机个人数据目录";
  if (state.runtimeKind === "shared") return "共享工作区（全员共用同一套智能体配置与数据）";
  if (state.runtimeKind === "isolated") return `独立数据目录（${state.user?.username ?? ""}）`;
  return "未登录（隔离的登录前目录）";
}
