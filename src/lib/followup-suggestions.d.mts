/** followup-suggestions.mjs 类型声明（追问建议围栏纯解析，渲染层与主进程共用）。 */
export type FollowupParseResult = {
  /** 去掉 followups 围栏后的正文。 */
  text: string;
  /** 可点击的追问建议（已去重、截断、限量）。 */
  suggestions: string[];
};
export function hasFollowupFence(text: string): boolean;
export function extractFollowups(rawText: string): FollowupParseResult;
