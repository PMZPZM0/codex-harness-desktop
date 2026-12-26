/** CLI 会话提示词预算（12-26）：Windows cmd 命令行上限 8191 字符，超长会以乱码报错秒退。 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CLI_SESSION_PROMPT_MAX_WIN,
  buildCliSessionPrompt,
} from "../src/lib/cli-session-prompt.mjs";
import { fillCliPromptTemplate, fitCliPromptForCommandLine } from "../src/lib/cli-command.mjs";

const claudeTemplate = 'claude -p "{prompt}" --permission-mode bypassPermissions --output-format stream-json --verbose'
  + ' --mcp-config "C:\\Users\\Administrator\\AppData\\Roaming\\Codex Harness Desktop\\cli-mcp\\claude-0g3io7e.json"'
  + ' --allowedTools "mcp__harness__*"';

test("真实事故复现：6132 字历史 + 5000 字共享上下文 + 追问约定，组装后命令不超 Windows 上限", () => {
  const history = [
    { role: "user", text: "哈喽" },
    { role: "assistant", text: "你好，我是 Claude Code CLI，可以帮你读代码、改文件、跑命令。" },
    { role: "user", text: "你是什么智能体" },
    { role: "assistant", text: "我是 Claude Code，由 Anthropic 提供的编码 CLI。".repeat(6) },
    { role: "user", text: "你可以派发任务给其他cli智能体吗" },
    { role: "assistant", text: "可以。我能够把任务派发给同一个应用内的其它 CLI 智能体，并汇总它们的产出。".repeat(90) },
  ];
  const shared = "【Codex Harness 共享库】\n" + "技能说明与宿主工具库上下文。".repeat(360);
  const followup = "如果本轮回答完毕，可在末尾附 ```followups 围栏给出下一步建议。".repeat(12);
  const prompt = buildCliSessionPrompt({
    messages: history,
    agentName: "Claude Code",
    currentText: "你可以派发任务给其他cli智能体吗",
    sharedContext: shared,
    followupBlock: followup,
    maxChars: CLI_SESSION_PROMPT_MAX_WIN,
  });
  assert.ok(prompt.length <= CLI_SESSION_PROMPT_MAX_WIN, `prompt 超预算：${prompt.length}`);
  assert.match(prompt, /你可以派发任务给其他cli智能体吗/, "当前用户消息必须保留");
  assert.match(prompt, /之前|此前对话记录|Claude Code：/, "至少保留最近对话（或截断后的最近一条）");
  assert.match(prompt, /…（历史已截断）/, "最近一条超长时截断保留而不是整段丢弃");
  assert.equal(prompt.includes("哈喽"), false, "旧历史在预算不足时让位给最近对话");
  /* 真实命令总长必须小于 cmd 的 8191 上限（留余量给引号/转义/环境差异）。 */
  const command = fillCliPromptTemplate(claudeTemplate, prompt);
  assert.ok(command.length < 8191, `命令总长 ${command.length} 超过 Windows cmd 上限`);
});

test("预算优先级：当前消息不丢；共享上下文占比受限；无历史时不出现空历史段", () => {
  const prompt = buildCliSessionPrompt({
    messages: [],
    agentName: "QwenPaw",
    currentText: "帮我看下这个报错",
    sharedContext: "共享库内容。".repeat(2000),
    followupBlock: "",
    maxChars: 6800,
  });
  assert.ok(prompt.length <= 6800);
  assert.match(prompt, /帮我看下这个报错/);
  assert.equal(prompt.includes("此前对话记录"), false, "没有历史时不输出空历史段");
  /* 共享上下文被限制在预算内（不能把整个 prompt 顶成只有共享库） */
  assert.ok(prompt.indexOf("帮我看下这个报错") > prompt.length / 2, "当前消息仍在末尾、没有被截掉");

  /* 短对话原样保留，不加截断标记 */
  const short = buildCliSessionPrompt({
    messages: [{ role: "user", text: "哈喽" }, { role: "assistant", text: "你好" }],
    agentName: "Claude Code",
    currentText: "继续",
    maxChars: 6800,
  });
  assert.match(short, /用户：哈喽/);
  assert.match(short, /Claude Code：你好/);
  assert.equal(short.includes("历史已截断"), false);

  /* 角色设定与追问约定超长也有上限，不能把其它段挤没 */
  const heavy = buildCliSessionPrompt({
    messages: [{ role: "user", text: "上一轮" }, { role: "assistant", text: "上一轮回复" }],
    agentName: "Claude Code",
    currentText: "当前问题",
    rolePrompt: "角色设定很长的内容。".repeat(500),
    roleLabel: "专家",
    sharedContext: "共享内容。".repeat(1000),
    followupBlock: "追问约定。".repeat(500),
    maxChars: 6800,
  });
  assert.ok(heavy.length <= 6800);
  assert.match(heavy, /当前问题/);
});

test("兜底：其它入口的提示词超长按模板骨架截断（post-fix 防回归）", () => {
  const longPrompt = "很长的任务说明。".repeat(3000);
  const fitted = fitCliPromptForCommandLine(claudeTemplate, longPrompt, 7800);
  assert.ok(fitted.length < longPrompt.length);
  assert.match(fitted, /…（提示词过长，已截断）$/);
  const command = fillCliPromptTemplate(claudeTemplate, fitted);
  assert.ok(command.length <= 7800, `兜底截断后命令长度 ${command.length}`);
  /* 短提示词原样返回 */
  assert.equal(fitCliPromptForCommandLine(claudeTemplate, "短任务", 7800), "短任务");
});
