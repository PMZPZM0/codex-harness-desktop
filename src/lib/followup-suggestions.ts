/**
 * 「追问建议」围栏的纯解析层 —— 实现单源在 `followup-suggestions.mjs`
 * （不依赖 React / DOM；渲染层与主进程飞书卡片共用同一份解析，行为见该文件头注释）。
 */
export { hasFollowupFence, extractFollowups } from "./followup-suggestions.mjs";
export type { FollowupParseResult } from "./followup-suggestions.mjs";
