/**
 * CrossDesk / 抖音开放 CLI 的宿主接线（12-08）。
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
import { bundledNode, writeToolsRoot } from "../toolchain";

const MAX_OUTPUT = 20_000;
type CliId = "crossdesk" | "douyin-cli";

/** 可执行入口：抖音是官方 exe；CrossDesk 用内置 Node 跑 npm 包的 bin 入口（Windows 的 .cmd 不能直接 spawn）。 */
function entryOf(id: CliId): { command: string; prefix: string[] } | null {
  const root = writeToolsRoot();
  if (id === "douyin-cli") {
    const exe = path.join(root, "douyin-open-cli", "bin", process.platform === "win32" ? "douyin-open-cli.exe" : "douyin-open-cli");
    return fs.existsSync(exe) ? { command: exe, prefix: [] } : null;
  }
  const pkgDir = path.join(root, "npm-global", process.platform === "win32" ? "node_modules" : "lib/node_modules", "@chunkdash", "crossdesk-cli");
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
  if (!entry) return Promise.reject(new Error(id === "douyin-cli" ? "抖音 CLI 还没安装：请到「设置 → 开发工具 → 抖音开放 CLI」点安装" : "CrossDesk CLI 还没安装：请到「设置 → 开发工具 → CrossDesk」点安装"));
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
    const version = await exec(id, ["--version"], 15_000);
    base.version = String(version.stdout || version.stderr).trim().split(/\s+/).pop() ?? "";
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

export const cliToolsFeature = defineFeature<null>({
  id: "cli-tools",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("cli-tools: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("cli-tools:status", async (_event, id: CliId) => statusOf(id));

    ipcHost.handle("cli-tools:run", async (_event, input: { id: CliId; args?: unknown[] }) => {
      const id = input?.id === "crossdesk" ? "crossdesk" : input?.id === "douyin-cli" ? "douyin-cli" : null;
      if (!id) return { ok: false, error: "未知 CLI", code: -1, stdout: "", stderr: "" };
      const args = Array.isArray(input?.args) ? input.args.map((arg) => String(arg ?? "")) : [];
      if (!args.length) return { ok: false, error: "args 不能为空", code: -1, stdout: "", stderr: "" };
      if (args.length > 64 || args.some((arg) => arg.length > 2000)) return { ok: false, error: "参数过多或过长", code: -1, stdout: "", stderr: "" };
      try {
        const result = await exec(id, args, 90_000);
        return { ok: result.code === 0, code: result.code, stdout: result.stdout, stderr: result.stderr, ...(result.code === 0 ? {} : { error: (result.stderr || result.stdout).trim().slice(0, 800) }) };
      } catch (error: any) {
        return { ok: false, error: String(error?.message ?? error), code: -1, stdout: "", stderr: "" };
      }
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
