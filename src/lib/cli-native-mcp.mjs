/**
 * CLI 原生 MCP 配置的纯函数部分（12-26）——与 electron/cli-native-mcp.ts 共用，⛔ 不写第二份。
 *
 * 哪些 CLI 支持「原生 MCP 配置注入」（均已对照官方文档核实）：
 *   · claude —— `--mcp-config <file>`（JSON：`mcpServers.<name>.{type:"http",url}`）+ `--allowedTools "mcp__harness__*"`
 *               （Claude Code 的 MCP 工具默认需显式授权，acceptEdits 不自动批准 MCP 工具）；
 *   · codex  —— `-c mcp_servers.harness.url="<url>"`（必须插在 `codex exec` 子命令后，写 prompt 后会被当提示词）；
 *   · gemini —— `settings.json` 里 `mcpServers.<name>.httpUrl`；用 `GEMINI_CLI_SYSTEM_SETTINGS_PATH`
 *               指向每次运行独立生成的文件（系统设置层优先级最高，⛔ 不改用户 ~/.gemini/settings.json）。
 * 其余 CLI 没有核实过的注入方式 ⇒ 一律返回空串，走 harness-tool 垫片回落（⛔ 不猜开关）。
 */

/** 规范化可执行名后判定原生 MCP 注入方式；不支持返回空串。 */
export function nativeMcpKindOf(bin) {
  const key = String(bin ?? "").trim().toLowerCase().replace(/\.(exe|cmd|bat|ps1|sh)$/g, "");
  if (key === "claude") return "claude";
  if (key === "codex") return "codex";
  if (key === "gemini") return "gemini";
  return "";
}

/** 命令模板里追加/插入的原生 MCP 片段（已按 shell 引用好；claude 的 `*` 在双引号内，sh/cmd 都不会展开）。 */
export function nativeMcpSnippet(kind, url, configFile = "") {
  if (kind === "claude" && configFile) return `--mcp-config "${configFile}" --allowedTools "mcp__harness__*"`;
  if (kind === "codex" && url) return `-c mcp_servers.harness.url="${url}"`;
  return "";
}

/** 把原生 MCP 片段插进命令模板（`{prompt}` 仍在模板里）。 */
export function applyNativeMcpToTemplate(template, kind, snippet) {
  const tpl = String(template ?? "");
  const snip = String(snippet ?? "").trim();
  if (!snip || !tpl) return tpl;
  if (kind === "codex") {
    /* ⛔ codex：选项必须写在 PROMPT 之前（与 applyCliPermissionTier 同一条实测）。 */
    return /^\S+\s+exec\s+/.test(tpl) ? tpl.replace(/^(\S+\s+exec\s+)/, `$1${snip} `) : `${tpl} ${snip}`;
  }
  return `${tpl} ${snip}`;
}

/** 每次运行独立的配置文件内容（claude / gemini）；不支持返回空串。 */
export function nativeMcpConfigContent(kind, url) {
  if (!url) return "";
  if (kind === "claude") {
    return JSON.stringify({ mcpServers: { harness: { type: "http", url } } }, null, 2);
  }
  if (kind === "gemini") {
    /* trust=true：跳过该 MCP 服务器的工具调用确认（非 yolo 档位下也能直接调宿主工具）。 */
    return JSON.stringify({ mcpServers: { harness: { httpUrl: url, timeout: 20000, trust: true } } }, null, 2);
  }
  return "";
}

/** 配置文件名用的短哈希（djb2 → base36）：同 caller+cwd 复用一份文件，不同会话互不覆盖。 */
export function nativeMcpConfigHash(callerId, cwd) {
  const text = `${String(callerId ?? "")}\n${String(cwd ?? "")}`;
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36).padStart(7, "0");
}
