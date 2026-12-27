const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
// ⛔ 09-24：版本常量走 scripts/lib/tools-versions.cjs（单一来源）—— 原先与 Windows 各写一份字面量，
//    同一包在两平台可能漂移；版本只从 tools-versions.cjs 取。
const { TOOLS_VERSIONS } = require("./lib/tools-versions.cjs");

if (process.platform !== "darwin") throw new Error("Run on the target macOS architecture");
const tools = path.resolve("resources/tools");
const downloads = path.resolve(".test-tmp/mac-downloads");
fs.mkdirSync(downloads, { recursive: true });
fs.mkdirSync(tools, { recursive: true });
const arch = process.arch;
if (!["arm64", "x64"].includes(arch)) throw new Error(`Unsupported architecture: ${arch}`);
const run = (file, args, env = {}) => execFileSync(file, args, {
  stdio: "inherit", env: { ...process.env, ...env }, timeout: 20 * 60_000,
});
async function json(url) {
  // CI runner IP 共享，无认证调 api.github.com 会撞 60/h 限流（403）——带 token 提到 1000/h
  const headers = {};
  if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN || process.env.GH_TOKEN}`;
  /* ⛔ 12-26 事故：Intel 作业在这一步偶发 UND_ERR_SOCKET（other side closed）⇒ 单次 fetch 直接打挂整个作业。
     json() 的调用都是 GitHub latest 元数据，对端瞬断/5xx/429 退避重试；4xx 确定性错误（除 429）立即抛。 */
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000), headers });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      const status = Number(String(error?.message ?? "").match(/: (\d{3})$/)?.[1] ?? 0);
      if (status >= 400 && status < 500 && status !== 429) throw error;
      if (attempt < 4) {
        console.log(`[json] ${url} 第 ${attempt} 次失败（${error?.message ?? error}），${attempt * 2}s 后重试`);
        await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
      }
    }
  }
  throw lastError;
}
function download(url, name) {
  const file = path.join(downloads, name);
  run("curl", ["--fail", "--location", "--retry", "3", "--max-time", "600", "--output", file, url]);
  return file;
}
function tar(url, name, destination, strip = false) {
  const file = download(url, name);
  fs.mkdirSync(destination, { recursive: true });
  run("tar", ["-xf", file, "-C", destination, ...(strip ? ["--strip-components=1"] : [])]);
}
async function main() {
  const nodeVersion = "v24.22.3";
  const nodeArchive = `node-${nodeVersion}-darwin-${arch}.tar.gz`;
  tar(`https://nodejs.org/dist/${nodeVersion}/${nodeArchive}`, nodeArchive, path.join(tools, "node"), true);
  const node = path.join(tools, "node/bin/node");
  const npm = path.join(tools, "node/lib/node_modules/npm/bin/npm-cli.js");
  const prefix = path.join(tools, "npm-global");
  const env = {
    PATH: `${tools}/node/bin:${prefix}/bin:${process.env.PATH}`,
    NO_UPDATE_NOTIFIER: "1",
  };
  // x64 没有 nuphus-mcp-osx-x64 平台包，postinstall check 必炸；原生二进制由 cargo 构建提供（tools/nuphus/）
  const npmFlags = arch === "x64"
    ? ["--ignore-scripts"]
    : ["--allow-scripts=@nuphus/nuphus-mcp"];
  // 10-04：mac 的桌面自动化后端 = open-computer-use（Codex 式电脑操作，MIT，走 Accessibility 拿控件清单）。
  //    它的 postinstall 只打印安装提示（实测读过 package/scripts/postinstall.mjs），所以
  //    x64 那条 --ignore-scripts 分支不影响它可用；arm64 分支的 --allow-scripts 也只放行 nuphus。
  run(node, [npm, "install", "-g", "--prefix", prefix, "--registry=https://registry.npmjs.org",
    ...npmFlags, `@nuphus/nuphus-mcp@${TOOLS_VERSIONS.nuphus}`, `open-computer-use@${TOOLS_VERSIONS.computerUse}`, `agent-desktop@${TOOLS_VERSIONS.agentDesktop}`], env);
  const modules = path.join(prefix, "lib/node_modules");
  // Keep the same module layout as the Windows distribution.
  fs.renameSync(modules, path.join(prefix, "node_modules"));
  fs.symlinkSync("../node_modules", modules);

  // ── agent-desktop（mac 默认桌面后端，11-13）─────────────────────────────────
  // ⛔ mac 的 npm 安装对 x64 是 --ignore-scripts、arm64 只放行 nuphus ⇒ agent-desktop 的 postinstall
  //    **不会跑**。包里的平台二进制/helper 是 npm tarball 自带的，但解包不保证 +x，
  //    .app 里 spawn 会 EACCES（launcher 运行时会自愈 chmod，但打包产物必须当场就是对的）。
  // ⛔ 只留本机架构那一份：包里带六平台二进制，mac 包不该躺 win/linux 的 exe
  //    （同 open-computer-use 的裁剪口径，既省体积也免审计/杀软误报）。
  const adRoot = path.join(prefix, "node_modules/agent-desktop");
  const adBinDir = path.join(adRoot, "bin");
  const keepAd = new Set([
    "agent-desktop",
    `agent-desktop-darwin-${arch}`,
    `agent-desktop-darwin-${arch}.sha256`,
    `agent-desktop-macos-helper-darwin-${arch}`,
    `agent-desktop-macos-helper-darwin-${arch}.sha256`,
  ]);
  const adBinary = path.join(adBinDir, `agent-desktop-darwin-${arch}`);
  const adHelper = path.join(adBinDir, `agent-desktop-macos-helper-darwin-${arch}`);
  if (!fs.existsSync(path.join(adBinDir, "agent-desktop"))) throw new Error(`agent-desktop 装完找不到 CLI 启动器：${adBinDir}/agent-desktop`);
  if (!fs.existsSync(adBinary)) throw new Error(`agent-desktop 装完找不到 mac 主程序：${adBinary}`);
  // helper 是物理输入/剪贴板的配套二进制；launcher 在 darwin 上是**硬依赖**（缺失直接退出）。
  if (!fs.existsSync(adHelper)) throw new Error(`agent-desktop 装完找不到 mac helper：${adHelper}`);
  fs.chmodSync(path.join(adBinDir, "agent-desktop"), 0o755);
  fs.chmodSync(adBinary, 0o755);
  fs.chmodSync(adHelper, 0o755);
  for (const entry of fs.readdirSync(adBinDir)) {
    if (!keepAd.has(entry)) fs.rmSync(path.join(adBinDir, entry), { force: true });
  }
  const adShim = path.join(prefix, "bin", "agent-desktop");
  if (fs.existsSync(adShim)) fs.chmodSync(adShim, 0o755);
  console.log(`[agent-desktop] ${TOOLS_VERSIONS.agentDesktop} → ${adBinary}（已裁掉其他平台二进制）`);

  if (arch === "x64") {
    const native = path.resolve(".test-tmp/nuphus-src/target/release");
    const destination = path.join(tools, "nuphus");
    fs.mkdirSync(destination, { recursive: true });
    fs.copyFileSync(path.join(native, "nuphus-mcp"), path.join(destination, "nuphus-mcp"));
    fs.chmodSync(path.join(destination, "nuphus-mcp"), 0o755);
    for (const file of fs.readdirSync(native).filter((name) => name.endsWith(".dylib"))) {
      fs.copyFileSync(path.join(native, file), path.join(destination, file));
    }
    // ONNX Runtime 上游已放弃 Intel Mac：1.27 的 NuGet 与 GitHub release 都只有 osx-arm64。
    // 有 dylib 就带上；没有则降级为警告（Intel 版缺语音/OCR 能力，其余功能正常），不再硬失败。
    if (!fs.existsSync(path.join(destination, "libonnxruntime.dylib"))) {
      console.log("[prepare] Intel Mac 无官方 ONNX Runtime 1.27（上游已放弃 osx-x64）：语音/OCR 能力降级，其余功能正常");
    }
  }
  const helper = path.join(prefix, "bin/nuphus-call");
  fs.writeFileSync(helper, '#!/bin/sh\nDIR="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"\nexec "$DIR/node/bin/node" "$DIR/nuphus-call.mjs" "$@"\n');
  fs.chmodSync(helper, 0o755);
  fs.unlinkSync(path.join(prefix, "bin/nuphus-mcp"));
  fs.writeFileSync(path.join(prefix, "bin/nuphus-mcp"), '#!/bin/sh\nif [ -z "$NUPHUS_BIN" ]; then echo "Start from the application toolchain" >&2; exit 1; fi\nexec "$NUPHUS_BIN" "$@"\n');
  fs.chmodSync(path.join(prefix, "bin/nuphus-mcp"), 0o755);

  // ── open-computer-use（mac 的桌面自动化后端，10-04 立）──────────────────────────
  // npm 包内置四平台二进制（解包 ~13MB）。mac 的包里只该有 mac 那份：删掉 windows/linux 目录
  // 既省体积，也避免我们的 .app 里躺着别的平台的 exe（审计/杀软看到会问"这是什么"）。
  const ocuRoot = path.join(prefix, "node_modules/open-computer-use");
  const ocuApp = path.join(ocuRoot, "dist/Open Computer Use.app");
  const ocuBinary = path.join(ocuApp, "Contents/MacOS/OpenComputerUse");
  for (const foreign of ["windows", "linux"]) {
    fs.rmSync(path.join(ocuRoot, "dist", foreign), { recursive: true, force: true });
  }
  if (!fs.existsSync(ocuBinary)) throw new Error(`open-computer-use 装完找不到 mac 主程序：${ocuBinary}`);
  // 执行位补齐：npm 解包不保证 +x，缺了 macOS 起不来（LaunchServices 直接判"无法打开"）。
  // 只补 Contents/MacOS 下的可执行与 CLI 软链，别把 .json/.png 之类也 chmod 成 755。
  for (const name of fs.readdirSync(path.join(ocuApp, "Contents/MacOS"))) {
    fs.chmodSync(path.join(ocuApp, "Contents/MacOS", name), 0o755);
  }
  for (const shim of ["open-computer-use", "ocu", "open-computer-use-mcp", "open-codex-computer-use-mcp"]) {
    const target = path.join(prefix, "bin", shim);
    if (fs.existsSync(target)) fs.chmodSync(target, 0o755);
  }
  console.log(`[open-computer-use] ${TOOLS_VERSIONS.computerUse} → ${ocuApp}`);

  // ── RPA 键鼠录制 helper（11-13）──────────────────────────────────────────────
  // CoreGraphics 事件只有原生代码能拿/能发；用 swiftc 在构建机上编译成当前架构的 helper，
  // 随包放进 tools/rpa/rpa-input-mac。⛔ 用户机器上不要求装 Xcode。
  const rpaSource = path.resolve("resources/rpa/rpa_mac.swift");
  const rpaOutDir = path.join(tools, "rpa");
  const rpaOut = path.join(rpaOutDir, "rpa-input-mac");
  fs.mkdirSync(rpaOutDir, { recursive: true });
  let swiftc = "swiftc";
  try { swiftc = execFileSync("xcrun", ["-f", "swiftc"], { encoding: "utf8" }).trim() || "swiftc"; } catch { /* 直接用 PATH 里的 swiftc */ }
  let sdkArgs = [];
  try { sdkArgs = ["-sdk", execFileSync("xcrun", ["--show-sdk-path"], { encoding: "utf8" }).trim()]; } catch { /* 让 swiftc 自己找 SDK */ }
  const target = `${arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx13.0`;
  run(swiftc, ["-O", "-target", target, ...sdkArgs, "-framework", "AppKit", "-framework", "CoreGraphics", rpaSource, "-o", rpaOut]);
  if (!fs.existsSync(rpaOut)) throw new Error(`RPA helper 编译后不存在：${rpaOut}`);
  fs.chmodSync(rpaOut, 0o755);
  console.log(`[rpa] macOS helper → ${rpaOut}`);

  const pythonRelease = await json("https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest");
  const triple = arch === "arm64" ? "aarch64" : "x86_64";
  const pythonAsset = pythonRelease.assets.find((asset) =>
    asset.name.startsWith("cpython-3.13.") && asset.name.endsWith(`${triple}-apple-darwin-install_only.tar.gz`));
  if (!pythonAsset) throw new Error("No macOS Python 3.13 standalone runtime");
  tar(pythonAsset.browser_download_url, pythonAsset.name, tools);
  run(path.join(tools, "python/bin/python3"), ["-c", "import tkinter; print('Tk', tkinter.TkVersion)"]);
  run(path.join(tools, "python/bin/python3"), ["-m", "pip", "install", "requests", "httpx", "flask", "fastapi", "playwright"]);
  tar(`https://github.com/PowerShell/PowerShell/releases/download/v7.6.4/powershell-7.6.4-osx-${arch}.tar.gz`,
    "pwsh.tar.gz", path.join(tools, "pwsh"));
  fs.chmodSync(path.join(tools, "pwsh/pwsh"), 0o755);

  // ⛔ cloudflared（手机配对的公网隧道）。Windows 侧由 prepare-windows-tools 下载 cloudflared.exe；
  //    mac 侧此前**完全没有**，而 remote.ts 又写死了 `…/tools/cloudflared.exe` ⇒ mac 上隧道从不启动，
  //    扫码配对只能走局域网（用户报「mac 上手机连不上」类问题的根因之一）。09-17 补齐。
  //    资产：cloudflared-darwin-{amd64|arm64}.tgz，解出来就是单个无后缀二进制，必须补执行位。
  const cfRelease = await json("https://api.github.com/repos/cloudflare/cloudflared/releases/latest");
  const cfAssetName = `cloudflared-darwin-${arch === "arm64" ? "arm64" : "amd64"}.tgz`;
  const cfAsset = cfRelease.assets.find((asset) => asset.name === cfAssetName);
  if (!cfAsset) throw new Error(`cloudflared latest 里没有 ${cfAssetName}`);
  const cloudflaredDir = path.join(tools, "cloudflared");
  tar(cfAsset.browser_download_url, cfAssetName, cloudflaredDir);
  // 归档内层结构若变了（套了一层目录），在解压结果里找回真正的二进制再补执行位
  const cfBinary = path.join(cloudflaredDir, "cloudflared");
  if (!fs.existsSync(cfBinary)) {
    const found = fs.readdirSync(cloudflaredDir, { withFileTypes: true })
      .map((entry) => entry.isDirectory() ? path.join(cloudflaredDir, entry.name, "cloudflared") : "")
      .find((candidate) => candidate && fs.existsSync(candidate));
    if (!found) throw new Error(`cloudflared 解压后找不到可执行文件（${cloudflaredDir}）`);
    fs.renameSync(found, cfBinary);
  }
  fs.chmodSync(cfBinary, 0o755);
  console.log(`[cloudflared] ${cfRelease.tag_name} → ${cfBinary}`);
  tar(`https://github.com/DietrichGebert/ponytail/archive/refs/tags/${TOOLS_VERSIONS.ponytail}.tar.gz`,
    "ponytail.tar.gz", path.join(tools, "ponytail-plugin"), true);

  // ⛔ 10-01 用户定稿「50m 以内的工具都内置」：与 Windows 侧**同一份清单**（下载体积 ≤50MB），
  //    复用应用内 install-runtimes.cjs 的 **darwin 分支**（mac 资产名/解压器/执行位都在那边统一处理）。
  //    幂等：已就位的条目脚本自己会 skip（python 上一段已装好，这里只会走 pip 依赖的 skip 分支）。
  const BUNDLED_SMALL = ["python", "rg", "uv", "jq", "ninja", "sevenzip", "yt-dlp", "cmake", "platform-tools"];
  console.log("[bundled-small] 构建期内置：" + BUNDLED_SMALL.join(" "));
  run(process.execPath, [path.resolve(__dirname, "install-runtimes.cjs"), ...BUNDLED_SMALL], { TOOLS_ROOT: tools });

  fs.writeFileSync(path.join(tools, "mac-runtime-manifest.json"), JSON.stringify({
    platform: process.platform, arch, node: nodeVersion, nuphus: TOOLS_VERSIONS.nuphus,
    computerUse: TOOLS_VERSIONS.computerUse, agentDesktop: TOOLS_VERSIONS.agentDesktop,
    rpaRecorder: true,
    bundledSmall: BUNDLED_SMALL,
    python: pythonAsset.name, cloudflared: cfRelease.tag_name, source: process.env.GITHUB_SHA || "",
    helperSha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(tools, "nuphus-call.mjs"))).digest("hex"),
  }, null, 2));
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
