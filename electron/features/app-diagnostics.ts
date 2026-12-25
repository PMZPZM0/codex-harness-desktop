/**
 * app-diagnostics —— **应用级诊断与数据管理**（环境自检 /doctor、引擎信息 /debug、
 * 存储占用统计与缓存清理、性能计数快照、应用重启）
 *
 * 域：app(8)
 * 通道：app:userData / home-dir / doctor / storage-info / storage-clear /
 *       perf-counters / engine-info / relaunch
 *
 * ── 10-03：改为插件形态 + 接缝化（方案 §6 阶段 2/3）────────────────────────
 * `app` 原先直接 `import { app } from "electron"`，现在经 `inject: ["ipc", "host"]` 取 `host.app`。
 * `systemPreferences`（macOS 辅助功能/录屏权限）**未接缝**（接缝层刻意只做 5 条高频能力），
 * 仍直接 import —— 属守卫【266】里「低频、无权限语义」的未接缝类（不进 ALLOWED_DIRECT_ELECTRON 零容忍名单）。
 *
 * 跨域符号经 `../runtime-refs` 与 `../main` 取用 —— **活绑定**，且**只在 handler 回调体内
 * 求值**（模块体不碰跨域符号）⇒ 不受 main.ts 模块体执行顺序影响（【91】复发防线：
 * main.ts 的 `const codexHome = path.join(app.getPath(...))` 是模块体语句，本模块在其之前被
 * import 加载 —— 顶层求值会拿到错的 userData）。
 *
 * ⚠️ **本文件同时是"工具函数提供方"**：fileStat / sizeLabel / dirEntries / dirSize /
 *    commandOutput / engineLogFile 被 fs-ipc 等域 import。改成 defineFeature **不影响这些导出**
 *    （它们是模块级函数，仍照常 export）—— 但若哪天把它们挪进 setup() 里，跨域 import 就断了。
 */
import { systemPreferences } from "electron";
import os from "node:os";
import path from "node:path";
import { bossProjectRoots } from "../../src/lib/boss-project-dir.mjs";
import fs from "node:fs/promises";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { spawn } from "node:child_process";
import { bundledGit, bundledPython, npmGlobalRoot, toolchainEnv, toolsRoot } from "../toolchain";
import { codexBinaryPath } from "../codex-server";
import { codexHome, customModelFile, customModelsFile, server } from "../runtime-refs";
import { enrichScanCountSnapshot } from "../main";
import { engineDebugLogPath, imagesDir as resolveImagesDir } from "../user-data-paths";
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import type { HostCaps } from "../runtime/seams";

const APP_CHANNELS = [
  "app:userData", "app:home-dir", "app:doctor", "app:storage-info",
  "app:storage-clear", "app:perf-counters", "app:engine-info", "app:relaunch",
  "app:boss-project-dir",
  "app:version",
];

/** 跑一次外部命令取输出，带超时，失败返回空串（诊断用，绝不抛错） */
function commandOutput(binary: string, args: string[], timeoutMs = 6000): Promise<string> {
  return new Promise((resolve) => {
    let done = false;
    let out = "";
    const finish = (value: string) => { if (done) return; done = true; clearTimeout(timer); resolve(value.trim()); };
    const timer = setTimeout(() => { try { child?.kill(); } catch { /* 已退出 */ } finish(out || "（超时未返回）"); }, timeoutMs);
    let child: ReturnType<typeof spawn> | undefined;
    try {
      child = spawn(binary, args, { windowsHide: true, env: toolchainEnv() });
      child.stdout?.on("data", (chunk) => { out += String(chunk); });
      child.stderr?.on("data", (chunk) => { out += String(chunk); });
      child.on("error", () => finish(""));
      child.on("close", () => finish(out));
    } catch { finish(""); }
  });
}
function sizeLabel(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}
function fileStat(target: string) {
  try { return statSync(target); } catch { return null; }
}
function dirEntries(target: string) {
  try { return readdirSync(target); } catch { return null; }
}
function engineLogFile() {
  for (const name of ["logs_2.sqlite", "logs_1.sqlite", "logs.sqlite"]) {
    const stat = fileStat(path.join(codexHome, name));
    if (stat) return { path: path.join(codexHome, name), size: stat.size, modifiedAt: stat.mtimeMs };
  }
  return null;
}
/** 递归统计目录字节数（忽略不可读项） */
async function dirSize(root: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(root, entry.name);
      try {
        if (entry.isDirectory()) total += await dirSize(full);
        else if (entry.isFile()) total += (await fs.stat(full)).size;
        // 符号链接等跳过，避免重复计数
      } catch { /* 忽略不可读项 */ }
    }
  } catch { /* 目录不存在/无权限 */ }
  return total;
}

export const appFeature = defineFeature<null>({
  id: "app",
  inject: ["ipc", "host"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    const host = ctx.get<HostCaps>("host");
    if (!ipcHost) throw new Error("app: 缺少 ipc 服务（宿主未提供）");
    if (!host) throw new Error("app: 缺少 host 接缝（宿主未提供）");

    ipcHost.handle("app:userData", () => host.app.getPath("userData"));
    ipcHost.handle("app:home-dir", () => os.homedir());
    // ── 内置斜杠命令支撑：/doctor（环境诊断）、/debug（引擎信息）、/export（导出会话）、
    //    /bashes（后台终端）、/plugin-validate（插件目录校验）────────────────────────
    ipcHost.handle("app:doctor", async (_event, input: { cwd?: string } = {}) => {
      const checks: { label: string; ok: boolean; detail: string }[] = [];
      checks.push({
        label: "应用", ok: true,
        detail: `Codex Harness Desktop ${host.app.getVersion()} · Electron ${process.versions.electron} · Node ${process.versions.node} · ${process.platform}/${process.arch}`,
      });
      let binary = "";
      try { binary = codexBinaryPath(); } catch { binary = ""; }
      const binaryOk = Boolean(binary) && existsSync(binary);
      checks.push({ label: "引擎二进制", ok: binaryOk, detail: binaryOk ? binary : "未找到 codex 引擎二进制（重新安装 @openai/codex 依赖）" });
      if (binaryOk) {
        const version = await commandOutput(binary, ["--version"]);
        checks.push({ label: "引擎版本", ok: Boolean(version), detail: version || "读取版本失败" });
      }
      checks.push({ label: "引擎服务", ok: server.running, detail: server.running ? "app-server 子进程运行中" : "app-server 未运行——发起一次对话会自动拉起" });
      const configStat = fileStat(path.join(codexHome, "config.toml"));
      checks.push({
        label: "引擎配置", ok: Boolean(configStat),
        /* ⛔ 展示路径不能用 `\\` 拼（10-06 mac 审计抓到的真缺口）：
           mac 上会显示成 `/Users/x/.codex-harness\config.toml`（正斜杠目录 + 反斜杠文件名）。
           这个字符串是**用户可见**的（设置 → 诊断 面板那一行列的就是它）。 */
        detail: configStat ? `config.toml · ${sizeLabel(configStat.size)} · 更新于 ${new Date(configStat.mtimeMs).toLocaleString("zh-CN")}` : `${path.join(codexHome, "config.toml")} 不存在`,
      });
      let modelOk = false;
      let modelDetail = "未配置自定义模型（/model 打开模型设置）";
      try {
        const raw = JSON.parse(readFileSync(existsSync(customModelsFile) ? customModelsFile : customModelFile, "utf8"));
        const list = Array.isArray(raw) ? raw : (raw?.providers ?? [raw]).filter(Boolean);
        const enabled = list.filter((entry: any) => entry?.enabled !== false);
        modelOk = enabled.length > 0;
        modelDetail = modelOk
          ? `${enabled.length}/${list.length} 个模型服务启用 · ${enabled.slice(0, 3).map((entry: any) => `${entry.name ?? entry.id}/${entry.model ?? ""}`).join("、")}`
          : `已配置 ${list.length} 个模型服务，但全部停用`;
      } catch { /* 尚未配置模型 */ }
      checks.push({ label: "模型", ok: modelOk, detail: modelDetail });
      const cwd = input?.cwd ? String(input.cwd) : "";
      checks.push({ label: "工作区", ok: Boolean(cwd) && existsSync(cwd), detail: cwd ? (existsSync(cwd) ? cwd : `${cwd}（目录已不存在）`) : "未选择工作区（/cd 选择目录）" });
      if (cwd && existsSync(cwd)) {
        const git = bundledGit() || "git";
        const version = await commandOutput(git, ["--version"], 4000);
        const branch = version ? await commandOutput(git, ["-C", cwd, "rev-parse", "--abbrev-ref", "HEAD"], 4000) : "";
        checks.push({
          label: "Git", ok: Boolean(version),
          detail: version ? `${version}${branch && !branch.includes("fatal") ? ` · 分支 ${branch}` : " · 当前目录不是 git 仓库"}` : "未检测到 git（应用内置或系统 PATH 中均找不到）",
        });
      }
      const log = engineLogFile();
      checks.push({
        label: "引擎日志", ok: !log || log.size < 200 * 1024 * 1024,
        detail: log ? `${path.basename(log.path)} · ${sizeLabel(log.size)}${log.size > 200 * 1024 * 1024 ? "（偏大，可在设置里清理 codex-home）" : ""}` : "暂无日志文件",
      });
      const toolRoot = toolsRoot();
      const modulesDir = npmGlobalRoot();
      checks.push({
        label: "自动化工具链", ok: Boolean(modulesDir) && existsSync(modulesDir),
        detail: modulesDir ? `${modulesDir}${existsSync(modulesDir) ? " · 已安装" : " · 未安装（npm 包缺失）"}` : "未找到 resources/tools",
      });
      if (process.platform === "darwin") {
        const accessibility = systemPreferences.isTrustedAccessibilityClient(false);
        const screen = systemPreferences.getMediaAccessStatus("screen");
        checks.push({
          label: "macOS 辅助功能权限", ok: accessibility,
          detail: accessibility ? "已授权键鼠和窗口控制" : "请在系统设置 → 隐私与安全性 → 辅助功能中允许本应用及 Nuphus",
        });
        checks.push({
          label: "macOS 屏幕录制权限", ok: screen === "granted",
          detail: screen === "granted" ? "已授权屏幕捕获" : "请在系统设置 → 隐私与安全性 → 屏幕录制中允许本应用及 Nuphus，授权后重新启动应用",
        });
      }
      const git = bundledGit();
      const python = bundledPython();
      checks.push({ label: "Git 运行时", ok: Boolean(git), detail: git || "未找到 Git（请重新安装应用工具包）" });
      checks.push({ label: "Python 运行时", ok: Boolean(python), detail: python || "未找到 Python（请重新安装应用工具包）" });
      if (python) {
        const tk = await commandOutput(python, ["-c", "import tkinter; print('Tk ' + str(tkinter.TkVersion))"], 5000);
        checks.push({ label: "Python Tkinter", ok: Boolean(tk), detail: tk || "内置 Python 已存在，但 Tkinter/Tcl/Tk 组件缺失" });
      }
      const free = Math.round(os.freemem() / 1024 ** 3 * 10) / 10;
      checks.push({ label: "内存", ok: free >= 1, detail: `可用物理内存 ${free} GB / 共 ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB` });
      return { checks, at: Date.now() };
    });
    // ── 数据管理 / 缓存清理（设置 → 数据与统计 → 数据管理） ──
    ipcHost.handle("app:storage-info", async () => {
      const ud = host.app.getPath("userData");
      /* ⛔ 09-22 收口：images/日志路径的唯一真相源在 ../user-data-paths（惰性求值）*/
      const imagesDir = resolveImagesDir();
      const engineLog = engineDebugLogPath();
      // ⛔ 09-16 修 Bug 7：真实 rollout 落在 `codexHome/sessions/` + `archived_sessions/`
      //    （`threads.rollout_path` 就是 `<CH>/sessions/2026/09/14/rollout-*.jsonl`）。
      //    旧实现量的是 `codexHome/rollouts` —— 那个目录**根本不存在**，`dirSize` 对不存在的目录
      //    catch 后返回 0 ⇒ 设置页「会话记录」占用**结构上不可能正确**（恒为 0）。
      //    同项目的 thread-backup.ts 用的就是正确路径，这里是笔误不是有意。
      const rolloutDirs = [path.join(codexHome, "sessions"), path.join(codexHome, "archived_sessions")];
      const [imagesBytes, engineLogBytes, rolloutsBytes] = await Promise.all([
        dirSize(imagesDir),
        (async () => { try { return (await fs.stat(engineLog)).size; } catch { return 0; } })(),
        Promise.all(rolloutDirs.map((dir) => dirSize(dir))).then((parts) => parts.reduce((sum, part) => sum + part, 0)),
      ]);
      return {
        items: [
          // rollout 原档 = 全部会话历史，绝不在此处提供删除（清了就丢记录），仅展示占用
          { key: "rollouts", label: "会话记录（rollout 原档，含全部历史）", bytes: rolloutsBytes, deletable: false },
          { key: "images", label: "本地图片缩略图缓存", bytes: imagesBytes, deletable: true },
          { key: "engine-log", label: "引擎诊断日志（黑匣子）", bytes: engineLogBytes, deletable: true },
        ],
        userData: ud,
        engineLog,
        imagesDir,
      };
    });

    ipcHost.handle("app:storage-clear", async (_event, target: "engine-log" | "images") => {
      if (target === "engine-log") {
        await fs.rm(engineDebugLogPath(), { force: true });
        return { ok: true, target };
      }
      if (target === "images") {
        await fs.rm(resolveImagesDir(), { recursive: true, force: true });
        return { ok: true, target };
      }
      return { ok: false, error: "未知清理目标" };
    });

    ipcHost.handle("app:perf-counters", () => enrichScanCountSnapshot());

    ipcHost.handle("app:engine-info", async () => {
      let binary = "";
      try { binary = codexBinaryPath(); } catch { binary = ""; }
      const version = binary && existsSync(binary) ? await commandOutput(binary, ["--version"]) : "";
      const entries = dirEntries(codexHome) ?? [];
      const databases = entries
        .filter((name) => name.endsWith(".sqlite"))
        .map((name) => ({ name, size: fileStat(path.join(codexHome, name))?.size ?? 0 }))
        .sort((a, b) => b.size - a.size);
      return {
        codexHome,
        binary,
        binaryExists: Boolean(binary) && existsSync(binary),
        version,
        running: server.running,
        userData: host.app.getPath("userData"),
        agentsMd: Boolean(fileStat(path.join(codexHome, "AGENTS.md"))),
        configToml: Boolean(fileStat(path.join(codexHome, "config.toml"))),
        logFile: engineLogFile(),
        databases: databases.slice(0, 8),
        sessions: (dirEntries(path.join(codexHome, "sessions"))?.length ?? 0),
        archived: (dirEntries(path.join(codexHome, "archived_sessions"))?.length ?? 0),
      };
    });

    /* 10-25 用户令：「或者自动在软件安装的对应盘…在对应盘自动新建项目文件」。
       ⇒ 在**软件所在盘**（安装目录的盘根）建一个专属项目目录，返回绝对路径。
       同名目录已存在就复用（不报错、不叠目录）。
       ⛔ 11-02 mac 实测（截图报 `ENOENT: mkdir '/指挥中枢项目-…'`）：mac 没有"盘"的概念，
          `path.parse(execPath).root` 恒为 `/`，而根目录只读 ⇒ 必然失败。
          mac / linux 改为在用户「文稿」里建，失败再退用户目录（不碰安装包内部）。
       ⛔ 日期用**本地时区**（toISOString 是 UTC，负时区会写成前一天）。 */
    ipcHost.handle("app:boss-project-dir", async () => {
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const name = `指挥中枢项目-${stamp}`;
      const roots = bossProjectRoots({ platform: process.platform, execPath: process.execPath, home: host.app.getPath("home") });
      let lastError: any = null;
      for (const root of roots) {
        if (!root) continue;
        const dir = path.join(root, name);
        try {
          await fs.mkdir(dir, { recursive: true });
          return dir;
        } catch (error) { lastError = error; }
      }
      throw new Error(`自动新建项目目录失败（已尝试 ${roots.filter(Boolean).join("、") || "无可用目录"}）：${lastError?.message ?? "未知原因"}`);
    });

    /* 12-25：当前运行版本号（侧栏品牌下方展示；渲染层不用 update 快照也能拿到） */
    ipcHost.handle("app:version", () => String(host.app.getVersion() || ""));

    ipcHost.handle("app:relaunch", () => {
      if (process.env.CODEX_HARNESS_NO_RELAUNCH === "1") return;
      /* ⛔ dev 下 relaunch 必须**摘掉 VITE_DEV_SERVER_URL**（09-27 实证修白屏）：
         新实例由 relaunch 继承当前进程的环境变量，而 dev 的启动脚本是
         `concurrently -k "vite" "wait-on tcp:5173 && electron ."` —— `-k` 让旧 electron 一退出
         就把 **vite 一起杀掉**。于是新实例仍拿着 `http://localhost:5173` 去加载 ⇒
         `did-fail-load code=-102 ERR_CONNECTION_REFUSED` ⇒ DOM 全空 = **白屏**（探针实测）。
         摘掉它 ⇒ 新实例走 `loadFile(dist/index.html)`（本地构建产物，一定在）。
         打包版本就没有该变量，此操作对其无影响。窗口侧还有一道加载兜底（见 window-factory）。 */
      if (!host.app.isPackaged()) delete process.env.VITE_DEV_SERVER_URL;
      /* ⛔⛔ 11-06 用户实测「保存重启，应用关闭了，就没有自动启动」：
         桌面版也用了**单实例锁**（main.ts 的 requestSingleInstanceLock）。relaunch 出来的新进程
         会和旧进程并行一小段；旧进程这时还持着锁 ⇒ 新进程拿到 false 直接 quit，随后旧进程也退出
         ⇒ 用户只看到「关掉」。必须先释放锁再 relaunch（与 app-lock 那条 10-14 事故同型修法）。 */
      try { (host.app as any).releaseSingleInstanceLock?.(); } catch { /* 无此 API 的旧环境保持原行为 */ }
      /* ⛔⛔ 11-06 用户实测「保存重启，应用关闭了，就没有自动启动」：
         开发态由 concurrently -k 拉起，旧 electron 一退出就把**整棵进程树**杀掉 ——
         app.relaunch() 等旧进程退出才起新进程，正好落在被杀的范围里（云助手无头形态踩过同型）。
         ⇒ 统一用 detached spawn：先释放单实例锁，再起一个**脱离旧进程组**的新实例。
         旧进程随后优雅退出（before-quit 清理照跑），新实例不受影响。 */
      try {
        /* ⛔⛔ 必须剔除 ELECTRON_RUN_AS_NODE（10-14 云助手实证的另一条「重启后应用彻底消失」成因）：
           该变量在环境里时 electron.exe 以**纯 Node 模式**启动 ⇒ require("electron") 返回 undefined
           ⇒ 主进程脚本秒退。用户的启动器 / IDE / agent shell 都可能带上它，显式删掉而不是赌环境干净。 */
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: "ignore", cwd: process.cwd(), env }).unref();
      } catch {
        // spawn 被环境拒绝时退回 Electron 自带 relaunch（打包版一般走不到这里）
        host.app.relaunch();
      }
      // 优雅退出（quit 而非 exit）：走 before-quit 全套清理（closeConfirmed /
      // destroyAppTray / cleanupAll / ssh / voice），旧进程干净退出后新实例才起，
      // 任务栏图标不会被旧进程的退出态顶成默认。
      host.app.quit();
    });

    ctx.effect(() => {
      for (const ch of APP_CHANNELS) ipcHost.removeHandler(ch);
    });
  },
});

/** 工具函数对 features/main 侧开放（fs:read / fs:exists / re-export 消费方）。 */
export { commandOutput, dirEntries, dirSize, engineLogFile, fileStat, sizeLabel };
