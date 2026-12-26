export function nativeMcpKindOf(bin: string | null | undefined): "" | "claude" | "codex" | "gemini" | "qwen" | "kimi" | "opencode" | "copilot" | "qoder" | "codebuddy" | "amp" | "cursor";
export function nativeMcpSnippet(kind: string, url: string, configFile?: string): string;
export function applyNativeMcpToTemplate(template: string, kind: string, snippet: string): string;
export function nativeMcpConfigContent(kind: string, url: string): string;
export function cursorPluginManifestContent(): string;
export function mergeKimiMcpConfig(existingText: string | null | undefined, url: string): string;
export function nativeMcpConfigHash(callerId: string | null | undefined, cwd: string | null | undefined): string;
