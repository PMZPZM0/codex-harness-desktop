import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* 01-01：Claude Code 的 PowerShell 工具（以及任何走 PATH 找 pwsh 的 CLI）总是 exit 127：
   PATH 上 `pwsh` 命中 resources/tools/pwsh-headless/pwsh.exe（无窗口桥），桥读 CODEX_REAL_PWSH 找真 PowerShell；
   没设就回退 `resources/tools/pwsh/pwsh.exe`（仓库不随包，真身装在 userData/tools/pwsh）⇒
   `Real PowerShell executable was not found: D:\…\resources\tools\pwsh\pwsh.exe`。
   修法（两处同源）：
   · applyProcessPath 把 bundledPwsh() 写进 process.env.CODEX_REAL_PWSH（所有继承环境的子进程）；
   · cliProcessEnv（CLI 子进程基础环境）同样注入（CLI 会话 / 群聊 / 派活 / 登录全覆盖）；
   · augmentedPath 只在真 pwsh 存在时才把 headless 桥加进 PATH（没装真 pwsh 时别挡系统 powershell）。 */

test("PowerShell 路径：CLI 子进程与进程级环境都注入 CODEX_REAL_PWSH（bundledPwsh），且没真 pwsh 时不放 headless 桥", () => {
  const toolchain = fs.readFileSync("electron/toolchain.ts", "utf8");
  /* applyProcessPath：把真 pwsh 路径写进进程环境 */
  const applyPath = toolchain.slice(toolchain.indexOf("export function applyProcessPath"), toolchain.indexOf("export function applyProcessPath") + 1400);
  assert.match(applyPath, /if \(!process\.env\.CODEX_REAL_PWSH\) \{[\s\S]{0,200}const realPwsh = bundledPwsh\(\);[\s\S]{0,120}process\.env\.CODEX_REAL_PWSH = realPwsh;/);
  /* augmentedPath：headless 桥入 PATH 的条件必须含真 pwsh 存在 */
  const augStart = toolchain.indexOf("export function augmentedPath");
  const aug = toolchain.slice(augStart, augStart + 2600);
  assert.match(aug, /const realPwsh = bundledPwsh\(\);/);
  assert.match(aug, /if \(fs\.existsSync\(headlessPwsh\) && realPwsh\) bundled\.push\(path\.dirname\(headlessPwsh\)\);/);
  assert.ok(!/if \(fs\.existsSync\(headlessPwsh\)\) bundled\.push/.test(aug), "⛔ 不能再无条件把 headless 桥加进 PATH");

  const agents = fs.readFileSync("electron/cli-agents.ts", "utf8");
  assert.match(agents, /import \{ augmentedPath, applyNoProxyFix, bundledPwsh, hermesGitBashPath \} from "\.\/toolchain";/);
  const envStart = agents.indexOf("export function cliProcessEnv");
  const envBody = agents.slice(envStart, envStart + 1800);
  assert.match(envBody, /if \(!env\.CODEX_REAL_PWSH\) \{[\s\S]{0,160}const realPwsh = bundledPwsh\(\);[\s\S]{0,120}env\.CODEX_REAL_PWSH = realPwsh;/);

  /* WebFetch 预检：两条写 Claude settings 的路径（本地代理 / 直连）都设 skipWebFetchPreflight */
  const sync = fs.readFileSync("electron/cli-agent-provider-sync.ts", "utf8");
  const directStart = sync.indexOf("export async function syncClaudeProvider");
  const directBody = sync.slice(directStart, directStart + 1400);
  assert.match(directBody, /skipWebFetchPreflight: true/);
  const proxy = fs.readFileSync("src/lib/claude-local-proxy.mjs", "utf8");
  assert.match(proxy, /return \{ \.\.\.cur, skipWebFetchPreflight: true, env: \{ \.\.\.env, \.\.\.claudeProxyEnv\(input\) \} \};/);
});
