/**
 * CLI 原生 MCP 配置注入（12-26）：把 `/mcp?token=&caller=&cwd=` 的**调用身份通道**写进各 CLI 自己的原生
 * MCP 配置，让支持原生 MCP 的 CLI 直接以原生工具看到宿主能力网关（不必经 shell 走 harness-tool 垫片）。
 *
 * 支持范围（纯函数与判定在 `src/lib/cli-native-mcp.mjs`，均已对照官方文档核实）：
 *   · claude —— `--mcp-config <每次运行生成的 JSON>`（+ `--allowedTools "mcp__harness__*"`）；
 *   · codex  —— `-c mcp_servers.harness.url="<url>"`（插在 `codex exec` 后）；
 *   · gemini —— 每次运行生成系统设置文件，`GEMINI_CLI_SYSTEM_SETTINGS_PATH` 指过去（⛔ 不改用户配置）。
 * 其余 CLI（QwenPaw / Qwen Code / Kimi / OpenCode …）没有核实过的原生注入方式 ⇒ 返回 null，回落垫片。
 * ⛔ 生成的配置文件只落在 `<userData>/cli-mcp/`（含令牌与身份参数，不进项目目录、不进用户全局配置）；
 *    顺手清理 3 天前的旧文件，避免长期堆积。
 */
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { cliBridgeMcpUrl } from "./cli-bridge-env";
import {
  applyNativeMcpToTemplate,
  nativeMcpConfigContent,
  nativeMcpConfigHash,
  nativeMcpKindOf,
  nativeMcpSnippet,
} from "../src/lib/cli-native-mcp.mjs";

/** 一次运行的原生 MCP 注入结果：snippet = 追加到命令模板的片段；env = 额外子进程环境。 */
export type CliNativeMcp = { kind: string; snippet: string; env?: Record<string, string> };

const KEEP_MS = 3 * 24 * 3600 * 1000;

/** 写一份本次运行的配置文件并返回路径（按 kind + 身份哈希命名，同会话同目录复用）。 */
function writeRunConfig(kind: string, hash: string, content: string): string {
  const dir = path.join(app.getPath("userData"), "cli-mcp");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${kind}-${hash}.json`);
  fs.writeFileSync(file, content, "utf8");
  pruneOld(dir);
  return file;
}

/** 清理 3 天前的旧生成文件（失败不影响本次注入）。 */
function pruneOld(dir: string): void {
  try {
    const now = Date.now();
    for (const name of fs.readdirSync(dir)) {
      if (!/^(claude|gemini)-[a-z0-9]+\.json$/.test(name)) continue;
      const file = path.join(dir, name);
      if (now - fs.statSync(file).mtimeMs > KEEP_MS) fs.unlinkSync(file);
    }
  } catch { /* 清理失败不阻塞 */ }
}

/** 为一次 CLI 运行准备原生 MCP 配置；不支持的 CLI / 没有桥接令牌时返回 null。 */
export async function prepareCliNativeMcp(bin: string, ctx: { callerId?: string; cwd?: string } = {}): Promise<CliNativeMcp | null> {
  const kind = nativeMcpKindOf(bin);
  if (!kind) return null;
  const url = cliBridgeMcpUrl({ callerId: ctx.callerId, cwd: ctx.cwd });
  if (!url) return null;
  if (kind === "codex") {
    return { kind, snippet: nativeMcpSnippet(kind, url) };
  }
  const content = nativeMcpConfigContent(kind, url);
  if (!content) return null;
  const hash = nativeMcpConfigHash(ctx.callerId, ctx.cwd);
  const file = writeRunConfig(kind, hash, content);
  if (kind === "claude") return { kind, snippet: nativeMcpSnippet(kind, url, file) };
  /* gemini：系统设置层（最高优先级）——只指路径，内容里带本次运行的 mcpServers.harness.httpUrl。 */
  return { kind, snippet: "", env: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: file } };
}

/** 把原生 MCP 注入套到命令模板上（codex 插在 exec 后，claude 追加在末尾）。 */
export function applyCliNativeMcp(template: string, native: CliNativeMcp | null): string {
  if (!native) return template;
  return applyNativeMcpToTemplate(template, native.kind, native.snippet);
}
