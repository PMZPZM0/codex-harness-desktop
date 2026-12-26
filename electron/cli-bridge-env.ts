/**
 * CLI 子进程 → 宿主能力网关的桥接环境（12-26）。
 *
 * 目的：让外部 CLI（QwenPaw / Claude Code / Codex CLI …）经 `harness-tool` 垫片命令
 * 调用与 Codex 引擎**同一份**宿主工具库（`dispatchRpcCall` 能力网关：生图 / 记忆 / 定时任务 /
 * 知识库 / 画布 …）。CLI 自己的工具照旧可用，宿主独有的能力从这条桥进。
 *
 * 两条出口同源（同一份 token / port）：
 *   · `cliBridgeEnv` → `HARNESS_BRIDGE_URL`（/rpc，供 harness-tool 垫片）；
 *   · `cliBridgeMcpUrl` → `/mcp?token=&caller=&cwd=`（供原生 MCP 配置注入，见 cli-native-mcp.ts）。
 * ⛔ 只经本地回环的 dispatch 服务；令牌进子进程环境 / 每次运行的私有配置文件，不进提示词、不落用户全局配置。
 * ⛔ token/port 文件惰性读取（app.getPath 不能在模块体求值）。
 */
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

const DEFAULT_DISPATCH_PORT = 47120;

/** 读令牌与实际端口；令牌缺失返回 null（桥接不可用）。 */
function readBridgeBase(): { token: string; port: number } | null {
  try {
    const dir = app.getPath("userData");
    const token = fs.readFileSync(path.join(dir, "dispatch-token.txt"), "utf8").trim();
    if (token.length < 16) return null;
    let port = DEFAULT_DISPATCH_PORT;
    try {
      const saved = Number(fs.readFileSync(path.join(dir, "dispatch-port.txt"), "utf8").trim());
      if (Number.isInteger(saved) && saved > 0 && saved < 65536) port = saved;
    } catch { /* 端口文件还没写：用固定端口 */ }
    return { token, port };
  } catch {
    return null;
  }
}

/** 组装桥接环境变量（URL 含令牌；callerId/cwd 可选）。没有令牌时返回空对象（垫片会给出可读提示）。 */
export function cliBridgeEnv(input: { callerId?: string; cwd?: string } = {}): Record<string, string> {
  const base = readBridgeBase();
  if (!base) return {};
  return {
    HARNESS_BRIDGE_URL: `http://127.0.0.1:${base.port}/rpc?token=${encodeURIComponent(base.token)}`,
    ...(input.callerId ? { HARNESS_BRIDGE_CALLER: String(input.callerId) } : {}),
    ...(input.cwd ? { HARNESS_BRIDGE_CWD: String(input.cwd) } : {}),
    /* 已知 caller+cwd 时顺带给出 /mcp 身份地址：QwenPaw 包装器（harness-qwenpaw.py）直接读它注册原生 MCP 驱动。 */
    ...(input.callerId && input.cwd ? { HARNESS_QWENPAW_MCP_URL: cliBridgeMcpUrl(input) } : {}),
  };
}

/** 原生 MCP 端点地址：带上调用身份通道（caller = 本次运行的会话 id，cwd = 本次运行目录）。 */
export function cliBridgeMcpUrl(input: { callerId?: string; cwd?: string } = {}): string {
  const base = readBridgeBase();
  if (!base) return "";
  const query = new URLSearchParams({ token: base.token });
  const caller = String(input.callerId ?? "").trim();
  const cwd = String(input.cwd ?? "").trim();
  if (caller) query.set("caller", caller);
  if (cwd) query.set("cwd", cwd);
  return `http://127.0.0.1:${base.port}/mcp?${query.toString()}`;
}
