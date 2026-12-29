#!/usr/bin/env node
/**
 * 团队模式离线恢复工具（忘记密码 / 被登录门禁挡在外面时的唯一自救入口）。
 *
 * 背景：团队模式的登录门禁在认证前不挂真实数据目录（fail-closed），忘记管理员密码无法进设置页重置。
 * 本脚本直接读写本机 <hubRoot>（默认 `%APPDATA%/Codex Harness Desktop/hub`，可用 CODEX_HARNESS_HUB_DIR 覆盖）：
 *   · list                                    列出账户（用户名/角色/启用状态/最近登录；⛔ 不打印任何哈希）
 *   · reset-password --username <名> [--password <新密码>]
 *                                             重置密码（不传 --password 则生成一次性随机密码并回显一次）；
 *                                             同时清掉该用户已有会话/票据，并要求新密码 ≥6 位（沿用 hub-auth 规则）
 *   · personal                                临时切回个人模式（免登录进入原数据目录；团队数据保留可再切回）
 * ⛔ 所有写入前自动备份为 `<文件>.bak-<时间戳>`；只改当前用户本机文件，不联网。
 * ⚠ 建议在桌面端应用退出后执行（本脚本与运行中的应用不在同一把锁上协调写 users/sessions 文件）；
 *   优先省略 `--password` 用一次性随机密码，避免明文留在命令历史/进程列表（登录后到设置页改成自己的）。
 * 用法：node scripts/hub-recover.mjs reset-password --username qwer123
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hashPassword, normalizeUsername, validatePassword } from "../src/lib/hub-auth.mjs";

/** 与 electron/hub/paths.ts 同一锚点（不依赖 electron app，纯 Node 可跑）。 */
function hubRoot() {
  const override = String(process.env.CODEX_HARNESS_HUB_DIR ?? "").trim();
  if (override) return path.resolve(override);
  const home = os.homedir();
  const base = process.platform === "win32"
    ? (process.env.APPDATA || path.join(home, "AppData", "Roaming"))
    : process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : (process.env.XDG_CONFIG_HOME || path.join(home, ".config"));
  return path.join(base, "Codex Harness Desktop", "hub");
}

const ROOT = hubRoot();
const USERS_FILE = path.join(ROOT, "users.json");
const SESSIONS_FILE = path.join(ROOT, "sessions.json");
const TICKETS_FILE = path.join(ROOT, "launch-tickets.json");
const CONFIG_FILE = path.join(ROOT, "config.json");
const AUDIT_FILE = path.join(ROOT, "audit.jsonl");

/** 读 JSON 文件；缺失或损坏返回兜底值。 */
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

/** 写前备份原文件（存在时）；返回备份路径或空串。 */
function backup(file) {
  try {
    if (!fs.existsSync(file)) return "";
    const dst = `${file}.bak-${Date.now()}`;
    fs.copyFileSync(file, dst);
    return dst;
  } catch { return ""; }
}

/** 临时文件 + rename 原子写（0600）；先备份原文件。 */
function writeJson(file, value) {
  const bak = backup(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
  return bak;
}

/** 追加一条审计记录（与主进程 appendAudit 同格式，action 带 offline- 前缀便于区分）。 */
function appendAudit(action, detail, actor = "offline-recover") {
  try {
    fs.mkdirSync(path.dirname(AUDIT_FILE), { recursive: true });
    fs.appendFileSync(AUDIT_FILE, `${JSON.stringify({ at: Date.now(), action, actor, detail })}\n`, "utf8");
  } catch { /* 审计失败不阻断恢复 */ }
}

/** 解析 `--key value` 参数。 */
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { out[arg.slice(2)] = next; i += 1; }
      else out[arg.slice(2)] = "true";
    } else out._.push(arg);
  }
  return out;
}

/** 列出账户（只输出公开字段，⛔ 不打印密码哈希/盐）。 */
function listUsers() {
  const users = readJson(USERS_FILE, []);
  if (!Array.isArray(users) || users.length === 0) {
    console.log(`未找到账户文件或没有账户：${USERS_FILE}`);
    return 0;
  }
  console.log(`Hub 目录：${ROOT}`);
  for (const u of users) {
    const last = Number(u.lastLoginAt) > 0 ? new Date(Number(u.lastLoginAt)).toLocaleString() : "从未登录";
    console.log(`- ${u.username}  [${u.role === "admin" ? "管理员" : "普通成员"}${u.enabled === false ? " · 已停用" : ""}]  最近登录：${last}`);
  }
  return 0;
}

/** 重置某个账户的密码；不传密码时生成一次性随机密码并回显一次。 */
function resetPassword(args) {
  const username = normalizeUsername(args.username ?? args.u ?? "");
  if (!username) {
    console.error("用法：node scripts/hub-recover.mjs reset-password --username <用户名> [--password <新密码>]");
    return 1;
  }
  const users = readJson(USERS_FILE, []);
  const idx = Array.isArray(users) ? users.findIndex((u) => u && u.username === username) : -1;
  if (idx < 0) {
    console.error(`找不到用户「${username}」。可用账户：${(Array.isArray(users) ? users : []).map((u) => u.username).join("、") || "（无）"}`);
    return 1;
  }
  const generated = args.password === undefined;
  const password = generated ? crypto.randomBytes(6).toString("base64url") : String(args.password);
  const check = validatePassword(password);
  if (!check.ok) { console.error(check.error); return 1; }
  users[idx] = { ...users[idx], password: hashPassword(password), updatedAt: Date.now() };
  const bak = writeJson(USERS_FILE, users);
  /* 密码改了 ⇒ 旧会话与未用启动票据全部作废，避免旧登录态绕过改密。 */
  const sessions = readJson(SESSIONS_FILE, []);
  if (Array.isArray(sessions) && sessions.some((s) => s && s.userId === users[idx].id)) {
    writeJson(SESSIONS_FILE, sessions.filter((s) => !s || s.userId !== users[idx].id));
  }
  const targetId = users[idx].id;
  const tickets = readJson(TICKETS_FILE, []);
  if (Array.isArray(tickets) && tickets.some((t) => t && t.userId === targetId)) {
    writeJson(TICKETS_FILE, tickets.filter((t) => !t || t.userId !== targetId));
  }
  /* 12-29：离线重置密码后清掉本机「记住账号密码」记忆，避免下次登录自动填旧口令。 */
  try { fs.rmSync(path.join(ROOT, "remembered-login.json"), { force: true }); } catch { /* ignore */ }
  appendAudit("offline-reset-password", `离线重置 ${username} 的密码`, username);
  console.log(`✓ 已重置用户「${username}」的密码${bak ? `（已备份：${path.basename(bak)}）` : ""}`);
  if (generated) console.log(`新密码（仅本次显示，请登录后到「设置 → 登录与团队」成员行点「重置密码」改成自己的）：${password}`);
  console.log("现在回到登录界面直接输入新密码登录即可（无需重启；若连续输错已被限流，等一会儿或重启应用清掉计数）。");
  return 0;
}

/** 临时切回个人模式（免登录；团队数据不删，可再在设置里开回团队模式）。 */
function toPersonal() {
  const config = readJson(CONFIG_FILE, null);
  if (!config || typeof config !== "object") { console.error(`找不到配置文件：${CONFIG_FILE}`); return 1; }
  if (config.mode !== "team") { console.log("当前已经是个人模式，无需切换。"); return 0; }
  const bak = writeJson(CONFIG_FILE, { ...config, mode: "personal", updatedAt: Date.now() });
  appendAudit("offline-mode-personal", "离线切回个人模式（忘记密码自救）", "offline-recover");
  console.log(`✓ 已切回个人模式${bak ? `（已备份：${path.basename(bak)}）` : ""}；重启应用后免登录进入原个人数据目录。`);
  console.log("团队账户与各成员运行时目录原样保留在 Hub 目录，可在「设置 → 登录与团队」再次开启团队模式。");
  return 0;
}

const argv = process.argv.slice(2);
const args = parseArgs(argv);
const cmd = args._[0] ?? "";
if (cmd === "list") process.exit(listUsers());
else if (cmd === "reset-password") process.exit(resetPassword(args));
else if (cmd === "personal") process.exit(toPersonal());
else {
  console.log("团队模式离线恢复工具（建议先退出桌面端应用再执行；优先省略 --password 用一次性随机密码）\n  node scripts/hub-recover.mjs list\n  node scripts/hub-recover.mjs reset-password --username <用户名> [--password <新密码>]\n  node scripts/hub-recover.mjs personal");
  process.exit(cmd ? 1 : 0);
}
