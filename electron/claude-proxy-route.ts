/**
 * Claude Code「本地代理」路由登记（12-26 用户令）：
 *   把当前主会话供应商登记到协议桥的专用 target（CLAUDE_PROXY_TARGET_ID = claude-local）；
 *   Claude CLI 拿到的 ANTHROPIC_BASE_URL 指向它，真实 API Key 只留在主进程（target.apiKey），
 *   由 responses-bridge 的 Anthropic Messages 入口转会到当前供应商协议。
 *
 * 开关规则（唯一判据，别在别处再拼一套）：
 *   · 仅 claude 生效（其它 CLI 走各自原生的跟随方式，不需要代理）；
 *   · 仅「跟随主会话供应商」生效（authSource=official 时一律关闭，让官方登录自己说话）。
 */
import { normalizeCliBin, readCliAgents, type CliAgentDef } from "./cli-agents";
import { responsesBridge } from "./bridge-dial";
import { protocolForBridge } from "./upstream-protocols";
import { readCustomModel } from "./main/01-model-catalog";
import { currentProviderApiKey } from "./provider-api-key";
import { CLAUDE_PROXY_TARGET_ID, claudeProxyEnv } from "../src/lib/claude-local-proxy.mjs";
import { cliAuthSourceOf } from "../src/lib/cli-command.mjs";

export type ClaudeProxyFlags = { bin?: unknown; authSource?: unknown; localProxy?: unknown };

/** 这条 CLI 记录是否应走 Claude 本地代理：claude + 开关开 + 非「仅官方登录」。 */
export function claudeLocalProxyOn(input: ClaudeProxyFlags | null | undefined): boolean {
  return normalizeCliBin(input?.bin) === "claude"
    && input?.localProxy === true
    && cliAuthSourceOf(input?.authSource) !== "official";
}

/** 当前配置里是否有任意一条启用了本地代理的 Claude 记录（同步 / 启动时判定用）。 */
export async function readClaudeProxyEnabled(agents?: CliAgentDef[]): Promise<boolean> {
  const list = agents ?? (await readCliAgents().catch(() => []));
  return list.some((agent) => agent.enabled !== false && claudeLocalProxyOn(agent));
}

export type ClaudeProxyRoute = { enabled: boolean; url: string; model: string };

/**
 * 重挂 Claude 本地代理 target（幂等）：
 *   · 开启且有供应商 ⇒ 启动协议桥（若未起）并登记 target（baseUrl / 协议族 / 真 Key / 当前模型）；
 *   · 关闭或没配置供应商 ⇒ 注销 target（避免僵死目标继续接请求）。
 * ⛔ 每次切换供应商 / 模型 / 开关都会走到这里 ⇒ target 永远等于当前生效配置。
 */
export async function syncClaudeProxyRoute(input?: { enabled?: boolean }): Promise<ClaudeProxyRoute> {
  const enabled = typeof input?.enabled === "boolean" ? input.enabled : await readClaudeProxyEnabled();
  if (!enabled) {
    responsesBridge.unregister(CLAUDE_PROXY_TARGET_ID);
    return { enabled: false, url: "", model: "" };
  }
  const custom = await readCustomModel().catch(() => null);
  const baseUrl = String(custom?.baseUrl ?? "").trim();
  const model = String(custom?.model ?? "").trim();
  if (!baseUrl || !model) {
    responsesBridge.unregister(CLAUDE_PROXY_TARGET_ID);
    return { enabled: true, url: "", model: "" };
  }
  await responsesBridge.start().catch(() => undefined);
  const url = responsesBridge.urlFor(CLAUDE_PROXY_TARGET_ID) ?? "";
  if (!url) return { enabled: true, url: "", model };
  const apiKey = await currentProviderApiKey().catch(() => "");
  responsesBridge.register(CLAUDE_PROXY_TARGET_ID, {
    baseUrl,
    mode: protocolForBridge(String(custom?.provider ?? "")),
    label: "claude-local",
    apiKey,
    model,
  });
  return { enabled: true, url, model };
}

/** 某次 CLI 直跑要用的本地代理 env（只给确实开启代理的 claude 记录）。
 *  返回 null = 没开 / 开关不适用 ⇒ 调用方继续走原来的直连环境注入。 */
export async function claudeProxyRunEnv(input: ClaudeProxyFlags & { model?: string }): Promise<Record<string, string> | null> {
  if (!claudeLocalProxyOn(input)) return null;
  const route = await syncClaudeProxyRoute({ enabled: true });
  if (!route.url) return null;
  const model = String(input?.model ?? "").trim() || route.model;
  return claudeProxyEnv({ proxyBaseUrl: route.url, model });
}
