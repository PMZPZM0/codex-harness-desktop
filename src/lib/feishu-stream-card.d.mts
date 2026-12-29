/** feishu-stream-card.mjs 类型声明（飞书流式回复卡片 JSON 2.0）。 */
export const FEISHU_CARD_ELEMENT_STATUS: string;
export const FEISHU_CARD_ELEMENT_PROCESS: string;
export const FEISHU_CARD_ELEMENT_ANSWER: string;
export const FEISHU_CARD_ELEMENT_ACTIONS: string;
export const FEISHU_CARD_DISCLAIMER: string;
export const FEISHU_CARD_ACTION_STOP: string;
export const FEISHU_CARD_ACTION_FEEDBACK: string;
export const FEISHU_CARD_PROCESS_CAP: number;
export const FEISHU_CARD_ANSWER_CAP: number;
export function clipFeishuCardText(text: unknown, cap?: number): string;
export function feishuCardProcessText(process: unknown): string;
export function feishuCardAnswerText(answer: unknown, options?: { running?: boolean; stopped?: boolean }): string;
export function feishuCardElapsedText(elapsedMs: unknown): string;
export function feishuCardStatusText(phase: unknown, options?: { running?: boolean; stopped?: boolean; elapsedMs?: number }): string;
export function feishuCardPhaseSummary(phase: unknown): string;
export function feishuCardSummaryText(answer: unknown, options?: { running?: boolean }): string;
export function feishuCardActionsRow(options?: { threadId?: string; running?: boolean }): Record<string, unknown>;
export function buildFeishuStreamingCard(options?: { title?: string; threadId?: string }): Record<string, unknown>;
