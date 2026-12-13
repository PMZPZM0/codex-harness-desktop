/**
 * Blender 按需安装（12-13，Blender Foundation，GPL）。
 *
 * 为什么单独一个模块：Blender 不在 GitHub Releases 上发资产（官方只给 download.blender.org，
 * 对脚本 HEAD 还会 403），装法也与 npm / GitHub 直下两类都不同 —— 是一个「官方镜像 + SHA256 + 解压 /
 * dmg 挂载」的独立链路。放在 runtime-ipc 里会把那条已经 1400 行的分派再撑大。
 *
 * 事实（12-13 实测）：
 * - 阿里云镜像 `https://mirrors.aliyun.com/blender/release/` 完整同步官方目录，国内直连可用；
 *   官方 `https://download.blender.org/release/` 作为回落源（带 UA 才不被拒）。
 * - 每个版本目录里有 `blender-<ver>.sha256`，逐行 `hash  filename`，可直接校验。
 * - 5.x 起官方**不再出 Intel mac 构建** ⇒ mac x64 固定走 4.5 LTS 线（支持到 2027-07）。
 * - Windows / Linux 是便携包（zip / tar.xz），mac 是 dmg；三者都装进 `tools/blender`，
 *   ⛔ 不写系统 PATH、不建系统菜单项、不碰 `/Applications` —— 保证可卸载、可回退。
 *
 * 取消：下载段走 downloadThroughMirrors 的 isCancelled；解压段在阶段之间查 isCancelRequested。
 * ⛔ 解压先落 `.blender.installing`，完整后再换入正式目录 —— 取消不会留下「半个 blender 但 marker 在」。
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { downloadThroughMirrors, DownloadCancelledError } from "../mirror-download";
import { guardedFetch } from "../net-guard";
import { existingToolPath, writeToolsRoot } from "../toolchain";
import { emitRuntimeProgress, isCancelRequested } from "./dev-runtimes";

/** 官方与国内镜像的发行根（按「镜像优先、官方回落」的顺序使用）。 */
const RELEASE_ROOTS = [
  "https://mirrors.aliyun.com/blender/release",
  "https://download.blender.org/release",
];
/** mac x64 停在 4.5 LTS（5.x 已停 Intel 构建；4.5 支持到 2027-07）。 */
const MAC_INTEL_SERIES = "4.5";

type BlendAsset = { series: string; file: string; kind: "zip" | "dmg" | "tar"; label: string };

/** 当前平台对应的发行系列与资产名。 */
function assetOf(version: string): BlendAsset {
  const series = version.split(".").slice(0, 2).join(".");
  if (process.platform === "win32") {
    return { series, file: `blender-${version}-windows-x64.zip`, kind: "zip", label: `${version}（Windows 便携版）` };
  }
  if (process.platform === "darwin") {
    if (process.arch === "arm64") return { series, file: `blender-${version}-macos-arm64.dmg`, kind: "dmg", label: `${version}（macOS Apple Silicon）` };
    return { series: MAC_INTEL_SERIES, file: `blender-${version}-macos-x64.dmg`, kind: "dmg", label: `${version}（macOS Intel）` };
  }
  return { series, file: `blender-${version}-linux-x64.tar.xz`, kind: "tar", label: `${version}（Linux）` };
}

/** 从镜像目录列表里取该系列**最高**的 x.y.z（拿不到就回落随包表里的固定版本）。
 *  ⛔ 只认语义化版本、只认本平台资产后缀 —— 目录里同时有 arm64 / msix / md5，不能随便取第一行。 */
async function resolveLatest(version: string): Promise<string> {
  const series = process.platform === "darwin" && process.arch !== "arm64"
    ? MAC_INTEL_SERIES
    : version.split(".").slice(0, 2).join(".");
  const suffix = process.platform === "win32"
    ? "windows-x64.zip"
    : process.platform === "darwin"
      ? (process.arch === "arm64" ? "macos-arm64.dmg" : "macos-x64.dmg")
      : "linux-x64.tar.xz";
  const listUrl = `${RELEASE_ROOTS[0]}/Blender${series}/`;
  try {
    const response = await guardedFetch(listUrl, { signal: AbortSignal.timeout(20_000) }, { timeoutMs: 20_000 });
    if (!response.ok) return version;
    const html = await response.text();
    const escaped = suffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const found = [...html.matchAll(new RegExp(`blender-(\\d+\\.\\d+\\.\\d+)-${escaped}`, "g"))]
      .map((match) => match[1]);
    if (!found.length) return version;
    found.sort((a, b) => {
      const pa = a.split(".").map(Number); const pb = b.split(".").map(Number);
      return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
    });
    return found[found.length - 1];
  } catch { return version; }
}

/** 下载：镜像优先、官方回落；返回实际使用的 sha256（由下载器边下边算）。 */
async function downloadArchive(id: string, asset: BlendAsset, target: string): Promise<string> {
  const errors: string[] = [];
  for (const root of RELEASE_ROOTS) {
    const url = `${root}/Blender${asset.series}/${asset.file}`;
    try {
      const result = await downloadThroughMirrors({
        url,
        target,
        expectZipMagic: asset.kind === "zip",
        isCancelled: () => isCancelRequested(id),
        onProgress: (progress) => {
          const percent = Math.round(progress.percent * 0.8);
          emitRuntimeProgress(id, `@@PROGRESS ${percent}`);
          const mb = `${(progress.received / 1048576).toFixed(1)} MB${progress.total ? ` / ${(progress.total / 1048576).toFixed(1)} MB` : ""}`;
          const speed = progress.bytesPerSec >= 1048576
            ? `${(progress.bytesPerSec / 1048576).toFixed(1)} MB/s`
            : progress.bytesPerSec > 0 ? `${Math.max(1, Math.round(progress.bytesPerSec / 1024))} KB/s` : "";
          emitRuntimeProgress(id, `@@SPEED ${speed ? `${speed} · ` : ""}${mb}`);
        },
      });
      return result.sha256;
    } catch (error) {
      if (error instanceof DownloadCancelledError || isCancelRequested(id)) throw new Error("已取消");
      errors.push(`${new URL(url).host}：${String((error as Error)?.message ?? error).slice(0, 160)}`);
    }
  }
  throw new Error(`Blender 下载失败（镜像与官方源都不通）：${errors.join("；")}`);
}

/** 校验表逐行 `hash  filename`；拿不到表就如实说明并跳过（不装哑巴包，也不瞎报错）。 */
async function expectedSha(asset: BlendAsset, version: string): Promise<string> {
  for (const root of RELEASE_ROOTS) {
    try {
      const response = await guardedFetch(`${root}/Blender${asset.series}/blender-${version}.sha256`, { signal: AbortSignal.timeout(20_000) }, { timeoutMs: 20_000 });
      if (!response.ok) continue;
      const text = await response.text();
      const row = text.split(/\r?\n/).find((line) => line.toLowerCase().includes(asset.file.toLowerCase()));
      const hex = row?.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (/^[0-9a-f]{64}$/.test(hex)) return hex;
    } catch { /* 下一个源 */ }
  }
  return "";
}

/** 跑一个外部命令（参数数组，⛔ 不拼 shell）；非 0 退出码带尾部输出。 */
function run(command: string, args: string[], timeoutMs = 600_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let tail = "";
    const cap = (chunk: Buffer) => { tail = (tail + String(chunk)).slice(-2000); };
    child.stdout?.on("data", cap);
    child.stderr?.on("data", cap);
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已退出 */ } reject(new Error(`${path.basename(command)} 超时`)); }, timeoutMs);
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`${path.basename(command)} 退出码 ${code}：${tail.trim().slice(-600)}`));
    });
  });
}

/** 把解压出来的**唯一顶层目录**换成正式安装目录（原子换入，失败不留半成品）。 */
async function swapIn(staging: string, finalDir: string): Promise<void> {
  const all = await fs.readdir(staging, { withFileTypes: true });
  const entries = all.filter((entry) => entry.isDirectory());
  if (entries.length !== 1) {
    /* 顶层不是「唯一目录」时（例如压缩包本身也躺在 staging），先把非目录项清掉再整体换入 ——
       否则那个几百 MB 的安装包会被一起搬进 tools/blender。 */
    for (const entry of all) {
      if (!entry.isDirectory()) await fs.rm(path.join(staging, entry.name), { recursive: true, force: true });
    }
  }
  const root = entries.length === 1 ? path.join(staging, entries[0].name) : staging;
  await fs.rm(finalDir, { recursive: true, force: true });
  await fs.mkdir(path.dirname(finalDir), { recursive: true });
  await fs.rename(root, finalDir);
  await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
}

/** mac：挂载 dmg → 拷 Blender.app 进 tools/blender → 卸载卷。 */
async function installDmg(archive: string, finalDir: string, staging: string): Promise<void> {
  const mount = path.join(staging, "mnt");
  await fs.mkdir(mount, { recursive: true });
  await run("hdiutil", ["attach", archive, "-mountpoint", mount, "-nobrowse", "-readonly", "-quiet"]);
  try {
    const app = path.join(mount, "Blender.app");
    if (!existsSync(app)) throw new Error("Blender 安装包已挂载，但里面没有 Blender.app");
    await fs.rm(finalDir, { recursive: true, force: true });
    await fs.mkdir(path.dirname(finalDir), { recursive: true });
    await run("cp", ["-R", app, finalDir], 900_000);
  } finally {
    await run("hdiutil", ["detach", mount, "-quiet"]).catch(() => undefined);
    await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** 安装 / 更新 Blender（`fallbackVersion` 来自 scripts/lib/tools-versions.cjs，单一口径）。
 *  ⛔ 装完由调用方 `assertInstallVerified` 回读 marker —— 这里只负责把文件放到位。 */
export async function installBlender(id: string, fallbackVersion: string): Promise<void> {
  const version = await resolveLatest(fallbackVersion);
  const asset = assetOf(version);
  emitRuntimeProgress(id, `@@STAGE 下载 Blender ${asset.label}`);
  const staging = path.join(writeToolsRoot(), ".blender.installing");
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  const archive = path.join(staging, asset.file);

  const actual = await downloadArchive(id, asset, archive);
  if (isCancelRequested(id)) { await fs.rm(staging, { recursive: true, force: true }); throw new Error("已取消"); }

  emitRuntimeProgress(id, "@@STAGE 校验安装包");
  const expected = await expectedSha(asset, version);
  if (expected && actual && expected !== actual) {
    await fs.rm(staging, { recursive: true, force: true });
    throw new Error(`Blender 安装包 SHA256 校验失败（下载可能被截断）：期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}… —— 请重试`);
  }

  const finalDir = path.join(writeToolsRoot(), "blender");
  if (asset.kind === "dmg") {
    emitRuntimeProgress(id, "@@STAGE 正在安装 Blender.app");
    await installDmg(archive, finalDir, staging);
  } else {
    emitRuntimeProgress(id, "@@STAGE 正在解压 Blender");
    if (asset.kind === "zip") {
      const sevenZip = existingToolPath("sevenzip", "7z.exe");
      if (!sevenZip) throw new Error("缺少随包 7-Zip（sevenzip/7z.exe），解压不了 Blender 便携包");
      await run(sevenZip, ["x", archive, `-o${staging}`, "-y"]);
    } else {
      await run("tar", ["-xf", archive, "-C", staging]);
    }
    if (isCancelRequested(id)) { await fs.rm(staging, { recursive: true, force: true }); throw new Error("已取消"); }
    emitRuntimeProgress(id, "@@STAGE 正在安装 Blender");
    await swapIn(staging, finalDir);
  }
  await fs.rm(archive, { force: true }).catch(() => undefined);

  const marker = process.platform === "win32"
    ? path.join(finalDir, "blender.exe")
    : process.platform === "darwin"
      ? path.join(finalDir, "Blender.app", "Contents", "MacOS", "Blender")
      : path.join(finalDir, "blender");
  if (!existsSync(marker)) {
    throw new Error("Blender 安装包已解开，但找不到可执行文件（安装包结构可能变了）；请重试或手动安装");
  }
  emitRuntimeProgress(id, "@@PROGRESS 100");
}

/** 已装 Blender 的可执行入口（工具调用与状态探测共用；未装返回空串）。 */
export function blenderBinary(): string {
  const root = writeToolsRoot();
  const candidates = process.platform === "win32"
    ? [path.join(root, "blender", "blender.exe")]
    : process.platform === "darwin"
      ? [path.join(root, "blender", "Blender.app", "Contents", "MacOS", "Blender")]
      : [path.join(root, "blender", "blender")];
  return candidates.find((candidate) => existsSync(candidate)) ?? "";
}
