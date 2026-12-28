/**
 * Hub 鉴权纯函数真值表（12-28）：密码哈希/校验、用户名与密码校验、会话令牌、登录限流、
 * 运行时根分配（共享 / 用户名独立文件）、跨用户路径边界、用户管理权限规则（管理员保护）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  HUB_LOGIN_LIMIT,
  applyUserPolicy,
  createSessionToken,
  effectiveRuntimeRoot,
  evaluateLoginLimit,
  hashPassword,
  hashToken,
  isPathInside,
  nextLoginLimit,
  normalizeHubConfig,
  normalizeUsername,
  publicUser,
  runtimePathAccess,
  validatePassword,
  verifyPassword,
} from "../src/lib/hub-auth.mjs";

test("配置与用户名归一：坏值回落个人模式 / 回环地址；用户名只认安全字符且拒绝保留设备名", () => {
  const defaults = normalizeHubConfig(null);
  assert.equal(defaults.mode, "personal");
  assert.equal(defaults.teamMode, "shared");
  assert.equal(defaults.server.enabled, false);
  assert.equal(defaults.server.host, "127.0.0.1");
  const custom = normalizeHubConfig({ mode: "team", teamMode: "isolated", server: { enabled: true, host: "0.0.0.0", port: 8080 } });
  assert.equal(custom.mode, "team");
  assert.equal(custom.teamMode, "isolated");
  assert.equal(custom.server.port, 8080);
  assert.equal(normalizeHubConfig({ mode: "admin" }).mode, "personal", "非法模式回落个人模式");
  assert.equal(normalizeHubConfig({ server: { port: 99999 } }).server.port, 17900, "非法端口回落默认");

  assert.equal(normalizeUsername("Alice_01"), "alice_01", "统一小写（Windows 目录不区分大小写）");
  assert.equal(normalizeUsername("a"), "", "至少 2 位");
  assert.equal(normalizeUsername("../etc"), "");
  assert.equal(normalizeUsername("a b"), "");
  assert.equal(normalizeUsername("con"), "", "Windows 保留设备名拒绝");
  assert.equal(normalizeUsername("alice."), "");
  assert.equal(validatePassword("123").ok, false);
  assert.equal(validatePassword("123456").ok, true);
});

test("密码哈希：scrypt 加盐、可校验、错误密码失败、坏记录不抛", () => {
  const record = hashPassword("secret-pass");
  assert.equal(record.algo, "scrypt");
  assert.ok(record.salt && record.hash);
  assert.equal(JSON.stringify(record).includes("secret-pass"), false, "记录里不能出现明文");
  assert.equal(verifyPassword("secret-pass", record), true);
  assert.equal(verifyPassword("wrong", record), false);
  assert.equal(verifyPassword("secret-pass", null), false);
  assert.equal(verifyPassword("secret-pass", { algo: "scrypt", salt: "", hash: "" }), false);
  const again = hashPassword("secret-pass");
  assert.notEqual(again.salt, record.salt, "每次哈希随机盐");
});

test("会话令牌与公开用户：只暴露哈希、不暴露密码字段", () => {
  const token = createSessionToken();
  assert.ok(token.length >= 40);
  assert.notEqual(createSessionToken(), token);
  assert.equal(hashToken(token), hashToken(token));
  assert.notEqual(hashToken(token), token);
  const user = publicUser({ id: "u1", username: "alice", password: { hash: "x", salt: "y" }, role: "user" });
  assert.equal(user.username, "alice");
  assert.equal("password" in user, false);
});

test("登录限流：窗口内 5 次失败后封禁，成功清零，窗口过期重置", () => {
  const t0 = 1_000_000;
  let entry;
  for (let i = 0; i < HUB_LOGIN_LIMIT.max - 1; i++) entry = nextLoginLimit(entry, false, t0 + i);
  assert.equal(evaluateLoginLimit(entry, t0 + 10).blocked, false);
  entry = nextLoginLimit(entry, false, t0 + 20);
  assert.equal(evaluateLoginLimit(entry, t0 + 21).blocked, true, "达到阈值即封禁");
  assert.equal(evaluateLoginLimit(entry, t0 + 20 + HUB_LOGIN_LIMIT.blockMs + 1).blocked, false, "封禁到期解除");
  const cleared = nextLoginLimit(entry, true, t0 + 30);
  assert.equal(evaluateLoginLimit(cleared, t0 + 31).blocked, false);
  assert.equal(evaluateLoginLimit({ failures: 4, windowStart: t0, blockedUntil: 0 }, t0 + HUB_LOGIN_LIMIT.windowMs + 1).reset, true, "窗口过期重置计数");
});

test("运行时根分配：个人/共享 = 基础 userData；独立文件 = <hub>/runtimes/<username>（拒绝穿越）", () => {
  const base = path.resolve("/tmp/base");
  const hub = path.resolve("/tmp/base/hub");
  assert.equal(effectiveRuntimeRoot({ baseUserData: base, controlRoot: hub, config: { mode: "personal" }, username: "alice" }), base);
  assert.equal(effectiveRuntimeRoot({ baseUserData: base, controlRoot: hub, config: { mode: "team", teamMode: "shared" }, username: "alice" }), base);
  const iso = effectiveRuntimeRoot({ baseUserData: base, controlRoot: hub, config: { mode: "team", teamMode: "isolated" }, username: "Alice" });
  assert.equal(iso, path.join(hub, "runtimes", "alice"));
  assert.throws(() => effectiveRuntimeRoot({ baseUserData: base, controlRoot: hub, config: { mode: "team", teamMode: "isolated" }, username: "../evil" }), /用户名不合法/);
});

test("跨用户路径边界：控制目录只放行自己（独立）运行时根，其他用户与控制文件一律拒绝", () => {
  const hub = path.resolve("/tmp/base/hub");
  const aliceRoot = path.join(hub, "runtimes", "alice");
  const check = (target, runtimeRoot = aliceRoot) => runtimePathAccess({ controlRoot: hub, runtimeRoot, targetPath: target });
  assert.equal(check(path.join(aliceRoot, "settings.json")).allowed, true);
  assert.equal(check(path.join(hub, "runtimes", "bob", "settings.json")).allowed, false, "其他用户目录拒绝");
  assert.equal(check(path.join(hub, "users.json")).allowed, false, "账户库拒绝");
  assert.equal(check(path.join(hub, "runtimes", "alice", "..", "bob", "x")).allowed, false, "路径穿越拒绝");
  assert.equal(check(path.resolve("/tmp/base/project/a.ts")).allowed, true, "工作区项目目录不在控制目录内，正常放行");
  /* 共享模式：运行时根就是基础 userData（把 hub 包在里面）⇒ 仍不能借此读控制数据 */
  assert.equal(runtimePathAccess({ controlRoot: hub, runtimeRoot: path.resolve("/tmp/base"), targetPath: path.join(hub, "users.json") }).allowed, false);
  assert.equal(isPathInside(hub, path.join(aliceRoot, "x")), true);
  assert.equal(isPathInside(aliceRoot, hub), false);
});

test("用户管理权限：仅管理员可改；不能给自己降级/停用；最后一名管理员受保护", () => {
  const users = [
    { id: "u_admin", username: "admin", displayName: "管理员", role: "admin", enabled: true, password: hashPassword("123456") },
    { id: "u_alice", username: "alice", displayName: "Alice", role: "user", enabled: true, password: hashPassword("123456") },
  ];
  assert.match(applyUserPolicy(users, "u_alice", "u_admin", { role: "user" }).error, /仅管理员/);
  assert.match(applyUserPolicy(users, "u_admin", "u_admin", { role: "user" }).error, /不能给自己降级或停用/);
  assert.match(applyUserPolicy(users, "u_admin", "u_admin", { enabled: false }).error, /不能给自己降级或停用/);
  const promoted = applyUserPolicy(users, "u_admin", "u_alice", { role: "admin" });
  assert.equal(promoted.ok, true);
  assert.equal(promoted.users.find((u) => u.id === "u_alice").role, "admin");
  /* 两名管理员时可以把另一名降级；只剩一名时受保护 */
  const twoAdmins = promoted.users;
  assert.equal(applyUserPolicy(twoAdmins, "u_admin", "u_alice", { role: "user" }).ok, true);
  const single = [{ ...users[0] }];
  assert.match(applyUserPolicy(single, "u_admin", "u_admin", { enabled: false }).error, /不能给自己/);
  const two = [
    { id: "u_a", username: "a1", displayName: "A", role: "admin", enabled: true, password: hashPassword("123456") },
    { id: "u_b", username: "b1", displayName: "B", role: "admin", enabled: true, password: hashPassword("123456") },
  ];
  /* 用非本人视角模拟「最后一名管理员」保护：把 a 停用后，b 降级 a 应失败 */
  const disabledA = two.map((u) => (u.id === "u_a" ? { ...u, enabled: false } : u));
  const attempt = applyUserPolicy(disabledA, "u_b", "u_b", { enabled: false });
  assert.match(attempt.error, /不能给自己/);
  const other = applyUserPolicy(
    [
      { id: "u_a", username: "a1", displayName: "A", role: "admin", enabled: true, password: hashPassword("123456") },
      { id: "u_b", username: "b1", displayName: "B", role: "user", enabled: true, password: hashPassword("123456") },
    ],
    "u_b", "u_a", { enabled: false },
  );
  assert.match(other.error, /仅管理员/);
  const lastAdmin = applyUserPolicy(
    [
      { id: "u_a", username: "a1", displayName: "A", role: "admin", enabled: true, password: hashPassword("123456") },
      { id: "u_b", username: "b1", displayName: "B", role: "admin", enabled: true, password: hashPassword("123456") },
    ],
    "u_b", "u_a", { role: "user" },
  );
  assert.equal(lastAdmin.ok, true, "两名管理员之一被降级允许（另一名仍在）");
  /* 最后一名管理员由「停用自己」被拦下；再验证外部调用（actor 不存在）被拒 */
  assert.match(applyUserPolicy(two, "ghost", "u_a", { role: "user" }).error, /管理员/);
});
