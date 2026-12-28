/**
 * 含凭据的小状态文件读写（11-28 安全审计 F-04）。
 *
 * 背景：六类 IM 网关（飞书 / Telegram / QQ / 钉钉 / 企微 webhook / 微信）各自把 appSecret、bot token、
 * clientSecret、webhook URL 直接 JSON.stringify 明文写进 userData —— 而同仓 channel-bot / 连接器 /
 * 云账号 / 密码本都走 safeStorage。口径分裂，属**意外泄露**（不是用户要求的取舍）。
 *
 * 设计：
 *  · 有系统密钥库（safeStorage.isEncryptionAvailable）⇒ 密文 + `enc:v1:` 前缀 + base64；
 *  · 没有（便携模式 / 无 DPAPI）⇒ 退回明文，并 warn 一次 —— 与旧行为完全一致，不阻塞连接；
 *  · 读侧靠前缀区分：旧明文文件照常读，**下一次写入自动变密文**（无需单独迁移脚本）。
 * ⛔ 只用于"小、整体读写"的状态文件；不要把大文件或频繁写的东西挂上来。
 */
import fs from "node:fs";
import { safeStorage } from "electron";

const PREFIX = "enc:v1:";
let warnedPlain = false;

/**
 * safeStorage 是否真的可用。
 * ⛔⛔ 必须 try/catch：在非 Electron 进程（守卫的 stub 环境）或密钥库未初始化时，
 * `safeStorage.isEncryptionAvailable()` 会直接抛 —— 不接住的话写入整条失败，
 * 凭据根本不落盘（重启就要重连），而调用方是 `catch { 持久化失败不阻塞 }`，
 * 症状会表现成「连上了但重启丢账号」，极难定位。
 */
function canEncrypt(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

/** 写一份含凭据的状态文件（加密优先；不可用时明文以便功能不中断）。 */
export function writeSecretJson(file: string, data: unknown): void {
  const json = JSON.stringify(data, null, 2);
  if (canEncrypt()) {
    try {
      fs.writeFileSync(file, PREFIX + safeStorage.encryptString(json).toString("base64"), "utf8");
      return;
    } catch {
      /* 加密写失败 ⇒ 退回明文，别让账号丢失 */
    }
  }
  if (!warnedPlain) {
    warnedPlain = true;
    console.warn("[secure-state] 系统密钥库不可用：含凭据的状态文件只能明文落盘（下次可用时会自动加密）");
  }
  fs.writeFileSync(file, json, "utf8");
}

/** 读上面写的文件；兼容旧明文；解析失败返回 null（调用方按「未配置」处理）。 */
export function readSecretJson<T = any>(file: string): T | null {
  let raw = "";
  try { raw = fs.readFileSync(file, "utf8"); } catch { return null; }
  if (raw.startsWith(PREFIX)) {
    try {
      return JSON.parse(safeStorage.decryptString(Buffer.from(raw.slice(PREFIX.length), "base64"))) as T;
    } catch (error) {
      /* ⛔ 密文解不开（换机器 / 密钥库重置 / DPAPI 换了用户）⇒ 当未配置处理，但**必须留日志**：
         否则症状是「明明连过、重启就没了」，没有任何线索。 */
      console.warn(`[secure-state] 加密状态解不开（按未配置处理，需重连一次）：${file} — ${String((error as Error)?.message ?? error).slice(0, 120)}`);
      return null;
    }
  }
  try { return JSON.parse(raw) as T; } catch { return null; }
}

/**
 * 判断一份含凭据状态文件在本机能否解开（换机/系统密钥库变化后的恢复检测用）：
 * `missing` 不存在；`plain` 明文（旧文件/无密钥库时写入）；`ok` 密文可解；`undecryptable` 密文解不开。
 * ⛔ 只读不写、不打日志（状态检测不该改变文件或刷日志）。
 */
export function secretFileStatus(file: string): "missing" | "plain" | "ok" | "undecryptable" {
  let raw = "";
  try { raw = fs.readFileSync(file, "utf8"); } catch { return "missing"; }
  if (!raw.startsWith(PREFIX)) return "plain";
  if (!canEncrypt()) return "undecryptable";
  try {
    safeStorage.decryptString(Buffer.from(raw.slice(PREFIX.length), "base64"));
    return "ok";
  } catch {
    return "undecryptable";
  }
}

/**
 * 判断一段 base64 形式的 safeStorage 密文能否在本机解密（模型 encryptedKey / channel-bot 加密字段等）。
 * 空值返回 `empty`；解不开返回 `undecryptable`（通常=来自其他电脑或密钥库已变化）。
 */
export function secretTokenStatus(encoded: unknown): "empty" | "ok" | "undecryptable" {
  const value = String(encoded ?? "").trim();
  if (!value) return "empty";
  if (!canEncrypt()) return "undecryptable";
  try {
    safeStorage.decryptString(Buffer.from(value, "base64"));
    return "ok";
  } catch {
    return "undecryptable";
  }
}
