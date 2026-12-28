/**
 * 网络代理（12-28 用户令：「加一个使用网络代理功能开关，放到模型配置界面，并加好使用说明」）。
 *
 * 单一真相源 = app-settings：
 *   · `networkProxyEnabled: true` 才生效（默认关）；
 *   · 地址存 `engineProxyUrl`（历史键，原本只给引擎更新用，现在同时是「网络代理地址」）；
 *     留空 = 自动读取系统代理（Windows 系统代理 / macOS 网络设置 / 环境变量）；
 *   · 只认 http:// / https://（Clash 等请填 HTTP 端口）；本机 / 局域网始终直连。
 *
 * 生效范围（全在各自消费端读这里，不各写一套）：
 *   · 主对话上游 —— 协议桥 responses-bridge 的 upstreamRequest 走 HTTP CONNECT 隧道（applyNetworkProxyRuntime 写入）；
 *   · Electron 网络栈（模型探测 / 下载等 net.fetch）—— session.defaultSession.setProxy（开关关则恢复系统默认）；
 *   · 引擎 / CLI 子进程 —— 环境变量 HTTPS_PROXY / HTTP_PROXY / ALL_PROXY + NO_PROXY（networkProxyEnvSync，
 *     由 cliProcessEnv / boot / applyCustomModel 合并）；
 *   · OpenAI 官方订阅直连与引擎更新 —— resolveLiveProxy / engine-ipc 优先用这里的地址。
 */
import { app, session } from "electron";
import { readAppSettingsSync, type AppSettings } from "./app-settings";
import { systemProxyHostPortSync } from "./system-proxy";
import { networkProxyEnvOf, normalizeNetworkProxyUrl } from "../src/lib/network-proxy.mjs";

export type NetworkProxyState = { enabled: boolean; url: string; source: "manual" | "system" | "" };

/** 读 app-settings（取不到按空对象，不抛）。 */
function readSettingsSafe(): AppSettings {
  try {
    return readAppSettingsSync(app.getPath("userData"));
  } catch {
    return {};
  }
}

/** 规范化后的系统代理地址（无 / 不支持的类型如 socks 返回空串）。 */
export function systemProxyUrlSync(): string {
  try {
    return normalizeNetworkProxyUrl(systemProxyHostPortSync());
  } catch {
    return "";
  }
}

/** 当前网络代理状态：开关开 → 手填地址优先、留空回落系统代理；开关关 → { enabled:false, url:"" }。 */
export function resolveNetworkProxySync(settingsOverride?: AppSettings): NetworkProxyState {
  const settings = settingsOverride ?? readSettingsSafe();
  if (settings.networkProxyEnabled !== true) return { enabled: false, url: "", source: "" };
  const manual = normalizeNetworkProxyUrl(settings.engineProxyUrl);
  if (manual) return { enabled: true, url: manual, source: "manual" };
  const system = systemProxyUrlSync();
  if (system) return { enabled: true, url: system, source: "system" };
  return { enabled: true, url: "", source: "" };
}

/** 给子进程 / 引擎的代理环境变量（开关关或解析不到地址返回空对象；NO_PROXY 已带本机直连）。 */
export function networkProxyEnvSync(settingsOverride?: AppSettings): Record<string, string> {
  const state = resolveNetworkProxySync(settingsOverride);
  if (!state.enabled || !state.url) return {};
  return networkProxyEnvOf(state.url);
}

/** 引擎更新用的代理地址：网络代理开 → 用生效地址（含系统代理）；关 → 兼容旧的 engineProxyUrl 手填值。 */
export function engineUpdateProxyUrlSync(settingsOverride?: AppSettings): string | undefined {
  const settings = settingsOverride ?? readSettingsSafe();
  if (settings.networkProxyEnabled === true) {
    const state = resolveNetworkProxySync(settings);
    if (state.url) return state.url;
  }
  return String(settings.engineProxyUrl ?? "").trim() || undefined;
}

/**
 * 把网络代理设置应用到运行时（启动、保存设置、切换供应商后调用；幂等）：
 *   · 写协议桥上游代理（懒加载 responses-bridge，避免本模块被 cli-agents 等轻量引用时拖入重模块）；
 *   · 同步 Electron 默认会话的代理：开关开且有地址 → 显式代理；否则恢复系统默认。
 * ⛔ 只改运行时状态，不读写 app-settings；任何一步失败都不抛（代理不可用不能把启动/保存链掐死）。
 */
export async function applyNetworkProxyRuntime(): Promise<NetworkProxyState> {
  const state = resolveNetworkProxySync();
  try {
    const bridge = require("./responses-bridge") as { setUpstreamProxyUrl?: (url: string) => void };
    bridge.setUpstreamProxyUrl?.(state.enabled ? state.url : "");
  } catch { /* 桥模块加载失败：不影响其余路径 */ }
  try {
    const ses = session?.defaultSession;
    if (ses) {
      if (state.enabled && state.url) {
        await ses.setProxy({ proxyRules: state.url, proxyBypassRules: "<local>;localhost;127.0.0.1;::1" });
      } else {
        /* 开关关（或开着但解析不到地址）：恢复系统默认，不残留上一次显式代理。 */
        await ses.setProxy({ mode: "system" });
      }
    }
  } catch { /* 会话未就绪 / 设置为空：忽略 */ }
  return state;
}
