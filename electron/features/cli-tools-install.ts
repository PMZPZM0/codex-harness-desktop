/**
 * 抖音开放 CLI 官方安装器的宿主接线（12-08）。
 *
 * 官方 install.ps1 自带 SHA256 校验并按平台选包；这里只负责：
 * 下载脚本 → 用 `-BinDir` / `-SkillsDir` 装进应用 tools 目录。
 * ⛔ 不传 `-AddToPath`：应用内用绝对路径调用，不碰用户 PATH。
 * ⛔ 不拼 shell：脚本路径与参数一律走 spawn 的参数数组。
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeToolsRoot } from "../toolchain";
import { codexHome } from "../runtime-refs";

const INSTALL_PS1 = "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/install.ps1";

/** 装/更新抖音官方 CLI，返回二进制绝对路径。⛔ 失败抛错（外层 recordInstallFailure 落盘）。 */
export async function installDouyinCli(onStage?: (message: string) => void): Promise<string> {
  /* ⛔ 官方只发 Windows 安装器（install.ps1）⇒ mac 上直接给明确指引，别让 spawn powershell.exe 报 ENOENT。
     UI 侧同轮已隐藏这张卡（DevtoolsSettingsSection），这里是对模型/手动调用方的兜底。 */
  if (process.platform !== "win32") throw new Error("抖音开放 CLI 的官方安装器只提供 Windows 版；macOS 请在终端按官方文档手动安装，装好后本卡仍能识别与登录。");
  const binDir = path.join(writeToolsRoot(), "douyin-open-cli", "bin");
  const skillsDir = path.join(codexHome || writeToolsRoot(), "skills");
  await fs.mkdir(binDir, { recursive: true });
  onStage?.("正在下载抖音官方安装器…");
  const response = await fetch(INSTALL_PS1, { headers: { "User-Agent": "CodexHarnessDesktop" } });
  if (!response.ok) throw new Error(`下载抖音安装器失败：HTTP ${response.status}`);
  const script = path.join(os.tmpdir(), `douyin-open-cli-install-${Date.now()}.ps1`);
  await fs.writeFile(script, Buffer.from(await response.arrayBuffer()));
  try {
    onStage?.("正在安装抖音开放 CLI（官方脚本校验 SHA256）…");
    await runPowerShell(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-BinDir", binDir, "-SkillsDir", skillsDir, "-Force"]);
  } finally {
    await fs.rm(script, { force: true }).catch(() => undefined);
  }
  const binary = process.platform === "win32" ? path.join(binDir, "douyin-open-cli.exe") : path.join(binDir, "douyin-open-cli");
  if (!(await fs.stat(binary).catch(() => null))) throw new Error("抖音 CLI 安装器已结束，但找不到 douyin-open-cli 可执行文件");
  return binary;
}

/** 跑 Windows 自带 PowerShell；非 0 退出码带上尾部输出（官方脚本的报错就在里面）。 */
function runPowerShell(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", args, { windowsHide: true });
    let tail = "";
    const cap = (chunk: Buffer) => { tail = (tail + String(chunk)).slice(-4000); };
    child.stdout?.on("data", cap);
    child.stderr?.on("data", cap);
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`抖音安装器退出码 ${code}：${tail.trim().slice(-800)}`))));
  });
}
