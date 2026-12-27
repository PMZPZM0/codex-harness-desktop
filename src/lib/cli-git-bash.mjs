/**
 * Windows 下给 Hermes Agent 找 Git for Windows 的 bash.exe（12-27 实测）。
 *
 * 背景：Hermes 的终端工具（terminal / execute_code）在 Windows 上必须找到 Git Bash，否则每次工具调用都报
 *   `No shell found. Hermes needs bash (Git for Windows on Windows). Run hermes pm install or reinstall the bundle.`
 * Hermes 自己的解析顺序（hermes-agent/pm/shell.py → windows_bash_candidates）：
 *   ① 环境变量 HERMES_GIT_BASH_PATH（显式覆盖，优先级最高）；
 *   ② %ProgramFiles%\Git、%ProgramFiles(x86)%\Git、%LOCALAPPDATA%\Programs\Git、%LOCALAPPDATA%\hermes\git；
 *   ③ shutil.which("bash")（排除 System32 的 WSL 启动器 stub 与 WindowsApps 的 MSIX 别名）。
 * 应用这边：发现本机 Git Bash 后把 HERMES_GIT_BASH_PATH 注入子进程环境（cliProcessEnv），
 * 不要求用户把 Git 加进系统 PATH，也不改 Hermes 自己的配置文件。
 *
 * ⛔ 本文件是纯函数（不碰磁盘）：调用方负责 existsSync / 能否启动的校验。
 */
import path from "node:path";

/** 候选 bash.exe 路径（按优先级；去重保持首次出现顺序；仅路径计算）。 */
export function windowsBashCandidates(env = process.env, opts = {}) {
  const win = path.win32;
  const out = [];
  const seen = new Set();
  const add = (value) => {
    const v = String(value ?? "").trim();
    if (!v) return;
    const key = v.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(v);
  };
  const addRoot = (root) => {
    const r = String(root ?? "").trim();
    if (!r) return;
    add(win.join(r, "bin", "bash.exe"));
    add(win.join(r, "usr", "bin", "bash.exe"));
  };
  /* ① 显式覆盖（用户自己设的优先；Hermes 同款语义） */
  if (env.HERMES_GIT_BASH_PATH) add(env.HERMES_GIT_BASH_PATH);
  /* ② Git for Windows 标准安装位 + Hermes 自带 git 落点 */
  addRoot(env.ProgramFiles ? win.join(env.ProgramFiles, "Git") : "");
  addRoot(env["ProgramFiles(x86)"] ? win.join(env["ProgramFiles(x86)"], "Git") : "");
  const local = env.LOCALAPPDATA || "";
  if (local) {
    addRoot(win.join(local, "Programs", "Git"));
    addRoot(win.join(local, "hermes", "git"));
  }
  /* ②b 调用方补的 Git 根目录：应用自带工具目录 <tools>\git、便携 PortableGit（versions/<ver>）等 */
  for (const root of Array.isArray(opts.extraRoots) ? opts.extraRoots : []) addRoot(root);
  /* ③ PATH 上的 bash.exe（排除 WSL 启动器 System32 与 MSIX 别名 WindowsApps —— 它们起不来或行为不对） */
  for (const dir of String(env.PATH ?? env.Path ?? "").split(win.delimiter)) {
    const d = dir.trim().replace(/^"|"$/g, "");
    if (!d) continue;
    const low = d.toLowerCase();
    if (low.includes("system32") || low.includes("windowsapps")) continue;
    add(win.join(d, "bash.exe"));
  }
  return out;
}
