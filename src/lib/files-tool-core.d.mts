/** files-tool-core.mjs 类型声明（文件快查工具：files_search / files_read）。 */
export function resolveToolPath(base: string, input?: unknown): string;
export function runFilesSearch(
  args: Record<string, unknown>,
  base: string,
  rgPath: string,
): Promise<{ ok: boolean; output?: string; error?: string }>;
export function runFilesRead(
  args: Record<string, unknown>,
  base: string,
): Promise<{ ok: boolean; output?: string; error?: string }>;
