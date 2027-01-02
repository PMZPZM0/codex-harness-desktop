import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cliUsageOfEvent, finalizeCliUsage, mergeCliUsage } from "../src/lib/cli-usage.mjs";

/* 01-01：CLI 智能体会话的「上下文容量」徽标一直显示 0.0万/—%（没接线）——
   解析层把各 CLI 事件流 / 最终 JSON 信封的 usage 归成引擎 tokenUsage 同口径快照。 */

test("Claude Code stream-json：assistant.message.usage 逐次更新 last（Anthropic 口径 input 不含缓存），result.modelUsage 给窗口", () => {
  const assistant1 = {
    type: "assistant",
    message: { id: "msg_1", model: "claude-sonnet-4-5", usage: { input_tokens: 10, cache_creation_input_tokens: 900, cache_read_input_tokens: 3000, output_tokens: 50 } },
  };
  const assistant2 = {
    type: "assistant",
    message: { id: "msg_2", model: "claude-sonnet-4-5", usage: { input_tokens: 4, cache_creation_input_tokens: 200, cache_read_input_tokens: 5200, output_tokens: 120 } },
  };
  const result = {
    type: "result",
    subtype: "success",
    is_error: false,
    result: "好了",
    total_cost_usd: 0.01,
    usage: { input_tokens: 14, cache_creation_input_tokens: 1100, cache_read_input_tokens: 8200, output_tokens: 170 },
    modelUsage: { "claude-sonnet-4-5": { inputTokens: 14, outputTokens: 170, cacheReadInputTokens: 8200, cacheCreationInputTokens: 1100, contextWindow: 200000 } },
  };
  let snap = null;
  snap = mergeCliUsage(snap, cliUsageOfEvent(assistant1));
  assert.deepEqual(snap.last, { inputTokens: 3910, cachedInputTokens: 3000, outputTokens: 50, totalTokens: 3960 });
  snap = mergeCliUsage(snap, cliUsageOfEvent(assistant2));
  assert.deepEqual(snap.last, { inputTokens: 5404, cachedInputTokens: 5200, outputTokens: 120, totalTokens: 5524 });
  snap = mergeCliUsage(snap, cliUsageOfEvent(result));
  assert.equal(snap.modelContextWindow, 200000);
  /* ⛔ result.usage 是回合累计（14+1100+8200），不能顶掉 last（当前上下文规模）；只进 total */
  assert.deepEqual(snap.last, { inputTokens: 5404, cachedInputTokens: 5200, outputTokens: 120, totalTokens: 5524 });
  assert.deepEqual(snap.total, { inputTokens: 9314, cachedInputTokens: 8200, outputTokens: 170, totalTokens: 9484 });
  assert.equal(snap.estimated, undefined);
  /* 没有 modelUsage 的旧 result：usage 也只当 total，不冒充单次 last */
  const oldResult = { type: "result", subtype: "success", result: "好了", usage: { input_tokens: 14, cache_read_input_tokens: 8200, output_tokens: 170 } };
  assert.deepEqual(cliUsageOfEvent(oldResult), { total: { inputTokens: 8214, cachedInputTokens: 8200, outputTokens: 170, totalTokens: 8384 } });
  /* finalize：有单次 last 就精确用 last（无 estimated） */
  const fin = finalizeCliUsage({ last: snap.last, total: snap.total, modelContextWindow: 200000 });
  assert.equal(fin.last.totalTokens, 5524);
  assert.equal(fin.estimated, undefined);
  assert.equal(fin.modelContextWindow, 200000);
});

test("真实 Claude Code 2.1.358 留样形状（网关代理下 assistant.usage 全零）：result.usage 累计估算兜底 + modelUsage.contextWindow", () => {
  /* 01-01 18:04 用户机器留样：assistant 事件 message.usage = {input_tokens:0,output_tokens:0}（全零）；result 事件有累计 usage 与 modelUsage */
  const zeroAssistant = { type: "assistant", message: { id: "msg_x", role: "assistant", model: "gpt-6.3-astra", usage: { input_tokens: 0, output_tokens: 0 }, context_management: null } };
  assert.equal(cliUsageOfEvent(zeroAssistant), null);
  const result = {
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: 11,
    total_cost_usd: 0.348392,
    result: "完成",
    usage: { input_tokens: 82878, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 844 },
    modelUsage: { "gpt-6.3-astra": { inputTokens: 82878, outputTokens: 844, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, contextWindow: 1000000, maxOutputTokens: 32000 } },
  };
  let acc = null;
  acc = mergeCliUsage(acc, cliUsageOfEvent(zeroAssistant));
  assert.equal(acc, null);
  acc = mergeCliUsage(acc, cliUsageOfEvent(result));
  assert.deepEqual(acc, {
    modelContextWindow: 1000000,
    total: { inputTokens: 82878, cachedInputTokens: 0, outputTokens: 844, totalTokens: 83722 },
  });
  const snap = finalizeCliUsage(acc);
  assert.equal(snap.modelContextWindow, 1000000);
  assert.deepEqual(snap.last, { inputTokens: 82878, cachedInputTokens: 0, outputTokens: 844, totalTokens: 83722 });
  assert.equal(snap.estimated, true, "无单次上下文时按本轮累计估算并标 estimated");
  assert.deepEqual(snap.total, snap.last);
  assert.equal(Math.round((snap.last.totalTokens / snap.modelContextWindow) * 10000) / 100, 8.37);
  /* 只有窗口没有用量（老版本/无 usage）⇒ finalize 返回 null（不造 0），但 merge 必须保住窗口片段 */
  assert.deepEqual(mergeCliUsage(null, { modelContextWindow: 1000000 }), { modelContextWindow: 1000000 });
  assert.equal(finalizeCliUsage({ modelContextWindow: 1000000 }), null);
});

test("Codex CLI --json：turn.completed.usage（OpenAI 口径 input_tokens 已含 cached_input_tokens）", () => {
  const u = cliUsageOfEvent({ type: "turn.completed", usage: { input_tokens: 5000, cached_input_tokens: 4000, output_tokens: 120 } });
  assert.deepEqual(u, { last: { inputTokens: 5000, cachedInputTokens: 4000, outputTokens: 120, totalTokens: 5120 } });
  assert.equal(cliUsageOfEvent({ type: "turn.started" }), null);
});

test("Hermes Agent stream-json：result.tokens（input / output / total / cache_read）", () => {
  const u = cliUsageOfEvent({ type: "result", session_id: "s1", exit_code: 0, text: "你好", tokens: { input: 3000, output: 50, total: 3050, cache_read: 2000, cache_write: 0 } });
  assert.deepEqual(u, { last: { inputTokens: 3000, cachedInputTokens: 2000, outputTokens: 50, totalTokens: 3050 } });
  /* 失败回执全零 ⇒ 不写 0 覆盖上一次真实用量 */
  assert.equal(cliUsageOfEvent({ type: "result", exit_code: 1, text: "", tokens: { input: 0, output: 0, total: 0, cache_read: 0, cache_write: 0 } }), null);
});

test("最终 JSON 信封（QwenPaw / OpenClaw 等）：顶层 usage 通用字段名（含嵌套 cached_tokens 与 Anthropic 字段）", () => {
  const openai = cliUsageOfEvent({ status: "success", response: "好", usage: { prompt_tokens: 1200, completion_tokens: 30, total_tokens: 1230, prompt_tokens_details: { cached_tokens: 1000 } } });
  assert.deepEqual(openai, { last: { inputTokens: 1200, cachedInputTokens: 1000, outputTokens: 30, totalTokens: 1230 } });
  const anthropic = cliUsageOfEvent({ usage: { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 100, output_tokens: 5 } });
  assert.deepEqual(anthropic, { last: { inputTokens: 1010, cachedInputTokens: 900, outputTokens: 5, totalTokens: 1015 } });
  const gemini = cliUsageOfEvent({ type: "result", stats: { input_tokens: 800, output_tokens: 20, total_tokens: 820 } });
  assert.deepEqual(gemini, { last: { inputTokens: 800, cachedInputTokens: 0, outputTokens: 20, totalTokens: 820 } });
  /* assistant 事件没带 message.usage、usage 挂顶层（形状变体）也能认 */
  const topUsage = cliUsageOfEvent({ type: "assistant", usage: { input_tokens: 100, output_tokens: 5 } });
  assert.deepEqual(topUsage, { last: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 5, totalTokens: 105 } });
  assert.equal(cliUsageOfEvent({ type: "system", subtype: "init" }), null);
  assert.equal(cliUsageOfEvent(null), null);
  assert.equal(cliUsageOfEvent("plain text"), null);
});

test("mergeCliUsage：空 / 非法片段的容错（不改入参）", () => {
  const base = { modelContextWindow: 128000, last: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1, totalTokens: 11 } };
  const frozen = JSON.stringify(base);
  assert.equal(mergeCliUsage(null, null), null);
  assert.equal(mergeCliUsage(base, { modelContextWindow: 200000 }).modelContextWindow, 200000);
  assert.deepEqual(mergeCliUsage(base, { last: { inputTokens: 20, cachedInputTokens: 5, outputTokens: 2, totalTokens: 22 } }).last, { inputTokens: 20, cachedInputTokens: 5, outputTokens: 2, totalTokens: 22 });
  assert.equal(JSON.stringify(base), frozen);
});

test("接线：CLI 输出解析 → 主进程落盘 + finished 广播 → 渲染层按会话快照喂上下文徽标；CLI 会话不显引擎压缩按钮", () => {
  const cliRun = fs.readFileSync("electron/features/group-talk/04-cli.ts", "utf8");
  assert.match(cliRun, /import \{ cliUsageOfEvent, finalizeCliUsage, mergeCliUsage, type CliUsageAccumulator, type CliUsageSnapshot \} from "\.\.\/\.\.\/\.\.\/src\/lib\/cli-usage\.mjs"/);
  assert.match(cliRun, /const usage = finalizeCliUsage\(usageSnap\);/);
  assert.match(cliRun, /feedUsage\(parsed\);\s*\n\s*\/\* 12-26：先认工具事件/);
  assert.match(cliRun, /if \(!usageSnap\) feedUsage\(tryJson\(stripAnsi\(out\)\.trim\(\)\)\)/);
  assert.match(cliRun, /\.\.\.\(usage \? \{ usage \} : \{\}\) \}\);/);
  /* 01-01：用量没认出来时留样（每 CLI 一个文件），供对着真实事件形状修解析器 */
  assert.match(cliRun, /if \(!usage && out\.trim\(\)\) \{[\s\S]{0,600}cli-usage-miss-\$\{tag\}\.log/);

  const sessions = fs.readFileSync("electron/cli-sessions.ts", "utf8");
  assert.match(sessions, /tokenUsage\?: CliUsageSnapshot;/);
  assert.match(sessions, /const tokenUsage = res\.usage && res\.usage\.last \? res\.usage : null;/);
  assert.match(sessions, /\.\.\.\(tokenUsage \? \{ tokenUsage \} : \{\}\) \},\s*\n\s*\);/);
  assert.match(sessions, /phase: "finished"[^\n]*\.\.\.\(tokenUsage \? \{ tokenUsage \} : \{\}\) \}\);/);
  assert.match(sessions, /\.\.\.\(tokenUsage \? \{ tokenUsage \} : \{\}\), \.\.\.\(ok \? \{\} : \{ error: finalText \}\) \};/);

  const store = fs.readFileSync("src/lib/cli-session-store.mjs", "utf8");
  assert.match(store, /tokenUsage: null \};/);
  assert.match(store, /const nextUsage = normalizeCliTokenUsage\(event\.tokenUsage\);/);
  assert.match(store, /const savedUsage = normalizeCliTokenUsage\(record\.tokenUsage\);/);
  assert.match(store, /const usageNow = normalizeCliTokenUsage\(res\?\.tokenUsage\);/);
  /* 01-01 三版：estimated / total 要原样穿过 store 归一（不然弹层标不出「本轮累计估算」） */
  assert.match(store, /raw\.estimated === true \? \{ estimated: true \}/);
  assert.match(store, /const totalRaw = raw\.total && typeof raw\.total === "object"/);

  const part03 = fs.readFileSync("src/features/app-state/parts/part03/04-project-groups-cwd-names.tsx", "utf8");
  assert.match(part03, /const usage = state\.tokenUsage \?\? null;/);
  assert.match(part03, /bag\.persistTokenUsageSnapshot\(id, usage\);/);
  const openThread = fs.readFileSync("src/features/app-state/parts/part08/01-seg/open-thread.tsx", "utf8");
  assert.match(openThread, /const cliUsage = cliState\.tokenUsage \?\? null;\s*\n\s*if \(cliUsage\) bag\.persistTokenUsageSnapshot\(id, cliUsage\);/);

  /* 引擎压缩按钮对 CLI 会话无意义（thread/compact/start 走引擎，CLI 会话没有引擎 thread）⇒ 不传 onCompact；
     弹层补「输出 / 剩余」两格 + CLI 说明（别让 CLI 会话弹层只剩一行显得被砍） */
  const composer = fs.readFileSync("src/features/app-view/AppView/02-main-stage/03-composer/02-composer-form.tsx", "utf8");
  assert.match(composer, /onCompact=\{isCliSessionId\(thread\?\.id\) \? undefined : \(\) =>/);
  assert.match(composer, /cliSession=\{isCliSessionId\(thread\?\.id\)\}/);
  assert.match(composer, /import \{ isCliSessionId \} from "\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/lib\/cli-session-store\.mjs";/);
  const status = fs.readFileSync("src/features/status/Status.tsx", "utf8");
  assert.match(status, /cliSession\?: boolean/);
  assert.match(status, /if \(cliSession && used != null\) \{/);
  assert.match(status, /\{ label: "剩余", value: Math\.round\(Math\.max\(0, 100 - percent\) \* 10\) \/ 10 \}/);
  /* 01-01：输出格不再折算成百分比（394 / 1,000,000 = 0.04% 会显示成 0%，用户看不懂）⇒ 直接给 token 数 */
  assert.match(status, /if \(outputTokens > 0\) rows\.push\(\{ label: "输出", value: 0, text: `\$\{outputTokens\.toLocaleString\(\)\} Token` \}\);/);
  /* 01-02：本轮总输出（所有模型调用输出之和，token 数）—— 与「输出」（最后一次调用）分两格 */
  assert.match(status, /const totalOutputTokens = totalUsage \? Number\(totalUsage\.outputTokens \?\? totalUsage\.output_tokens \?\? 0\) : 0;/);
  assert.match(status, /if \(!estimated && totalOutputTokens > 0 && totalOutputTokens !== outputTokens\) rows\.push\(\{ label: "本轮总输出", value: 0, text: `\$\{totalOutputTokens\.toLocaleString\(\)\} Token` \}\);/);
  assert.match(status, /<b className="ctx-pop-cell-value">\{entry\.text \?\? `\$\{entry\.value\}%`\}<\/b>/);
  assert.match(status, /本会话由本机 CLI 智能体直接执行：数字取自 CLI 本轮返回的 token 统计；上下文压缩由 CLI 自己完成（不提供引擎压缩按钮）。/);
  assert.match(status, /cliSession && estimated \? "本轮累计" : "已用"/);
  assert.match(status, /该 CLI 未回传单次请求的上下文规模，此处按本轮累计输入量估算/);

  const manifest = JSON.parse(fs.readFileSync("electron/ipc-channels.manifest.json", "utf8"));
  const flat = JSON.stringify(manifest);
  assert.ok(flat.includes("tokenUsage?: { modelContextWindow?: number; last: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number } }"));
});
