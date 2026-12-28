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
import { cliHostCatalogText, cliHostToolDefs, runCliHostTool } from "../cli-host-tools";

type RpcResult = { ok: boolean; output?: string; error?: string };

/** /mcp 的 tools/list：带 caller 的 CLI 原生 MCP 连接额外拿到渲染层专用工具（图像工坊四件套 / 建模 CLI /
 *  视频剪辑 OpenFilm / 幻灯片预览 / 前端开发 / 文件转换等）；若该 caller 是宿主登记过的工作伙伴群成员 /
 *  专家团主理人（12-29），再追加本轮可用的群 / 团调度工具（group_say… / team_member_invoke…）。
 *  引擎自己的 harness-dispatch 连接不带 caller ⇒ 仍只返回 dispatchMcpTools()，不会与 dynamicTools 撞名重复。 */
export async function dispatchCliMcpTools(url: string): Promise<unknown[] | null> {
  try {
    const caller = String(new URL(url, "http://x").searchParams.get("caller") ?? "").trim();
    if (!caller) return null;
    const { cliScopeToolDefs } = await import("../cli-scope-tools");
    const scoped = await cliScopeToolDefs(caller);
    return [...cliHostToolDefs(), ...scoped];
  } catch {
    return null;
  }
}

/** /mcp 的 tools/call：带 caller 的 CLI 调额外同步工具走共享执行端（与渲染层/Codex 同一份实现）；
 *  先看是不是本轮登记的群 / 团调度工具（12-29），再落到普通宿主工具 / dispatchRpcCall。
 *  先按 URL 登记 caller/cwd，保证执行端解析得到工作目录。 */
export async function runDispatchCliMcpCall(
  name: unknown,
  args: Record<string, unknown>,
  url: string,
  fallback: (name: unknown, args: Record<string, unknown>, caller?: string) => Promise<RpcResult>,
): Promise<RpcResult> {
  const caller = dispatchCliMcpContext(url);
  if (caller) {
    const cwd = String(new URL(url, "http://x").searchParams.get("cwd") ?? "").trim();
    const { runCliScopeTool } = await import("../cli-scope-tools");
    const scoped = await runCliScopeTool(caller, name, args);
    if (scoped) return scoped;
    const out = await runCliHostTool(name, args, { caller, cwd });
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
  if (payload.name === "@catalog") {
    const scopeCatalog = caller ? await (await import("../cli-scope-tools")).cliScopeCatalogText(caller) : "";
    return JSON.stringify({ ok: true, output: catalog() + cliHostCatalogText() + scopeCatalog });
  }
  /* 12-29：CLI 垫片也能直接调本轮的群 / 团调度工具（与 /mcp 同一执行端）。 */
  {
    const { runCliScopeTool } = await import("../cli-scope-tools");
    const scoped = await runCliScopeTool(caller, payload.name, payload.args ?? {});
    if (scoped) return JSON.stringify(scoped);
  }
  /* 12-26：CLI 垫片也能直接调宿主补齐工具（与 /mcp 同一执行端；建模/剪辑/图像等照常联动右栏）。 */
  {
    const out = await runCliHostTool(payload.name, payload.args ?? {}, { caller, cwd });
    if (out) return JSON.stringify(out);
  }
  return JSON.stringify(await call(payload.name, payload.args ?? {}, caller || undefined));
}
