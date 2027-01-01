/** agent-files.mjs 的类型声明（个人智能体文件：模板 / frontmatter / 路径安全 / 注入）。 */

export type AgentFileSpec = { name: string; kind: string; group: string; title: string; summary: string; readWhen: string; body: (name: string) => string };
export type AgentFileMeta = { title?: string; summary?: string; readWhen?: string; [key: string]: string | undefined };

export const AGENT_FILE_PATH_MAX: number;
export const AGENT_FILE_BODY_MAX: number;
export const AGENT_FILE_INJECT_MAX: number;
export const AGENT_FILE_SPECS: readonly AgentFileSpec[];

/** 固定文件 spec（按文件名精确匹配）；不是固定文件返回 null。 */
export function agentFileSpecOf(name: unknown): AgentFileSpec | null;
/** 文件类型：固定文件按 spec.kind；其它 .md 一律 custom。 */
export function agentFileKindOf(name: unknown): string;
/** 归一 + 校验智能体文件相对路径；不合法返回 null。 */
export function safeAgentFileRelPath(raw: unknown): string | null;
/** 解析 frontmatter（只认单行 key: value）。 */
export function parseFrontmatter(text: unknown): { meta: AgentFileMeta; body: string };
/** 序列化 frontmatter + 正文。 */
export function serializeFrontmatter(meta: AgentFileMeta, body: unknown): string;
/** 六个固定文件的模板（文件名 → 完整文本）。 */
export function agentFileTemplates(agentName: unknown): Record<string, string>;
/** 拼装注入给模型的个人档案文本（SOUL / AGENTS / PROFILE，按 maxChars 截断）。 */
export function buildAgentFilesInjection(files: unknown, options?: { maxChars?: number }): string;
