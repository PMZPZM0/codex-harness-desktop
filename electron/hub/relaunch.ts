/**
 * Hub 登录 / 切换模式后的应用重启（带命令行参数）。
 *
 * 与 app:relaunch（app-diagnostics.ts）同款坑位处理：
 *   · dev 下摘掉 VITE_DEV_SERVER_URL（否则新实例去连已被 concurrently -k 干掉的 vite ⇒ 白屏）；
 *   · 先释放单实例锁（否则新实例拿不到锁直接退出 =「点完登录应用就没了」）；
 *   · 用 detached spawn 起脱离旧进程组的新实例，剔除 ELECTRON_RUN_AS_NODE；
 *   · 新实例通过 `--hub-launch=<一次性票据>` 换回身份与运行时根（票据 60 秒、一次性）。
 */
import { spawn } from "node:child_process";
import { app } from "electron";

/** 重启应用并附加参数（例如 `--hub-launch=<ticket>`）；旧进程随优雅退出。 */
export function relaunchHubApp(extraArgs: string[] = []): boolean {
  if (process.env.CODEX_HARNESS_NO_RELAUNCH === "1") return true;
  if (!app.isPackaged) delete process.env.VITE_DEV_SERVER_URL;
  try {
    (app as unknown as { releaseSingleInstanceLock?: () => void }).releaseSingleInstanceLock?.();
  } catch { /* 无此 API 的旧环境保持原行为 */ }
  const baseArgs = process.argv
    .slice(1)
    .filter((arg) => !String(arg ?? "").startsWith("--hub-launch="));
  const args = [...baseArgs, ...extraArgs];
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    spawn(process.execPath, args, { detached: true, stdio: "ignore", cwd: process.cwd(), env }).unref();
  } catch {
    try { app.relaunch({ args }); } catch { /* 重启失败也退出，避免停在半登录态 */ }
  }
  app.quit();
  return true;
}
