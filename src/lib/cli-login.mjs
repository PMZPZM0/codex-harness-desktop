/**
 * Orca 智能体「官方登录」的终端启动规格（纯函数：主进程与单测共用）。
 *
 * 做法：不自己重写各家的 OAuth —— 打开一个可见终端执行该 CLI 的**官方登录命令**，
 * 浏览器/设备码流程完全由 CLI 自己完成（与用户在终端手动登录一致）。
 * Windows 用 `cmd.exe /k` 新开控制台；macOS 走 Terminal.app 的 do script；Linux 找 x-terminal-emulator。
 * ⛔ 命令来自 CLI 目录里的 `loginCmd`（已核实官方文档），这里只负责怎么把终端拉起来。
 */

/** 取某个 CLI 条目的官方登录命令（空串 = 没有核实过的登录入口）。 */
export function cliLoginCommandOf(agent) {
  return String(agent?.loginCmd ?? "").trim();
}

/** AppleScript 字符串转义：反斜杠与双引号。 */
function escapeAppleScript(text) {
  return String(text ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** POSIX 单引号转义（bash/zsh 单引号内字面量）。 */
function quotePosixSingle(text) {
  return `'${String(text ?? "").replace(/'/g, `'\\''`)}'`;
}

/**
 * 给登录命令前置一个环境变量（12-25）：让「官方登录」和派活读写**同一个**目录。
 * 目前只用于 CODEX_HOME —— 应用写了 `cli-codex-home/config.toml` 时，派活会带 CODEX_HOME 指向它；
 * 而 `codex login` 默认写 `~/.codex/auth.json` ⇒ 两份 home 不一致，登录了也读不到。
 * Windows 用 `set "K=V" && cmd`；POSIX 用 `K='V' cmd`（先做单引号转义）。没有值/命令时原样返回。
 */
export function withLoginEnv(platform, loginCmd, key, value) {
  const cmd = String(loginCmd ?? "").trim();
  const envKey = String(key ?? "").trim();
  const envValue = String(value ?? "").trim();
  if (!cmd || !envKey || !envValue) return cmd;
  if (platform === "win32") return `set "${envKey}=${envValue}" && ${cmd}`;
  return `${envKey}=${quotePosixSingle(envValue)} ${cmd}`;
}

/**
 * 生成打开可见终端的启动规格 `{ file, args }`；没有登录命令返回 null。
 * @param {"win32"|"darwin"|string} platform process.platform
 * @param {string} loginCmd 官方登录命令（例：claude auth login）
 * @param {string} [pathPrefix] POSIX 终端里要补进 PATH 的目录（Windows 由 env 继承，不用拼）
 */
export function buildLoginTerminalSpec(platform, loginCmd, pathPrefix = "") {
  const cmd = String(loginCmd ?? "").trim();
  if (!cmd) return null;
  const path = String(pathPrefix ?? "").trim();
  const posixCmd = path ? `export PATH=${quotePosixSingle(path)}:$PATH; ${cmd}` : cmd;
  if (platform === "win32") {
    return { file: "cmd.exe", args: ["/c", "start", "", "cmd.exe", "/k", cmd] };
  }
  if (platform === "darwin") {
    return {
      file: "osascript",
      args: [
        "-e",
        `tell application "Terminal" to do script "${escapeAppleScript(posixCmd)}"`,
        "-e",
        'tell application "Terminal" to activate',
      ],
    };
  }
  return { file: "x-terminal-emulator", args: ["-e", "sh", "-lc", posixCmd] };
}
