/**
 * CrossDesk / 抖音 / Sculta / Blender 的宿主接线（12-08，12-13 扩到 3D 建模两项）。
 *
 * 为什么单独一个域：安装/卸载复用「开发工具」的 runtime 链；这里只做**状态 / 运行 / 抖音登录**。
 * ⛔ 命令一律参数数组 spawn，不拼 shell（模型传入的 args 是外部输入）。
 * ⛔ 输出截断后再回给模型（CLI 可能返回长文本）。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { bundledNode, npmPackagePath, writeToolsRoot, freefallBinary } from "../toolchain";
import { blenderBinary } from "./blender-install";

const MAX_OUTPUT = 20_000;
export type CliId = "crossdesk" | "douyin-cli" | "sculta" | "blender" | "freefall";

/** 未装时的指路文案（每条都指向真实卡片位置，模型照读就能让用户找到）。 */
const NOT_INSTALLED: Record<CliId, string> = {
  "douyin-cli": "抖音 CLI 还没安装：请到「设置 → 开发工具 → 抖音开放 CLI」点安装",
  crossdesk: "CrossDesk CLI 还没安装：请到「设置 → 开发工具 → CrossDesk」点安装",
  sculta: "Sculta 还没安装：请到「设置 → 开发工具 → 3D 建模 → Sculta」点安装",
  blender: "Blender 还没安装：请到「设置 → 开发工具 → 3D 建模 → Blender」点安装",
  freefall: "Freefall 还没安装：请到「设置 → 开发工具 → Freefall 语音屏幕代理」点安装",
};

/** 可执行入口：抖音是官方 exe；Blender 是便携目录里的本体；
 *  CrossDesk / Sculta 用内置 Node 跑 npm 包的 bin 入口（Windows 的 .cmd 不能直接 spawn）。 */
function entryOf(id: CliId): { command: string; prefix: string[] } | null {
  if (id === "douyin-cli") {
    const exe = path.join(writeToolsRoot(), "douyin-open-cli", "bin", process.platform === "win32" ? "douyin-open-cli.exe" : "douyin-open-cli");
    return fs.existsSync(exe) ? { command: exe, prefix: [] } : null;
  }
  if (id === "blender") {
    const exe = blenderBinary();
    return exe ? { command: exe, prefix: [] } : null;
  }
  if (id === "freefall") {
    /* freefall（12-17）：venv 里的 CLI，参数数组直传（doctor / models / run / serve / replay…）。
       MCP 另走 [mcp_servers.freefall]（freefall mcp），不由这条通道承担。 */
    const exe = freefallBinary();
    return exe ? { command: exe, prefix: [] } : null;
  }
  if (id === "sculta") {
    /* Sculta（12-13）：包内 bin/sculta.mjs；⛔ 走 node 直跑，不依赖 npm 生成的 shim。 */
    const script = npmPackagePath("sculta-3d", "bin", "sculta.mjs");
    const node = bundledNode();
    return script && node ? { command: node, prefix: [script] } : null;
  }
  const pkgDir = path.join(writeToolsRoot(), "npm-global", process.platform === "win32" ? "node_modules" : "lib/node_modules", "@chunkdash", "crossdesk-cli");
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    const bin = typeof pkg.bin === "string" ? pkg.bin : Object.values(pkg.bin ?? {})[0];
    const node = bundledNode();
    if (typeof bin === "string" && bin && node) return { command: node, prefix: [path.join(pkgDir, bin)] };
  } catch { /* 未装或包结构异常 */ }
  return null;
}

/** 参数数组直传；超时杀进程；输出截断。 */
function exec(id: CliId, args: string[], timeoutMs = 60_000): Promise<{ code: number; stdout: string; stderr: string }> {
  const entry = entryOf(id);
  if (!entry) return Promise.reject(new Error(NOT_INSTALLED[id]));
  return new Promise((resolve, reject) => {
    const child = spawn(entry.command, [...entry.prefix, ...args], { windowsHide: true, env: { ...process.env, NO_COLOR: "1" } });
    let stdout = "";
    let stderr = "";
    const cap = (value: string) => (value.length > MAX_OUTPUT ? value.slice(0, MAX_OUTPUT) + "\n…（输出过长已截断）" : value);
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已退出 */ } }, timeoutMs);
    child.stdout?.on("data", (chunk) => { stdout = cap(stdout + String(chunk)); });
    child.stderr?.on("data", (chunk) => { stderr = cap(stderr + String(chunk)); });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
  });
}

async function statusOf(id: CliId) {
  const base = { installed: Boolean(entryOf(id)), version: "", loggedIn: false, detail: "", error: "" };
  if (!base.installed) return base;
  try {
    /* 版本命令各家不同：Sculta 是 `version` 子命令；Blender / CrossDesk / 抖音用 `--version`。 */
    const version = await exec(id, id === "sculta" ? ["version"] : ["--version"], 20_000);
    const text = String(version.stdout || version.stderr).trim();
    base.version = id === "blender"
      ? (text.match(/Blender\s+([0-9][0-9A-Za-z.\-]*)/)?.[1] ?? text.split(/\s+/).pop() ?? "")
      : (text.split(/\s+/).pop() ?? "");
  } catch (error: any) { base.error = String(error?.message ?? error); }
  if (id === "douyin-cli") {
    try {
      const result = await exec(id, ["auth", "status"], 20_000);
      base.detail = (result.stdout || result.stderr).slice(0, 800);
      base.loggedIn = /logged_in\s*[:=]\s*true|"logged_in"\s*:\s*true/i.test(result.stdout) || /已登录/.test(result.stdout);
    } catch { /* 未登录不算安装失败 */ }
  }
  return base;
}

/** 直接执行一条 CLI 工具命令（参数数组直传 + 输出截断；供 IPC 与 CLI 智能体宿主 MCP 桥共用）。 */
export async function runCliToolDirect(id: CliId, rawArgs: unknown[]): Promise<{ ok: boolean; code: number; stdout: string; stderr: string; error?: string }> {
  const args = Array.isArray(rawArgs) ? rawArgs.map((arg) => String(arg ?? "")) : [];
  if (!args.length) return { ok: false, error: "args 不能为空", code: -1, stdout: "", stderr: "" };
  if (args.length > 64 || args.some((arg) => arg.length > 2000)) return { ok: false, error: "参数过多或过长", code: -1, stdout: "", stderr: "" };
  /* Blender 无头渲染可能跑几分钟（Cycles 采样 + 编码），给 10 分钟；其余 90 秒足够。 */
  const timeoutMs = id === "blender" ? 600_000 : 90_000;
  try {
    const result = await exec(id, args, timeoutMs);
    return { ok: result.code === 0, code: result.code, stdout: result.stdout, stderr: result.stderr, ...(result.code === 0 ? {} : { error: (result.stderr || result.stdout).trim().slice(0, 800) }) };
  } catch (error: any) {
    return { ok: false, error: String(error?.message ?? error), code: -1, stdout: "", stderr: "" };
  }
}

export const cliToolsFeature = defineFeature<null>({
  id: "cli-tools",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("cli-tools: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("cli-tools:status", async (_event, id: CliId) => statusOf(id));

    ipcHost.handle("cli-tools:run", async (_event, input: { id: CliId; args?: unknown[] }) => {
      const allowed: CliId[] = ["crossdesk", "douyin-cli", "sculta", "blender", "freefall"];
      const id = allowed.includes(input?.id) ? input.id : null;
      if (!id) return { ok: false, error: "未知 CLI", code: -1, stdout: "", stderr: "" };
      return runCliToolDirect(id, input?.args ?? []);
    });

    /* 抖音扫码登录：--begin 拿二维码 PNG 路径，用户扫码后 --complete 落地（官方非阻塞流程）。 */
    ipcHost.handle("cli-tools:douyin-login-begin", async () => {
      try {
        const result = await exec("douyin-cli", ["auth", "login", "--begin"], 30_000);
        return { ok: result.code === 0, output: result.stdout, error: result.code === 0 ? "" : (result.stderr || result.stdout).slice(0, 500) };
      } catch (error: any) { return { ok: false, output: "", error: String(error?.message ?? error) }; }
    });
    ipcHost.handle("cli-tools:douyin-login-complete", async () => {
      try {
        const result = await exec("douyin-cli", ["auth", "login", "--complete"], 60_000);
        return { ok: result.code === 0, output: result.stdout, error: result.code === 0 ? "" : (result.stderr || result.stdout).slice(0, 500) };
      } catch (error: any) { return { ok: false, output: "", error: String(error?.message ?? error) }; }
    });
    ipcHost.handle("cli-tools:douyin-logout", async () => {
      try {
        const result = await exec("douyin-cli", ["auth", "logout"], 20_000);
        return { ok: result.code === 0, error: result.code === 0 ? "" : (result.stderr || result.stdout).slice(0, 500) };
      } catch (error: any) { return { ok: false, error: String(error?.message ?? error) }; }
    });

    ctx.effect(() => {
      for (const channel of ["cli-tools:status", "cli-tools:run", "cli-tools:douyin-login-begin", "cli-tools:douyin-login-complete", "cli-tools:douyin-logout"]) {
        ipcHost.removeHandler(channel);
      }
    });
  },
});
