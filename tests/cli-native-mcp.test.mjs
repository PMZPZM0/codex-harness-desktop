import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyNativeMcpToTemplate,
  nativeMcpConfigContent,
  nativeMcpConfigHash,
  nativeMcpKindOf,
  nativeMcpSnippet,
} from "../src/lib/cli-native-mcp.mjs";

/* 12-26：CLI 原生 MCP 配置纯函数（claude --mcp-config / codex -c mcp_servers / gemini 系统设置）。 */
test("原生 MCP 注入判定：只认文档核实过的三种 CLI，其余回落垫片", () => {
  assert.equal(nativeMcpKindOf("claude"), "claude");
  assert.equal(nativeMcpKindOf("claude.cmd"), "claude");
  assert.equal(nativeMcpKindOf("codex"), "codex");
  assert.equal(nativeMcpKindOf("gemini"), "gemini");
  assert.equal(nativeMcpKindOf("GEMINI.EXE"), "gemini");
  assert.equal(nativeMcpKindOf("qwenpaw"), "");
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
