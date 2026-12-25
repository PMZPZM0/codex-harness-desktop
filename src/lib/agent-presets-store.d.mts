/** agent-presets-store.mjs 的类型声明（12-26 智能体预设渲染层共享 store）。 */
import type { AgentPreset } from "./agent-presets.mjs";

export type AgentPresetCliOption = { id: string; name: string; installed: boolean };

export type AgentPresetsSnapshot = {
  loaded: boolean;
  items: AgentPreset[];
  experts: unknown[];
  cliAgents: AgentPresetCliOption[];
};

export function getAgentPresetsState(): AgentPresetsSnapshot;
export function refreshAgentPresets(): Promise<AgentPreset[]>;
export function refreshAgentPresetContext(): Promise<AgentPresetsSnapshot>;
export function subscribeAgentPresets(fn: () => void): () => void;
export function agentPresetCliInstalledOf(snapshot: AgentPresetsSnapshot | null | undefined): Record<string, boolean>;
