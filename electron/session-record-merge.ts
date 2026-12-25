/**
 * 会话记录合并的纯函数（12-25 代码审查 high 修复）。
 *
 * 背景：`runCliSessionTurn` 的 CLI 回合可能跑几分钟，期间别的写者（多智能体派活回执、
 * 重命名等）已经把新内容写进同一个会话文件。收尾时若拿开局那份内存 record 整份覆盖，
 * 会把并发写入冲掉。⇒ 收尾/回执/重命名统一「重读最新记录 → 只追加本轮新增消息（按 id 去重）→ 写回」。
 *
 * ⛔ 不 import electron（纯函数，单测直跑）；真正的读-改-写（带每会话串行锁）在 electron/cli-sessions.ts。
 */

/** 一条可合并的消息（只需要 id；其余字段原样带入）。 */
export type MergeableMessage = { id: string };

/**
 * 把 additions 合并进「最新磁盘记录」：按消息 id 去重后追加到末尾，并叠加调用方显式给出的 patch 字段。
 * ⛔ 不覆盖 latest 的其它字段（并发写者改的 name / 回执消息等必须保留）；不修改入参对象。
 */
export function mergeSessionMessages<T extends { messages: MergeableMessage[] }>(
  latest: T,
  additions: MergeableMessage[],
  patch?: Partial<T>,
): T {
  const base = Array.isArray(latest?.messages) ? latest.messages : [];
  const seen = new Set(base.map((msg) => String(msg?.id ?? "")));
  const nextMessages = [...base];
  for (const msg of Array.isArray(additions) ? additions : []) {
    const id = String(msg?.id ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    nextMessages.push(msg);
  }
  return { ...latest, ...(patch ?? {}), messages: nextMessages };
}
