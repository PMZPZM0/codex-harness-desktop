/** CLI 直连会话提示词预算组装（12-26）：Windows cmd 命令行上限 8191 字符，超长会被 cmd 拒（「命令行太长。」）。 */
export declare const CLI_SESSION_PROMPT_MAX_WIN: number;
export declare const CLI_SESSION_PROMPT_MAX_OTHER: number;
export declare function buildCliSessionPrompt(input?: {
  messages?: Array<{ role?: string; text?: string }>;
  agentName?: string;
  currentText?: string;
  rolePrompt?: string;
  roleLabel?: string;
  sharedContext?: string;
  followupBlock?: string;
  maxChars?: number;
}): string;
