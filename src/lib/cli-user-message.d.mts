/** Orca 智能体（CLI 直连会话）用户消息拼装类型声明（12-25） */
export type CliUserMessageInput = {
  coreText?: string;
  quote?: { text?: string } | null;
  contexts?: Array<{ role?: string; text?: string }>;
  skills?: Array<{ name?: string; description?: string }>;
  mentionBlock?: string;
  attachPaths?: string[];
  images?: string[];
};
export declare function buildCliUserMessage(input?: CliUserMessageInput): { text: string; coreText: string; images: string[] };
