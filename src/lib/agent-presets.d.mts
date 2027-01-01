/** agent-presets.mjs 的类型声明（12-26 智能体预设：新建智能体 / 智能体管理）。 */
export type AgentPresetType = "codex" | "expert" | "cli";

export type AgentPresetExpertSource = { teamId: string; memberId: string };

export type AgentPreset = {
  id: string;
  type: AgentPresetType;
  name: string;
  description: string;
  avatarSeed: string;
  expertSource: AgentPresetExpertSource | null;
  engine: string;
  /** 智能体人格来源 slug（人格市场内置/远端；空 = 跟随全局）。 */
  soulSlug?: string;
  /** 智能体人格人设全文（按智能体应用后落盘；空 = 默认风格）。 */
  persona?: string;
  createdAt: number;
  updatedAt: number;
};

export type AgentPresetDraft = Partial<Omit<AgentPreset, "expertSource" | "type">> & {
  type?: string;
  expertSource?: AgentPresetExpertSource | null;
};

export const AGENT_PRESET_TYPES: Array<{ id: AgentPresetType; label: string; hint: string; defaultEngine: string }>;
export const AGENT_PRESET_TYPE_LABELS: Record<AgentPresetType, string>;
export const AGENT_AVATAR_SEEDS: string[];
export const AGENT_PRESET_NAME_MAX: number;
export const AGENT_PRESET_DESC_MAX: number;
export const AGENT_PRESET_PERSONA_MAX: number;
export const AGENT_PRESET_SOUL_SLUG_MAX: number;

export function isAgentPresetType(value: unknown): value is AgentPresetType;
export function expertSourceKeyOf(source: AgentPresetExpertSource | null | undefined): string;
export function parseExpertSourceKey(key: string): AgentPresetExpertSource | null;
export function expertSourceKeysOf(teams: unknown): string[];
export type AgentPresetExpertHit = {
  team: { teamId?: string; displayName?: { zh?: string }; description?: { zh?: string } };
  member: { id?: string; name?: string; description?: string; profession?: { zh?: string } };
  isLead: boolean;
};
export function findExpertSource(teams: unknown, source: AgentPresetExpertSource | null | undefined): AgentPresetExpertHit | null;
export function filterExpertTeamsByPresets(teams: unknown, presets: unknown): Array<Record<string, unknown>>;
export function expertSourceOptions(teams: unknown): Array<{ value: string; label: string }>;
export function normalizeAgentPreset(raw: unknown): AgentPreset | null;
/** 类型与引擎的归一口径：显式 type 原样返回；缺省时给了 CLI 引擎 id ⇒ cli，否则 codex。 */
export function agentPresetTypeOf(rawType: unknown, engine: unknown): string;
export function validateAgentPreset(
  raw: unknown,
  context?: { cliIds?: string[]; experts?: string[] },
): { ok: boolean; field?: string; error?: string; preset?: AgentPreset };
export function agentPresetEngineLabel(engine: string | null | undefined, cliAgents?: Array<{ id?: string; key?: string; name?: string }>): string;
export function agentPresetAvailability(
  agent: AgentPreset | null | undefined,
  context?: { cliInstalled?: Record<string, boolean>; experts?: string[] },
): { ok: boolean; reason: string };
export function agentPresetFallbackDecision(input?: {
  loadOk?: boolean;
  active?: { kind?: string; id?: string } | null;
  agents?: AgentPreset[];
  cliInstalled?: Record<string, boolean>;
  experts?: string[];
}): { fallback: boolean; reason: string };
export function agentPresetPersonaPrompt(agent: { name?: string; description?: string; type?: string; persona?: string; soulSlug?: string } | null | undefined): string;
export function agentPresetEngineInstruction(agent: { name?: string; description?: string; persona?: string; soulSlug?: string } | null | undefined): string;
/** 智能体人格块（人设全文；未应用返回空串）。 */
export function agentPresetSoulBlock(agent: unknown): string;
/** 批量创建上限（一次最多 20 条）。 */
export const AGENT_PRESET_BATCH_MAX: number;
/** 「常用技能」段标题（写进 AGENTS.md；原位替换、幂等）。 */
export const AGENT_SKILLS_SECTION_HEAD: string;
/** 归一常用技能名（数组或逗号/顿号分隔字符串 → 去重，最多 40 个）。 */
export function normalizeAgentSkillNames(raw: unknown): string[];
/** 把常用技能段写进 AGENTS.md 正文（原位替换；无旧段则追加；空列表删段）。 */
export function upsertAgentSkillsSection(body: string, rawSkills: unknown): string;
