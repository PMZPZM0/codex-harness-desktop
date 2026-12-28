/**
 * Hub 鉴权 / 团队模式 主进程端到端（12-28）：编译产物 dist-electron/hub/* + electron stub 临时目录。
 * 覆盖：控制面 HTTP API（初始化 / 登录 / 限流 / 角色鉴权 / Cookie CSRF 头 / 用户管理 / 最后管理员保护）、
 *       启动运行时解析（未登录 → prelogin；票据 → 共享根 / 独立目录；一次性票据）、跨用户路径边界断言。
 * ⛔ 没有编译产物则跳过（npm test 前先 build:electron）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

const hubDirCompiled = path.join(process.cwd(), "dist-electron", "hub");
const enabled = existsSync(path.join(hubDirCompiled, "store.js")) && existsSync(path.join(hubDirCompiled, "http-api.js")) && existsSync(path.join(hubDirCompiled, "runtime-state.js"));

/** 加载编译产物（stub electron：appData/app 都指向临时目录）。 */
function loadHub() {
  const require = createRequire(import.meta.url);
  const Module = require("node:module");
  const original = Module._load;
  const home = mkdtempSync(path.join(tmpdir(), "harness-hub-test-"));
  const hub = path.join(home, "hub");
  process.env.CODEX_HARNESS_HUB_DIR = hub;
  Module._load = function patched(request, parent, isMain) {
    if (request === "electron") {
      return {
        app: {
          getPath: () => home,
          isPackaged: false,
          getAppPath: () => process.cwd(),
          getVersion: () => "0.0.0",
          quit: () => undefined,
          relaunch: () => undefined,
        },
        safeStorage: { isEncryptionAvailable: () => false },
      };
    }
    return original.call(this, request, parent, isMain);
  };
  try {
    const store = require(path.join(hubDirCompiled, "store.js"));
    const httpApi = require(path.join(hubDirCompiled, "http-api.js"));
    const runtimeState = require(path.join(hubDirCompiled, "runtime-state.js"));
    return { home, hub, store, httpApi, runtimeState };
  } finally {
    Module._load = original;
  }
}

const call = (httpApi, method, p, body, headers = {}) => {
  const res = httpApi.handleHubRequest({ method, path: p, headers, body: body === undefined ? "" : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, json: JSON.parse(res.body) };
};

test("控制面 HTTP API：初始化管理员 / 登录限流 / 角色鉴权 / Cookie CSRF / 用户管理与管理员保护", { skip: !enabled, timeout: 60_000 }, async () => {
  const { home, store, httpApi } = loadHub();
  try {
    store.saveHubConfig({ mode: "team", teamMode: "isolated" });
    /* 状态：已初始化 false */
    let res = call(httpApi, "GET", "/api/hub/status");
    assert.equal(res.status, 200);
    assert.equal(res.json.mode, "team");
    assert.equal(res.json.teamMode, "isolated");
    assert.equal(res.json.bootstrapped, false);

    /* 未初始化前 users/audit 需登录 ⇒ 401 */
    assert.equal(call(httpApi, "GET", "/api/hub/users").status, 401);

    /* 初始化管理员（首次）*/
    res = call(httpApi, "POST", "/api/hub/setup", { username: "admin", password: "admin123" });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    const adminToken = res.json.token;
    assert.ok(adminToken && adminToken.length > 20);
    assert.match(String(res.headers["set-cookie"] ?? ""), /harness_hub=.*HttpOnly/);
    assert.equal(call(httpApi, "POST", "/api/hub/setup", { username: "evil", password: "123456" }).status, 409, "已初始化后不能再 setup");

    /* 错误密码：401；同一用户名连续失败触发限流 429（用独立用户名避免锁住 admin） */
    for (let i = 0; i < 5; i++) {
      const bad = call(httpApi, "POST", "/api/hub/login", { username: "nobody", password: "wrong-pass" });
      assert.equal(bad.status, 401, `第 ${i + 1} 次错误密码应 401`);
    }
    const blocked = call(httpApi, "POST", "/api/hub/login", { username: "nobody", password: "wrong-pass" });
    assert.equal(blocked.status, 429, "超过阈值应 429");
    assert.ok(blocked.json.retryAfterMs > 0);

    /* admin 登录 / me / 创建成员 */
    res = call(httpApi, "POST", "/api/hub/login", { username: "admin", password: "admin123" });
    assert.equal(res.status, 200);
    const bearer = { authorization: `Bearer ${res.json.token}` };
    assert.equal(call(httpApi, "GET", "/api/hub/me", undefined, bearer).json.user.username, "admin");
    res = call(httpApi, "POST", "/api/hub/users", { username: "alice", password: "alice123", displayName: "Alice", role: "user" }, bearer);
    assert.equal(res.status, 200);
    const aliceId = res.json.user.id;

    /* 普通成员：读成员列表 403；能读自己的 runtime */
    const aliceLogin = call(httpApi, "POST", "/api/hub/login", { username: "alice", password: "alice123" });
    assert.equal(aliceLogin.status, 200);
    const aliceBearer = { authorization: `Bearer ${aliceLogin.json.token}` };
    assert.equal(call(httpApi, "GET", "/api/hub/users", undefined, aliceBearer).status, 403);
    const runtime = call(httpApi, "GET", "/api/hub/runtime", undefined, aliceBearer);
    assert.equal(runtime.status, 200);
    assert.equal(runtime.json.runtime.kind, "isolated");

    /* Cookie 鉴权的写请求必须带 x-hub-requested-with（防 CSRF）；带上才 200 */
    const cookie = { cookie: `harness_hub=${encodeURIComponent(aliceLogin.json.token)}` };
    assert.equal(call(httpApi, "POST", "/api/hub/logout", {}, cookie).status, 403);
    assert.equal(call(httpApi, "POST", "/api/hub/logout", {}, { ...cookie, "x-hub-requested-with": "harness-hub" }).status, 200);
    assert.equal(call(httpApi, "GET", "/api/hub/me", undefined, aliceBearer).status, 401, "登出后令牌失效");

    /* 管理员保护：不能给自己降级 / 停用 / 删除 */
    const adminId = call(httpApi, "GET", "/api/hub/me", undefined, bearer).json.user.id;
    assert.equal(call(httpApi, "PATCH", `/api/hub/users/${adminId}`, { role: "user" }, bearer).status, 400);
    assert.equal(call(httpApi, "PATCH", `/api/hub/users/${adminId}`, { enabled: false }, bearer).status, 400);
    assert.equal(call(httpApi, "DELETE", `/api/hub/users/${adminId}`, undefined, bearer).status, 400);

    /* 停用 alice ⇒ 已有会话失效、无法再登录；重新启用后恢复 */
    assert.equal(call(httpApi, "PATCH", `/api/hub/users/${aliceId}`, { enabled: false }, bearer).status, 200);
    const afterDisable = call(httpApi, "POST", "/api/hub/login", { username: "alice", password: "alice123" });
    assert.equal(afterDisable.status, 401);
    assert.match(afterDisable.json.error, /停用/);
    assert.equal(call(httpApi, "PATCH", `/api/hub/users/${aliceId}`, { enabled: true }, bearer).status, 200);
    assert.equal(call(httpApi, "POST", "/api/hub/login", { username: "alice", password: "alice123" }).status, 200);

    /* 改密后旧会话失效 */
    const relog = call(httpApi, "POST", "/api/hub/login", { username: "alice", password: "alice123" });
    const oldBearer = { authorization: `Bearer ${relog.json.token}` };
    assert.equal(call(httpApi, "PATCH", `/api/hub/users/${aliceId}`, { password: "newpass99" }, bearer).status, 200);
    assert.equal(call(httpApi, "GET", "/api/hub/me", undefined, oldBearer).status, 401, "重置密码后旧令牌失效");
    assert.equal(call(httpApi, "POST", "/api/hub/login", { username: "alice", password: "newpass99" }).status, 200);

    /* 审计有记录；未知路由 404 / 错方法 405 */
    const audit = call(httpApi, "GET", "/api/hub/audit", undefined, bearer);
    assert.equal(audit.status, 200);
    assert.ok(audit.json.audit.some((entry) => entry.action === "setup-admin"));
    assert.ok(audit.json.audit.some((entry) => entry.action === "login-failed"));
    assert.equal(call(httpApi, "GET", "/api/hub/not-exist").status, 404);
    assert.equal(call(httpApi, "PUT", "/api/hub/login", {}).status, 405);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("启动运行时解析：未登录落 prelogin 隔离目录；一次性票据进独立/共享根；跨用户路径被拒绝", { skip: !enabled, timeout: 60_000 }, async () => {
  const { home, hub, store, runtimeState } = loadHub();
  try {
    const base = path.join(home, "base-data");
    mkdirSync(base, { recursive: true });
    writeFileSync(path.join(base, "app-settings.json"), "{}", "utf8");
    store.saveHubConfig({ mode: "team", teamMode: "isolated" });
    store.bootstrapAdmin({ username: "admin", password: "admin123" });
    store.createUser({ username: "bob", password: "bob12345" });

    /* ① 团队模式未登录：绝不落 base（共享/真实数据），而是 <hub>/prelogin；控制数据访问被拒 */
    const prelogin = runtimeState.initHubRuntime(base, ["electron", "."]);
    assert.equal(prelogin, path.join(hub, "prelogin"));
    assert.equal(runtimeState.hubBootState().authenticated, false);
    assert.equal(runtimeState.hubBootState().runtimeKind, "prelogin");
    assert.throws(() => runtimeState.assertHubPathAccess(path.join(hub, "config.json")), /跨用户访问被禁止/);
    assert.doesNotThrow(() => runtimeState.assertHubPathAccess(path.join(base, "project", "a.ts")), "工作区外的普通文件不拦截");

    /* ② 登录拿票据 → 新实例进入 alice 的独立运行时目录；控制数据 / 其他用户目录拒绝访问 */
    const logged = store.login("admin", "admin123");
    assert.equal(logged.ok, true);
    const ticket = store.createLaunchTicket(logged.user.id, logged.sessionId);
    const isolatedRoot = runtimeState.initHubRuntime(base, ["electron", `--hub-launch=${ticket}`]);
    assert.equal(isolatedRoot, path.join(hub, "runtimes", "admin"));
    assert.equal(runtimeState.hubBootState().authenticated, true);
    assert.equal(runtimeState.hubBootState().runtimeKind, "isolated");
    assert.equal(runtimeState.hubBootState().user.username, "admin");
    assert.ok(existsSync(path.join(isolatedRoot, "runtime.json")), "独立运行时目录有归属标记");
    assert.doesNotThrow(() => runtimeState.assertHubPathAccess(path.join(isolatedRoot, "app-settings.json")));
    assert.throws(() => runtimeState.assertHubPathAccess(path.join(hub, "users.json")), /跨用户访问被禁止/);
    assert.throws(() => runtimeState.assertHubPathAccess(path.join(hub, "runtimes", "bob", "secret.txt")), /跨用户访问被禁止/);
    assert.throws(() => runtimeState.assertHubPathAccess(path.join(hub, "runtimes", "admin", "..", "bob", "secret.txt")), /跨用户访问被禁止/);
    assert.doesNotThrow(() => runtimeState.assertHubPathAccess(path.join(base, "workspace", "src", "main.ts")), "项目工作区文件仍可访问");

    /* ③ 票据一次性：重放同一票据落回 prelogin */
    const replay = runtimeState.initHubRuntime(base, ["electron", `--hub-launch=${ticket}`]);
    assert.equal(replay, path.join(hub, "prelogin"));
    assert.equal(runtimeState.hubBootState().authenticated, false);

    /* ④ 共享智能体模式：登录后回到基础 userData（全员共享），但控制目录仍不可读 */
    store.saveHubConfig({ mode: "team", teamMode: "shared" });
    const sharedLogin = store.login("admin", "admin123");
    const sharedTicket = store.createLaunchTicket(sharedLogin.user.id, sharedLogin.sessionId);
    const sharedRoot = runtimeState.initHubRuntime(base, ["electron", `--hub-launch=${sharedTicket}`]);
    assert.equal(sharedRoot, base);
    assert.equal(runtimeState.hubBootState().runtimeKind, "shared");
    assert.throws(() => runtimeState.assertHubPathAccess(path.join(hub, "users.json")), /跨用户访问被禁止/, "共享根把 hub 包在里面也不能借道读控制数据");
    assert.doesNotThrow(() => runtimeState.assertHubPathAccess(path.join(base, "app-settings.json")));

    /* ⑤ 切回个人模式：始终基础目录、无门禁、不拦截 */
    store.saveHubConfig({ mode: "personal", teamMode: "shared" });
    const personalRoot = runtimeState.initHubRuntime(base, ["electron", "."]);
    assert.equal(personalRoot, base);
    assert.equal(runtimeState.hubBootState().runtimeKind, "personal");
    assert.doesNotThrow(() => runtimeState.assertHubPathAccess(path.join(hub, "config.json")));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
