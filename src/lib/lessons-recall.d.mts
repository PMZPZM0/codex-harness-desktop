/** lessons-recall.mjs 类型声明（记忆召回 · lessons 层命中）。 */
export function tokenizeForRecall(text: unknown, opts?: { stripCode?: boolean }): string[];
export function pickLessonsHits(raw: string, query: string, maxLines?: number, maxChars?: number): string;
