/**
 * 人格应用对象（soul-market targets，12-31）：把「应用到哪」这套口径下沉成纯函数，
 * 主进程（skillhub-souls）与渲染层（SoulMarketSection）共用同一份，⛔ 别在两处各写一套前缀判断。
 *
 * 目标值约定：
 *   · `""`（空串）  = 全局（Codex 主引擎：personalization.persona + $CODEX_HOME/AGENTS.md）
 *   · `agent:<id>`（或其他非空、非 cli: 前缀）= 已创建的智能体预设（agent-presets.json）
 *   · `cli:<cliId>` = 已安装的本机 CLI 智能体（cli-agents.json 的 soulSlug / persona）
 *   · `"*"`         = 全部：全局 + 全部预设 + 全部已安装 CLI（由主进程展开，前端不自己拼清单）
 */
export const SOUL_TARGET_GLOBAL = "";
export const SOUL_TARGET_ALL = "*";

/** 目标类型：global（全局） / cli（已安装 CLI 智能体） / preset（智能体预设） / all（全部）。 */
export function soulTargetKindOf(target) {
  const t = String(target ?? "").trim();
  if (t === SOUL_TARGET_ALL) return "all";
  if (!t) return "global";
  if (t.startsWith("cli:")) return "cli";
  return "preset";
}

/** `cli:<cliId>` → `<cliId>`；非 CLI 目标返回空串。 */
export function cliIdOfSoulTarget(target) {
  const t = String(target ?? "").trim();
  if (!t.startsWith("cli:")) return "";
  return t.slice("cli:".length).trim();
}

/** 目标 → 展示名（全局固定文案；其余由调用方给 nameOf；兜底原值）。 */
export function soulTargetLabel(target, nameOf) {
  const t = String(target ?? "").trim();
  if (t === SOUL_TARGET_ALL) return "全部（全局 + 所有智能体）";
  if (!t) return "全局（Codex 主引擎）";
  const name = typeof nameOf === "function" ? String(nameOf(t) ?? "").trim() : "";
  return name || t;
}
