/**
 * freefall 按需安装（12-17，walidboulanouar/freefall，MIT）。
 *
 * 事实（12-17 核实）：
 * - 上游是 Python 语音+屏幕代理（CLI `freefall`，`freefall mcp` 提供标准 MCP server），
 *   pyproject 要求 Python >= 3.11；主战场 macOS，Windows 是实验 CLI，Linux 预览。
 * - PyPI 上那个叫 `freefall` 的包是**同名的物理模拟库**（cwstryker/freefall），
 *   ⛔ 绝不是本项目 ⇒ 不能用 `pip install freefall`，只能装 GitHub 源码。
 * - release 提供 MSI / DMG / AppImage（系统级 GUI 安装，未签名），但本应用要的是
 *   Codex 可调用的 CLI + MCP，且必须**可卸载 / 不写系统** ⇒ 走源码 venv：
 *     下载 tag 源码 tarball（codeload，不依赖 git）→ 解压 → 随包 python 建 venv →
 *     pip 装本地目录（多镜像回退）→ CLI 落在 <tools>/freefall/venv。
 *
 * 为什么单独一个模块：这条链与 npm / Blender 便携包 / pip 直装包都不同
 * （源码 tarball + venv + 本地路径 pip），塞进 runtime-ipc 会把那条已 1700 行的分派再撑大。
 *
 * 取消：下载段用 isCancelRequested，pip 段在阶段之间查；venv 先落 `freefall.installing`，
 * 完整后再换入正式目录 —— 取消不会留下「半个 freefall 但 marker 在」。
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

import { downloadThroughMirrors, DownloadCancelledError } from "../mirror-download";
import { guardedFetch } from "../net-guard";
import { bundledPython, pythonPipReady, tarExecutable, writeToolsRoot } from "../toolchain";
import { PIP_COMMON_ARGS, PIP_INDEXES } from "./pip-sources";
import { emitRuntimeProgress, isCancelRequested } from "./dev-runtimes";

/** 随包表里的固定版本（scripts/lib/tools-versions.cjs 单一来源，由调用方传入）。 */
const REPO = "walidboulanouar/freefall";

/** 源码 tarball URL（codeload 发真实字节，不依赖 git；git 直连常被代理挡）。 */
function sourceUrl(version: string): string {
  return `https://codeload.github.com/${REPO}/tar.gz/refs/tags/v${version}`;
}

/** 跑外部命令（参数数组，⛔ 不拼 shell）；pip 进度行按 \r 切分，非 0 退出码带尾部输出。 */
function run(
  command: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; onLine?: (line: string) => void } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, cwd: opts.cwd, env: opts.env ?? { ...process.env } });
    let buffered = "";
    let tail = "";
    const pump = (chunk: Buffer) => {
      buffered += String(chunk);
      const parts = buffered.split(/\r\n|\r|\n/);
      buffered = parts.pop() ?? "";
      for (const raw of parts) {
        const line = raw.trim();
        if (!line) continue;
        tail = (tail + "\n" + line).slice(-2000);
        opts.onLine?.(line);
      }
    };
    child.stdout?.on("data", pump);
    child.stderr?.on("data", pump);
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已退出 */ } reject(new Error(`${path.basename(command)} 超时`)); }, opts.timeoutMs ?? 20 * 60 * 1000);
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} 退出码 ${code}：${tail.trim().slice(-600)}`));
    });
  });
}

/** venv 里的 CLI 入口（Windows 为 Scripts，其它为 bin）。 */
function cliIn(venvDir: string): string {
  return process.platform === "win32"
    ? path.join(venvDir, "Scripts", "freefall.exe")
    : path.join(venvDir, "bin", "freefall");
}

/** 下载源码 tarball（边下边算 sha256，用于日志核对；上游 tag 未单独发源码 hash）。 */
async function downloadSource(id: string, url: string, target: string): Promise<string> {
  try {
    const result = await downloadThroughMirrors({
      url,
      target,
      isCancelled: () => isCancelRequested(id),
      onProgress: (progress) => {
        const percent = Math.round(progress.percent * 0.55);
        emitRuntimeProgress(id, `@@PROGRESS ${percent}`);
        const mb = `${(progress.received / 1048576).toFixed(1)} MB${progress.total ? ` / ${(progress.total / 1048576).toFixed(1)} MB` : ""}`;
        emitRuntimeProgress(id, `${mb} · 下载 freefall 源码`);
      },
    });
    return result.sha256;
  } catch (error) {
    if (error instanceof DownloadCancelledError || isCancelRequested(id)) throw new Error("已取消");
    throw error;
  }
}

/** 解析 tarball 解出来的唯一顶层目录（GitHub tarball 形如 freefall-0.2.0/）。 */
async function sourceRootOf(staging: string): Promise<string> {
  const entries = (await fs.readdir(staging, { withFileTypes: true })).filter((e) => e.isDirectory());
  if (entries.length !== 1) throw new Error("源码包结构异常（顶层不是唯一目录）");
  return path.join(staging, entries[0].name);
}

/**
 * 安装 / 更新 freefall（`version` 来自 scripts/lib/tools-versions.cjs）。
 * ⛔ 装完由调用方 assertInstallVerified 回读 marker —— 这里只负责把 CLI 放到位。
 */
export async function installFreefall(id: string, version: string): Promise<void> {
  const py = bundledPython();
  if (!py) throw new Error("缺少随包 Python（tools/python），无法安装 freefall");
  const pipReady = pythonPipReady(py);
  if (!pipReady.ok) throw new Error(pipReady.reason);

  emitRuntimeProgress(id, "@@STAGE 下载 freefall 源码");
  const staging = path.join(writeToolsRoot(), ".freefall.installing");
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  const archive = path.join(staging, "freefall.tar.gz");
  const sha = await downloadSource(id, sourceUrl(version), archive);
  if (isCancelRequested(id)) { await fs.rm(staging, { recursive: true, force: true }); throw new Error("已取消"); }

  emitRuntimeProgress(id, "@@STAGE 解压源码");
  /* ⛔ 必须用 tarExecutable()：Windows 上裸 tar 常是 PortableGit 的 GNU tar，把 C:\ 当主机名拒解。 */
  await run(tarExecutable(), ["-xf", archive, "-C", staging]);
  const sourceRoot = await sourceRootOf(staging);
  if (!existsSync(path.join(sourceRoot, "pyproject.toml"))) {
    throw new Error("源码包里没有 pyproject.toml，安装中止");
  }

  const venv = path.join(staging, "venv");
  emitRuntimeProgress(id, "@@STAGE 创建隔离环境");
  await run(py, ["-m", "venv", venv]);
  const venvPython = process.platform === "win32"
    ? path.join(venv, "Scripts", "python.exe")
    : path.join(venv, "bin", "python3");

  /* ⛔ pip 装的是**本地源码目录**（PyPI 的 freefall 是同名无关项目），依赖走国内镜像。
     多镜像整条命令重试（单源 403 时 pip 不会自己换源，见 pip-sources 注释）。 */
  emitRuntimeProgress(id, "@@STAGE 安装依赖（多镜像自动回退）");
  let lastError = "";
  let installed = false;
  for (let i = 0; i < PIP_INDEXES.length; i += 1) {
    if (isCancelRequested(id)) break;
    const index = PIP_INDEXES[i];
    emitRuntimeProgress(id, `pip 源 ${i + 1}/${PIP_INDEXES.length}：${new URL(index).host}`);
    try {
      await run(venvPython, ["-m", "pip", "install", ...PIP_COMMON_ARGS, "--progress-bar", "on", "-i", index, sourceRoot], {
        timeoutMs: 20 * 60 * 1000,
        onLine: (line) => {
          const match = /^\s*(\d{1,3})%/.exec(line);
          if (match) emitRuntimeProgress(id, `@@PROGRESS ${55 + Math.round(Number(match[1]) * 0.4)}`);
        },
      });
      installed = existsSync(cliIn(venv));
      if (installed) { lastError = ""; break; }
      lastError = "pip 报成功但 venv 里找不到 freefall CLI";
    } catch (error) {
      lastError = String((error as Error)?.message ?? error).slice(-400);
    }
  }
  if (isCancelRequested(id)) { await fs.rm(staging, { recursive: true, force: true }); throw new Error("已取消"); }
  if (!installed) {
    await fs.rm(staging, { recursive: true, force: true });
    throw new Error(`freefall 安装失败（源码 sha256=${sha.slice(0, 12)}…）：${lastError}`);
  }

  /* 原子换入：删旧目录 → 把 venv 搬到正式位置。先把源码/压缩包清掉，不留在安装目录。 */
  const finalDir = path.join(writeToolsRoot(), "freefall");
  emitRuntimeProgress(id, "@@STAGE 安装完成");
  await fs.rm(finalDir, { recursive: true, force: true });
  /* ⛔ Windows 的 fs.rename 不会自动建目标父目录：目标是 finalDir\venv，必须先建 finalDir
     本身（写成 path.dirname(finalDir) 只建到 tools ⇒ rename 必抛 ENOENT，12-17 实测）。 */
  await fs.mkdir(finalDir, { recursive: true });
  const finalVenv = path.join(finalDir, "venv");
  await fs.rename(venv, finalVenv);
  await fs.writeFile(path.join(finalDir, "version.json"), JSON.stringify({ version, sha256: sha, source: sourceUrl(version) }, null, 2), "utf8");
  await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  emitRuntimeProgress(id, "@@PROGRESS 100");
}

/* ⛔ 已装 CLI 的判定只走 toolchain.freefallBinary()（单一真相源）——
   这里不再导出第二份，否则安装模块与 MCP 注册各算一次、装/卸后必然漂移。 */
