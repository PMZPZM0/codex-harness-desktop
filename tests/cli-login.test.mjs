import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildLoginTerminalSpec, cliLoginCommandOf, withLoginEnv } from "../src/lib/cli-login.mjs";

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
  for (const cmd of ["claude auth login", "codex login", "copilot login", "cursor-agent login", "opencode auth login", "cline auth", "amp login", "cn login", "kiro-cli login", "openclaw onboard", "hermes setup --portal"]) {
    assert.ok(loginTable.includes(cmd), `官方登录表缺 ${cmd}`);
  }
  // 新 CLI 的非交互模板进 CLI_PROMPT_COMMANDS（核实过官方文档的五个）
  const cmdSrc = fs.readFileSync("src/lib/cli-command.mjs", "utf8");
  for (const line of ['opencode: \'opencode run "{prompt}"\'', "copilot: 'copilot -p \"{prompt}\" -s'", 'amp: \'amp -x "{prompt}"\'', 'droid: \'droid exec "{prompt}"\'', 'hermes: \'hermes chat -q "{prompt}"\'']) {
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

test("withLoginEnv：给登录命令前置 CODEX_HOME，Windows / POSIX 各自转义", () => {
  assert.equal(withLoginEnv("win32", "codex login", "CODEX_HOME", "C:\\Users\\A B\\cli-codex-home"),
    'set "CODEX_HOME=C:\\Users\\A B\\cli-codex-home" && codex login');
  assert.equal(withLoginEnv("darwin", "codex login", "CODEX_HOME", "/Users/a'b/home"),
    "CODEX_HOME='/Users/a'\\''b/home' codex login");
  // 空命令 / 空值原样返回（不凭空造半截命令）
  assert.equal(withLoginEnv("win32", "codex login", "CODEX_HOME", ""), "codex login");
  assert.equal(withLoginEnv("win32", "  ", "CODEX_HOME", "/x"), "");
});

test("认证方式 authSource：缺省跟随主会话，仅显式 official 才生效", async () => {
  const { cliAuthSourceOf } = await import("../src/lib/cli-command.mjs");
  assert.equal(cliAuthSourceOf(undefined), "inherit");
  assert.equal(cliAuthSourceOf("office"), "inherit");
  assert.equal(cliAuthSourceOf("official"), "official");
  const agentsSrc = fs.readFileSync("electron/cli-agents.ts", "utf8");
  assert.match(agentsSrc, /authSource: cliAuthSourceOf\(src\.authSource\)/);
  assert.match(agentsSrc, /"permissionTier", "authSource", "localProxy"\] as const/);
  const syncSrc = fs.readFileSync("electron/cli-agent-provider-sync.ts", "utf8");
  assert.match(syncSrc, /cliAuthSourceOf\(agent\.authSource\) === "official"/);
  assert.match(syncSrc, /if \(skipOfficial\("codex"\)\)/);
});

test("仅官方登录：派活 / 群聊不注入主会话模型环境，Codex 登录目录与派活一致", () => {
  const delegation = fs.readFileSync("electron/features/delegation.ts", "utf8");
  assert.match(delegation, /cliAgentAuthSource = cli\.authSource === "official" \? "official" : "inherit"/);
  assert.match(delegation, /const cliOfficial = target\.kind === "cli" && cliAgentAuthSource === "official"/);
  /* 12-26：cliShellEnv 改为三支（official 只留收件箱 + 宿主工具桥；inherit 才注入模型环境与独立 CODEX_HOME）。 */
  assert.match(delegation, /const cliBridge = target\.kind === "cli"\s*\n\s*\? cliBridgeEnv\(/);
  const officialAt = delegation.search(/cliOfficial\s*\n\s*\? \{/);
  /* 12-26：inherit 分支优先用 Claude 本地代理 env（claudeProxyShellEnv），没开代理才落回 cliModelEnv。 */
  const inheritAt = delegation.indexOf("cliModelEnv(", officialAt);
  assert.ok(officialAt > 0 && inheritAt > officialAt, "delegation 缺 cliOfficial / inherit 两支 cliShellEnv");
  assert.match(delegation, /claudeProxyShellEnv \?\? cliModelEnv\(/);
  const officialBranch = delegation.slice(officialAt, inheritAt);
  assert.ok(!/cliModelEnv|CODEX_HOME/.test(officialBranch), "official 分支不得注入主会话模型环境 / CODEX_HOME（会盖掉 CLI 官方登录）");
  assert.match(officialBranch, /HARNESS_INBOX_DIR/);
  assert.match(delegation, /CODEX_HOME: cliCodexHome\(\)/);
  const bossEnv = fs.readFileSync("electron/boss-groups/cli-env.ts", "utf8");
  assert.match(bossEnv, /if \(authSource === "official"\) return env;/);
  const talkCli = fs.readFileSync("electron/features/group-talk/04-cli.ts", "utf8");
  assert.match(talkCli, /const shellEnv = await cliDirectShellEnv\(cli\)/);
  const directEnv = fs.readFileSync("electron/cli-direct-env.ts", "utf8");
  assert.match(directEnv, /if \(String\(cli\.authSource \?\? ""\) === "official"\) return \{ HARNESS_INBOX_DIR: inboxRootPath\(\), \.\.\.bridge \};/);
  const directOfficialAt = directEnv.indexOf('=== "official") return');
  const directModelAt = directEnv.indexOf("cliModelEnv(", directOfficialAt);
  assert.ok(directOfficialAt > 0 && directModelAt > directOfficialAt, "cliDirectShellEnv 缺 official 提前返回 / inherit 分支");
  /* 12-26：official 提前返回那一条语句里不得带模型环境 / CODEX_HOME（后面还有 Claude 本地代理分支，别整段切）。 */
  const officialReturnLine = directEnv.slice(directOfficialAt, directEnv.indexOf("\n", directOfficialAt));
  assert.ok(!/cliModelEnv|CODEX_HOME/.test(officialReturnLine), "群聊 official 分支不得注入模型环境 / CODEX_HOME");
  const loginSrc = fs.readFileSync("electron/cli-login.ts", "utf8");
  assert.match(loginSrc, /normalizeCliBin\(agent\.bin\) === "codex" && agent\.authSource !== "official" && cliCodexHomeReady\(\)/);
  assert.match(loginSrc, /withLoginEnv\(process\.platform, cliLoginCommandOf\(agent\), "CODEX_HOME", cliCodexHome\(\)\)/);
});

test("CLI 面板：登录按钮始终显示（未安装置灰并提示先安装）+ 认证方式可选", () => {
  const panel = fs.readFileSync("src/features/cli-agents/CliAgentsPanel.tsx", "utf8");
  assert.ok(!panel.includes("installed && preview.loginCmd ? ("), "登录按钮不能再按已安装才渲染");
  assert.match(panel, /\{preview\.loginCmd \? \(\s*<button[\s\S]*?disabled=\{busy \|\| !installed\}/);
  assert.match(panel, /先安装（一键安装或按官方文档）并检测到之后再点官方登录/);
  assert.match(panel, /setAuthSource\(preview, value\)/);
  assert.match(panel, /仅用 CLI 官方登录/);
  assert.match(panel, /跟随主会话供应商（默认）/);
});
