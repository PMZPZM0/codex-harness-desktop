/**
 * AI 邮箱偏好（12-30）：用户在「设置 → AI 邮箱」里选用的第三方 AI 邮箱与收件箱标识。
 *
 * 口径：
 *   · 真相源 = `<userData>/ai-mailbox.json`（经 runtime-paths 的 aiMailboxFile 惰性取路径）；
 *   · 只存「选了哪一个 / 收件箱标识 / 自定义 MCP 地址」——⛔ 不存 API Key（Key 走连接器加密存储）；
 *   · 归一化交给 `src/lib/ai-mailbox-catalog.mjs` 的 normalizeAiMailboxPrefs（渲染层同口径）。
 */
import fs from "node:fs/promises";
import { normalizeAiMailboxPrefs } from "../src/lib/ai-mailbox-catalog.mjs";

export type AiMailboxPrefs = { id: string; endpoint: string; inboxAddress: string; updatedAt: number };

/** 读 AI 邮箱选择；文件不存在 / 损坏回「未选择」。 */
export async function readAiMailboxPrefs(file: string): Promise<AiMailboxPrefs> {
  try {
    const raw = JSON.parse(await fs.readFile(file, "utf8"));
    return normalizeAiMailboxPrefs(raw);
  } catch {
    return normalizeAiMailboxPrefs(null);
  }
}

/** 写 AI 邮箱选择：`id` 为空 = 取消选用；归一化后落盘并返回最终值。 */
export async function writeAiMailboxPrefs(file: string, input: unknown): Promise<AiMailboxPrefs> {
  const src = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const normalized = normalizeAiMailboxPrefs({ id: src.id, endpoint: src.endpoint, inboxAddress: src.inboxAddress });
  const prefs: AiMailboxPrefs = { ...normalized, updatedAt: normalized.id ? Date.now() : 0 };
  try {
    await fs.writeFile(file, JSON.stringify(prefs, null, 2), "utf8");
  } catch {
    /* 落盘失败不吞掉结果：内存态仍返回，避免 UI 陷入无提示 */
  }
  return prefs;
}
