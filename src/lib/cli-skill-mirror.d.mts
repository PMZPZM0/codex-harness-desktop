/** CLI 原生技能目录（相对用户主目录；各条均经官方文档 / 本机实测核实）。 */
export const CLI_SKILL_MIRROR_TARGETS: Array<{ id: string; rel: string }>;
export const CLI_SKILL_MIRROR_VERSION: number;

/** 计算镜像计划（纯函数）：create / remove / 新清单 entries。 */
export function planCliSkillMirror(input: {
  skills?: Array<{ name: string; dir: string }>;
  targets?: string[];
  existing?: Record<string, "ours" | "foreign">;
  manifest?: { entries?: Record<string, { target?: string; mode?: string; at?: number }> } | null;
  now?: number;
}): {
  create: Array<{ dest: string; source: string }>;
  remove: string[];
  entries: Record<string, { target: string; mode: string; at: number }>;
};

/** 清理前的安全校验：dest 必须是允许目标目录的**直接子项**（防清单被改坏后误删）。 */
export function isMirrorDestAllowed(dest: string, allowedPrefixes: string[]): boolean;
