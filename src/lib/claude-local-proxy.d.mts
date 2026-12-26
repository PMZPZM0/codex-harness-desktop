/** Claude Code 专属本地代理（Anthropic Messages ⇄ Chat Completions 纯函数 + 配置生成）。 */
export declare const CLAUDE_PROXY_TARGET_ID: string;
export declare const CLAUDE_PROXY_TOKEN: string;
export declare const ANTHROPIC_VERSION: string;
export declare function claudeProxyBaseUrl(port: number, targetId?: string): string;
export declare function isClaudeProxyUrl(url: unknown, targetId?: string): boolean;
export declare function claudeProxyEnv(input: { proxyBaseUrl?: string; model?: string; token?: string }): Record<string, string>;
export declare function applyClaudeProxySettings(current: unknown, input: { proxyBaseUrl?: string; model?: string; token?: string }): Record<string, unknown>;
export declare function clearClaudeProxySettings(current: unknown, targetId?: string): { settings: Record<string, unknown>; changed: boolean };
export declare function chatCompletionsUrl(baseUrl: string): string;
export declare function anthropicToChatRequest(body: unknown, options?: { model?: string; stream?: boolean }): Record<string, unknown>;
export declare function anthropicStopReasonOf(finishReason: unknown, hasTools?: boolean): string;
export declare function chatJsonToAnthropic(json: unknown, model?: string): Record<string, unknown>;
export declare function anthropicMessageToSse(message: unknown): string;
export declare function anthropicErrorBody(message: unknown): { type: "error"; error: { type: "api_error"; message: string } };
export declare class ChatToAnthropicStream {
  constructor(input?: { model?: string; id?: string });
  begin(): string;
  push(chunk: unknown): string;
  finish(): string;
  fail(message: unknown): string;
}
