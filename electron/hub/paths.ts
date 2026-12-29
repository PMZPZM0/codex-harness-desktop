/**
 * Hub 控制面路径（唯一真相源，惰性求值 —— 模块顶层不得碰 app.getPath，见 user-data-paths 的 91 号教训）。
 *
 * 布局（对应 QwenPaw Hub 的「控制数据与用户数据分开保存」）：
 *   <hubRoot>/config.json          模式：personal / team(shared|isolated) + 控制面 HTTP 服务设置
 *   <hubRoot>/users.json           账户（scrypt 哈希，⛔ 不存明文）
 *   <hubRoot>/sessions.json        会话令牌的 sha256 + 过期时间
 *   <hubRoot>/launch-tickets.json  一次性启动票据（登录后 60 秒内换身份，防止直接改命令行参数冒充）
 *   <hubRoot>/audit.jsonl          审计流水（登录 / 用户管理 / 模式切换 / 越权拒绝）
 *   <hubRoot>/runtimes/<username>/ 用户名独立文件模式的每用户运行时目录（隔离边界）
 *   <hubRoot>/prelogin/            团队模式未登录时的最小空运行时（⛔ 绝不能落到共享/真实数据目录）
 * 共享智能体模式的运行时根 = 原有 userData（个人模式 / 共享模式共用一套数据，升级无迁移）。
 */
import fs from "node:fs";
import path from "node:path";
import { defaultUserDataDir } from "../data-dir";

/** Hub 控制面根目录：`CODEX_HARNESS_HUB_DIR` 优先；否则固定锚点 `<默认 userData>/hub`（不随运行时根切换漂移）。 */
export function hubControlRoot(): string {
  const override = String(process.env.CODEX_HARNESS_HUB_DIR ?? "").trim();
  if (override) return path.resolve(override);
  return path.join(defaultUserDataDir(), "hub");
}

/** 配置文件路径（模式 / 团队工作方式 / 控制面 HTTP 服务设置）。 */
export function hubConfigFile(): string {
  return path.join(hubControlRoot(), "config.json");
}

/** 账户文件路径（scrypt 哈希）。 */
export function hubUsersFile(): string {
  return path.join(hubControlRoot(), "users.json");
}

/** 会话文件路径（只存令牌 sha256 与过期时间）。 */
export function hubSessionsFile(): string {
  return path.join(hubControlRoot(), "sessions.json");
}

/** 一次性启动票据文件路径。 */
export function hubTicketsFile(): string {
  return path.join(hubControlRoot(), "launch-tickets.json");
}

/** 记住的登录账号密码文件（12-29：safeStorage 密文，仅在登录门禁读写；卸载/重置密码时清理）。 */
export function hubRememberedLoginFile(): string {
  return path.join(hubControlRoot(), "remembered-login.json");
}

/** 审计流水文件路径（JSONL，追加写）。 */
export function hubAuditFile(): string {
  return path.join(hubControlRoot(), "audit.jsonl");
}

/** 每用户独立运行时目录的父目录（用户名独立文件模式用）。 */
export function hubRuntimesRoot(): string {
  return path.join(hubControlRoot(), "runtimes");
}

/** 团队模式「未登录」时使用的隔离空目录（登录门禁前绝不碰共享/个人真实数据）。 */
export function hubPreloginRoot(): string {
  return path.join(hubControlRoot(), "prelogin");
}

/** 确保目录存在（权限失败向上抛，由调用方决定是否 fail-closed）。 */
export function ensureHubDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}
