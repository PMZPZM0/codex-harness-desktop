/**
 * CLI 运行期「可调度身份」登记表（12-29）：一次 CLI 直跑（群聊成员 / 专家团主理人 / 角色会话）
 * 启动前登记 caller → 身份，结束后注销；MCP `/mcp`、`/rpc` 与 `harness-tool` 按 caller 取回身份。
 *
 * ⛔ 身份只来自宿主登记（⛔ 不解析模型自报参数、⛔ 不信任 URL 里的任意字符串）：
 *   `/mcp?caller=` 只当索引键，没登记过就是普通 CLI 调用，拿不到任何群/团调度工具。
 * ⛔ 本文件故意不 import 任何群/团/工具模块（只放数据），避免 04-cli ↔ 执行端循环依赖。
 */
export type CliRunScope = {
  /** 工作伙伴群成员身份（group_say / group_read / group_members 的调用者）。 */
  group?: { groupId: string; memberId: string; name: string };
  /** 专家团主理人身份（team_member_invoke / team_phase_invoke / team_plan / team_status）。 */
  teamLead?: { teamId: string; leadId?: string; leadName?: string; groupId?: string };
  /** 本轮执行目录（工具执行端兜底用，缺省回落 threadCwd）。 */
  cwd?: string;
};

const activeScopes = new Map<string, { scope: CliRunScope; count: number }>();

/** 登记一次 CLI 运行的可调度身份；返回注销函数（可重入计数）。空 caller 直接返回空操作。 */
export function registerCliRunScope(callerId: string, scope: CliRunScope): () => void {
  const key = String(callerId ?? "").trim();
  if (!key) return () => undefined;
  const existing = activeScopes.get(key);
  if (existing) {
    existing.count += 1;
    existing.scope = scope;
  } else {
    activeScopes.set(key, { scope, count: 1 });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = activeScopes.get(key);
    if (!current) return;
    current.count -= 1;
    if (current.count <= 0) activeScopes.delete(key);
  };
}

/** 按 caller 取当前登记的可调度身份；没登记 / 已结束返回 null（命令行直跑之外的连接一律拿不到）。 */
export function lookupCliRunScope(callerId: string): CliRunScope | null {
  const key = String(callerId ?? "").trim();
  if (!key) return null;
  return activeScopes.get(key)?.scope ?? null;
}
