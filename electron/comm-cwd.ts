/**
 * 内部沟通派活的「项目工作区」解析（12-26 审查 M4）。
 *
 * 背景：`agent_message` / `agent_invoke` / 团队 CLI 成员执行时，调用方常不给 cwd ⇒
 *  · 角色 CLI 派活回落 `os.homedir()`（没有项目上下文、可能写脏主目录）；
 *  · 中枢会话的 cwd 是 `<userData>/boss-home`（应用内部目录）⇒ 中枢派给 CLI 的子会话
 *    在 boss-home 里跑（也不是项目工作区）。
 * 统一口径（按**调用方语义**取项目工作区，⛔ 不由模型自报）：
 *   ① 显式 cwd 优先（工具入参 cwd）；
 *   ② 调用方会话的 cwd（threadCwd）—— 但 `<userData>/boss-home` 不算项目工作区；
 *   ③ 中枢会话 ⇒ 它所属中枢群的 workspace；
 *   ④ 工作伙伴会话 ⇒ 它所在群的 workspace；
 *   ⑤ 都没有 ⇒ 空串（由调用方兜底 `process.cwd()`，⛔ 不回退 homedir）。
 *
 * ⛔ 模块顶层不读盘、不取 app.getPath（【91】）。只 import 状态引用与两个查询函数，不 import 业务域（避免成环）。
 */
import { threadCwd } from "./runtime-refs";
import { bossStore } from "./boss-groups/store";
import { findPartnerGroup } from "./comm-partner-bridge";
import { lookupGroupThread } from "./features/group-talk";

/** 这个目录是不是应用内部的中枢目录（`<userData>/boss-home`）—— 它不该当项目工作区派给 CLI。 */
export function isInternalWorkspace(dir: string): boolean {
  return /(^|[\\/])boss-home([\\/]|$)/.test(String(dir ?? "").trim());
}

/** 按调用方语义解析项目工作区：显式 cwd → 会话 cwd（非 boss-home）→ 中枢群 workspace → 工作伙伴群 workspace → ""。 */
export async function resolveProjectCwd(threadId: string, explicit?: unknown): Promise<string> {
  const explicitDir = String(explicit ?? "").trim();
  if (explicitDir) return explicitDir;
  const id = String(threadId ?? "").trim();
  if (!id) return "";
  const direct = String(threadCwd.get(id) ?? "").trim();
  if (direct && !isInternalWorkspace(direct)) return direct;
  try {
    const state = await bossStore.load();
    const groups = Object.values((state?.groups ?? {}) as Record<string, { workspace?: string; bossThreadId?: string }>);
    const own = groups.find((g) => String(g?.bossThreadId ?? "") === id);
    const ws = String(own?.workspace ?? "").trim();
    if (ws) return ws;
  } catch { /* 中枢台账读不到 ⇒ 继续按工作伙伴群找 */ }
  const ledger = lookupGroupThread(id);
  if (ledger) {
    const ref = findPartnerGroup(ledger.groupId);
    const ws = String(ref?.workspace ?? "").trim();
    if (ws) return ws;
  }
  return "";
}
