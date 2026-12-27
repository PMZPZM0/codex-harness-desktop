/** CLI 派活权限档（11-07）：safe / standard / full 的模板追加规则（纯函数真值表）。 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCliPermissionTier,
  applyStructuredCliOutput,
  cliPermissionTierOf,
  cliPromptCommandFor,
  cliSupportsPermissionTier,
} from "../src/lib/cli-command.mjs";

test("权限档：缺省与脏值一律回落 standard", () => {
  assert.equal(cliPermissionTierOf(undefined), "standard");
  assert.equal(cliPermissionTierOf(""), "standard");
  assert.equal(cliPermissionTierOf("乱写"), "standard");
  assert.equal(cliPermissionTierOf("FULL"), "full");
});

test("权限档：六个核实过的 CLI 各自追加正确参数", () => {
  assert.equal(cliPromptCommandFor("claude", "standard"), 'claude -p "{prompt}" --permission-mode acceptEdits');
  assert.equal(cliPromptCommandFor("claude", "full"), 'claude -p "{prompt}" --permission-mode bypassPermissions');
  assert.equal(cliPromptCommandFor("codex", "standard"), 'codex exec --approve-for-me "{prompt}"');
  assert.equal(cliPromptCommandFor("codex", "safe"), 'codex exec --sandbox read-only "{prompt}"');
  /* 12-26：gemini 模板带 --skip-trust（官方 -p 非交互需显式跳过信任目录确认）；权限档追加在模板之后。 */
  assert.equal(cliPromptCommandFor("gemini", "full"), 'gemini -p "{prompt}" --skip-trust --approval-mode yolo');
  /* 12-26：qwen 模板带 --auth-type openai（避开中转的 Gemini 协议路径）；权限档追加在模板之后。 */
  assert.equal(cliPromptCommandFor("qwen", "standard"), 'qwen --prompt "{prompt}" --auth-type openai --approval-mode auto-edit');
  assert.equal(cliPromptCommandFor("qoder", "standard"), 'qoder -p "{prompt}" --permission-mode accept_edits');
  assert.equal(cliPromptCommandFor("codebuddy", "full"), 'codebuddy -p "{prompt}" --permission-mode bypassPermissions');
});

test("权限档：Codex 的参数必须插在提示词之前（放在后面会被当成提示词）", () => {
  for (const tier of ["safe", "standard", "full"]) {
    const command = cliPromptCommandFor("codex", tier);
    const head = command.split('"{prompt}"')[0].trim();
    assert.ok(head.startsWith("codex exec ") && head.length > "codex exec".length, tier);
  }
});

test("权限档：Kimi 2.5.2 的 --auto/--yolo 与 -p 互斥 ⇒ 不加参数", () => {
  assert.equal(cliPromptCommandFor("kimi", "standard"), 'kimi -p "{prompt}"');
  assert.equal(cliPromptCommandFor("kimi", "full"), 'kimi -p "{prompt}"');
  assert.equal(cliSupportsPermissionTier("kimi"), false);
});

test("权限档：没有核实过参数的 CLI 原样返回", () => {
  for (const bin of ["aider", "openclaw", "comatecli", "traecli", "iflow", "harness", "qwenpaw", "kimi"]) {
    assert.equal(cliPromptCommandFor(bin, "full"), cliPromptCommandFor(bin, "safe"), bin);
    assert.equal(cliSupportsPermissionTier(bin), false, bin);
  }
  assert.equal(cliSupportsPermissionTier("claude"), true);
});

test("权限档：幂等（重复应用不叠加）", () => {
  const once = applyCliPermissionTier('claude -p "{prompt}"', "standard");
  assert.equal(applyCliPermissionTier(once, "standard"), once);
  assert.equal(once, cliPromptCommandFor("claude", "standard"));
});

test("权限档：自定义 / 未知命令与无占位符文本不动", () => {
  assert.equal(applyCliPermissionTier('zcode -p "{prompt}"', "full"), 'zcode -p "{prompt}"');
  assert.equal(applyCliPermissionTier("echo hi", "full"), "echo hi");
  assert.equal(applyCliPermissionTier("", "full"), "");
});

test("结构化输出参数：Claude 加 stream-json+verbose、Codex --json 插在 exec 后、其它 CLI 原样", () => {
  const claude = applyStructuredCliOutput('claude -p "{prompt}" --permission-mode acceptEdits', "claude");
  assert.match(claude, /--output-format stream-json/);
  assert.match(claude, /--verbose\b/);
  /* 幂等：已经带了就不叠加 */
  assert.equal(applyStructuredCliOutput(claude, "claude"), claude);
  const codex = applyStructuredCliOutput('codex exec --approve-for-me "{prompt}"', "codex");
  assert.equal(codex, 'codex exec --json --approve-for-me "{prompt}"');
  assert.equal(codex.split('"{prompt}"')[0].includes("--json"), true, "--json 必须在提示词之前");
  assert.equal(applyStructuredCliOutput(codex, "codex"), codex);
  /* 其它 CLI 不改写（不猜开关） */
  assert.equal(applyStructuredCliOutput('kimi -p "{prompt}"', "kimi"), 'kimi -p "{prompt}"');
  assert.equal(applyStructuredCliOutput('qwen --prompt "{prompt}" --approval-mode auto-edit', "qwen"), 'qwen --prompt "{prompt}" --approval-mode auto-edit');
  /* Hermes：默认文本模式是 TUI 转录（Query 回显 + 边框 + 页脚），必须走 stream-json（12-27 实测）；幂等 */
  const hermes = applyStructuredCliOutput('hermes chat -q "{prompt}"', "hermes");
  assert.equal(hermes, 'hermes chat -q "{prompt}" --format stream-json');
  assert.equal(applyStructuredCliOutput(hermes, "hermes"), hermes);
});
