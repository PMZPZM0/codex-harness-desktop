/** 12ah-cli-agents 共享上下文（12-26 按【265】巨型文件棘轮拆分）：
 *  ROOT / 临时 userData 沙箱 / 真跑 dist-electron 加载 / 共用源码读取 / ok 计数与收尾清理。
 *  各 part 只 import 本文件，⛔ 不再各自重复初始化（数字断言口径同源）。 */
import { createRequire } from "node:module";
import { readFileSync, mkdtempSync, rmSync, existsSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

export { createRequire, readFileSync, mkdtempSync, rmSync, existsSync, writeFileSync, readdirSync, statSync, join, dirname, tmpdir, fileURLToPath, pathToFileURL };

/** 项目根（本文件在 scripts/guards/12ah-cli-agents/，往上三层）。 */
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const req = createRequire(import.meta.url);

/** 断言计数：整组 12ah 汇总由入口打印「通过/总数」，条数不许因拆分而减少。 */
export const state = { checks: 0, fails: 0 };
export const ok = (c, m) => { state.checks++; console.log("  " + (c ? "✓" : "✗") + " 【cliagents】" + m); if (!c) state.fails++; };

/* ⛔ 负向结构断言必须剥注释（项目纪律，与 12be 同款）：注释里引用旧实现不能把断言顶红。 */
export const codeOnly = (source) => String(source)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:])\/\/[^\n]*/g, "$1");

/* ⛔ 真跑要用 userData —— 给它一个空临时目录（模块顶层不取路径，只有落盘时才取）。 */
export const sandbox = mkdtempSync(join(tmpdir(), "cliagents-guard-"));
const stub = { app: { getPath: () => sandbox, isPackaged: false, getAppPath: () => ROOT, name: "p" } };
const NodeModule = req("node:module");
const origLoad = NodeModule._load;
NodeModule._load = function (request) {
  if (request === "electron") return stub;
  return origLoad.apply(this, arguments);
};
export const cli = req(join(ROOT, "dist-electron/cli-agents.js"));
export const dp = req(join(ROOT, "dist-electron/dispatch.js"));
NodeModule._load = origLoad;

export const mainSrc = readFileSync(join(ROOT, "electron/cli-agents.ts"), "utf8");
export const ipcSrc = readFileSync(join(ROOT, "electron/features/cli-agents-ipc.ts"), "utf8");
export const coreSrc = readFileSync(join(ROOT, "electron/features/dispatch-core.ts"), "utf8");
export const delegationSrc = readFileSync(join(ROOT, "electron/features/delegation.ts"), "utf8");
export const cliPanelSrc = readFileSync(join(ROOT, "src/features/cli-agents/CliAgentsPanel.tsx"), "utf8");
export const panelSrc = readFileSync(join(ROOT, "src/features/cli-agents/CliAgentsPanel.tsx"), "utf8");
export const mentionSrc = readFileSync(join(ROOT, "src/lib/dispatch-mention.mjs"), "utf8");
export const composerSrc = readFileSync(join(ROOT, "src/features/app-view/AppView/02-main-stage/03-composer.tsx"), "utf8");
export const segSrc = readFileSync(join(ROOT, "src/features/app-state/parts/part08/01-seg.tsx"), "utf8");
export const dts = readFileSync(join(ROOT, "src/vite-env.d.ts"), "utf8");


/* 12-26 拆分提升：part-02 / part-03 共用的源码读取与纯函数模块（原声明在 part-02，part-03 直接引用同一份）。 */
export const providers = await import(pathToFileURL(join(ROOT, "src/lib/cli-provider-config.mjs")).href);
export const syncSrc = readFileSync(join(ROOT, "electron/cli-agent-provider-sync.ts"), "utf8");
export const registrySrc = readFileSync(join(ROOT, "electron/ipc-registry.ts"), "utf8");
export const manifestSrc = readFileSync(join(ROOT, "electron/ipc-channels.manifest.json"), "utf8");
export const cliSessionsSrc = readFileSync(join(ROOT, "electron/cli-sessions.ts"), "utf8");
export const storeSrcForReceipt = readFileSync(join(ROOT, "src/lib/cli-session-store.mjs"), "utf8");
export const switcherSrc = readFileSync(join(ROOT, "src/features/agent-switcher/TaskAgentSwitcher.tsx"), "utf8");
export const syncDialogSrc = readFileSync(join(ROOT, "src/features/settings-cli-sync/CliSyncDialog.tsx"), "utf8");

/** 收尾：清掉临时 userData 沙箱（入口在全部 part 跑完后调用）。 */
export function cleanup() {
  rmSync(sandbox, { recursive: true, force: true });
}
