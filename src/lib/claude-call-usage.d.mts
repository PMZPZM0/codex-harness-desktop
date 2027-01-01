/** claude-call-usage.mjs 的类型声明（Claude 本地代理「最近一次调用」用量台账；01-01）。 */
export type ClaudeCallUsageBucket = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
};
/** 从 Anthropic 请求头 / metadata.user_id 解析 Claude 会话 id（取不到返回空串）。 */
export declare function claudeSessionIdOfRequest(headers: unknown, body: unknown): string;
/** 记一次 Claude 调用的用量（sessionId 可空；只保留最近 32 个会话）。 */
export declare function recordClaudeCallUsage(sessionId: string, usage: Partial<ClaudeCallUsageBucket> | null | undefined, now?: number): void;
/** 取该 Claude 会话最近一次调用的用量（查不到回落最近一次；过期返回 null）。 */
export declare function claudeCallUsageOf(sessionId?: string, opts?: { now?: number; maxAgeMs?: number }): ClaudeCallUsageBucket | null;
/** 清空台账（测试用）。 */
export declare function resetClaudeCallUsage(): void;
