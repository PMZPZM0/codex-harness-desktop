/**
 * CLI 直跑「最终正文」来源（12-26 修复）：
 *   Claude stream-json / Codex --json 事件流里，user/tool_result 事件携带的是工具输出（目录列表、读到的文件……）。
 *   这些必须只进「工具卡」，⛔ 绝不能经 unwrapCliStdout 的泛化 pickText 混进助手最终正文
 *   （用户实测：一轮 97 次工具调用 ⇒ 11 万字工具输出糊在答复前面）。
 *   非结构化流（QwenPaw 最终 JSON 信封）仍要照旧剥信封。
 * ⛔ 跑编译产物 dist-electron/features/group-talk/04-cli.js（没有产物则跳过；npm run build 后再跑）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const compiled = join(process.cwd(), "dist-electron", "features", "group-talk", "04-cli.js");
const enabled = existsSync(compiled);

function loadCliDirect() {
  const require = createRequire(import.meta.url);
  const Module = require("node:module");
  const original = Module._load;
  const home = join(tmpdir(), "harness-cli-answer-stub");
  Module._load = function patched(request, parent, isMain) {
    if (request === "electron") {
      return {
        app: { getPath: () => home, isPackaged: false, getAppPath: () => process.cwd(), name: "p" },
        safeStorage: { isEncryptionAvailable: () => false },
      };
    }
    return original.call(this, request, parent, isMain);
  };
  try {
    return require(compiled);
  } finally {
    Module._load = original;
  }
}

function fakeCli(scriptPath) {
  return {
    id: "fake-cli",
    name: "Fake CLI",
    category: "coding",
    /* bin 不在内置模板表里 ⇒ 走兜底模板 `${bin} -p "{prompt}"`；脚本自己忽略参数、直接吐事件流。 */
    bin: `node "${String(scriptPath).replace(/\\/g, "/")}"`,
    installCmd: "",
    installCmdMac: "",
    docs: "",
    description: "",
    promptHint: "",
    enabled: true,
    permissionTier: "standard",
    authSource: "official",
    builtin: false,
    createdAt: 0,
  };
}

function runFixture(dir, name, content) {
  const script = join(dir, `${name}.cjs`);
  writeFileSync(script, content, "utf8");
  const { runTalkCliDirect } = loadCliDirect();
  const deltas = [];
  const tools = [];
  return runTalkCliDirect(fakeCli(script), "你好", {
    scopeId: "",
    cwd: dir,
    shellEnv: { HARNESS_INBOX_DIR: "", HARNESS_BRIDGE_URL: "" },
    onDelta: (text) => deltas.push(text),
    onTool: (signal) => tools.push(signal),
    timeoutMs: 30_000,
  }).then((result) => ({ result, deltas, tools }));
}

test("Claude stream-json：工具输出只进工具卡，最终正文只含 assistant 文本", { skip: !enabled, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-cli-answer-"));
  try {
    const toolDump = `Exit code 127\nReal PowerShell executable was not found ${"C:\\x\\pwsh.exe\n"}${"AGENTS.md\n".repeat(40)}`;
    const events = [
      { type: "system", subtype: "init", tools: [] },
      { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "PowerShell", input: { command: "ls" } }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: toolDump }] }] } },
      { type: "assistant", message: { content: [{ type: "text", text: "## 体检报告\n\n一切正常。" }] } },
      { type: "result", subtype: "success", result: "## 体检报告\n\n一切正常。" },
    ];
    const script = `process.stdout.write(${JSON.stringify(events.map((e) => JSON.stringify(e)).join("\n"))} + "\\n");\n`;
    const { result, deltas, tools } = await runFixture(dir, "claude-stream", script);
    assert.equal(result.ok, true);
    assert.ok(!result.text.includes("Exit code 127"), "工具报错/工具输出不得混进助手正文");
    assert.ok(!result.text.includes("AGENTS.md"), "工具读到的文件列表不得混进助手正文");
    assert.equal(result.text.trim(), "## 体检报告\n\n一切正常。");
    assert.equal(deltas.join("").trim(), result.text.trim(), "流式上屏与最终落盘正文同源");
    assert.ok(tools.some((t) => t.phase === "start" && t.name === "PowerShell"), "工具调用仍要采集进工具卡");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex --json：command_execution 输出不进正文，只取 agent_message；末行无换行也要解析", { skip: !enabled, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-cli-answer-"));
  try {
    const events = [
      { type: "thread.started", thread_id: "x" },
      { type: "item.started", item: { id: "c1", type: "command_execution", command: "ls" } },
      { type: "item.completed", item: { id: "c1", type: "command_execution", command: "ls", aggregated_output: "a.txt\nb.txt\n", exit_code: 0, status: "completed" } },
      { type: "item.completed", item: { id: "m1", type: "agent_message", text: "完成，共两个文件。" } },
      { type: "turn.completed" },
    ];
    /* 故意最后一行不带换行符：finish() 必须把残留行也喂给解析器。 */
    const script = `process.stdout.write(${JSON.stringify(events.map((e) => JSON.stringify(e)).join("\n"))});\n`;
    const { result, tools } = await runFixture(dir, "codex-json", script);
    assert.equal(result.ok, true);
    assert.equal(result.text.trim(), "完成，共两个文件。");
    assert.ok(!result.text.includes("a.txt"), "命令输出不得混进正文");
    assert.ok(tools.some((t) => t.phase === "start" && t.name === "Bash"), "命令执行仍要记成工具卡");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("非结构化流不回归：QwenPaw 最终 JSON 信封照旧剥出 response；失败信封给可读中文", { skip: !enabled, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-cli-answer-"));
  try {
    const okScript = `process.stdout.write(JSON.stringify({ status: "success", elapsed_seconds: 1.2, response: "QwenPaw 回答", usage: {} }));\n`;
    const okRun = await runFixture(dir, "qwen-ok", okScript);
    assert.equal(okRun.result.text.trim(), "QwenPaw 回答");

    const failScript = `process.stdout.write(JSON.stringify({ status: "error", error: "Request timed out.", elapsed_seconds: 3 }));\n`;
    const failRun = await runFixture(dir, "qwen-fail", failScript);
    assert.match(failRun.result.text, /执行失败/);
    assert.match(failRun.result.text, /Request timed out\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Hermes --format stream-json：text 是增量块（不插空行）、工具事件不混进正文、result.text 兜底", { skip: !enabled, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-cli-answer-"));
  try {
    /* 12-27 用户实测：默认文本模式把整个 TUI 转录（Query 回显整段提示词 + 思考 + 边框 + 页脚）和 followups 围栏混进答复；
       切 stream-json 后的事件形态（实测探针）：system/init、text 增量块、tool_use/tool_result(tool_call_id + is_error)、result.text。 */
    const events = [
      { type: "system", subtype: "init", model: "", session_id: "", timestamp: 1 },
      { type: "tool_use", name: "terminal", tool_call_id: "call_1", input: { command: "ls" }, timestamp: 2 },
      { type: "tool_result", name: "terminal", tool_call_id: "call_1", output: "{\"output\":\"秘密工具输出\"}", is_error: false, timestamp: 3 },
      { type: "text", text: "你好。", timestamp: 4 },
      { type: "text", text: "我是 Hermes", timestamp: 5 },
      { type: "text", text: "。", timestamp: 6 },
      { type: "result", session_id: "local-x", exit_code: 0, text: "你好。我是 Hermes。", tokens: {}, duration_ms: 10, timestamp: 7 },
    ];
    const script = `for (const line of ${JSON.stringify(events.map((e) => JSON.stringify(e)))}.join("\\n").split("\\n")) process.stdout.write(line + "\\n");\n`;
    const { result, deltas, tools } = await runFixture(dir, "hermes-stream", script);
    assert.equal(result.ok, true);
    assert.equal(result.text.trim(), "你好。我是 Hermes。", "增量块要原样拼接（⛔ 块间不能插空行）");
    assert.equal(deltas.join("").trim(), result.text.trim(), "流式上屏与最终落盘同一份正文");
    assert.ok(!result.text.includes("秘密工具输出"), "工具输出不得混进助手正文");
    assert.ok(tools.some((t) => t.phase === "start" && t.id === "call_1" && t.name === "terminal"), "Hermes tool_use 要进工具卡");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("纯文本答复里带 followups JSON 围栏（一行合法 JSON 数组）不得被当 NDJSON 事件流替换成数组首项", { skip: !enabled, timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-cli-answer-"));
  try {
    /* 12-27 用户实测：Hermes 默认文本模式答复里就有这段围栏，旧 unwrapCliStdout 逐行 tryJson 命中数组，
       把整条答复替换成了「列出当前目录内容」。 */
    const answer = "你好。我是 Hermes Agent，可以帮你处理事情。\n\n```\nfollowups\n[\"列出当前目录内容\", \"看看共享技能有哪些\"]\n```\n";
    const script = `process.stdout.write(${JSON.stringify(answer)});\n`;
    const { result, deltas } = await runFixture(dir, "plain-followups", script);
    assert.equal(result.text.trim(), answer.trim(), "纯文本答复要原样保留（含 followups 围栏）");
    assert.ok(result.text.includes("我是 Hermes Agent"));
    assert.ok(result.text.includes("列出当前目录内容"));
    assert.equal(deltas.join("").trim(), result.text.trim());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
