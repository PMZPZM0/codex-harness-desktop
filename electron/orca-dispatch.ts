/**
 * Orca 智能体之间派活（dispatch）的纯函数（12-25，多智能体协作第一步）。
 *
 * 口径（对齐 Orca 编排）：
 *   · 父会话派任务给另一个 Orca 智能体 ⇒ 为该目标智能体新建一个**子会话**（独立 worktree、独立分支），
 *     子会话落盘带 `parentSessionId` 血缘，侧栏能看到它、点开能看它的完整流式过程（会话共享）；
 *   · 子会话跑完，把最终回复作为「派发回执」写回父会话（父会话界面实时出现，带子会话 id）。
 * ⛔ 本模块不 import electron（纯函数，单测直跑）；真正的执行在 electron/cli-sessions.ts。
 */

/** 一条可选派活目标。 */
export type OrcaDispatchTarget = { id: string; name: string };

/** 按当前会话的智能体过滤派活目标（排除自己；保持给定顺序）。 */
export function dispatchableAgents(agents: Array<{ id?: string; name?: string; enabled?: boolean }>, currentAgentId?: string): OrcaDispatchTarget[] {
  const selfId = String(currentAgentId ?? "");
  const out: OrcaDispatchTarget[] = [];
  const seen = new Set<string>();
  for (const agent of Array.isArray(agents) ? agents : []) {
    const id = String(agent?.id ?? "").trim();
    if (!id || id === selfId || seen.has(id)) continue;
    if (agent && agent.enabled === false) continue;
    seen.add(id);
    out.push({ id, name: String(agent?.name ?? id) });
  }
  return out;
}

/** 子会话的 id 生成规则（与本地 CLI 会话同一前缀，渲染层按前缀识别）。 */
export function buildChildSessionId(uuid: string): string {
  return `cli-session:${String(uuid ?? "").trim()}`;
}

/** 回执正文：写给父会话看的一段说明（带子会话 id 便于点开查看过程）。 */
export function buildDispatchReceipt(input: {
  agentName: string;
  childSessionId: string;
  childName?: string;
  ok?: boolean;
  text?: string;
}): string {
  const name = String(input.agentName ?? "Orca 智能体");
  const title = String(input.childName ?? "").trim() || String(input.text ?? "").replace(/\s+/g, " ").trim().slice(0, 24) || "子会话";
  const body = String(input.text ?? "").trim().slice(0, 4000) || (input.ok === false ? "（子会话执行失败，没有输出）" : "（没有输出）");
  const head = `【派发回执】${name} · 子会话「${title}」\n子会话 ID：${input.childSessionId}${input.ok === false ? "（执行失败）" : ""}`;
  return `${head}\n\n${body}`;
}
