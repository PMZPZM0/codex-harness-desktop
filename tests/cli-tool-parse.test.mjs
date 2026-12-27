import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReferencedSkillNames, structuredAnswerOf, isAnswerDeltaEvent, toolSignalsFromJson } from "../src/lib/cli-tool-parse.mjs";

test("工具事件解析：Claude Code / Codex CLI / Gemini 三种事件流形态", () => {
  const claudeStart = toolSignalsFromJson({ type: "assistant", message: { content: [{ type: "text", text: "我来查" }, { type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls -la" } }] } });
  assert.deepEqual(claudeStart, [{ phase: "start", id: "tu1", name: "Bash", arguments: "{\"command\":\"ls -la\"}" }]);
  const claudeResult = toolSignalsFromJson({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: "a.txt" }], is_error: false }] } });
  assert.equal(claudeResult[0].phase, "result");
  assert.equal(claudeResult[0].delta, "a.txt");
  assert.equal(claudeResult[1].phase, "result-end");
  assert.equal(claudeResult[1].state, "success");
  const codexStart = toolSignalsFromJson({ type: "item.started", item: { id: "i1", type: "command_execution", command: "git status" } });
  assert.equal(codexStart[0].phase, "start");
  assert.equal(codexStart[0].name, "Bash");
  assert.match(codexStart[0].arguments, /git status/);
  const codexDone = toolSignalsFromJson({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "git status", aggregated_output: "clean", exit_code: 0 } });
  assert.deepEqual(codexDone.map((s) => s.phase), ["result", "result-end"]);
  assert.equal(codexDone[0].delta, "clean");
  assert.equal(codexDone[1].state, "success");
  const codexFail = toolSignalsFromJson({ type: "item.completed", item: { id: "i2", type: "command_execution", command: "false", exit_code: 1 } });
  assert.equal(codexFail.find((s) => s.phase === "result-end").state, "error");
  const geminiStart = toolSignalsFromJson({ type: "tool_use", tool_id: "g1", tool_name: "read_file", parameters: { path: "a.md" } });
  assert.deepEqual(geminiStart, [{ phase: "start", id: "g1", name: "read_file", arguments: "{\"path\":\"a.md\"}" }]);
  const geminiResult = toolSignalsFromJson({ type: "tool_result", tool_id: "g1", status: "error", output: "not found" });
  assert.equal(geminiResult[0].delta, "not found");
  assert.equal(geminiResult[1].state, "error");
  /* Hermes `--format stream-json`（12-27 实测）：顶层 tool_use / tool_result，id 字段叫 tool_call_id、失败标记 is_error */
  const hermesStart = toolSignalsFromJson({ type: "tool_use", name: "terminal", tool_call_id: "call_00_abc", input: { command: "echo hi" } });
  assert.deepEqual(hermesStart, [{ phase: "start", id: "call_00_abc", name: "terminal", arguments: "{\"command\":\"echo hi\"}" }]);
  const hermesDone = toolSignalsFromJson({ type: "tool_result", name: "terminal", tool_call_id: "call_00_abc", output: "{\"output\":\"\"}", is_error: true });
  assert.equal(hermesDone[0].phase, "result");
  assert.equal(hermesDone[0].id, "call_00_abc");
  assert.equal(hermesDone[1].phase, "result-end");
  assert.equal(hermesDone[1].state, "error", "is_error=true 必须判错误");
  /* 非工具事件 / 脏数据一律不造工具记录 */
  assert.deepEqual(toolSignalsFromJson({ type: "message", content: "hi" }), []);
  assert.deepEqual(toolSignalsFromJson(null), []);
  assert.deepEqual(toolSignalsFromJson({ type: "item.completed", item: { id: "x", type: "agent_message", text: "hi" } }), []);
});

test("引用技能名解析：从 [本轮已引用技能] 段取名字（用于补全 SKILL.md 全文）", () => {
  const text = "帮我写文档\n\n[本轮已引用技能]\n- pdf-tools：处理 PDF 的工具\n- frontend-ui-design：界面设计\n[请按上述技能工作流执行]\n";
  assert.deepEqual(parseReferencedSkillNames(text), ["pdf-tools", "frontend-ui-design"]);
  assert.deepEqual(parseReferencedSkillNames("没有引用"), []);
});

test("结构化事件正文提取：Claude stream-json / Codex --json 只认正文事件（工具结果不混入）", () => {
  /* Claude：assistant 的 text 片段才进正文；tool_use 片段忽略；user 的 tool_result 不当作正文。 */
  assert.equal(structuredAnswerOf({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: {} }, { type: "text", text: "我来查一下" }] },
  }), "我来查一下");
  assert.equal(structuredAnswerOf({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "命令输出：秘密" }] },
  }), "", "工具结果不得进入助手正文流");
  assert.equal(structuredAnswerOf({ type: "system", subtype: "init", tools: [] }), "");
  assert.equal(structuredAnswerOf({ type: "result", subtype: "success", result: "最终回答" }), "最终回答");
  /* Codex --json：只有 item.completed 的 agent_message 是正文；命令/搜索工具结果不是。 */
  assert.equal(structuredAnswerOf({ type: "item.completed", item: { id: "a1", type: "agent_message", text: "已处理完" } }), "已处理完");
  assert.equal(structuredAnswerOf({ type: "item.completed", item: { id: "c1", type: "command_execution", aggregated_output: "输出" } }), "");
  assert.equal(structuredAnswerOf({ type: "item.started", item: { id: "c1", type: "command_execution", command: "ls" } }), "");
  assert.equal(structuredAnswerOf({ type: "turn.completed" }), "");
  /* 非结构化事件返回 null ⇒ 调用方回落 pickText（兼容 QwenPaw / OpenClaw 最终 JSON 信封）。 */
  assert.equal(structuredAnswerOf({ status: "success", response: "QwenPaw 回答" }), null);
  assert.equal(structuredAnswerOf(null), null);
  assert.equal(structuredAnswerOf([1, 2]), null);
});

test("Hermes stream-json 正文提取：text 是增量块、result.text 是最终汇总、工具事件不混进正文", () => {
  /* 12-27 实测：type:text 是增量块（逐 token），result 的最终汇总在 text 字段（没有 Claude 的 result 字段） */
  assert.equal(structuredAnswerOf({ type: "text", text: "你好！", timestamp: 1 }), "你好！");
  assert.equal(isAnswerDeltaEvent({ type: "text", text: "你好！" }), true);
  assert.equal(isAnswerDeltaEvent({ type: "result", text: "你好！" }), false);
  assert.equal(isAnswerDeltaEvent({ type: "assistant", message: { content: [] } }), false);
  assert.equal(structuredAnswerOf({ type: "result", session_id: "s", exit_code: 0, text: "你好！我是 Hermes。", tokens: {} }), "你好！我是 Hermes。");
  /* Claude 的 result.result 口径不受影响 */
  assert.equal(structuredAnswerOf({ type: "result", subtype: "success", result: "Claude 答案" }), "Claude 答案");
  assert.equal(structuredAnswerOf({ type: "system", subtype: "init", model: "", session_id: "" }), "");
  /* 工具事件是已知结构化事件但没有正文（返回空串，⛔ 不能返回 null 让 pickText 把 output 当正文） */
  assert.equal(structuredAnswerOf({ type: "tool_use", name: "terminal", tool_call_id: "c1", input: { command: "ls" } }), "");
  assert.equal(structuredAnswerOf({ type: "tool_result", name: "terminal", tool_call_id: "c1", output: "目录列表秘密内容", is_error: false }), "");
});
