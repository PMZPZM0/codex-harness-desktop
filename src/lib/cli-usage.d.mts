/** cli-usage.mjs 的类型声明（CLI 输出的 token 用量提取；01-01）。 */
export type CliUsageLast = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
};
/** 事件流累积器（mergeCliUsage 的产物；可以只有窗口或只有 total）。 */
export type CliUsageAccumulator = {
  modelContextWindow?: number;
  last?: CliUsageLast;
  total?: CliUsageLast;
};
/** 最终快照（落盘 / 展示用；last 必有：没有单次用量时取 total 并标 estimated）。 */
export type CliUsageSnapshot = {
  modelContextWindow?: number;
  last: CliUsageLast;
  /** 回合累计（Claude result.usage 等）。 */
  total?: CliUsageLast;
  /** last 是「本轮累计」的估算（该 CLI 未回传单次请求的上下文规模）。 */
  estimated?: boolean;
};
export type CliUsagePiece = { modelContextWindow?: number; last?: CliUsageLast; total?: CliUsageLast };
/** 一条 CLI 事件 → 用量片段（认不出 / 全零返回 null）。 */
export function cliUsageOfEvent(parsed: unknown): CliUsagePiece | null;
/** 合并用量片段进累积器（返回新对象；三样都没有返回 null）。 */
export function mergeCliUsage(current: CliUsageAccumulator | null | undefined, piece: CliUsagePiece | null | undefined): CliUsageAccumulator | null;
/** 累积器 → 展示 / 落盘快照（无单次 last 时用 total 估算并标 estimated；都没有返回 null）。 */
export function finalizeCliUsage(acc: CliUsageAccumulator | null | undefined): CliUsageSnapshot | null;
