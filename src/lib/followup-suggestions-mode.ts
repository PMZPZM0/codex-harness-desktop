import { useSyncExternalStore } from "react";

/**
 * 「追问建议」显示开关（12-24）：默认开启；关闭后汇总消息下方不再渲染推荐追问胶囊。
 * ⛔ 关闭只隐藏显示：模型写出的 ```followups 围栏仍由解析层剔除，不会漏进正文。
 * 与 run-process-mode / dialog-flow-mode 同一套（localStorage + useSyncExternalStore）。
 */
const KEY = "followup-suggestions-enabled-v1";
let enabled = (() => {
  try { return localStorage.getItem(KEY) !== "0"; } catch { return true; }
})();
const listeners = new Set<() => void>();

/** 读「追问建议」开关（没存过键默认开启）。 */
export function getFollowupSuggestionsEnabled(): boolean {
  return enabled;
}

/** 写「追问建议」开关 → 落 localStorage → 通知订阅者。 */
export function setFollowupSuggestionsEnabled(next: boolean): void {
  enabled = next !== false;
  try { localStorage.setItem(KEY, enabled ? "1" : "0"); } catch { /* 隐私模式忽略 */ }
  for (const listener of listeners) listener();
}

/** 订阅「追问建议」开关变化，返回退订函数。 */
export function subscribeFollowupSuggestionsEnabled(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** React 侧读「追问建议」开关（`useSyncExternalStore`）。 */
export function useFollowupSuggestionsEnabled(): boolean {
  return useSyncExternalStore(subscribeFollowupSuggestionsEnabled, getFollowupSuggestionsEnabled, getFollowupSuggestionsEnabled);
}
