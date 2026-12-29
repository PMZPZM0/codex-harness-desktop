/** ai-mailbox-catalog.mjs 类型声明（第三方 AI 邮箱目录 / 能力 / 接入配置）。 */
export const AI_MAILBOX_ABILITY_TAGS: Record<string, string>;
export const AI_MAILBOX_CAPABILITIES: ReadonlyArray<{ id: string; icon: string; title: string; desc: string }>;
export const AI_MAILBOX_BOUNDARIES: ReadonlyArray<string>;
export interface AiMailboxProvider {
  id: string;
  name: string;
  host: string;
  badge: string;
  rank: number;
  tier: string;
  tagline: string;
  summary: string;
  tags: ReadonlyArray<string>;
  free: string;
  price: string;
  transport: "http" | "manual";
  mcpUrl: string;
  authHeader: string;
  authPrefix: string;
  keyPlaceholder: string;
  keyHint: string;
  manualConfig?: string;
  consoleLabel: string;
  consoleUrl: string;
  docsUrl: string;
  bestFor: string;
  cautions: ReadonlyArray<string>;
  steps: ReadonlyArray<string>;
}
export const AI_MAILBOXES: ReadonlyArray<AiMailboxProvider>;
export const AI_MAILBOX_NOT_MAILBOX: ReadonlyArray<{ name: string; desc: string }>;
export const AI_MAILBOX_SELF_HOST: ReadonlyArray<{ name: string; note: string }>;
export const AI_MAILBOX_CHANNEL_MATRIX: ReadonlyArray<{ name: string; scene: string; external: string; server: string; privacy: string }>;
export function aiMailboxById(id: unknown): AiMailboxProvider | null;
export interface AiMailboxPrefs { id: string; endpoint: string; inboxAddress: string; updatedAt: number }
export function normalizeAiMailboxPrefs(raw: unknown): AiMailboxPrefs;
export function aiMailboxConnectorId(providerId: unknown): string;
export function aiMailboxSupportsOneClick(provider: AiMailboxProvider | null | undefined): boolean;
export function aiMailboxConnectorDraft(
  provider: AiMailboxProvider | null | undefined,
  options?: { apiKey?: string; endpoint?: string },
): {
  id: string; name: string; transport: "streamable_http"; url: string;
  envHttpHeaders: Record<string, string>; secrets: Record<string, string>;
} | null;
export function aiMailboxConfigPreview(provider: AiMailboxProvider | null | undefined, options?: { endpoint?: string }): string;
export function aiMailboxTagLabel(tag: unknown): string;
