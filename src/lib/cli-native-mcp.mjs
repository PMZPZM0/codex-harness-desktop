/**
 * CLI 原生 MCP 配置的纯函数部分（12-26）——与 electron/cli-native-mcp.ts 共用，⛔ 不写第二份。
 *
 * 哪些 CLI 支持「原生 MCP 配置注入」（均已对照官方文档核实）：
 *   · claude —— `--mcp-config <file>`（JSON：`mcpServers.<name>.{type:"http",url}`）+ `--allowedTools "mcp__harness__*"`
 *               （Claude Code 的 MCP 工具默认需显式授权，acceptEdits 不自动批准 MCP 工具）；
 *   · codex  —— `-c mcp_servers.harness.url="<url>"`（必须插在 `codex exec` 子命令后，写 prompt 后会被当提示词）；
 *   · gemini —— `settings.json` 里 `mcpServers.<name>.httpUrl`；用 `GEMINI_CLI_SYSTEM_SETTINGS_PATH`
 *               指向每次运行独立生成的文件（系统设置层优先级最高，⛔ 不改用户 ~/.gemini/settings.json）；
 *   · qwen   —— Qwen Code（Gemini CLI 同源）：单次运行 `--mcp-config <file>`（JSON 同 gemini 的 mcpServers.httpUrl）；
 *   · kimi   —— Kimi Code：MCP 只在 `$KIMI_CODE_HOME/mcp.json`（`mcpServers.<name>.url`，不是 httpUrl）；
 *               无单次开关 ⇒ 每次运行生成独立 home（复制用户 ~/.kimi-code 顶层配置文件 + 合并 mcp.json），
 *               用 `KIMI_CODE_HOME` 指过去；
 *   · qwenpaw —— QwenPaw：无命令行 MCP 开关；由包装器 harness-qwenpaw.py 读 HARNESS_QWENPAW_MCP_URL
 *               注册内存 DriverCard（DriverManager + streamable_http），不走本文件的文件生成。
 *   · opencode —— OpenCode：`OPENCODE_CONFIG=<file>`（自定义配置层，与全局/项目配置合并）；
 *               v2 形状 `mcp.servers.<name>.{type:"remote",url,oauth:false}`（⛔ 不是 v1 的 `mcp.<name>`）；
 *   · copilot —— GitHub Copilot CLI：`--additional-mcp-config "@<file>"`（单次合并、同名覆盖）
 *               + `--allow-tool=harness`（非交互模式不授权则 MCP 工具不调用）；形状 `mcpServers.<name>.{type:"http",url,tools:["*"]}`；
 *   · qoder   —— Qoder CLI：`--mcp-config "<file>"`（Claude Code 同形 `mcpServers` + type http；捆绑产物解析 `A.mcpServers` 核实）、
 *               另有 `--strict-mcp-config`（⛔ 不用：会丢掉用户自己的 MCP 配置）；
 *   · codebuddy —— CodeBuddy CLI：`--mcp-config "<file>"`（官方命令参考；形状 `mcpServers.<name>.{type:"http",url}`）；
 *   · amp     —— Amp CLI：`--mcp-config "<file>"`（官方 --help：JSON 配置或文件路径，与现有设置合并）；
 *               ⛔ 顶层直接是「服务器名 → 配置」`{"harness":{"url":...}}`（实测：带 amp.mcpServers/mcpServers 外壳会被判 Invalid input）。
 *   · cursor  —— Cursor CLI（cursor-agent / agent）：⛔ 没有 --mcp-config；`~/.cursor/mcp.json` 路径在产物里写死
 *               `homedir()/.cursor/mcp.json`（`CURSOR_CONFIG_DIR` 只改 cli-config.json，实测不重定向 mcp.json；
 *               `CURSOR_WORKER_MCP_CONFIG_JSON` 只用于 worker）。改成每次运行生成**本地插件目录**
 *               （`.cursor-plugin/plugin.json` + `.mcp.json`），用 `--plugin-dir "<dir>" --approve-mcps` 注入；
 *               不碰用户 `~/.cursor/mcp.json`、不往项目目录写；对应代码在 electron/cli-native-mcp.ts prepareCursorPlugin。
 * 其余 CLI 没有核实过的注入方式 ⇒ 一律返回空串，走 harness-tool 垫片回落（⛔ 不猜开关）。
 */

/** 规范化可执行名后判定原生 MCP 注入方式；不支持返回空串。 */
export function nativeMcpKindOf(bin) {
  const key = String(bin ?? "").trim().toLowerCase().replace(/\.(exe|cmd|bat|ps1|sh)$/g, "");
  if (key === "claude") return "claude";
  if (key === "codex") return "codex";
  if (key === "gemini") return "gemini";
  if (key === "qwen") return "qwen";
  if (key === "kimi") return "kimi";
  if (key === "opencode") return "opencode";
  if (key === "copilot") return "copilot";
  if (key === "qoder" || key === "qodercli") return "qoder";
  if (key === "codebuddy") return "codebuddy";
  if (key === "amp") return "amp";
  if (key === "cursor-agent") return "cursor";
  return "";
}

/** 命令模板里追加/插入的原生 MCP 片段（已按 shell 引用好；claude 的 `*` 在双引号内，sh/cmd 都不会展开）。 */
export function nativeMcpSnippet(kind, url, configFile = "") {
  if (kind === "claude" && configFile) return `--mcp-config "${configFile}" --allowedTools "mcp__harness__*"`;
  if (kind === "copilot" && configFile) return `--additional-mcp-config "@${configFile}" --allow-tool=harness`;
  if ((kind === "qwen" || kind === "qoder" || kind === "codebuddy" || kind === "amp") && configFile) return `--mcp-config "${configFile}"`;
  /* Cursor：configFile 是本次运行的插件目录（内含 .cursor-plugin/plugin.json + .mcp.json），不是 JSON 文件。 */
  if (kind === "cursor" && configFile) return `--plugin-dir "${configFile}" --approve-mcps`;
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

/** 每次运行独立的配置文件内容（claude / gemini / qwen）；kimi 走 mergeKimiMcpConfig，不支持返回空串。 */
export function nativeMcpConfigContent(kind, url) {
  if (!url) return "";
  if (kind === "claude" || kind === "qoder" || kind === "codebuddy") {
    return JSON.stringify({ mcpServers: { harness: { type: "http", url } } }, null, 2);
  }
  if (kind === "copilot") {
    return JSON.stringify({ mcpServers: { harness: { type: "http", url, tools: ["*"] } } }, null, 2);
  }
  if (kind === "amp") {
    /* ⛔ Amp --mcp-config 顶层直接是服务器名（实测带外壳会被判 Invalid input），合并进 amp.mcpServers。 */
    return JSON.stringify({ harness: { url } }, null, 2);
  }
  if (kind === "opencode") {
    /* OpenCode v2：mcp.servers.<name>；oauth:false 防止对它发起 OAuth 探测（令牌在 URL query 里）。 */
    return JSON.stringify({ mcp: { servers: { harness: { type: "remote", url, oauth: false } } } }, null, 2);
  }
  if (kind === "cursor") {
    /* Cursor 本地插件的 `.mcp.json`（字段 url，无 type）。 */
    return JSON.stringify({ mcpServers: { harness: { url } } }, null, 2);
  }
  if (kind === "gemini" || kind === "qwen") {
    /* trust=true：跳过该 MCP 服务器的工具调用确认（非 yolo 档位下也能直接调宿主工具）。 */
    return JSON.stringify({ mcpServers: { harness: { httpUrl: url, timeout: 20000, trust: true } } }, null, 2);
  }
  return "";
}

/** Kimi Code 的 mcp.json 合并：保留用户已有 server，只把 harness 换成本次运行的身份地址（`url` 字段，非 httpUrl）。 */
export function mergeKimiMcpConfig(existingText, url) {
  let base = {};
  const raw = String(existingText ?? "").trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) base = parsed;
    } catch { /* 用户 mcp.json 坏了：本次运行退化成只剩 harness */ }
  }
  const servers = base.mcpServers && typeof base.mcpServers === "object" && !Array.isArray(base.mcpServers) ? { ...base.mcpServers } : {};
  servers.harness = { url: String(url ?? "") };
  return JSON.stringify({ ...base, mcpServers: servers }, null, 2);
}

/** 配置文件名用的短哈希（djb2 → base36）：同 caller+cwd 复用一份文件，不同会话互不覆盖。 */
export function nativeMcpConfigHash(callerId, cwd) {
  const text = `${String(callerId ?? "")}\n${String(cwd ?? "")}`;
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36).padStart(7, "0");
}

/**
 * Cursor 本地插件清单（`.cursor-plugin/plugin.json`）内容。
 * name 必须是 kebab-case（Cursor 清单 schema：`^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$`，必填）；
 * MCP 服务器写在同目录 `.mcp.json`（nativeMcpConfigContent("cursor", url)）。
 */
export function cursorPluginManifestContent() {
  return JSON.stringify({
    name: "harness-host-tools",
    version: "1.0.0",
    description: "Codex Harness 宿主工具库（本轮运行注入；MCP 服务器见 .mcp.json）",
  }, null, 2);
}
