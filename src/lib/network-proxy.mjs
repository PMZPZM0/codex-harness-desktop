/**
 * 网络代理（12-28 用户令：「加一个使用网络代理功能开关，放到模型配置界面，并加好使用说明」）的纯函数。
 *
 * 语义：
 *   · 开关 `app-settings.networkProxyEnabled` 打开后，模型请求等出站流量统一走代理；
 *   · 代理地址存在 `app-settings.engineProxyUrl`（历史键，原本只给引擎更新用，现在同时是「网络代理地址」），
 *     留空 = 自动读取系统代理（Windows 系统代理 / macOS 网络设置 / 环境变量）；
 *   · 只接受 http:// 与 https:// 代理（Clash / v2rayN 请填它们的 HTTP 端口）；socks5 暂不支持（主进程协议桥
 *     用 HTTP CONNECT 隧道实现，不认 SOCKS）；本机与局域网地址始终直连（不绕代理）。
 * ⛔ 本文件不碰磁盘 / 不依赖 electron：调用方（electron/network-proxy.ts）负责读设置与系统代理。
 */

/** 走代理时必须直连的地址（本机 + 私有网段 + .local）。 */
export const NETWORK_PROXY_NO_PROXY = "localhost,127.0.0.1,::1";

/** 规范化代理地址：空串/非法/socks 返回 ""；无协议头补 http://；只保留协议+主机+端口（含可选的账号密码）。 */
export function normalizeNetworkProxyUrl(raw) {
  let text = String(raw ?? "").trim();
  if (!text) return "";
  /* 用户常只填 127.0.0.1:7890（跟 openai 代理输入框同款习惯） */
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (!url.hostname) return "";
    if ((url.pathname && url.pathname !== "/") || url.search || url.hash) return "";
    const auth = url.username ? `${url.username}${url.password ? `:${url.password}` : ""}@` : "";
    return `${url.protocol}//${auth}${url.host}`;
  } catch {
    return "";
  }
}

/** 这个主机是否应当绕过代理直连（本机回环 / 私有网段 / .local）。 */
export function isProxyBypassHost(hostname) {
  const host = String(hostname ?? "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "::1" || host === "0.0.0.0" || host === "::") return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/** 代理地址 → 子进程/引擎环境变量（大小写双写，部分工具只认小写；NO_PROXY 带本机直连）。 */
export function networkProxyEnvOf(proxyUrl) {
  const value = normalizeNetworkProxyUrl(proxyUrl);
  if (!value) return {};
  return {
    HTTPS_PROXY: value,
    HTTP_PROXY: value,
    ALL_PROXY: value,
    https_proxy: value,
    http_proxy: value,
    all_proxy: value,
    NO_PROXY: NETWORK_PROXY_NO_PROXY,
    no_proxy: NETWORK_PROXY_NO_PROXY,
  };
}
