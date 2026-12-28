/** network-proxy.mjs 的类型声明（网络代理地址规范化与子进程 env）。 */

export const NETWORK_PROXY_NO_PROXY: string;
export function normalizeNetworkProxyUrl(raw: unknown): string;
export function isProxyBypassHost(hostname: unknown): boolean;
export function networkProxyEnvOf(proxyUrl: unknown): Record<string, string>;
