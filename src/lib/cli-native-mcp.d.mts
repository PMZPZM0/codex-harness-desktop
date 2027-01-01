export function nativeMcpKindOf(bin: string | null | undefined): "" | "claude" | "codex" | "gemini" | "qwen" | "kimi" | "opencode" | "copilot" | "qoder" | "codebuddy" | "amp" | "cursor";
export function nativeMcpSnippet(kind: string, url: string, configFile?: string): string;
export function applyNativeMcpToTemplate(template: string, kind: string, snippet: string): string;
/** 把插件给的标准 mcpServers 定义（Claude 形状）转成该 CLI 的形状；不认得的返回 null（跳过）。 */
export function convertPluginMcpServer(kind: string, def: unknown): Record<string, unknown> | null;
export function convertPluginMcpServers(kind: string, extraServers: unknown): Record<string, unknown>;
/** 本次运行的 MCP 配置内容；`extraServers` = 已装插件的标准 mcpServers（可选）。 */
export function nativeMcpConfigContent(kind: string, url: string, extraServers?: Record<string, unknown>): string;
export function cursorPluginManifestContent(): string;
export function mergeKimiMcpConfig(existingText: string | null | undefined, url: string, extraServers?: Record<string, unknown>): string;
export function nativeMcpConfigHash(callerId: string | null | undefined, cwd: string | null | undefined): string;
