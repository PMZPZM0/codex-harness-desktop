/**
 * Electron 最小兼容层（网页版服务端用）。
 *
 * 复用的主进程模块里只有三处碰到 Electron 运行时：
 *   · `../data-dir` 的 `app.getPath("appData" | "userData")`（路径锚点；设置了 CODEX_HARNESS_HUB_DIR 时不会走到）
 *   · `secure-state` 的 `safeStorage`（无系统密钥库 ⇒ 退回明文，与桌面端便携模式同一口径，并在日志里 warn 一次）
 *   · `net-guard` 的 `net.fetch`（做特性探测；shim 不提供 fetch ⇒ 自动回落到 Node 全局 fetch）
 * ⛔ 不模拟窗口 / IPC / 对话框：需要它们的模块不进网页版服务端包。
 */
import os from "node:os";
import path from "node:path";

function appDataDir(): string {
  const home = os.homedir();
  if (process.platform === "win32") return process.env.APPDATA || path.join(home, "AppData", "Roaming");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support");
  return process.env.XDG_CONFIG_HOME || path.join(home, ".config");
}

/** 仅实现 getPath；返回值与桌面端 `defaultUserDataDir()` 同一锚点（<appData>/Codex Harness Desktop）。 */
export const app = {
  isPackaged: true,
  getPath(name: string): string {
    if (name === "appData") return appDataDir();
    if (name === "home") return os.homedir();
    if (name === "temp") return os.tmpdir();
    if (name === "userData") {
      return String(process.env.CODEX_HARNESS_DATA_DIR ?? "").trim() || path.join(appDataDir(), "Codex Harness Desktop");
    }
    return path.join(appDataDir(), "Codex Harness Desktop");
  },
};

/** 不提供 fetch ⇒ net-guard 自动回落 Node 全局 fetch（见 electron/net-guard.ts 的特性探测）。 */
export const net = {} as { fetch?: typeof fetch };

/** 服务端无系统密钥库：按「不可用」返回，secure-state 自动走明文回退（文件权限 0600 由 umask/卷控制）。 */
export const safeStorage = {
  isEncryptionAvailable(): boolean {
    return false;
  },
  encryptString(value: string): Buffer {
    return Buffer.from(String(value ?? ""), "utf8");
  },
  decryptString(data: Buffer): string {
    return Buffer.from(data ?? []).toString("utf8");
  },
};
