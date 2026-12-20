/**
 * 随包工具链版本的**单一来源**（09-24，评估报告 §3.4）。
 *
 * ⛔ 为什么要有这个文件：此前 Windows 与 mac 各自**硬编码字面量**，同一个包在两个平台
 *    可能漂移出不同版本，而两处都没有任何注释说明原因。漂移不是"某人改错了"，而是
 *    **两处独立字面量**这个机制必然的结果。
 *
 * ⛔ 要动版本只改这一张表，并同轮更新 tools-versions 的守卫【141】。
 *
 * ⛔ nuphus 版本另有**四处同源**要求（见 prepare-windows-tools.cjs 顶部注释）：
 *    ① 本文件 ② prepare-mac-tools.cjs 的 npm 安装 ③ mac 的 manifest ④ build-mac.yml 的 ref:
 *    本文件是 ①②③ 的来源；CI workflow 里的 `ref:` 由守卫【29】/【141】钉住一致性。
 */
const TOOLS_VERSIONS = {
  /** 桌面自动化 MCP（nuphus）：四处同源，升级理由通常是安全依赖 */
  nuphus: "0.3.4",
  /**
   * Codex 式电脑操作（open-computer-use，MIT）：**只在 macOS 随包**，作为 mac 的桌面自动化后端。
   * npm 包已内置四平台二进制（解包 13MB），postinstall 只打印安装提示 ⇒ CI 用 --ignore-scripts 也装得动。
   * Windows 不用它（那边是 nuphus + 我们自己的 UIA 控件清单通道）。
   */
  computerUse: "1.1.7",
  /**
   * agent-desktop（Vercel Labs，Apache-2.0）：默认桌面后端，无障碍树 + @ref。
   * npm 包 32MB 自带上六套平台二进制（darwin/win32/linux × x64/arm64）⇒ 按 50MB 口径随包内置。
   */
  agentDesktop: "1.4.1",
  /** 飞书官方 CLI（@larksuite/cli，Go 二进制，npm postinstall 按平台下载）。50MB 出头 ⇒ 按需安装，不随包 */
  feishuCli: "1.0.98",
  /**
   * Filee 文件转换（KnifeLemon/Filee，MIT，.NET 10）：win-Portable.zip 约 151MB ⇒ 按需安装，不随包。
   * CLI = 便携包根部的 filee-cli.exe（10-30 实测：--version 输出 `filee 2.2.0`，convert --json 结构化）。
   * 升级时改这里 + 同轮核对 GitHub release 资产名（Filee-<ver>-win-Portable.zip / -SHA256SUMS.txt）。
   */
  filee: "2.2.0",
  /** ponytail 写代码模式插件（首启自动种入） */
  ponytail: "v5.4.0",
  /**
   * Sculta（wrong-nebula/sculta，GPL-3.0-or-later）：AI 代理用的纯 Rust 无头 3D 建模引擎。
   * npm 包 sculta-3d 同时带 CLI（sculta）与 MCP（sculta-mcp），跨平台走 WASM ⇒ 不按平台取原生包。
   * 离线兜底版本；在线安装/更新会先用 dist-tags 查最新（镜像优先、官方回落）。
   */
  sculta: "0.4.6",
  /**
   * Blender（Blender Foundation，GPL）：离线兜底的发行版本号（x.y.z）。
   * 安装器会先解析同系列目录里的最高补丁版（5.3.x；Intel mac 固定 4.5.x），拿不到才用这里的值。
   * ⛔ 改这里之前先确认镜像上真的有该版本资产（blender-<ver>-<platform> 命名）。
   */
  blender: "5.3.1",
  /**
   * freefall（walidboulanouar/freefall，MIT）：源码 tarball 的 tag 版本（无 v 前缀）。
   * 安装器下 `refs/tags/v<version>` 源码 → 随包 Python venv + 国内 pip 镜像装依赖。
   * ⛔ PyPI 上的 `freefall` 是同名物理模拟库（cwstryker/freefall），与此无关，别改成 PyPI 版本。
   */
  freefall: "0.2.0",
};

module.exports = { TOOLS_VERSIONS };
