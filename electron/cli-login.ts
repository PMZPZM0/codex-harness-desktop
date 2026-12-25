/**
 * Orca 智能体「官方 OAuth 登录」执行端（12-25 用户令：cli 都加上官方登录）。
 *
 * 只做一件事：打开一个**可见终端窗口**执行该 CLI 的官方登录命令（浏览器/设备码流程由 CLI
 * 自己完成）。⛔ 不在应用内重写各家的 OAuth 回调（每家协议/参数都在变，抄一份必然漂移），
 * 也绝不自行拼登录 URL。
 * ⛔ 没登记 `loginCmd` 的条目直接拒绝（返回可读原因），不编造命令。
 * ⛔ 模块顶层不取 app.getPath（惰性在函数内，【91】）。
 */
import { spawn } from "node:child_process";
import os from "node:os";
import { augmentedPath } from "./toolchain";
import { cliProcessEnv, cliCodexHome, cliCodexHomeReady, detectCliAgent, normalizeCliBin, readCliAgents } from "./cli-agents";
import { buildLoginTerminalSpec, cliLoginCommandOf, withLoginEnv } from "../src/lib/cli-login.mjs";

export type CliLoginResult = { ok: boolean; error?: string; detail?: string };

/** 打开终端执行某个 CLI 的官方登录命令；回执只讲「开了什么」，登录结果由用户回到面板「检测」时刷新。 */
export async function launchCliLogin(input: { id?: string; bin?: string }): Promise<CliLoginResult> {
  const id = String(input?.id ?? "").trim();
  const binInput = String(input?.bin ?? "").trim();
  const list = await readCliAgents();
  const agent = id
    ? list.find((entry) => entry.id === id)
    : binInput
      ? list.find((entry) => entry.bin === binInput)
      : undefined;
  if (!agent) return { ok: false, error: "找不到这个 CLI 条目" };
  /* 12-25 修 Codex 登录目录不一致：应用写过 cli-codex-home/config.toml 时，派活会带
     CODEX_HOME 指向它；而 `codex login` 默认写 ~/.codex/auth.json ⇒ 登录了派活也读不到。
     · inherit（默认）：登录也写进应用自己的 cli-codex-home（与派活同一个 home）；
     · official：派活不设 CODEX_HOME（用默认 ~/.codex），登录也不加前缀，两边一致。 */
  const loginCmd = normalizeCliBin(agent.bin) === "codex" && agent.authSource !== "official" && cliCodexHomeReady()
    ? withLoginEnv(process.platform, cliLoginCommandOf(agent), "CODEX_HOME", cliCodexHome())
    : cliLoginCommandOf(agent);
  if (!loginCmd) {
    return { ok: false, error: `「${agent.name}」没有核实过的官方登录命令 —— 按官方文档用 API Key 或首次启动配置` };
  }
  const detected = await detectCliAgent({ id: agent.id });
  if (!detected.installed) {
    return { ok: false, error: `还没检测到「${agent.name}」—— 先安装（面板「一键安装」或按官方文档）再点官方登录` };
  }
  const spec = buildLoginTerminalSpec(process.platform, loginCmd, process.platform === "win32" ? "" : augmentedPath());
  if (!spec) return { ok: false, error: "无法生成官方登录终端命令" };
  try {
    const child = spawn(spec.file, spec.args, {
      cwd: os.homedir(),
      env: cliProcessEnv(),
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve());
      child.once("error", reject);
    });
    child.unref();
    return {
      ok: true,
      detail: `已打开终端执行 \`${loginCmd}\` —— 按终端里的官方提示完成浏览器/设备码授权（${agent.loginHint || "官方登录流程"}）`,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `打开登录终端失败：${message}` };
  }
}
