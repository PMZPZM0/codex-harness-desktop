/** 统一内部沟通（Agent Comm）口径类型声明（12-26） */
export declare const COMM_TOOL_NAME: string;
export declare const COMM_CHANNELS: string[];
export declare const COMM_CHANNEL_LABELS: Record<string, string>;
export declare const COMM_PEER_KIND_LABELS: Record<string, string>;
export type CommTarget =
  | { kind: "empty" | "user" | "hub" | "raw"; value: string }
  | { kind: "partner" | "cli" | "cli-session"; value: string };
export type CommSync = { state: "inbox" | "pending" | "delivered" | "failed"; label: string; tone: "ok" | "warn" | "idle"; detail: string };
export declare function commChannelLabel(channel: unknown): string;
export declare function normalizeCommChannel(value: unknown): string;
export declare function peerKindLabel(kind: unknown): string;
export declare function normalizePeerKind(value: unknown): string;
export declare function parseCommTarget(to: unknown): CommTarget;
export declare function commSyncOf(message: unknown): CommSync;
export declare function commChannelOf(message: unknown): string;
