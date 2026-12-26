/**
 * 外部 CLI → 宿主能力网关的 HTTP 载荷处理（12-26，从 dispatch-rpc.ts 抽出以守住 >1000 行棘轮）。
 *
 * 两条入口共用同一份 `dispatchRpcCall`（与引擎的 `harness_tools` 网关同一个执行端）：
 *   · `/rpc`：CLI 垫片 `harness-tool` 直连；令牌可放 body 或 URL query；`caller`/`cwd` 是本次 CLI 运行的会话身份；
 *     `name === "@catalog"` 返回能力目录（与 `harness_tools({name:"list"})` 同一份文字）。
 *   · `/mcp`：外部 CLI 用 MCP 直连时，`?caller=&cwd=` 声明身份（缺省返回 undefined ⇒ 仍走引擎事件旁证）。
 * ⛔ 不做权限判定（全在 dispatchRpcCall 内）；这里只负责解析、令牌校验与工作目录登记。
 */
import { threadCwd } from "../runtime-refs";

type RpcResult = { ok: boolean; output?: string; error?: string };

/** /mcp：解析 `?caller=&cwd=` 并登记工作目录，返回显式调用者；没有 caller 返回 undefined（走引擎旁证）。 */
export function dispatchCliMcpContext(url: string): string | undefined {
  try {
    const q = new URL(url, "http://x").searchParams;
    const caller = String(q.get("caller") ?? "").trim();
    if (!caller) return undefined;
    const cwd = String(q.get("cwd") ?? "").trim();
    if (cwd) threadCwd.set(caller, cwd);
    return caller;
  } catch {
    return undefined;
  }
}

/** /rpc：解析载荷、校验令牌（body 或 URL query）、透传 caller/cwd 与 @catalog；返回要写回的 JSON 文本。 */
export async function handleDispatchCliRpc(
  body: string,
  url: string,
  token: string,
  call: (name: unknown, args: Record<string, unknown>, caller?: string) => Promise<RpcResult>,
  catalog: () => string,
): Promise<string> {
  const payload = JSON.parse(body) as { token?: string; name?: string; args?: Record<string, unknown>; caller?: string; cwd?: string };
  const given = payload.token ?? new URL(url, "http://x").searchParams.get("token") ?? "";
  if (!given || given !== token) return JSON.stringify({ ok: false, error: "token 校验失败" });
  const caller = String(payload.caller ?? "").trim();
  const cwd = String(payload.cwd ?? "").trim();
  if (caller && cwd) threadCwd.set(caller, cwd);
  if (payload.name === "@catalog") return JSON.stringify({ ok: true, output: catalog() });
  return JSON.stringify(await call(payload.name, payload.args ?? {}, caller || undefined));
}
