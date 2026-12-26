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
import { cliImageCatalogText, cliImageToolDefs, isCliImageTool, runCliImageTool } from "../cli-image-tools";

type RpcResult = { ok: boolean; output?: string; error?: string };

/** /mcp 的 tools/list：带 caller 的 CLI 原生 MCP 连接额外拿到图像四件套（渲染层专用工具，不进引擎网关面）。
 *  引擎自己的 harness-dispatch 连接不带 caller ⇒ 仍只返回 dispatchMcpTools()，不会与 dynamicTools 重复。 */
export function dispatchCliMcpTools(url: string): unknown[] | null {
  try {
    const caller = String(new URL(url, "http://x").searchParams.get("caller") ?? "").trim();
    return caller ? cliImageToolDefs() : null;
  } catch {
    return null;
  }
}

/** /mcp 的 tools/call：带 caller 的 CLI 调图像四件套走共享执行端（同一份 image-lab 实现 + 右栏联动）；
 *  其它工具仍交 dispatchRpcCall。先按 URL 登记 caller/cwd，保证执行端解析得到工作目录。 */
export async function runDispatchCliMcpCall(
  name: unknown,
  args: Record<string, unknown>,
  url: string,
  fallback: (name: unknown, args: Record<string, unknown>, caller?: string) => Promise<RpcResult>,
): Promise<RpcResult> {
  const caller = dispatchCliMcpContext(url);
  if (caller && isCliImageTool(name)) {
    const cwd = String(new URL(url, "http://x").searchParams.get("cwd") ?? "").trim();
    const out = await runCliImageTool(name, args, { caller, cwd });
    if (out) return out;
  }
  return fallback(name, args, caller);
}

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
  if (payload.name === "@catalog") return JSON.stringify({ ok: true, output: catalog() + cliImageCatalogText() });
  /* 12-26：CLI 垫片也能直接调图像四件套（与 /mcp 同一执行端；结果照样弹右栏「图像工坊」）。 */
  if (isCliImageTool(payload.name)) {
    const out = await runCliImageTool(payload.name, payload.args ?? {}, { caller, cwd });
    if (out) return JSON.stringify(out);
  }
  return JSON.stringify(await call(payload.name, payload.args ?? {}, caller || undefined));
}
