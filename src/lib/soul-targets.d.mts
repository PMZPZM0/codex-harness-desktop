/** 目标值约定："" = 全局；"agent:<id>" = 智能体预设；"cli:<cliId>" = 已安装 CLI 智能体；"*" = 全部。 */
export const SOUL_TARGET_GLOBAL: string;
export const SOUL_TARGET_ALL: string;
/** 目标类型：global / cli / preset / all。 */
export function soulTargetKindOf(target: unknown): "global" | "cli" | "preset" | "all";
/** `cli:<cliId>` → `<cliId>`；非 CLI 目标返回空串。 */
export function cliIdOfSoulTarget(target: unknown): string;
/** 目标 → 展示名（全局/全部固定文案；其余 nameOf 兜底原值）。 */
export function soulTargetLabel(target: unknown, nameOf?: (id: string) => string): string;
