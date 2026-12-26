/**
 * 直接跑本机 CLI 时的子进程环境（12-25 抽取）。
 *
 * 群聊 CLI 成员（features/group-talk/04-cli.ts）与「会话直连 CLI」（electron/cli-sessions.ts）
 * 共用同一口径：增强 PATH + 当前供应商/Key/模型（按 CLI 协议族注入）+ 独立 CODEX_HOME；
 * 选了「仅官方登录」（authSource=official）时不注入主会话模型环境、不设 CODEX_HOME。
 * ⛔ Key 只进子进程环境，不进提示词、不落盘。
 */
import { safeStorage } from "electron";
import { cliCodexHome, cliCodexHomeReady, cliModelEnv, type CliAgentDef } from "./cli-agents";
import { inboxRootPath } from "./inbox";
import { readCustomModel } from "./main/01-model-catalog";
import { cliBridgeEnv } from "./cli-bridge-env";
import { isLocalBaseUrl, cliProtocolOf } from "../src/lib/cli-provider-config.mjs";

/** 为一次 CLI 直跑构造子进程环境变量（只返回增量，调用方与 cliProcessEnv() 合并）。 */
export async function cliDirectShellEnv(cli: Pick<CliAgentDef, "bin" | "authSource">): Promise<Record<string, string>> {
  const bridge = cliBridgeEnv();
  if (String(cli.authSource ?? "") === "official") return { HARNESS_INBOX_DIR: inboxRootPath(), ...bridge };
  const custom = await readCustomModel().catch(() => null);
  const provider = custom?.provider ?? "openai";
  const apiKey = custom?.encryptedKey && safeStorage.isEncryptionAvailable()
    ? safeStorage.decryptString(Buffer.from(custom.encryptedKey, "base64"))
    : "";
  return {
    ...cliModelEnv({ provider, baseUrl: custom?.baseUrl, model: custom?.model, local: isLocalBaseUrl(custom?.baseUrl), protocol: cliProtocolOf(cli.bin) }, apiKey),
    ...(cliCodexHomeReady() ? { CODEX_HOME: cliCodexHome() } : {}),
    HARNESS_INBOX_DIR: inboxRootPath(),
    ...bridge,
  };
}
