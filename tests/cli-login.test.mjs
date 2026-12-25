import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLoginTerminalSpec, cliLoginCommandOf } from "../src/lib/cli-login.mjs";

test("登录终端规格：Windows 新开 cmd 窗口 / macOS Terminal 脚本 / Linux x-terminal-emulator", () => {
  const win = buildLoginTerminalSpec("win32", "claude auth login");
  assert.equal(win.file, "cmd.exe");
  assert.deepEqual(win.args, ["/c", "start", "", "cmd.exe", "/k", "claude auth login"]);

  const mac = buildLoginTerminalSpec("darwin", "claude auth login", "/opt/homebrew/bin");
  assert.equal(mac.file, "osascript");
  assert.ok(mac.args.includes("-e"));
  assert.match(mac.args.join(" "), /tell application "Terminal" to do script/);
  assert.match(mac.args.join(" "), /export PATH='\/opt\/homebrew\/bin':\$PATH; claude auth login/);

  const linux = buildLoginTerminalSpec("linux", "opencode auth login", "/usr/local/bin");
  assert.equal(linux.file, "x-terminal-emulator");
  assert.equal(linux.args[0], "-e");
  assert.match(linux.args.at(-1), /opencode auth login/);

  assert.equal(buildLoginTerminalSpec("win32", "   "), null);
  assert.equal(cliLoginCommandOf({ loginCmd: "  codex login " }), "codex login");
  assert.equal(cliLoginCommandOf(null), "");
});

test("macOS AppleScript 转义：命令里的双引号与反斜杠不会截断脚本", () => {
  const spec = buildLoginTerminalSpec("darwin", 'echo "a\\b"');
  assert.ok(spec.args.join(" ").includes('echo \\"a\\\\b\\"'));
});

test("新 CLI 预置与官方登录入口（12-25 扩充）", () => {
  const src = fs.readFileSync("electron/cli-agents.ts", "utf8");
  for (const name of ["OpenCode", "GitHub Copilot CLI", "Cursor CLI", "Cline", "Amp", "Continue CLI", "Kiro CLI", "Droid CLI"]) {
    assert.ok(src.includes(`name: "${name}"`), `预置表缺 ${name}`);
  }
  const loginTable = fs.readFileSync("electron/cli-agents.ts", "utf8");
  for (const cmd of ["claude auth login", "codex login", "copilot login", "cursor-agent login", "opencode auth login", "cline auth", "amp login", "cn login", "kiro-cli login", "openclaw onboard"]) {
    assert.ok(loginTable.includes(cmd), `官方登录表缺 ${cmd}`);
  }
  // 新 CLI 的非交互模板进 CLI_PROMPT_COMMANDS（核实过官方文档的五个）
  const cmdSrc = fs.readFileSync("src/lib/cli-command.mjs", "utf8");
  for (const line of ['opencode: \'opencode run "{prompt}"\'', "copilot: 'copilot -p \"{prompt}\" -s'", 'amp: \'amp -x "{prompt}"\'', 'droid: \'droid exec "{prompt}"\'']) {
    assert.ok(cmdSrc.includes(line), `CLI_PROMPT_COMMANDS 缺 ${line}`);
  }
});

test("官方登录接线：IPC 通道 / 面板按钮 / 类型", () => {
  const ipc = fs.readFileSync("electron/features/cli-agents-ipc.ts", "utf8");
  assert.match(ipc, /cliagents:login/);
  assert.match(ipc, /launchCliLogin/);
  const panel = fs.readFileSync("src/features/cli-agents/CliAgentsPanel.tsx", "utf8");
  assert.match(panel, /loginCliAgent\(\{ id: item\.id \}\)/);
  assert.match(panel, /官方登录/);
  const manifest = JSON.parse(fs.readFileSync("electron/ipc-channels.manifest.json", "utf8"));
  assert.ok(manifest.channels.some((c) => c.channel === "cliagents:login" && c.name === "loginCliAgent"));
  const registry = fs.readFileSync("electron/ipc-registry.ts", "utf8");
  assert.match(registry, /cliagents:login/);
});
