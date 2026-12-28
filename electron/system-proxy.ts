/**
 * 读本机系统代理（12-28 抽出：原来只在 electron/artcraft.ts 的 systemProxyForLauncher 里有一份）。
 *
 * 返回 `host:port`（或 `socks5://host:port`）；系统代理关 / 读不到返回空串。
 *   · Windows：注册表 HKCU\...\Internet Settings 的 ProxyEnable + ProxyServer（可能 "127.0.0.1:7890"
 *     也可能 "http=...;https=..." 分组）；
 *   · macOS：`scutil --proxy` 的 HTTPS / HTTP / SOCKS 三段；
 *   · Linux：沿用环境里已有的 HTTPS_PROXY / ALL_PROXY。
 * ⛔ 纯同步（调用方：启动链 / 设置保存 / CLI 子进程 env 组装，不能 await）；任何失败都返回空串。
 * ⛔ 两个消费方：artcraft 启动器（只认环境变量）+ network-proxy（模型请求走代理）。
 */
import { execFileSync } from "node:child_process";

/** 读系统代理（host:port 或 socks5://host:port；关/读不到返回空串）。 */
export function systemProxyHostPortSync(): string {
  try {
    if (process.platform === "darwin") {
      /* macOS：scutil --proxy 的 HTTPSProxy / HTTPProxy / SOCKSProxy 三段。 */
      const out = execFileSync("scutil", ["--proxy"], { encoding: "utf8", timeout: 3000 });
      const num = (key: string) => Number(new RegExp(`${key}\\s*:\\s*(\\d+)`).exec(out)?.[1] ?? 0);
      const str = (key: string) => (new RegExp(`${key}\\s*:\\s*(\\S+)`).exec(out)?.[1] ?? "").trim();
      if (num("HTTPSEnable") === 1 && str("HTTPSProxy")) return `${str("HTTPSProxy")}:${num("HTTPSPort") || 443}`;
      if (num("HTTPEnable") === 1 && str("HTTPProxy")) return `${str("HTTPProxy")}:${num("HTTPPort") || 80}`;
      if (num("SOCKSEnable") === 1 && str("SOCKSProxy")) return `socks5://${str("SOCKSProxy")}:${num("SOCKSPort") || 1080}`;
      return "";
    }
    if (process.platform !== "win32") {
      /* Linux：沿用环境里已有的代理（ureq 原生支持）。 */
      return String(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || "").trim();
    }
    const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
    const read = (name: string) => {
      const out = execFileSync("reg", ["query", key, "/v", name], { encoding: "utf8", windowsHide: true, timeout: 3000 });
      return String(out ?? "");
    };
    if (!/ProxyEnable\s+REG_DWORD\s+0x1/i.test(read("ProxyEnable"))) return "";
    const raw = read("ProxyServer");
    const value = /ProxyServer\s+REG_SZ\s+(\S+)/i.exec(raw)?.[1] ?? "";
    if (!value) return "";
    /* ProxyServer 可能是 "127.0.0.1:7890"，也可能按协议分组 "http=...;https=..."。 */
    const pick = /(?:^|;)\s*(?:https|http)=([^;]+)/i.exec(value)?.[1] ?? value;
    return pick.replace(/^\w+:\/\//, "").trim();
  } catch {
    return "";
  }
}
