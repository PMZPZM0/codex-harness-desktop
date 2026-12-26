/** CLI 智能体命令模板（纯函数，主进程与渲染层共用）。 */
export declare const CLI_PROMPT_COMMANDS: Record<string, string>;
export declare const CLI_PERMISSION_TIERS: string[];
export type CliAuthSource = "inherit" | "official";
export declare const CLI_AUTH_SOURCES: string[];
export declare function cliAuthSourceOf(raw: unknown): CliAuthSource;
export type CliPermissionTier = "safe" | "standard" | "full";
export declare function cliPromptCommand(bin: string): string;
export declare function cliPermissionTierOf(raw: unknown): CliPermissionTier;
export declare function cliSupportsPermissionTier(bin: string): boolean;
export declare function applyCliPermissionTier(template: string, tier: unknown): string;
export declare function cliPromptCommandFor(bin: string, tier?: unknown): string;
/** 给有结构化事件流的 CLI（Claude / Codex）运行时补机器可读输出参数；其它 CLI 原样返回。 */
export declare function applyStructuredCliOutput(template: string, bin?: string): string;
export declare function normalizeNoProxyList(value: unknown): string;
export declare function fitCliPromptForCommandLine(template: string, prompt: string, maxChars?: number): string;
export declare function cliBinOf(template: string): string;
export declare function sanitizeCliPrompt(text: string): string;
export declare function fillCliPromptTemplate(template: string, prompt: string): string;
export declare function healCliCommand(template: string): string;
