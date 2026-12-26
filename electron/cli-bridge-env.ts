/**
 * CLI 子进程 → 宿主能力网关的桥接环境（12-26）。
 *
 * 目的：让外部 CLI（QwenPaw / Claude Code / Codex CLI …）经 `harness-tool` 垫片命令
 * 调用与 Codex 引擎**同一份**宿主工具库（`dispatchRpcCall` 能力网关：生图 / 记忆 / 定时任务 /
 * 知识库 / 画布 …）。CLI 自己的工具照旧可用，宿主独有的能力从这条桥进。
 *
 * ⛔ 只经本地回环的 /rpc 端点（与引擎同一个 dispatch 服务）；令牌进子进程环境，不进提示词、不落盘。
 * ⛔ token/port 文件惰性读取（app.getPath 不能在模块体求值）。
 */
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

const DEFAULT_DISPATCH_PORT = 47120;

/** 组装桥接环境变量（URL 含令牌；callerId/cwd 可选）。没有令牌时返回空对象（垫片会给出可读提示）。 */
export function cliBridgeEnv(input: { callerId?: string; cwd?: string } = {}): Record<string, string> {
  try {
    const dir = app.getPath("userData");
    const token = fs.readFileSync(path.join(dir, "dispatch-token.txt"), "utf8").trim();
    if (token.length < 16) return {};
    let port = DEFAULT_DISPATCH_PORT;
    try {
      const saved = Number(fs.readFileSync(path.join(dir, "dispatch-port.txt"), "utf8").trim());
      if (Number.isInteger(saved) && saved > 0 && saved < 65536) port = saved;
    } catch { /* 端口文件还没写：用固定端口 */ }
    return {
      HARNESS_BRIDGE_URL: `http://127.0.0.1:${port}/rpc?token=${encodeURIComponent(token)}`,
      ...(input.callerId ? { HARNESS_BRIDGE_CALLER: String(input.callerId) } : {}),
      ...(input.cwd ? { HARNESS_BRIDGE_CWD: String(input.cwd) } : {}),
    };
  } catch {
    return {};
  }
}
