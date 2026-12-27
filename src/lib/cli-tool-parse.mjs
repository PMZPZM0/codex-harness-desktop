/**
 * CLI 输出里的「工具调用 / 结果」事件提取（12-26：让 CLI 会话与 Codex 引擎共享同一套回合状态机）。
 *
 * 三类来源各写一份会漂移 ⇒ 统一在这里认：
 *   · 结构化流（各 CLI 的 NDJSON 事件流）：Claude Code stream-json（tool_use / tool_result）、
 *     Codex CLI `--json`（item.started / item.completed，command_execution / mcp_tool_call / web_search …）、
 *     Gemini / Qwen Code（type=tool_use / tool_result）；
 *   · 解析结果原样喂给 runTalkCliDirect 的 onTool 回调（再由 cli-sessions.ts 落盘成回合过程项）。
 * ⛔ 认不出就返回空数组（不造假的工具记录）；纯函数、无 I/O、可离线单测。
 */

/** 截断文本，避免单个工具结果把会话记录撑爆。 */
function clip(value, max = 2000) {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max)}…（已截断）` : text;
}

/** 把各种「结果」字段统一成文本。 */
function resultTextOf(value) {
  if (value == null) return "";
  if (typeof value === "string") return clip(value);
  if (Array.isArray(value)) {
    return clip(value.map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object") {
        const obj = part;
        if (typeof obj.text === "string") return obj.text;
        if (typeof obj.content === "string") return obj.content;
        if (obj.type === "text" && typeof obj.text === "string") return obj.text;
      }
      try { return JSON.stringify(part); } catch { return ""; }
    }).filter(Boolean).join("\n"));
  }
  try { return clip(JSON.stringify(value)); } catch { return ""; }
}

function failState(value) {
  const state = String(value ?? "").toLowerCase();
  return /error|fail|denied|timeout|cancel|abort/.test(state) ? "error" : "success";
}

/**
 * 从一行解析出来的 JSON 事件里提取工具信号（0~多个）。
 * 返回 `{ phase, id?, name?, arguments?, delta?, state? }`：
 *   · phase = "start"（带 name / arguments）｜"result"（带 delta 结果文本）｜"result-end"（带 state）
 */
export function toolSignalsFromJson(parsed) {
  if (!parsed || typeof parsed !== "object") return [];
  if (Array.isArray(parsed)) return parsed.flatMap((entry) => toolSignalsFromJson(entry));
  const obj = parsed;

  /* ── Claude Code stream-json：assistant.content[].tool_use / user.content[].tool_result ── */
  if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
    const content = Array.isArray(obj.message.content) ? obj.message.content : [];
    const out = [];
    for (const part of content) {
      if (!part || part.type !== "tool_use") continue;
      const id = String(part.id ?? "");
      const name = String(part.name ?? "工具");
      let args = "";
      try { args = JSON.stringify(part.input ?? {}); } catch { args = ""; }
      out.push({ phase: "start", id, name, arguments: args });
    }
    return out;
  }
  if (obj.type === "user" && obj.message && typeof obj.message === "object") {
    const content = Array.isArray(obj.message.content) ? obj.message.content : [];
    const out = [];
    for (const part of content) {
      if (!part || part.type !== "tool_result") continue;
      const id = String(part.tool_use_id ?? "");
      const text = resultTextOf(part.content);
      if (text) out.push({ phase: "result", id, delta: text });
      out.push({ phase: "result-end", id, state: part.is_error ? "error" : "success" });
    }
    return out;
  }

  /* ── Codex CLI --json：item.started / item.updated / item.completed ── */
  if (/^item\.(started|updated|completed)$/.test(String(obj.type ?? "")) && obj.item && typeof obj.item === "object") {
    const item = obj.item;
    const kind = String(item.type ?? "");
    if (!["command_execution", "mcp_tool_call", "web_search", "file_change", "function_call"].includes(kind)) return [];
    const id = String(item.id ?? "");
    const name = kind === "command_execution"
      ? "Bash"
      : String(item.tool ?? item.name ?? kind);
    const argsObj = kind === "command_execution"
      ? { command: String(item.command ?? "") }
      : kind === "web_search"
        ? { query: String(item.query ?? "") }
        : (item.arguments ?? item.input ?? {});
    let args = "";
    try { args = JSON.stringify(argsObj ?? {}); } catch { args = ""; }
    const out = [];
    if (obj.type === "item.started") out.push({ phase: "start", id, name, arguments: args });
    if (obj.type === "item.completed") {
      const result = resultTextOf(item.aggregated_output ?? item.result ?? item.output ?? item.text ?? item.changes ?? "");
      if (result) out.push({ phase: "result", id, delta: result });
      const bad = item.status === "failed" || (kind === "command_execution" && Number(item.exit_code ?? 0) !== 0);
      out.push({ phase: "result-end", id, state: bad ? "error" : "success" });
    }
    return out;
  }

  /* ── Gemini CLI / Qwen Code / Hermes Agent JSON 事件：tool_use / tool_result ──
     Hermes（`--format stream-json`）的 id 字段叫 `tool_call_id`、失败标记是 `is_error: true`（12-27 实测）。 */
  if (obj.type === "tool_use") {
    const id = String(obj.tool_call_id ?? obj.tool_id ?? obj.id ?? "");
    const name = String(obj.tool_name ?? obj.name ?? "工具");
    let args = "";
    try { args = JSON.stringify(obj.parameters ?? obj.args ?? obj.input ?? {}); } catch { args = ""; }
    return [{ phase: "start", id, name, arguments: args }];
  }
  if (obj.type === "tool_result") {
    const id = String(obj.tool_call_id ?? obj.tool_id ?? obj.id ?? "");
    const out = [];
    const text = resultTextOf(obj.output ?? obj.result ?? obj.content ?? "");
    if (text) out.push({ phase: "result", id, delta: text });
    const bad = obj.is_error === true || failState(obj.status ?? obj.state ?? "") === "error";
    out.push({ phase: "result-end", id, state: bad ? "error" : "success" });
    return out;
  }
  return [];
}

/** 从提示词里的 `[本轮已引用技能]` 段取技能名（CLI 会话提示词自带这段；用于补全技能全文）。 */
export function parseReferencedSkillNames(text) {
  const source = String(text ?? "");
  const block = source.match(/\[本轮已引用技能\]\n([\s\S]*?)\n\[请按上述技能工作流执行\]/);
  if (!block) return [];
  const names = [];
  for (const line of block[1].split(/\r?\n/)) {
    const hit = /^-\s*([^：:\n]+?)(?:[：:]|$)/.exec(line.trim());
    if (hit && hit[1].trim()) names.push(hit[1].trim());
  }
  return [...new Set(names)];
}

/**
 * 结构化事件流的「助手正文」提取（12-26 修复：Claude / Codex 的 JSON 事件流只认正文事件，
 * 工具调用 / 工具结果 / 系统事件一律不当作正文，避免 pickText 泛化提取把工具输出混进回复流）。
 * 返回：
 *   · string  —— 这是已知的结构化事件（含空串 = 事件本身没有正文，如工具结果/系统事件）；
 *   · null    —— 不是已知结构化事件（调用方回落到通用 pickText，兼容 QwenPaw / OpenClaw 最终 JSON 信封）。
 */
export function structuredAnswerOf(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const type = String(parsed.type ?? "");
  /* Claude Code stream-json（--output-format stream-json --verbose）：
     system=初始化、user=tool_result、assistant=模型消息、result=最终汇总；只有 assistant 的 text 与 result.result 是正文。
     Hermes --format stream-json（12-27 实测）：system/init、text（**增量块**，见 isAnswerDeltaEvent）、
     tool_use/tool_result、result（最终汇总在 `text` 里、没有 `result` 字段）。 */
  if (type === "assistant" || type === "user" || type === "system" || type === "result" || type === "stream_event") {
    if (type === "assistant") {
      const content = Array.isArray(parsed.message?.content) ? parsed.message.content : [];
      return content
        .filter((part) => part && part.type === "text" && typeof part.text === "string")
        .map((part) => String(part.text))
        .join("");
    }
    if (type === "result") {
      if (typeof parsed.result === "string") return parsed.result;
      /* Hermes 的 result 事件把最终汇总放在 `text`（与 Claude 的 `result` 区分）。 */
      return typeof parsed.text === "string" ? parsed.text : "";
    }
    return "";
  }
  /* Hermes Agent：type=text 是正文的**增量块**（不是累计全文，也不是 QwenPaw 那种最终 JSON 信封）。 */
  if (type === "text" && typeof parsed.text === "string") return parsed.text;
  /* 工具事件（Hermes / Gemini / Qwen Code 的顶层 tool_use / tool_result）：**已知结构化事件、但没有正文**
     ⇒ 返回空串（进工具卡），⛔ 不能返回 null 让调用方回落 pickText 把 `output` 里的工具输出混进回复。 */
  if (type === "tool_use" || type === "tool_result") return "";
  /* Codex CLI --json：thread.* / turn.* / item.*；只有 item.completed 的 agent_message 是正文。 */
  if (/^(thread|turn|item)\./.test(type)) {
    if (type === "item.completed" && String(parsed.item?.type ?? "") === "agent_message") return String(parsed.item?.text ?? "");
    return "";
  }
  return null;
}

/**
 * 这一条结构化事件是不是「**增量**正文块」（而不是累计全文）——目前只有 Hermes Agent 的 `type:"text"`：
 * 调用方要直接拼到已上屏文本后面，⛔ 不能走「以已上屏文本为前缀才算后缀 / 否则补空行追加」的累计口径
 * （那样每个 token 块之间都会被塞进空行）。
 */
export function isAnswerDeltaEvent(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  return parsed.type === "text" && typeof parsed.text === "string";
}
