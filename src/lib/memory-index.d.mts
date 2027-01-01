/** 记忆索引纯函数模块的类型声明（实现见 memory-index.mjs）。 */

export const MEMORY_INDEX_DIR: string;
export const MEMORY_INDEX_FILE: string;
export const MEMORY_INDEX_VERSION: number;
export const INDEX_ENTRY_MAX_CHARS: number;
export const INDEX_MAX_TOKENS_PER_ENTRY: number;

export type MemoryIndexKind = "log" | "lesson" | "project" | "background" | "user";

export type MemoryIndexEntry = {
  id: string;
  kind: MemoryIndexKind;
  date: string;
  file: string;
  anchor: string;
  text: string;
};

export type MemoryIndex = {
  version: number;
  builtAt: number;
  entries: MemoryIndexEntry[];
  keywords: Record<string, string[]>;
  /** 建索引时 USER.md 的字符数（跨工作区全局文件：变了就在查询时重建）。 */
  userChars?: number;
};

export function splitLogEntries(date: string, file: string, raw: string): MemoryIndexEntry[];
export function splitLessonEntries(file: string, raw: string): MemoryIndexEntry[];
export function splitUserEntries(file: string, raw: string): MemoryIndexEntry[];
export function splitBlockEntries(kind: "project" | "background", file: string, raw: string): MemoryIndexEntry[];
export function buildMemoryIndex(
  docs: {
    logs?: { date: string; file: string; text: string }[];
    lessons?: { file: string; text: string }[];
    project?: { file: string; text: string } | null;
    background?: { file: string; text: string } | null;
    user?: { file?: string; text: string } | null;
  },
  now?: number,
): MemoryIndex;
export function searchMemoryIndex(
  index: MemoryIndex,
  query: string,
  opts?: { limit?: number; maxChars?: number; kinds?: string[]; requireAll?: boolean },
): string;
export function pickIndexEntries(index: MemoryIndex, ids: string[]): MemoryIndexEntry[];
