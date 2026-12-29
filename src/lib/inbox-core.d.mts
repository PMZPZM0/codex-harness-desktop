/** 收件箱核心纯函数类型声明（12-25） */
export type InboxMessage = {
  id: string; from: string; to: string; subject: string; body: string; kind: string;
  threadId: string; cwd: string; worktree: string; createdAt: number; readAt: number | null;
  wake: boolean; wokenAt: number | null; wakeMethod: string; wakeError: string;
  channel?: string; fromKind?: string; toKind?: string;
  groupId?: string; taskId?: string; runId?: string; scheduledTaskId?: string;
  projectId?: string; submissionId?: string; approval?: boolean;
  category?: string; replyTo?: string;
};
export declare const INBOX_LIMIT: number;
export declare const INBOX_KINDS: string[];
export declare function normalizeInboxMessage(input: unknown, now?: number): InboxMessage | null;
export declare function addInboxMessage(list: InboxMessage[], message: InboxMessage): InboxMessage[];
export declare function unreadCount(list: InboxMessage[]): number;
export declare function markInboxRead(list: InboxMessage[], ids?: string[] | null, now?: number): InboxMessage[];
export declare function removeInboxMessages(list: InboxMessage[], ids: string[]): InboxMessage[];
export declare function clearInboxMessages(list: InboxMessage[], scope?: string): InboxMessage[];
export declare function parseOutboxText(raw: string, fallbackFrom?: string): InboxMessage | null;
export declare function inboxWakeText(message: unknown): string;
export declare function pathKey(value: unknown): string;
export declare function matchThreadByWorktree(threads: Array<{ id?: string; cwd?: string; workingDirectory?: string }>, worktree: unknown): string;
export declare function matchSessionByWorktree(sessions: Array<{ id?: string; cwd?: string; worktree?: string }>, worktree: unknown): string;
export declare function matchOrcaAgentByTo(agents: Array<{ id?: string; name?: string }>, to: unknown): string;
