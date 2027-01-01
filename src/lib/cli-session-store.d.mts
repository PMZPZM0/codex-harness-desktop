/** CLI 直连会话渲染层状态的类型声明（12-25；12-26 加工具/思考/耗时的过程项；01-01 加 tokenUsage）。 */
import type { CliUsageSnapshot } from "./cli-usage.mjs";
export type CliToolCallView = {
  id: string;
  name: string;
  arguments?: string;
  result?: string;
  status: "running" | "completed" | "failed";
  startedAt?: number;
  durationMs?: number;
};
export type CliSessionMessageView = { id: string; role: "user" | "assistant"; text: string; at: number; ok?: boolean; images?: string[]; tools?: CliToolCallView[]; thinking?: string; durationMs?: number; stopped?: boolean };
export type CliSessionStateView = { loaded: boolean; running: boolean; liveText: string; progressText: string; liveTools: CliToolCallView[]; liveThinking: string; messages: CliSessionMessageView[]; tokenUsage: CliUsageSnapshot | null };
export type CliSessionThreadView = {
  id: string;
  name: string;
  preview: string;
  cwd: string;
  updatedAt: number;
  status: null;
  turns: never[];
  cliAgentId: string;
  cliAgentName: string;
  branch: string;
  worktree: string;
  parentSessionId?: string;
  customAgentId?: string;
};

export declare const CLI_SESSION_PREFIX: string;
export declare function isCliSessionId(id: unknown): boolean;
export declare function subscribeCliSession(fn: () => void): () => void;
export declare function getCliSessionState(id: string): CliSessionStateView;
export declare function toCliSessionThread(item: unknown): CliSessionThreadView;
export declare function getCliSessionThreads(): CliSessionThreadView[];
export declare function refreshCliSessionThreads(): Promise<CliSessionThreadView[]>;
export declare function ensureCliSessionsLoaded(): void;
export declare function registerCliSessionThread(input: { id?: string; agentId?: string; agentName?: string; name?: string; preview?: string; cwd?: string; updatedAt?: number; customAgentId?: string }): CliSessionThreadView | null;
export declare function renameCliSessionLocal(id: string, name: string): void;
export declare function removeCliSessionLocal(id: string): void;
export declare function ensureCliSessionLoaded(id: string): Promise<CliSessionStateView>;
export declare function sendCliSessionMessage(input: { sessionId?: string; agentId?: string; agentName?: string; text?: string; images?: string[]; cwd?: string; rolePrompt?: string; roleLabel?: string; customAgentId?: string }): Promise<{ ok: boolean; sessionId: string; text?: string; error?: string; tools?: CliToolCallView[]; thinking?: string; durationMs?: number; stopped?: boolean; tokenUsage?: CliUsageSnapshot }>;
export declare function stopCliSessionRun(id: string): Promise<{ ok: boolean; killed: number; error: string }>;
export declare function cliTurnIdForSession(id: string): string;
export type CliWorktreeInfoView = { isolated: boolean; branch: string; baseBranch: string; worktree: string; cwd: string; files: string[]; stat: string; diff: string };
export declare function fetchCliSessionWorktree(id: string): Promise<CliWorktreeInfoView>;
export declare function mergeCliSessionWorktree(id: string): Promise<{ ok: boolean; committed?: boolean; error?: string; conflicts?: string[] }>;
export declare function discardCliSessionWorktree(id: string): Promise<{ ok: boolean; error?: string }>;
export declare function pickThreadForAgent(input?: {
  activeAgent?: { kind: "default" } | { kind: "cli"; id: string; name?: string } | { kind: "agent"; id: string; name?: string; engineCliId?: string };
  currentThreadId?: string;
  engineThreads?: Array<{ id?: string; updatedAt?: number }>;
  cliThreads?: Array<{ id?: string; cliAgentId?: string; customAgentId?: string; updatedAt?: number }>;
}): { keep: boolean; threadId: string };
export declare function shouldPinCliAnchor(input?: { prevThreadId?: string; prevLen?: number; threadId?: string; len?: number; lastRole?: string; running?: boolean }): boolean;
export declare function dispatchCliSessionTask(input: { fromSessionId?: string; targetAgentId?: string; text?: string; cwd?: string }): Promise<{ ok: boolean; childSessionId?: string; error?: string }>;
export declare function buildCliConversationTurns(input?: {
  messages?: CliSessionMessageView[];
  liveText?: string;
  running?: boolean;
  liveTools?: CliToolCallView[];
  liveThinking?: string;
}): Array<{
  id: string;
  status: string;
  startedAt: number | null;
  completedAt: number | null;
  durationMs?: number;
  interruptedAt?: number;
  stoppedElapsed?: number;
  items: Array<{ id: string; type: string; text?: string; status?: string; content?: Array<{ type: string; text?: string; path?: string }>; [key: string]: unknown }>;
}>;
export declare function filterThreadsForAgent(input: {
  engineThreads?: Array<{ id: string; [key: string]: unknown }>;
  cliThreads?: CliSessionThreadView[];
  activeAgent?: { kind: "default" } | { kind: "cli"; id: string; name: string; bin?: string } | { kind: "agent"; id: string; name: string; engineCliId?: string };
}): Array<{ id: string; [key: string]: unknown }>;
