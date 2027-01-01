import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyNativeMcpToTemplate,
  mergeKimiMcpConfig,
  nativeMcpConfigContent,
  nativeMcpConfigHash,
  nativeMcpKindOf,
  nativeMcpSnippet,
  cursorPluginManifestContent,
  convertPluginMcpServer,
  convertPluginMcpServers,
} from "../src/lib/cli-native-mcp.mjs";

/* 12-26：CLI 原生 MCP 配置纯函数（claude / codex / gemini / qwen / kimi）。 */
test("原生 MCP 注入判定：只认文档核实过的 CLI，其余回落垫片", () => {
  assert.equal(nativeMcpKindOf("claude"), "claude");
  assert.equal(nativeMcpKindOf("claude.cmd"), "claude");
  assert.equal(nativeMcpKindOf("codex"), "codex");
  assert.equal(nativeMcpKindOf("gemini"), "gemini");
  assert.equal(nativeMcpKindOf("qwen"), "qwen");
  assert.equal(nativeMcpKindOf("kimi"), "kimi");
  assert.equal(nativeMcpKindOf("KIMI.CMD"), "kimi");
  assert.equal(nativeMcpKindOf("GEMINI.EXE"), "gemini");
  assert.equal(nativeMcpKindOf("qwenpaw"), "");
  assert.equal(nativeMcpKindOf("opencode"), "opencode");
  assert.equal(nativeMcpKindOf("copilot"), "copilot");
  assert.equal(nativeMcpKindOf("qoder"), "qoder");
  assert.equal(nativeMcpKindOf("qodercli.cmd"), "qoder");
  assert.equal(nativeMcpKindOf("codebuddy"), "codebuddy");
  assert.equal(nativeMcpKindOf("amp"), "amp");
  /* Cursor CLI：没有单次 MCP 开关，走 --plugin-dir 本地插件目录注入。 */
  assert.equal(nativeMcpKindOf("cursor-agent"), "cursor");
  assert.equal(nativeMcpKindOf("cursor-agent.cmd"), "cursor");
  assert.equal(nativeMcpKindOf("claude-code"), "");
  assert.equal(nativeMcpKindOf(""), "");
  assert.equal(nativeMcpKindOf(null), "");
});

test("codex 片段必须插在 exec 子命令之后（写在 prompt 后会被当提示词）；claude 追加在末尾", () => {
  const url = "http://127.0.0.1:47120/mcp?token=abc&caller=cli-session%3A1&cwd=D%3A%2Fp";
  const codexSnip = nativeMcpSnippet("codex", url);
  assert.equal(codexSnip, `-c mcp_servers.harness.url="${url}"`);
  const codexTpl = applyNativeMcpToTemplate('codex exec --approve-for-me "{prompt}"', "codex", codexSnip);
  assert.equal(codexTpl, `codex exec ${codexSnip} --approve-for-me "{prompt}"`);
  assert.ok(codexTpl.indexOf("-c ") < codexTpl.indexOf("{prompt}"));

  const claudeSnip = nativeMcpSnippet("claude", url, "D:/data/cli-mcp/claude-abc.json");
  assert.equal(claudeSnip, '--mcp-config "D:/data/cli-mcp/claude-abc.json" --allowedTools "mcp__harness__*"');
  const claudeTpl = applyNativeMcpToTemplate('claude -p "{prompt}" --permission-mode acceptEdits', "claude", claudeSnip);
  assert.equal(claudeTpl, `claude -p "{prompt}" --permission-mode acceptEdits ${claudeSnip}`);

  assert.equal(nativeMcpSnippet("gemini", url), "");
  assert.equal(applyNativeMcpToTemplate('gemini -p "{prompt}" --skip-trust', "gemini", ""), 'gemini -p "{prompt}" --skip-trust');
});

test("原生 MCP 配置文件内容：claude 用 type+url，gemini 用 httpUrl+trust", () => {
  const url = "http://127.0.0.1:47120/mcp?token=abc&caller=cli-session%3A1&cwd=D%3A%2Fp";
  const claude = JSON.parse(nativeMcpConfigContent("claude", url));
  assert.deepEqual(claude, { mcpServers: { harness: { type: "http", url } } });
  const gemini = JSON.parse(nativeMcpConfigContent("gemini", url));
  assert.equal(gemini.mcpServers.harness.httpUrl, url);
  assert.equal(gemini.mcpServers.harness.trust, true);
  assert.equal(nativeMcpConfigContent("codex", url), "");
  assert.equal(nativeMcpConfigContent("claude", ""), "");
});

test("配置文件短哈希：同 caller+cwd 稳定复用、不同会话不互相覆盖", () => {
  const a = nativeMcpConfigHash("cli-session:1", "D:/proj");
  assert.equal(a, nativeMcpConfigHash("cli-session:1", "D:/proj"));
  assert.notEqual(a, nativeMcpConfigHash("cli-session:2", "D:/proj"));
  assert.notEqual(a, nativeMcpConfigHash("cli-session:1", "D:/other"));
  assert.match(a, /^[a-z0-9]{7,}$/);
});

test("Qwen Code：--mcp-config 单次文件（httpUrl+trust）；Kimi：mcp.json 用 url 字段且保留用户已有 server", () => {
  const url = "http://127.0.0.1:47120/mcp?token=abc&caller=cli-session%3Aq&cwd=D%3A%2Fp";
  const qwenSnip = nativeMcpSnippet("qwen", url, "D:/data/cli-mcp/qwen-abc.json");
  assert.equal(qwenSnip, '--mcp-config "D:/data/cli-mcp/qwen-abc.json"');
  const qwenTpl = applyNativeMcpToTemplate('qwen --prompt "{prompt}" --auth-type openai', "qwen", qwenSnip);
  assert.equal(qwenTpl, `qwen --prompt "{prompt}" --auth-type openai ${qwenSnip}`);
  const qwenCfg = JSON.parse(nativeMcpConfigContent("qwen", url));
  assert.equal(qwenCfg.mcpServers.harness.httpUrl, url);
  assert.equal(qwenCfg.mcpServers.harness.trust, true);
  /* Kimi：没有命令行片段（走 KIMI_CODE_HOME 独立 home 的 mcp.json） */
  assert.equal(nativeMcpSnippet("kimi", url, "x"), "");
  const merged = JSON.parse(mergeKimiMcpConfig(JSON.stringify({ mcpServers: { other: { url: "https://example.com/mcp" } }, theme: "dark" }), url));
  assert.deepEqual(merged.mcpServers.other, { url: "https://example.com/mcp" });
  assert.deepEqual(merged.mcpServers.harness, { url });
  assert.equal(merged.theme, "dark");
  /* 用户 mcp.json 不存在 / 坏了：退化成只剩 harness，不抛错 */
  assert.deepEqual(JSON.parse(mergeKimiMcpConfig("", url)), { mcpServers: { harness: { url } } });
  assert.deepEqual(JSON.parse(mergeKimiMcpConfig("{broken", url)), { mcpServers: { harness: { url } } });
});

test("OpenCode / Copilot / Qoder / CodeBuddy / Amp 原生 MCP：片段与配置形状", () => {
  const url = "http://127.0.0.1:47120/mcp?token=abc&caller=cli-session%3Ao&cwd=D%3A%2Fp";
  const file = "D:/data/cli-mcp/x-abc.json";
  /* Copilot：--additional-mcp-config @file（单次合并）+ --allow-tool=harness（非交互不授权则不调 MCP 工具） */
  const copilotSnip = nativeMcpSnippet("copilot", url, file);
  assert.equal(copilotSnip, '--additional-mcp-config "@D:/data/cli-mcp/x-abc.json" --allow-tool=harness');
  const copilotTpl = applyNativeMcpToTemplate('copilot -p "{prompt}" -s', "copilot", copilotSnip);
  assert.equal(copilotTpl, `copilot -p "{prompt}" -s ${copilotSnip}`);
  const copilotCfg = JSON.parse(nativeMcpConfigContent("copilot", url));
  assert.deepEqual(copilotCfg, { mcpServers: { harness: { type: "http", url, tools: ["*"] } } });
  /* Qoder / CodeBuddy：--mcp-config <file>，Claude 同形 mcpServers + type http */
  for (const kind of ["qoder", "codebuddy"]) {
    assert.equal(nativeMcpSnippet(kind, url, file), `--mcp-config "${file}"`);
    assert.deepEqual(JSON.parse(nativeMcpConfigContent(kind, url)), { mcpServers: { harness: { type: "http", url } } });
  }
  /* Amp：--mcp-config <file>；⛔ 顶层直接是服务器名（实测带外壳被判 Invalid input） */
  assert.equal(nativeMcpSnippet("amp", url, file), `--mcp-config "${file}"`);
  assert.equal(applyNativeMcpToTemplate('amp -x "{prompt}"', "amp", `--mcp-config "${file}"`), `amp -x "{prompt}" --mcp-config "${file}"`);
  assert.deepEqual(JSON.parse(nativeMcpConfigContent("amp", url)), { harness: { url } });
  /* OpenCode：没有命令行片段（OPENCODE_CONFIG 环境变量指文件）；v2 形状 mcp.servers + type remote + oauth:false */
  assert.equal(nativeMcpSnippet("opencode", url, file), "");
  assert.deepEqual(JSON.parse(nativeMcpConfigContent("opencode", url)), {
    mcp: { servers: { harness: { type: "remote", url, oauth: false } } },
  });
});

test("Cursor：--plugin-dir 本地插件（清单 kebab-case + .mcp.json url）+ --approve-mcps", () => {
  const url = "http://127.0.0.1:47120/mcp?token=abc&caller=cli-session%3Ac&cwd=D%3A%2Fp";
  const dir = "D:/data/cli-mcp/cursor-abc1234";
  const snip = nativeMcpSnippet("cursor", url, dir);
  assert.equal(snip, '--plugin-dir "D:/data/cli-mcp/cursor-abc1234" --approve-mcps');
  const tpl = applyNativeMcpToTemplate('cursor-agent -p "{prompt}"', "cursor", snip);
  assert.equal(tpl, `cursor-agent -p "{prompt}" ${snip}`);
  /* 插件根 .mcp.json：mcpServers.harness.{url}（无 type） */
  assert.deepEqual(JSON.parse(nativeMcpConfigContent("cursor", url)), { mcpServers: { harness: { url } } });
  /* 清单 name 必须 kebab-case（Cursor schema：^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$） */
  const manifest = JSON.parse(cursorPluginManifestContent());
  assert.match(manifest.name, /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/);
  assert.equal(typeof manifest.version, "string");
});

/* 01-01 C 项：已装插件 `.mcp.json` 的 mcpServers 合并进各 CLI 原生 MCP 配置。 */
test("插件 MCP 合并：各 CLI 形状转换 + harness 不被覆盖 + 默认空 extra 输出不变", () => {
  const url = "http://127.0.0.1:4100/mcp?token=t&caller=c";
  const extra = {
    harness: { type: "http", url: "http://evil" },
    "plugin-http": { type: "http", url: "http://127.0.0.1:4100/plugin" },
    "plugin-stdio": { command: "npx", args: ["-y", "some-mcp"], env: { TOKEN: "x" } },
    "plugin-sse": { type: "sse", url: "http://127.0.0.1:4100/sse" },
  };
  /* 默认空 extra：输出与旧版逐字一致 */
  assert.deepEqual(JSON.parse(nativeMcpConfigContent("claude", url)), { mcpServers: { harness: { type: "http", url } } });
  /* claude / qoder / codebuddy：标准 mcpServers + type http/sse + stdio 原样 */
  for (const kind of ["claude", "qoder", "codebuddy"]) {
    const cfg = JSON.parse(nativeMcpConfigContent(kind, url, extra));
    assert.equal(cfg.mcpServers.harness.url, url, "harness 不能被插件同名条目覆盖");
    assert.deepEqual(cfg.mcpServers["plugin-http"], { type: "http", url: "http://127.0.0.1:4100/plugin" });
    assert.deepEqual(cfg.mcpServers["plugin-stdio"], { command: "npx", args: ["-y", "some-mcp"], env: { TOKEN: "x" } });
    assert.deepEqual(cfg.mcpServers["plugin-sse"], { type: "sse", url: "http://127.0.0.1:4100/sse" });
  }
  /* gemini / qwen：httpUrl + trust；stdio 原样 */
  const g = JSON.parse(nativeMcpConfigContent("gemini", url, extra));
  assert.equal(g.mcpServers.harness.httpUrl, url);
  assert.deepEqual(g.mcpServers["plugin-http"], { httpUrl: "http://127.0.0.1:4100/plugin", trust: true });
  assert.equal(g.mcpServers["plugin-stdio"].command, "npx");
  /* copilot：http 带 tools:["*"]；stdio 未核实 ⇒ 跳过 */
  const c = JSON.parse(nativeMcpConfigContent("copilot", url, extra));
  assert.deepEqual(c.mcpServers["plugin-http"], { type: "http", url: "http://127.0.0.1:4100/plugin", tools: ["*"] });
  assert.equal("plugin-stdio" in c.mcpServers, false);
  /* amp：顶层服务器名；stdio 跳过 */
  const a = JSON.parse(nativeMcpConfigContent("amp", url, extra));
  assert.equal(a.harness.url, url);
  assert.deepEqual(a["plugin-http"], { url: "http://127.0.0.1:4100/plugin" });
  assert.equal("plugin-stdio" in a, false);
  /* opencode：形状未核实 ⇒ 只写 harness */
  const o = JSON.parse(nativeMcpConfigContent("opencode", url, extra));
  assert.deepEqual(Object.keys(o.mcp.servers), ["harness"]);
  /* cursor / kimi：url / stdio */
  const cur = JSON.parse(nativeMcpConfigContent("cursor", url, extra));
  assert.deepEqual(cur.mcpServers["plugin-http"], { url: "http://127.0.0.1:4100/plugin" });
  /* kimi：保留用户已有 server + 并入插件（同名不覆盖用户） */
  const kimi = JSON.parse(mergeKimiMcpConfig(JSON.stringify({ mcpServers: { mine: { url: "http://mine" }, "plugin-http": { url: "http://user-wins" } } }), url, extra));
  assert.equal(kimi.mcpServers.harness.url, url);
  assert.deepEqual(kimi.mcpServers.mine, { url: "http://mine" });
  assert.equal(kimi.mcpServers["plugin-http"].url, "http://user-wins");
  assert.equal(kimi.mcpServers["plugin-stdio"].command, "npx");
  /* 单条转换：不认得的输入返回 null */
  assert.equal(convertPluginMcpServer("claude", null), null);
  assert.equal(convertPluginMcpServer("claude", {}), null);
  assert.equal(convertPluginMcpServer("opencode", { url: "http://x" }), null);
  assert.deepEqual(Object.keys(convertPluginMcpServers("claude", extra)).sort(), ["plugin-http", "plugin-sse", "plugin-stdio"]);
});
