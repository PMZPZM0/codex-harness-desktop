/** mailbox-spec.mjs 类型声明（邮箱邮件分类 / 格式 / 交流规范）。 */
export const MAIL_CATEGORIES: ReadonlyArray<{ id: string; label: string; prefix: string; desc: string }>;
export const MAIL_CATEGORY_IDS: ReadonlyArray<string>;
export function normalizeMailCategory(raw: unknown): string;
export function mailCategoryLabel(raw: unknown): string;
export function mailCategoryPrefix(raw: unknown): string;
export function mailKindOfCategory(category: unknown): string;
export function inferMailCategory(meta?: { kind?: string; channel?: string; approval?: boolean }): string;
export function resolveMailCategory(raw: unknown, meta?: { kind?: string; channel?: string; approval?: boolean }): string;
export const MAIL_BODY_TEMPLATES: Record<string, string>;
export const MAIL_REQUIRED_SECTIONS: Record<string, readonly string[]>;
export const MAIL_PROTOCOLS: ReadonlyArray<{ id: string; title: string; rules: readonly string[] }>;
export function formatMailSubject(category: unknown, subject: unknown): string;
export function buildMailReplySubject(subject: unknown): string;
export function validateMailDraft(input?: Record<string, unknown>): {
  ok: boolean;
  error?: string;
  value?: { to: string; category: string; subject: string; body: string; kind: string; replyTo: string };
};
