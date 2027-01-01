/** cli-usage.mjs 的类型声明（CLI 输出的 token 用量提取；01-01）。 */
export type CliUsageLast = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
};
export type CliUsageSnapshot = {
  /** 模型上下文窗口（Claude result.modelUsage 可给；没有则不设，徽标回落主会话模型窗口）。 */
  modelContextWindow?: number;
  last: CliUsageLast;
};
export type CliUsagePiece = { modelContextWindow?: number; last?: CliUsageLast };
/** 一条 CLI 事件 → 用量片段（认不出 / 全零返回 null）。 */
export function cliUsageOfEvent(parsed: unknown): CliUsagePiece | null;
/** 合并用量片段进累计快照（返回新对象；无 last 返回 null）。 */
export function mergeCliUsage(current: CliUsageSnapshot | null | undefined, piece: CliUsagePiece | null | undefined): CliUsageSnapshot | null;
