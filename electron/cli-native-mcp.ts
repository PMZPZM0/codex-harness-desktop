/**
 * CLI 原生 MCP 配置注入（12-26）：把 `/mcp?token=&caller=&cwd=` 的**调用身份通道**写进各 CLI 自己的原生
 * MCP 配置，让支持原生 MCP 的 CLI 直接以原生工具看到宿主能力网关（不必经 shell 走 harness-tool 垫片）。
 *
 * 支持范围（纯函数与判定在 `src/lib/cli-native-mcp.mjs`，均已对照官方文档/随包源码核实）：
 *   · claude —— `--mcp-config <每次运行生成的 JSON>`（+ `--allowedTools "mcp__harness__*"`）；
 *   · codex  —— `-c mcp_servers.harness.url="<url>"`（插在 `codex exec` 后）；
 *   · gemini —— 每次运行生成系统设置文件，`GEMINI_CLI_SYSTEM_SETTINGS_PATH` 指过去（⛔ 不改用户配置）；
 *   · qwen   —— Qwen Code：单次运行 `--mcp-config <本次生成的 JSON>`；
 *   · kimi   —— Kimi Code：每次运行生成独立 home（复制用户 ~/.kimi-code 顶层配置文件 + 合并 mcp.json），
 *               `KIMI_CODE_HOME` 指过去（⛔ 不改用户 ~/.kimi-code/mcp.json）；Kimi 的 mcp.json 用 `url` 字段。
 *   · qwenpaw —— QwenPaw 不走这里（包装器 harness-qwenpaw.py 读 HARNESS_QWENPAW_MCP_URL 注册内存 DriverCard）。
 *   · opencode —— OpenCode：每次运行生成配置文件，`OPENCODE_CONFIG` 指过去（与全局/项目配置合并）；形状 mcp.servers + type remote；
 *   · copilot —— GitHub Copilot CLI：`--additional-mcp-config "@<本次生成的文件>"` + `--allow-tool=harness`；
 *   · qoder / codebuddy —— `--mcp-config "<本次生成的文件>"`（Claude Code 同形 mcpServers + type http）；
 *   · amp —— `--mcp-config "<本次生成的文件>"`（顶层直接是服务器名 → 配置的 JSON）。
 *   · cursor —— Cursor CLI（cursor-agent）：没有 --mcp-config、mcp.json 路径写死在 homedir()/.cursor（实测 CURSOR_CONFIG_DIR
 *               不重定向它）⇒ 每次运行生成**本地插件目录**（`.cursor-plugin/plugin.json` + `.mcp.json`），
 *               以 `--plugin-dir "<目录>" --approve-mcps` 注入（不碰用户 ~/.cursor/mcp.json、不写项目目录）。
 * 其余 CLI 没有核实过的原生注入方式 ⇒ 返回 null，回落 harness-tool 垫片。
 * ⛔ 生成的配置文件只落在 `<userData>/cli-mcp/`（含令牌与身份参数，不进项目目录、不进用户全局配置）；
 *    顺手清理 3 天前的旧产物，避免长期堆积。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { cliBridgeMcpUrl } from "./cli-bridge-env";
import { listInstalledPluginAssets } from "./codex-market";
import { codexHome } from "./runtime-paths";
import {
  applyNativeMcpToTemplate,
  cursorPluginManifestContent,
  mergeKimiMcpConfig,
  nativeMcpConfigContent,
  nativeMcpConfigHash,
  nativeMcpKindOf,
  nativeMcpSnippet,
} from "../src/lib/cli-native-mcp.mjs";

/** 一次运行的原生 MCP 注入结果：snippet = 追加到命令模板的片段；env = 额外子进程环境。 */
export type CliNativeMcp = { kind: string; snippet: string; env?: Record<string, string> };

const KEEP_MS = 3 * 24 * 3600 * 1000;
const RUN_FILE_RE = /^(claude|gemini|qwen|copilot|qoder|codebuddy|amp|opencode)-[a-z0-9]+\.json$/;
const KIMI_DIR_RE = /^kimi-[a-z0-9]+$/;
const CURSOR_DIR_RE = /^cursor-[a-z0-9]+$/;

/** 写一份本次运行的配置文件并返回路径（按 kind + 身份哈希命名，同会话同目录复用）。 */
function writeRunConfig(kind: string, hash: string, content: string): string {
  const dir = path.join(app.getPath("userData"), "cli-mcp");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${kind}-${hash}.json`);
  fs.writeFileSync(file, content, "utf8");
  pruneOld(dir);
  return file;
}

/** 清理 3 天前的旧生成产物（失败不影响本次注入）。 */
function pruneOld(dir: string): void {
  try {
    const now = Date.now();
    for (const name of fs.readdirSync(dir)) {
      if (!RUN_FILE_RE.test(name) && !KIMI_DIR_RE.test(name) && !CURSOR_DIR_RE.test(name)) continue;
      const target = path.join(dir, name);
      const stat = fs.statSync(target);
      if (now - stat.mtimeMs <= KEEP_MS) continue;
      if (stat.isDirectory()) fs.rmSync(target, { recursive: true, force: true });
      else fs.unlinkSync(target);
    }
  } catch { /* 清理失败不阻塞 */ }
}

/**
 * Kimi Code 的每次运行独立 home：
 *   ① 复制用户 `~/.kimi-code` 的**顶层文件**（config.toml 的供应商/模型/权限、凭据等；⛔ 不带走 sessions/logs 目录）；
 *   ② 合并用户 mcp.json（若有）并写入本次运行的 harness 地址；
 *   ③ 返回该目录，由 `KIMI_CODE_HOME` 指向它。
 */
function prepareKimiHome(url: string, hash: string, extraServers: Record<string, unknown> = {}): string {
  const base = path.join(app.getPath("userData"), "cli-mcp");
  const dir = path.join(base, `kimi-${hash}`);
  fs.mkdirSync(dir, { recursive: true });
  const real = path.join(os.homedir(), ".kimi-code");
  let existingMcp = "";
  try {
    for (const entry of fs.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const from = path.join(real, entry.name);
      if (entry.name === "mcp.json") {
        existingMcp = fs.readFileSync(from, "utf8");
        continue;
      }
      fs.copyFileSync(from, path.join(dir, entry.name));
    }
  } catch { /* 用户没有 ~/.kimi-code：空 home + 只有 mcp.json，仍可走默认配置 */ }
  fs.writeFileSync(path.join(dir, "mcp.json"), mergeKimiMcpConfig(existingMcp, url, extraServers), "utf8");
  pruneOld(base);
  return dir;
}

/**
 * Cursor 的每次运行本地插件目录：
 *   `.cursor-plugin/plugin.json`（清单，name 必须 kebab-case）+ `.mcp.json`（mcpServers.harness.url）。
 * 返回该目录，由 `--plugin-dir "<目录>"` 指给 cursor-agent。
 */
function prepareCursorPlugin(url: string, hash: string, extraServers: Record<string, unknown> = {}): string {
  const base = path.join(app.getPath("userData"), "cli-mcp");
  const dir = path.join(base, `cursor-${hash}`);
  fs.mkdirSync(path.join(dir, ".cursor-plugin"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".cursor-plugin", "plugin.json"), cursorPluginManifestContent(), "utf8");
  fs.writeFileSync(path.join(dir, ".mcp.json"), nativeMcpConfigContent("cursor", url, extraServers), "utf8");
  pruneOld(base);
  return dir;
}

/** 为一次 CLI 运行准备原生 MCP 配置；不支持的 CLI / 没有桥接令牌时返回 null。 */
export async function prepareCliNativeMcp(bin: string, ctx: { callerId?: string; cwd?: string } = {}): Promise<CliNativeMcp | null> {
  const kind = nativeMcpKindOf(bin);
  if (!kind) return null;
  const url = cliBridgeMcpUrl({ callerId: ctx.callerId, cwd: ctx.cwd });
  if (!url) return null;
  if (kind === "codex") return { kind, snippet: nativeMcpSnippet(kind, url) };
  /* 01-01 C 项：已装市场插件 `.mcp.json` 的 mcpServers 一并并入本次运行的原生 MCP 配置
     （读不到/没插件 = 空对象，输出与旧版一致；codex 走单行 -c 开关，暂不合并插件条目）。 */
  const extraServers: Record<string, unknown> = await listInstalledPluginAssets(codexHome)
    .then((assets) => assets.mcpServers)
    .catch(() => ({}));
  const hash = nativeMcpConfigHash(ctx.callerId, ctx.cwd);
  if (kind === "kimi") return { kind, snippet: "", env: { KIMI_CODE_HOME: prepareKimiHome(url, hash, extraServers) } };
  if (kind === "cursor") return { kind, snippet: nativeMcpSnippet(kind, url, prepareCursorPlugin(url, hash, extraServers)) };
  const content = nativeMcpConfigContent(kind, url, extraServers);
  if (!content) return null;
  const file = writeRunConfig(kind, hash, content);
  /* gemini：系统设置层（最高优先级）；opencode：自定义配置层（OPENCODE_CONFIG）——两者都只经环境变量指路径。 */
  if (kind === "gemini") return { kind, snippet: "", env: { GEMINI_CLI_SYSTEM_SETTINGS_PATH: file } };
  if (kind === "opencode") return { kind, snippet: "", env: { OPENCODE_CONFIG: file } };
  return { kind, snippet: nativeMcpSnippet(kind, url, file) };
}

/** 把原生 MCP 注入套到命令模板上（codex 插在 exec 后，其余追加在末尾）。 */
export function applyCliNativeMcp(template: string, native: CliNativeMcp | null): string {
  if (!native) return template;
  return applyNativeMcpToTemplate(template, native.kind, native.snippet);
}
