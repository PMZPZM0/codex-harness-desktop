/** 任务智能体选择 / 会话绑定的类型声明（12-25） */
export type TaskAgent =
  | { kind: "default" }
  | { kind: "cli"; id: string; name: string; bin: string }
  | { kind: "agent"; id: string; name: string; engineCliId: string; engineName: string; description: string; agentType: string; soulSlug?: string; persona?: string };

export declare const TASK_AGENT_KEY: string;
export declare const THREAD_AGENT_KEY: string;
export declare const DEFAULT_TASK_AGENT: { kind: "default" };
export declare const TASK_AGENT_EVENT: string;

export declare function normalizeTaskAgent(raw: unknown): TaskAgent;
export declare function getActiveTaskAgent(): TaskAgent;
export declare function setActiveTaskAgent(next: unknown): TaskAgent;
export declare function subscribeTaskAgent(fn: () => void): () => void;
/** 选择/绑定变化版本号（useSyncExternalStore 稳定快照；变更即 +1）。 */
export declare function getTaskAgentVersion(): number;
export declare function getThreadAgent(threadId: string): Extract<TaskAgent, { kind: "cli" | "agent" }> | null;
export declare function bindThreadAgent(threadId: string, agent: unknown): boolean;
export declare function fallbackAgent(active: unknown, availableCli: Array<{ id?: string; name?: string; bin?: string; installed?: boolean }>): TaskAgent;
export declare function taskAgentInstruction(agent: unknown): string;
export declare function taskAgentNoticeForThread(threadId: string, active?: unknown): string;
export declare function _resetTaskAgentCacheForTest(): void;

export declare function fallbackDecisionAfterCatalog(input: { loadOk?: boolean; active: unknown; availableCli?: Array<{ id?: string; name?: string; bin?: string; installed?: boolean }> }): { fallback: boolean; reason: "not-cli" | "catalog-unavailable" | "missing" | "ok" };
