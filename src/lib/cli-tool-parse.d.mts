/** cli-tool-parse.mjs 的类型声明（CLI 输出里的工具事件提取）。 */

export type CliToolSignal = {
  phase: "start" | "result" | "result-end" | "call";
  id?: string;
  name?: string;
  arguments?: string;
  delta?: string;
  state?: string;
};

export function toolSignalsFromJson(parsed: unknown): CliToolSignal[];
export function parseReferencedSkillNames(text: unknown): string[];
export function structuredAnswerOf(parsed: unknown): string | null;
export function isAnswerDeltaEvent(parsed: unknown): boolean;
